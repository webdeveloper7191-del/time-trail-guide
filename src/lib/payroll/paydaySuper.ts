import { PayRun } from '@/types/payroll';
import { StaffMember } from '@/types/staff';
import { SuperPaymentRecord } from './complianceStore';
import { PAYDAY_SUPER_START, statutoryRatesFor } from './statutoryRates';

/**
 * Payday Super (paydays from 1 July 2026).
 *
 * Super guarantee must reach the employee's fund within 7 business days of
 * payday. A business day excludes weekends and public holidays. This module
 * counts weekends and NATIONAL public holidays only, so the date it gives is
 * never later than the legal deadline — a state-wide holiday can only make the
 * real deadline later, never earlier.
 */

/** National public holidays, including national substitute days. */
export const NATIONAL_PUBLIC_HOLIDAYS = new Set<string>([
  '2026-01-01', '2026-01-26', '2026-04-03', '2026-04-06', '2026-12-25', '2026-12-28',
  '2027-01-01', '2027-01-26', '2027-03-26', '2027-03-29', '2027-12-27', '2027-12-28',
  '2028-01-03', '2028-01-26', '2028-04-14', '2028-04-17', '2028-04-25', '2028-12-25', '2028-12-26',
]);

export const PAYDAY_SUPER_BUSINESS_DAYS = 7;

const parse = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const format = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(iso: string, days: number): string {
  const d = parse(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return format(d);
}

export function isBusinessDay(iso: string): boolean {
  const day = parse(iso).getUTCDay();
  return day !== 0 && day !== 6 && !NATIONAL_PUBLIC_HOLIDAYS.has(iso);
}

/** The date `count` business days after `iso` (the start day itself is not counted). */
export function addBusinessDays(iso: string, count: number): string {
  let date = iso;
  let remaining = count;
  while (remaining > 0) {
    date = addDays(date, 1);
    if (isBusinessDay(date)) remaining -= 1;
  }
  return date;
}

/** Business days from `from` (exclusive) to `to` (inclusive); negative when `to` is earlier. */
export function businessDaysBetween(from: string, to: string): number {
  if (to === from) return 0;
  const forward = to > from;
  let date = forward ? from : to;
  const end = forward ? to : from;
  let count = 0;
  while (date < end) {
    date = addDays(date, 1);
    if (isBusinessDay(date)) count += 1;
  }
  return forward ? count : -count;
}

export interface SuperDeadline {
  dueDate: string;
  regime: 'payday' | 'quarterly';
  basis: string;
}

/** When super for a payday must be received by the funds. */
export function superDeadlineFor(paymentDate: string): SuperDeadline {
  if (paymentDate >= PAYDAY_SUPER_START) {
    return {
      dueDate: addBusinessDays(paymentDate, PAYDAY_SUPER_BUSINESS_DAYS),
      regime: 'payday',
      basis: `${PAYDAY_SUPER_BUSINESS_DAYS} business days after payday (Payday Super)`,
    };
  }
  // Quarterly super: 28 days after the end of the quarter.
  const [y, m] = paymentDate.split('-').map(Number);
  const quarterEnd =
    m <= 3 ? `${y}-03-31` : m <= 6 ? `${y}-06-30` : m <= 9 ? `${y}-09-30` : `${y}-12-31`;
  return { dueDate: addDays(quarterEnd, 28), regime: 'quarterly', basis: '28 days after the end of the quarter' };
}

export type SuperObligationStatus =
  | 'not_ready'
  | 'none'
  | 'upcoming'
  | 'due_soon'
  | 'overdue'
  | 'paid_on_time'
  | 'paid_late';

export interface SuperObligation {
  runId: string;
  runName: string;
  paymentDate: string;
  dueDate: string;
  regime: SuperDeadline['regime'];
  basis: string;
  /** Super guarantee plus salary sacrifice payable to funds. */
  amount: number;
  superGuarantee: number;
  salarySacrifice: number;
  employees: number;
  status: SuperObligationStatus;
  /** Business days until the deadline (negative once overdue). */
  businessDaysLeft: number;
  record?: SuperPaymentRecord;
  missingFund: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The super obligation a pay run creates and where it stands today. */
export function superObligationFor(run: PayRun, record: SuperPaymentRecord | undefined, today: string): SuperObligation {
  const lines = run.lines.filter((l) => !l.excluded);
  const superGuarantee = round2(lines.reduce((s, l) => s + l.superGuarantee, 0));
  const salarySacrifice = round2(lines.reduce((s, l) => s + (l.salarySacrificeSuper ?? 0), 0));
  const amount = round2(superGuarantee + salarySacrifice);
  const deadline = superDeadlineFor(run.paymentDate);
  const businessDaysLeft = businessDaysBetween(today, deadline.dueDate);

  let status: SuperObligationStatus;
  if (run.reversedAt || run.reversalOfRunId || amount <= 0) status = 'none';
  else if (run.status !== 'approved' && run.status !== 'posted') status = 'not_ready';
  else if (record) status = record.paidOn <= deadline.dueDate ? 'paid_on_time' : 'paid_late';
  else if (today > deadline.dueDate) status = 'overdue';
  else if (businessDaysLeft <= 3) status = 'due_soon';
  else status = 'upcoming';

  return {
    runId: run.id,
    runName: run.name,
    paymentDate: run.paymentDate,
    dueDate: deadline.dueDate,
    regime: deadline.regime,
    basis: deadline.basis,
    amount,
    superGuarantee,
    salarySacrifice,
    employees: lines.filter((l) => l.superGuarantee + (l.salarySacrificeSuper ?? 0) > 0).length,
    status,
    businessDaysLeft,
    record,
    missingFund: lines
      .filter((l) => l.superGuarantee + (l.salarySacrificeSuper ?? 0) > 0 && !l.superFundName)
      .map((l) => l.staffName),
  };
}

const csvCell = (v: string | number) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * Contribution file for upload to a super clearing house: one row per
 * employee with a contribution in the run.
 */
export function buildSuperContributionCsv(
  run: PayRun,
  staff: StaffMember[] = [],
): { fileName: string; content: string; rowCount: number } {
  const rates = statutoryRatesFor(run.paymentDate);
  const header = [
    'Employee', 'Payroll ID', 'Super fund', 'Member number', 'Pay period start', 'Pay period end', 'Payday',
    rates.paydaySuper ? 'Qualifying earnings' : 'Ordinary time earnings',
    'Super guarantee', 'Salary sacrifice', 'Total contribution',
  ];
  const rows = run.lines
    .filter((l) => !l.excluded && l.superGuarantee + (l.salarySacrificeSuper ?? 0) > 0)
    .map((l) => {
      const record = staff.find((s) => s.id === l.staffRecordId);
      return [
        l.staffName,
        l.payrollId ?? l.employeeNumber ?? l.staffId,
        l.superFundName ?? '',
        record?.bankDetails?.superMemberNumber ?? '',
        run.periodStart,
        run.periodEnd,
        run.paymentDate,
        (l.superableGross ?? 0).toFixed(2),
        l.superGuarantee.toFixed(2),
        (l.salarySacrificeSuper ?? 0).toFixed(2),
        (l.superGuarantee + (l.salarySacrificeSuper ?? 0)).toFixed(2),
      ];
    });
  return {
    fileName: `super-contributions-${run.id}-${run.paymentDate}.csv`,
    content: [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n'),
    rowCount: rows.length,
  };
}
