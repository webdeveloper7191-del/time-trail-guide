import { PayRun, PayRunLine, StpSettings } from '@/types/payroll';
import { StpLodgementRecord } from './complianceStore';
import { payrollStore } from './payrollStore';
import { addDays } from './paydaySuper';
import { financialYearOf } from './statutoryRates';

/**
 * Single Touch Payroll Phase 2 pay events.
 *
 * Each approved pay run produces one pay event: payer details plus, for every
 * payee, the amounts in this pay and disaggregated year-to-date totals. The
 * event is due on or before payday.
 *
 * This module prepares and checks the event and exports it for an STP sending
 * service. It does not transmit anything to the ATO.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const digits = (v: string) => (v ?? '').replace(/\D/g, '');

/** ABN check digit algorithm (modulus 89). */
export function isValidAbn(abn: string): boolean {
  const d = digits(abn);
  if (d.length !== 11) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const sum = d.split('').reduce((s, ch, i) => s + (Number(ch) - (i === 0 ? 1 : 0)) * weights[i], 0);
  return sum % 89 === 0;
}

/** TFN check digit algorithm (modulus 11) for 9-digit tax file numbers. */
export function isValidTfn(tfn: string): boolean {
  const d = digits(tfn);
  if (d.length !== 9) return false;
  const weights = [1, 4, 3, 7, 5, 8, 6, 9, 10];
  return d.split('').reduce((s, ch, i) => s + Number(ch) * weights[i], 0) % 11 === 0;
}

export interface StpAmounts {
  /** Gross salary and wages not reported in another category. */
  salaryAndWages: number;
  paidLeave: number;
  allowances: number;
  overtime: number;
  /** Lump sums A/B/D/E/W (unused leave on termination, tax-free redundancy). */
  lumpSums: number;
  /** Employment termination payments. */
  etp: number;
  /** Salary sacrificed to super (reportable employer super contribution). */
  salarySacrificeSuper: number;
  gross: number;
  paygWithheld: number;
  /** Super guarantee liability. */
  superLiability: number;
  /** Earnings super was calculated on (qualifying earnings from 1 July 2026). */
  superEarnings: number;
}

export interface StpPayee {
  staffId: string;
  name: string;
  payrollId: string;
  hasTfn: boolean;
  incomeStream: string;
  /** F full time, P part time, C casual. */
  employmentBasis: 'F' | 'P' | 'C';
  taxTreatment: string;
  thisPay: StpAmounts;
  ytd: StpAmounts;
}

export interface StpPayEvent {
  runId: string;
  runName: string;
  payDate: string;
  periodStart: string;
  periodEnd: string;
  financialYear: string;
  payer: {
    abn: string;
    branchCode: string;
    bmsId: string;
    name: string;
    contactName: string;
    contactEmail: string;
    contactPhone: string;
  };
  payees: StpPayee[];
  totals: { gross: number; paygWithheld: number; superLiability: number };
}

const zero = (): StpAmounts => ({
  salaryAndWages: 0, paidLeave: 0, allowances: 0, overtime: 0, lumpSums: 0, etp: 0,
  salarySacrificeSuper: 0, gross: 0, paygWithheld: 0, superLiability: 0, superEarnings: 0,
});

/** Disaggregate one pay run line into STP Phase 2 payment types. */
export function stpAmountsForLine(line: PayRunLine, stp: StpSettings, reversal = false): StpAmounts {
  const sign = reversal ? -1 : 1;
  const out = zero();
  line.components.filter((c) => c.kind !== 'deduction').forEach((c) => {
    // Reversal runs already hold negated component amounts.
    const amount = c.amount;
    if (c.kind === 'termination') {
      if ((c.stpCode ?? '').startsWith('ETP')) out.etp += amount;
      else out.lumpSums += amount;
    } else if (c.kind === 'leave' && stp.reportPaidLeaveSeparately) out.paidLeave += amount;
    else if (c.kind === 'allowance' && stp.reportAllowancesSeparately) out.allowances += amount;
    else if (c.kind === 'overtime' && stp.disaggregateOvertime) out.overtime += amount;
    else out.salaryAndWages += amount;
  });
  out.gross = line.grossPay;
  out.paygWithheld = line.paygTax + sign * (line.lumpSumTax ?? 0);
  out.superLiability = line.superGuarantee;
  out.salarySacrificeSuper = sign * (line.salarySacrificeSuper ?? 0);
  out.superEarnings = sign * (line.superableGross ?? 0);
  (Object.keys(out) as (keyof StpAmounts)[]).forEach((k) => { out[k] = round2(out[k]); });
  return out;
}

const add = (a: StpAmounts, b: StpAmounts): StpAmounts => {
  const out = zero();
  (Object.keys(out) as (keyof StpAmounts)[]).forEach((k) => { out[k] = round2(a[k] + b[k]); });
  return out;
};

function employmentBasis(type?: string): StpPayee['employmentBasis'] {
  const t = (type ?? '').toLowerCase();
  if (t.includes('casual')) return 'C';
  if (t.includes('part')) return 'P';
  return 'F';
}

/** STP Phase 2 six-character tax treatment code for an ATO scale. */
export function taxTreatmentCode(scale: string | undefined, hasStsl: boolean, hasTfn: boolean): string {
  if (!hasTfn || scale === 'scale4') return 'NAXXXX';
  if (scale === 'scale3') return 'FFXXXX';
  const loan = hasStsl ? 'S' : 'X';
  if (scale === 'scale1') return `RN${loan}XXX`;
  if (scale === 'scale5') return `RT${loan}XFX`;
  if (scale === 'scale6') return `RT${loan}XHX`;
  return `RT${loan}XXX`;
}

/**
 * Build the pay event for a run. Year-to-date totals include every approved or
 * posted run paid in the same financial year on or before this payday, plus
 * this run.
 */
export function buildStpPayEvent(run: PayRun, allRuns: PayRun[], stp: StpSettings): StpPayEvent {
  const fy = financialYearOf(run.paymentDate);
  const ytdRuns = allRuns.filter(
    (r) =>
      r.id !== run.id &&
      (r.status === 'approved' || r.status === 'posted') &&
      r.paymentDate >= fy.start &&
      r.paymentDate <= run.paymentDate,
  );

  const payees = run.lines
    .filter((l) => !l.excluded)
    .map((line): StpPayee => {
      const thisPay = stpAmountsForLine(line, stp, Boolean(run.reversalOfRunId));
      const ytd = ytdRuns.reduce((total, r) => {
        const prior = r.lines.find((l) => !l.excluded && l.staffId === line.staffId);
        return prior ? add(total, stpAmountsForLine(prior, stp, Boolean(r.reversalOfRunId))) : total;
      }, thisPay);
      const profile = payrollStore.getTaxProfile(line.staffId, line.staffRecordId);
      const hasTfn = line.hasTfn !== false;
      return {
        staffId: line.staffId,
        name: line.staffName,
        payrollId: line.payrollId ?? line.employeeNumber ?? line.staffId,
        hasTfn,
        incomeStream: line.incomeStream ?? stp.defaultIncomeStream,
        employmentBasis: employmentBasis(line.employmentType),
        taxTreatment: taxTreatmentCode(line.taxScaleUsed, Boolean(profile?.hasStsl), hasTfn),
        thisPay,
        ytd,
      };
    });

  return {
    runId: run.id,
    runName: run.name,
    payDate: run.paymentDate,
    periodStart: run.periodStart,
    periodEnd: run.periodEnd,
    financialYear: fy.label,
    payer: {
      abn: digits(stp.abn),
      branchCode: stp.branchCode,
      bmsId: stp.bmsId,
      name: stp.payerName,
      contactName: stp.contactName,
      contactEmail: stp.contactEmail,
      contactPhone: stp.contactPhone,
    },
    payees,
    totals: {
      gross: round2(payees.reduce((s, p) => s + p.thisPay.gross, 0)),
      paygWithheld: round2(payees.reduce((s, p) => s + p.thisPay.paygWithheld, 0)),
      superLiability: round2(payees.reduce((s, p) => s + p.thisPay.superLiability, 0)),
    },
  };
}

export interface StpIssue {
  severity: 'error' | 'warning';
  message: string;
}

/** Checks that must pass before the event is sent to a sending service. */
export function validateStpEvent(event: StpPayEvent, stp: StpSettings): StpIssue[] {
  const issues: StpIssue[] = [];
  const error = (message: string) => issues.push({ severity: 'error', message });
  const warning = (message: string) => issues.push({ severity: 'warning', message });

  if (!stp.enabled) error('STP reporting is switched off in payroll settings.');
  if (!event.payer.abn) error('Payer ABN is missing.');
  else if (!isValidAbn(event.payer.abn)) error('Payer ABN is not a valid ABN (check digit fails).');
  if (!event.payer.name.trim()) error('Payer name is missing.');
  if (!event.payer.bmsId.trim()) error('BMS ID is missing.');
  if (!event.payer.contactName.trim() || !event.payer.contactEmail.trim()) warning('Payer contact name or email is missing.');
  if (stp.reportingParty !== 'employer' && !stp.agentNumber) error('Registered agent number is required when an agent or intermediary reports.');
  if (event.payees.length === 0) error('The pay event has no payees.');

  event.payees.forEach((p) => {
    if (!p.hasTfn) warning(`${p.name}: no TFN on file — reported under the no-TFN treatment (${p.taxTreatment}).`);
    if (p.ytd.gross < 0 || p.ytd.paygWithheld < 0) error(`${p.name}: year-to-date totals are negative.`);
    if (p.thisPay.gross > 0 && p.thisPay.superEarnings > 0 && p.thisPay.superLiability === 0) {
      warning(`${p.name}: no super liability on earnings that attract super.`);
    }
  });
  return issues;
}

export type StpEventStatus = 'not_ready' | 'due' | 'overdue' | 'lodged_on_time' | 'lodged_late';

/** A pay event is due on or before payday. */
export function stpStatusFor(run: PayRun, record: StpLodgementRecord | undefined, today: string): StpEventStatus {
  if (record) return record.lodgedOn <= run.paymentDate ? 'lodged_on_time' : 'lodged_late';
  if (run.status !== 'approved' && run.status !== 'posted') return 'not_ready';
  return today > run.paymentDate ? 'overdue' : 'due';
}

/** Finalisation declarations are due by 14 July after the financial year ends. */
export function finalisationDueDate(financialYearStart: string): string {
  return addDays(financialYearOf(financialYearStart).end, 14);
}

const AMOUNT_COLUMNS: [keyof StpAmounts, string][] = [
  ['salaryAndWages', 'Salary and wages'],
  ['paidLeave', 'Paid leave'],
  ['allowances', 'Allowances'],
  ['overtime', 'Overtime'],
  ['lumpSums', 'Lump sums'],
  ['etp', 'ETP'],
  ['salarySacrificeSuper', 'Salary sacrifice (super)'],
  ['gross', 'Gross'],
  ['paygWithheld', 'PAYG withheld'],
  ['superLiability', 'Super liability'],
  ['superEarnings', 'Super earnings base'],
];

const csvCell = (v: string | number) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Pay event as CSV: one row per payee with this-pay and YTD amounts. */
export function buildStpEventCsv(event: StpPayEvent): { fileName: string; content: string; rowCount: number } {
  const header = [
    'Payer ABN', 'Branch', 'BMS ID', 'Pay date', 'Payee', 'Payroll ID', 'Income stream', 'Employment basis',
    'Tax treatment', 'TFN held',
    ...AMOUNT_COLUMNS.map(([, label]) => `${label} (this pay)`),
    ...AMOUNT_COLUMNS.map(([, label]) => `${label} (YTD)`),
  ];
  const rows = event.payees.map((p) => [
    event.payer.abn, event.payer.branchCode, event.payer.bmsId, event.payDate, p.name, p.payrollId, p.incomeStream,
    p.employmentBasis, p.taxTreatment, p.hasTfn ? 'Yes' : 'No',
    ...AMOUNT_COLUMNS.map(([k]) => p.thisPay[k].toFixed(2)),
    ...AMOUNT_COLUMNS.map(([k]) => p.ytd[k].toFixed(2)),
  ]);
  return {
    fileName: `stp-pay-event-${event.runId}-${event.payDate}.csv`,
    content: [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n'),
    rowCount: rows.length,
  };
}
