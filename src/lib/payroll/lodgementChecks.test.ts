import { describe, expect, it } from 'vitest';
import { PayRun, defaultStpSettings } from '@/types/payroll';
import { canLodge, lodgementChecks } from './lodgementChecks';
import { businessDetailIssues, lodgingBusiness } from './businessTaxDetails';

const run = (id: string, status: PayRun['status'], paymentDate: string) => ({ id, status, paymentDate, lines: [] }) as unknown as PayRun;
const base = { start: '2026-07-01', end: '2026-09-30', today: '2026-10-10', journalPostings: {} as Record<string, unknown> };
const level = (checks: ReturnType<typeof lodgementChecks>, id: string) => checks.find((c) => c.id === id)!.level;

describe('lodgement checks', () => {
  it('blocks lodgement while the period is still running', () => {
    const checks = lodgementChecks({ ...base, runs: [], today: '2026-09-30' });
    expect(level(checks, 'period')).toBe('block');
    expect(canLodge(checks)).toBe(false);
  });

  it('blocks lodgement when a pay run paid in the period is not approved', () => {
    const checks = lodgementChecks({ ...base, runs: [run('a', 'approved', '2026-08-01'), run('b', 'review', '2026-09-15')], journalPostings: { a: {} } });
    expect(level(checks, 'unapproved')).toBe('block');
    expect(canLodge(checks)).toBe(false);
  });

  it('ignores unapproved pay runs paid outside the period', () => {
    const checks = lodgementChecks({ ...base, runs: [run('a', 'posted', '2026-08-01'), run('b', 'draft', '2026-10-05')], journalPostings: { a: {} } });
    expect(checks.every((c) => c.level === 'ok')).toBe(true);
    expect(canLodge(checks)).toBe(true);
  });

  it('blocks lodgement when a figure is missing', () => {
    const checks = lodgementChecks({ ...base, runs: [], missingFigures: ['instalment income (T1)'] });
    expect(level(checks, 'figures')).toBe('block');
    expect(canLodge(checks)).toBe(false);
  });

  it('warns, without blocking, when a pay run journal is not in the books', () => {
    const checks = lodgementChecks({ ...base, runs: [run('a', 'approved', '2026-08-01'), run('b', 'posted', '2026-09-01')], journalPostings: { a: {} } });
    expect(level(checks, 'books')).toBe('warn');
    expect(canLodge(checks)).toBe(true);
  });

  it('blocks lodgement until the business name, a valid ABN and the state client number are entered', () => {
    const tenant = { ...defaultStpSettings, payerName: 'Harbour Trading Pty Ltd', abn: '51 824 753 556' };
    const details = lodgingBusiness({ branchNumber: '', atoPaymentReference: '', payrollTaxClientNumbers: { NSW: '1234567' } }, tenant);
    expect(details).toMatchObject({ legalName: 'Harbour Trading Pty Ltd', abn: '51 824 753 556' });
    expect(businessDetailIssues(details)).toEqual([]);
    expect(businessDetailIssues(details, 'NSW')).toEqual([]);
    expect(businessDetailIssues(details, 'VIC')).toEqual(['VIC payroll tax client number']);
    expect(businessDetailIssues({ ...details, abn: '51 824 753 557' })).toHaveLength(1);
    expect(businessDetailIssues({ ...details, legalName: '', abn: '' })).toEqual(['legal business name', 'ABN']);
    const blocked = lodgementChecks({ ...base, runs: [], businessIssues: ['ABN'] });
    expect(level(blocked, 'business')).toBe('block');
    expect(canLodge(blocked)).toBe(false);
    expect(canLodge(lodgementChecks({ ...base, runs: [], businessIssues: [] }))).toBe(true);
  });
});
