import { afterEach, describe, expect, it, vi } from 'vitest';
import { PayRun, defaultPayrollSettings, defaultStpSettings } from '@/types/payroll';
import { buildEofyReconciliation, eofyFingerprint, finalisationDateError } from './eofyReconciliation';
import { buildLeaveLiability } from './payrollReports';
import { leaveBalanceStore } from './leaveBalances';
import { complianceStore } from './complianceStore';
import { buildComplianceChecks } from './complianceChecks';

const run = (id: string, paymentDate: string, gross = 1000, status: PayRun['status'] = 'approved'): PayRun => ({
  id, name: id, paymentDate, status, periodStart: '2026-06-01', periodEnd: '2026-06-30',
  createdAt: `${paymentDate}T10:00:00Z`, cycle: 'weekly', exports: [],
  lines: [{ id: `${id}-line`, staffId: 's1', staffName: 'Test employee', baseRate: 30, excluded: false,
    taxScaleUsed: 'scale2', grossPay: gross, taxableGross: gross, paygTax: gross / 10, superGuarantee: gross * 0.12,
    ordinaryHours: 30, overtimeHours: 0, deductions: 0, netPay: gross * 0.9, timesheetIds: [], warnings: [],
    dataSource: 'staff_record', rateSource: 'award',
    components: [{ id: 'c1', kind: 'ordinary', label: 'Ordinary', amount: gross, rate: 30, units: 30, taxable: true, superable: true }] }],
  totals: { grossPay: gross, paygTax: gross / 10, superGuarantee: gross * 0.12, netPay: gross * 0.9, deductions: 0, headcount: 1, ordinaryHours: 30, overtimeHours: 0 },
});

afterEach(() => { vi.restoreAllMocks(); complianceStore.reset(); leaveBalanceStore.clearRun('test-eofy-leave'); });

describe('financial-year payroll reconciliation', () => {
  it('uses payday boundaries and excludes draft and excluded lines', () => {
    const excluded = run('excluded', '2026-07-01'); excluded.lines[0].excluded = true;
    const rows = buildEofyReconciliation([run('previous', '2026-06-30'), run('first', '2026-07-01'),
      run('last', '2027-06-30'), run('next', '2027-07-01'), run('draft', '2027-05-01', 900, 'draft'), excluded], '2026-07-01', defaultStpSettings);
    expect(rows).toHaveLength(1); expect(rows[0].amounts.gross).toBe(2000); expect(rows[0].runCount).toBe(2);
  });
  it('includes each signed reversal once, without dropping the original', () => {
    const original = run('original', '2026-08-01'); original.reversedAt = '2026-08-03';
    const reversal = run('reversal', '2026-08-03', -1000); reversal.reversalOfRunId = original.id;
    const row = buildEofyReconciliation([original, reversal, run('replacement', '2026-08-03', 1100)], '2026-07-01', defaultStpSettings)[0];
    expect(row.amounts.gross).toBe(1100); expect(row.amounts.paygWithheld).toBe(110); expect(row.amounts.superLiability).toBe(132);
  });
  it('does not claim comparison without external figures and detects one-cent variances', () => {
    const r = run('r', '2026-08-01');
    expect(buildEofyReconciliation([r], '2026-07-01', defaultStpSettings)[0].status).toBe('not_compared');
    const reported = { s1: { gross: 1000, payg: 100, super: 120, source: 'Receipt test', capturedAt: '' } };
    expect(buildEofyReconciliation([r], '2026-07-01', defaultStpSettings, reported, ['s1'])[0]).toMatchObject({ status: 'matched', missingTaxProfile: false });
    reported.s1.payg = 99.99;
    expect(buildEofyReconciliation([r], '2026-07-01', defaultStpSettings, reported)[0]).toMatchObject({ status: 'variance', variance: { payg: 0.01 } });
  });
  it('flags a changed amount or run status after finalisation', () => {
    const r = run('r', '2026-08-01'); const stamp = eofyFingerprint([r], '2026-07-01');
    expect(eofyFingerprint([r], '2026-07-01')).toBe(stamp);
    r.lines[0].grossPay += 1; expect(eofyFingerprint([r], '2026-07-01')).not.toBe(stamp);
    const newStamp = eofyFingerprint([r], '2026-07-01'); r.status = 'draft'; expect(eofyFingerprint([r], '2026-07-01')).not.toBe(newStamp);
  });
  it('also flags stale finalisation evidence in the compliance overview', () => {
    const r = run('prior', '2026-06-30');
    complianceStore.recordStpFinalisation({ financialYearStart: '2025-07-01', finalisedOn: '2026-07-14', declaredBy: 'Tester',
      payrollFingerprint: eofyFingerprint([r], '2025-07-01') });
    const check = () => buildComplianceChecks([r], defaultPayrollSettings, defaultStpSettings, '2026-12-10').find((c) => c.id === 'stp-finalisation');
    expect(check()).toMatchObject({ status: 'ok', tab: 'eofy' });
    r.lines[0].grossPay += 1;
    expect(check()).toMatchObject({ status: 'attention', title: '2025–26 finalisation needs amendment review' });
  });
  it('includes separate termination withholding in PAYG review', () => {
    const r = run('r', '2026-08-01'); r.lines[0].lumpSumTax = 50;
    expect(buildEofyReconciliation([r], '2026-07-01', defaultStpSettings)[0].amounts.paygWithheld).toBe(150);
  });
  it('rejects future, invalid and in-year finalisation dates', () => {
    expect(finalisationDateError('2025-07-01', '2026-07-14', '2026-12-10')).toBeUndefined();
    expect(finalisationDateError('2025-07-01', '2026-06-30', '2026-12-10')).toBeTruthy();
    expect(finalisationDateError('2025-07-01', '2026-12-11', '2026-12-10')).toBeTruthy();
    expect(finalisationDateError('2025-07-01', '2026-02-30', '2026-12-10')).toBeTruthy();
  });
  it('requires a source and preserves evidence when saving fails', () => {
    expect(() => complianceStore.recordEofyReported('2026-07-01', 's1', { gross: 1000, payg: 100, super: 120, source: '' })).toThrow();
    complianceStore.recordEofyReported('2026-07-01', 's1', { gross: 1000, payg: 100, super: 120, source: 'Receipt' });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Full'); });
    expect(() => complianceStore.recordEofyReported('2026-07-01', 's1', { gross: 2000, payg: 200, super: 240, source: 'Other' })).toThrow();
    expect(complianceStore.eofyReported('2026-07-01').s1.gross).toBe(1000);
  });
});

describe('leave-loading liability estimates', () => {
  it('adds loading to annual leave only using the latest final rate, regardless of input order', () => {
    leaveBalanceStore.post([{ staffId: 's1', staffName: 'Test employee', kind: 'annual', hours: 40, sourceRunId: 'test-eofy-leave', note: 'Test' },
      { staffId: 's1', staffName: 'Test employee', kind: 'lsl', hours: 10, sourceRunId: 'test-eofy-leave', note: 'Test' }]);
    const older = run('older', '2026-07-01'); older.lines[0].baseRate = 20;
    const latest = run('latest', '2026-08-01'); latest.lines[0].baseRate = 30;
    const draft = run('draft', '2026-09-01', 1000, 'draft'); draft.lines[0].baseRate = 90;
    const row = buildLeaveLiability([latest, older, draft], { ...defaultPayrollSettings, annualLeaveLoadingPct: 17.5, payLeaveLoadingOnTermination: true })[0];
    expect(row).toMatchObject({ hourlyRate: 30, annualBaseLiability: 1200, annualLoadingLiability: 210, lslLiability: 300, liabilityIncludingLoading: 1710 });
    expect(buildLeaveLiability([latest], { ...defaultPayrollSettings, payLeaveLoadingOnTermination: false })[0].annualLoadingLiability).toBe(0);
    expect(buildLeaveLiability([])[0].rateKnown).toBe(false);
  });
});