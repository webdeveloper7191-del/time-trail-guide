import { afterEach, describe, expect, it } from 'vitest';
import { PayRun, PayRunLine, defaultMappings, defaultPayrollSettings } from '@/types/payroll';
import { leaveLoadingAmount, resolveLeaveLoading } from './leaveLoadingRules';
import { adjustmentComponents } from './payRunEngine';
import { buildActivityStatement, statementPeriods, withholdingTotals } from './activityStatement';
import { annualDeduction, annualPayrollTax, buildPayrollTaxReturns, payrollTaxSchedule, stateOfLine, taxableWagesByState } from './payrollTax';
import { booksStatus, buildLedgerEntries, buildPayRunJournal, buildTrialBalance, journalFingerprint } from './payrollJournal';
import { taxObligationsStore } from './taxObligationsStore';

const settings = defaultPayrollSettings;
const line = (over: Partial<PayRunLine> = {}): PayRunLine => ({
  id: 'l1', staffId: 's1', staffName: 'Test employee', baseRate: 30, timesheetIds: [], warnings: [],
  dataSource: 'staff_record', rateSource: 'award', ordinaryHours: 30, overtimeHours: 0,
  grossPay: 1000, taxableGross: 1000, paygTax: 150, superGuarantee: 120, deductions: 0, netPay: 850,
  components: [{ id: 'c1', kind: 'ordinary', label: 'Ordinary', amount: 1000, rate: 30, units: 33.33, taxable: true, superable: true }],
  ...over,
});
const run = (id: string, paymentDate: string, lines: PayRunLine[] = [line()], status: PayRun['status'] = 'approved'): PayRun => ({
  id, name: id, paymentDate, status, periodStart: paymentDate, periodEnd: paymentDate, createdAt: `${paymentDate}T00:00:00Z`,
  cycle: 'weekly', exports: [], lines,
  totals: { headcount: lines.length, ordinaryHours: 0, overtimeHours: 0, grossPay: 0, paygTax: 0, superGuarantee: 0, deductions: 0, netPay: 0 },
});
const payg = () => taxObligationsStore.getSnapshot().payg;
const ptax = () => taxObligationsStore.getSnapshot().payrollTax;

afterEach(() => taxObligationsStore.reset());

describe('award leave loading', () => {
  it('uses the employee award rule and the business default when no award matches', () => {
    expect(resolveLeaveLoading('General Retail Industry Award 2020', settings)).toMatchObject({ source: 'award', loadingPct: 17.5, method: 'greater_of_loading_or_penalties', payOnTermination: true });
    expect(resolveLeaveLoading('Hospitality Industry (General) Award 2020', settings, { shiftworker: true }).method).toBe('loading_only');
    expect(resolveLeaveLoading("Children's Services Award 2010", settings)).toMatchObject({ method: 'loading_only', shiftworkerDiffers: true });
    expect(resolveLeaveLoading("Children's Services Award 2010", settings, { shiftworker: true }).method).toBe('greater_of_loading_or_penalties');
    const custom = { ...settings, annualLeaveLoadingPct: 20, payLeaveLoadingOnTermination: false };
    expect(resolveLeaveLoading(undefined, custom)).toMatchObject({ source: 'default', loadingPct: 20, payOnTermination: false });
    expect(resolveLeaveLoading('General Retail Industry Award 2020', { ...custom, useAwardLeaveLoading: false }).source).toBe('default');
  });

  it('uses a location\'s own rate ahead of the business-wide award rate', () => {
    const retail = 'General Retail Industry Award 2020';
    const local = { ...settings, annualLeaveLoadingPct: 17.5, leaveLoadingByLocation: { loc1: { 'retail-2020': { loadingPct: 20 }, default: { loadingPct: 15 } }, 'Harbour store': { 'retail-2020': { method: 'loading_only' as const } } } };
    expect(resolveLeaveLoading(retail, local, { location: { locationId: 'loc1' } })).toMatchObject({ loadingPct: 20, method: 'greater_of_loading_or_penalties', locationOverride: true });
    expect(resolveLeaveLoading(retail, local, { location: { locationId: 'loc2' } })).toMatchObject({ loadingPct: 17.5, locationOverride: false });
    expect(resolveLeaveLoading(retail, local, { location: { locationName: 'Harbour store' } })).toMatchObject({ loadingPct: 17.5, method: 'loading_only', locationOverride: true });
    expect(resolveLeaveLoading(undefined, local, { location: { locationId: 'loc1' } })).toMatchObject({ source: 'default', loadingPct: 15, locationOverride: true });
    expect(resolveLeaveLoading(undefined, local).loadingPct).toBe(17.5);
    const pay = (locationId: string) => adjustmentComponents({ id: 'a', lineId: 'l1', staffId: 's1', kind: 'leave', label: 'Annual leave paid', leaveTypeCode: 'AL', hours: 10, rate: 30 }, line({ awardName: retail, locationId }), local)
      .filter((c) => c.stpCode === 'LeaveLoading').reduce((t, c) => t + c.amount, 0);
    expect(pay('loc1')).toBe(60);
    expect(pay('loc2')).toBe(52.5);
  });

  it('pays the higher of the loading or forgone penalties, never both', () => {
    expect(leaveLoadingAmount(1000, 17.5, 'greater_of_loading_or_penalties', 120)).toEqual({ amount: 175, basis: 'loading' });
    expect(leaveLoadingAmount(1000, 17.5, 'greater_of_loading_or_penalties', 240)).toEqual({ amount: 240, basis: 'penalties' });
    expect(leaveLoadingAmount(1000, 17.5, 'loading_only', 240)).toEqual({ amount: 175, basis: 'loading' });
    expect(leaveLoadingAmount(1000, 17.5, 'none', 240).amount).toBe(0);
  });

  it('applies the award rule to leave taken and to unused leave on termination', () => {
    const retail = line({ awardName: 'General Retail Industry Award 2020' });
    const base = { id: 'a', lineId: 'l1', staffId: 's1', label: 'Annual leave' };
    const taken = adjustmentComponents({ ...base, kind: 'leave', leaveTypeCode: 'AL', hours: 10, rate: 30, forgonePenalties: 90 }, retail, settings);
    expect(taken.map((c) => c.amount)).toEqual([300, 90]);
    const personal = adjustmentComponents({ ...base, kind: 'leave', leaveTypeCode: 'PL', hours: 10, rate: 30 }, retail, settings);
    expect(personal.map((c) => c.amount)).toEqual([300]);
    // Award-covered: unused leave carries the loading even though the business default for others is off.
    const out = adjustmentComponents({ ...base, kind: 'termination', unusedAnnualLeaveHours: 10, rate: 30 }, retail, settings);
    expect(out[0].amount).toBe(352.5);
    const noAward = adjustmentComponents({ ...base, kind: 'termination', unusedAnnualLeaveHours: 10, rate: 30 }, line(), settings);
    expect(noAward[0].amount).toBe(300);
  });
});

describe('activity statement', () => {
  it('sets quarterly and monthly periods with their due dates', () => {
    const q = statementPeriods('2026-07-01', 'quarterly');
    expect(q.map((p) => [p.start, p.end, p.dueDate])).toEqual([
      ['2026-07-01', '2026-09-30', '2026-10-28'], ['2026-10-01', '2026-12-31', '2027-03-01'],
      ['2027-01-01', '2027-03-31', '2027-04-28'], ['2027-04-01', '2027-06-30', '2027-07-28'],
    ]);
    const m = statementPeriods('2026-07-01', 'monthly');
    expect(m).toHaveLength(12);
    expect(m[0]).toMatchObject({ start: '2026-07-01', end: '2026-07-31', dueDate: '2026-08-21', instalmentQuarterKey: undefined });
    expect(m[2].instalmentQuarterKey).toBe('2026-Q1');
    expect(m[5]).toMatchObject({ end: '2026-12-31', dueDate: '2027-01-21' });
  });

  it('totals W1 and W2 from approved runs by payment date, netting reversals', () => {
    const sacrificed = line({ grossPay: 2000, salarySacrificeSuper: 200, paygTax: 300, lumpSumTax: 64 });
    const reversal = run('rev', '2026-08-10', [line({ grossPay: -1000, paygTax: -150, netPay: -850, superGuarantee: -120 })]);
    const runs = [run('a', '2026-07-01'), run('b', '2026-09-30', [sacrificed]), run('next', '2026-10-01'),
      run('draft', '2026-08-01', [line()], 'draft'), run('excluded', '2026-08-01', [line({ excluded: true })]), run('orig', '2026-08-03'), reversal];
    expect(withholdingTotals(runs, '2026-07-01', '2026-09-30')).toMatchObject({ w1: 2800, w2: 514 });
  });

  it('adds the PAYG instalment at quarter end and tracks lodgement status', () => {
    const [q1] = statementPeriods('2026-07-01', 'quarterly');
    const runs = [run('a', '2026-07-15')];
    taxObligationsStore.updatePayg({ instalmentMethod: 'rate', instalmentRatePct: 2.5 });
    expect(buildActivityStatement(runs, q1, payg(), undefined, '2026-10-01')).toMatchObject({ instalmentIncomeMissing: true, instalment: 0, status: 'upcoming' });
    taxObligationsStore.setInstalmentIncome('2026-Q1', 80000);
    const s = buildActivityStatement(runs, q1, payg(), undefined, '2026-10-22');
    expect(s).toMatchObject({ w1: 1000, w2: 150, t1: 80000, instalment: 2000, totalPayable: 2150, status: 'due_soon' });
    expect(buildActivityStatement(runs, q1, payg(), undefined, '2026-09-30').status).toBe('in_progress');
    expect(buildActivityStatement(runs, q1, payg(), undefined, '2026-10-29').status).toBe('overdue');
    taxObligationsStore.recordActivityStatement(q1.key, { lodgedOn: '2026-10-20', reference: 'ATO-1', recordedBy: 'Test', fingerprint: s.fingerprint }, '2026-10-22');
    const record = taxObligationsStore.getSnapshot().activityStatements[q1.key];
    expect(buildActivityStatement(runs, q1, payg(), record, '2026-10-22').status).toBe('lodged');
    expect(buildActivityStatement([...runs, run('late', '2026-09-01')], q1, payg(), record, '2026-10-22').status).toBe('changed');
    taxObligationsStore.updatePayg({ instalmentMethod: 'amount', instalmentAmount: 1500 });
    expect(buildActivityStatement(runs, q1, payg(), undefined, '2026-10-22').instalment).toBe(1500);
    expect(() => taxObligationsStore.recordActivityStatement(q1.key, { lodgedOn: '2026-10-20', reference: ' ', recordedBy: 'Test', fingerprint: '' }, '2026-10-22')).toThrow();
  });
});

describe('payroll tax', () => {
  it('takes a location state from the choice made here, then its address, then the business home state', () => {
    const base = { ...ptax(), defaultState: 'NSW' as const };
    expect(stateOfLine({ locationId: 'loc-1' }, base)).toBe('VIC');
    expect(stateOfLine({ locationName: 'Melbourne CBD Centre' }, base)).toBe('VIC');
    expect(stateOfLine({ locationId: 'loc-1' }, { ...base, locationStates: { 'loc-1': 'QLD' } })).toBe('QLD');
    expect(stateOfLine({ locationId: 'unknown' }, base)).toBe('NSW');
  });

  const nsw = () => payrollTaxSchedule('NSW', '2026-07-01', ptax());
  it('charges the general rate above the threshold', () => {
    expect(annualPayrollTax(nsw(), 2_000_000, 2_000_000)).toEqual({ deduction: 1_200_000, rate: 5.45, tax: 43_600 });
    expect(annualPayrollTax(nsw(), 1_100_000, 1_100_000).tax).toBe(0);
    expect(payrollTaxSchedule('ACT', '2026-07-01', ptax())).toMatchObject({ threshold: 1_750_000, rate: 6.75 });
    expect(payrollTaxSchedule('ACT', '2025-07-01', ptax())).toMatchObject({ threshold: 2_000_000, rate: 6.85 });
  });

  it('tapers the deduction and applies tiered rates where the state does', () => {
    const qld = payrollTaxSchedule('QLD', '2026-07-01', ptax());
    expect(annualDeduction(qld, 1_300_000)).toBe(1_300_000);
    expect(annualDeduction(qld, 5_850_000)).toBe(650_000);
    expect(annualDeduction(qld, 10_400_000)).toBe(0);
    expect(annualPayrollTax(qld, 7_000_000, 7_000_000).rate).toBe(4.95);
    const sa = payrollTaxSchedule('SA', '2026-07-01', ptax());
    expect(annualPayrollTax(sa, 1_600_000, 1_600_000).tax).toBe(42_075);
    expect(annualPayrollTax(sa, 1_700_000, 1_700_000).tax).toBe(84_150);
    const tas = payrollTaxSchedule('TAS', '2026-07-01', ptax());
    expect(annualPayrollTax(tas, 1_500_000, 1_500_000).tax).toBe(10_000);
    expect(annualPayrollTax(tas, 3_000_000, 3_000_000).tax).toBe(91_000);
  });

  it('shares the deduction by each state share of Australian wages', () => {
    // Half the wages are in NSW, so NSW receives half of the $1.2m deduction.
    expect(annualPayrollTax(nsw(), 1_000_000, 2_000_000)).toMatchObject({ deduction: 600_000, tax: 21_800 });
  });

  it('assigns wages to states by location and builds monthly and annual returns', () => {
    taxObligationsStore.updatePayrollTax({ defaultState: 'NSW', locationStates: { 'loc-vic': 'VIC' } });
    const big = (loc?: string) => line({ grossPay: 200_000, superGuarantee: 24_000, locationId: loc });
    const runs = [run('jul', '2026-07-20', [big(), big('loc-vic')]), run('aug', '2026-08-20', [big()]), run('draft', '2026-08-21', [big()], 'draft')];
    expect(taxableWagesByState(runs, '2026-07-01', '2027-06-30', ptax())).toMatchObject({ NSW: 448_000, VIC: 224_000, QLD: 0 });
    const returns = buildPayrollTaxReturns(runs, 'NSW', '2026-07-01', ptax(), {}, '2026-08-05');
    expect(returns).toHaveLength(12);
    // July: (224,000 − 100,000) × 5.45%
    expect(returns[0]).toMatchObject({ label: 'Jul 2026', dueDate: '2026-08-07', wages: 224_000, deduction: 100_000, tax: 6_758, status: 'due_soon' });
    expect(returns[1].status).toBe('in_progress');
    const annual = returns[11];
    // Under the full-year threshold, so the monthly amounts come back as a refund.
    expect(annual).toMatchObject({ kind: 'annual', dueDate: '2027-07-28', wages: 448_000, tax: 0, periodicTax: 13_516, balance: -13_516 });
    taxObligationsStore.updatePayrollTax({ monthlyDeduction: { NSW: 50_000 }, rateOverride: { NSW: 5 } });
    expect(buildPayrollTaxReturns(runs, 'NSW', '2026-07-01', ptax(), {}, '2026-08-05')[0].tax).toBe(8_700);
  });
});

describe('payroll journal', () => {
  const conn = { platform: 'xero' as const, connected: false, exportMode: 'journal' as const, mappings: defaultMappings('xero') };
  const accounts = () => taxObligationsStore.getSnapshot().accounts;
  const complex = line({
    grossPay: 1500, paygTax: 200, lumpSumTax: 32, superGuarantee: 120, salarySacrificeSuper: 100, deductions: 150, netPay: 1118,
    components: [
      { id: 'o', kind: 'ordinary', label: 'Ordinary', amount: 1000, rate: 1, units: 1, taxable: true, superable: true },
      { id: 'l', kind: 'leave', label: 'Leave', amount: 400, rate: 1, units: 1, taxable: true, superable: true },
      { id: 't', kind: 'termination', label: 'Unused leave', amount: 100, rate: 1, units: 1, taxable: false, superable: false, lumpSumTax: 32 },
      { id: 'd', kind: 'deduction', label: 'Sacrifice', amount: 100, rate: 1, units: 1, taxable: false, superable: false, category: 'salary_sacrifice_super' },
      { id: 'u', kind: 'deduction', label: 'Union', amount: 50, rate: 1, units: 1, taxable: false, superable: false, category: 'union' },
    ],
  });

  it('builds a balanced pay run journal with liabilities split by who is owed', () => {
    const j = buildPayRunJournal(run('r1', '2026-08-01', [complex]), conn, accounts());
    expect(j).toMatchObject({ debit: 1620, credit: 1620, balanced: true });
    const credit = (name: string) => j.lines.find((l) => l.accountName === name)?.credit;
    expect(credit('PAYG withholding payable')).toBe(232);
    expect(credit('Superannuation payable')).toBe(220);
    expect(credit('Payroll deductions payable')).toBe(50);
    expect(credit('Net wages payable')).toBe(1118);
  });

  it('clears liabilities as payments are recorded and nets a reversal to zero', () => {
    const r1 = run('r1', '2026-08-01', [complex], 'posted');
    const sources = {
      superPayments: { r1: { runId: 'r1', paidOn: '2026-08-05', recordedBy: 'Test', recordedAt: '' } },
      activityStatements: { '2026-Q1': { lodgedOn: '2026-10-20', paidOn: '2026-10-20', amountPaid: 2232, reference: 'ATO-1', recordedBy: 'Test', recordedAt: '', fingerprint: '1400|232|2000' } },
      payrollTaxReturns: { 'NSW:2026-08': { lodgedOn: '2026-09-05', paidOn: '2026-09-05', amountPaid: 500, reference: 'R-1', recordedBy: 'Test', recordedAt: '', fingerprint: '' } },
    };
    const entries = buildLedgerEntries([r1, run('draft', '2026-08-02', [complex], 'draft')], conn, accounts(), sources, '2026-07-01', '2027-06-30');
    expect(entries.every((e) => e.balanced)).toBe(true);
    const trial = buildTrialBalance(entries);
    const balance = (name: string) => trial.find((a) => a.accountName === name)?.balance;
    expect(balance('Net wages payable')).toBe(0);
    expect(balance('Superannuation payable')).toBe(0);
    // Only the $232 withheld clears the liability; the $2,000 instalment is not a payroll amount.
    expect(balance('PAYG withholding payable')).toBe(0);
    expect(balance('Payroll deductions payable')).toBe(50);
    expect(balance('Payroll tax')).toBe(500);
    expect(balance('Bank')).toBe(-(1118 + 220 + 232 + 500));

    const negative = { ...complex, grossPay: -1500, paygTax: -200, lumpSumTax: -32, superGuarantee: -120, salarySacrificeSuper: -100, deductions: -150, netPay: -1118,
      components: complex.components.map((c) => ({ ...c, amount: -c.amount })) };
    const both = buildLedgerEntries([run('orig', '2026-08-01', [complex]), run('rev', '2026-08-02', [negative])], conn, accounts(),
      { superPayments: {}, activityStatements: {}, payrollTaxReturns: {} }, '2026-07-01', '2027-06-30');
    expect(buildTrialBalance(both).every((a) => a.balance === 0)).toBe(true);
  });

  it('flags a journal that changed after its journal number was recorded', () => {
    const r1 = run('r1', '2026-08-01', [complex]);
    const j = buildPayRunJournal(r1, conn, accounts());
    expect(booksStatus(r1, j, undefined)).toBe('not_posted');
    taxObligationsStore.recordJournalPosting('r1', { postedOn: '2026-08-02', reference: 'MJ-104', recordedBy: 'Test', fingerprint: journalFingerprint(j) }, '2026-08-03');
    const record = taxObligationsStore.getSnapshot().journalPostings.r1;
    expect(booksStatus(r1, j, record)).toBe('posted');
    const changed = buildPayRunJournal(run('r1', '2026-08-01', [{ ...complex, netPay: 1100, paygTax: 218 }]), conn, accounts());
    expect(booksStatus(r1, changed, record)).toBe('changed');
    expect(() => taxObligationsStore.recordJournalPosting('r1', { postedOn: '2026-08-09', reference: 'MJ-1', recordedBy: 'Test', fingerprint: '' }, '2026-08-03')).toThrow();
  });
});
