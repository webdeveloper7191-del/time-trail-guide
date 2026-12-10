import { PayRun } from '@/types/payroll';
import { addDays, isBusinessDay } from './paydaySuper';
import { LodgementRecord, PaygSettings } from './taxObligationsStore';

/**
 * Activity statement worksheet: PAYG withholding (W1, W2) from approved pay
 * runs by payment date, plus the PAYG instalment (T1 × T2, or T7) the ATO has
 * notified. A worksheet for the business's own lodgement — nothing is sent.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export interface StatementPeriod {
  /** e.g. 2026-Q1 (Jul–Sep 2026) or 2026-08. */
  key: string;
  label: string;
  start: string;
  end: string;
  dueDate: string;
  /** Quarter this period closes, when a PAYG instalment falls due with it. */
  instalmentQuarterKey?: string;
}

/** A due date on a weekend or national public holiday moves to the next business day. */
export function nextBusinessDay(iso: string): string {
  let d = iso;
  while (!isBusinessDay(d)) d = addDays(d, 1);
  return d;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Quarterly statements: due 28 October, 28 February, 28 April and 28 July. */
function quarter(fyStartYear: number, q: 1 | 2 | 3 | 4): StatementPeriod {
  const startMonth = [7, 10, 1, 4][q - 1];
  const year = q <= 2 ? fyStartYear : fyStartYear + 1;
  const endMonth = startMonth + 2;
  const due = [`${fyStartYear}-10-28`, `${fyStartYear + 1}-02-28`, `${fyStartYear + 1}-04-28`, `${fyStartYear + 1}-07-28`][q - 1];
  const key = `${fyStartYear}-Q${q}`;
  return {
    key,
    label: `${MONTHS[startMonth - 1]}–${MONTHS[endMonth - 1]} ${year}`,
    start: `${year}-${pad(startMonth)}-01`,
    end: `${year}-${pad(endMonth)}-${pad(lastDay(year, endMonth))}`,
    dueDate: nextBusinessDay(due),
    instalmentQuarterKey: key,
  };
}

/** Monthly statements (medium withholders): due on the 21st of the following month. */
function month(fyStartYear: number, index: number): StatementPeriod {
  const m = ((6 + index) % 12) + 1;
  const year = m >= 7 ? fyStartYear : fyStartYear + 1;
  const dueMonth = m === 12 ? 1 : m + 1;
  const dueYear = m === 12 ? year + 1 : year;
  const q = (Math.floor(index / 3) + 1) as 1 | 2 | 3 | 4;
  return {
    key: `${year}-${pad(m)}`,
    label: `${MONTHS[m - 1]} ${year}`,
    start: `${year}-${pad(m)}-01`,
    end: `${year}-${pad(m)}-${pad(lastDay(year, m))}`,
    dueDate: nextBusinessDay(`${dueYear}-${pad(dueMonth)}-21`),
    instalmentQuarterKey: index % 3 === 2 ? `${fyStartYear}-Q${q}` : undefined,
  };
}

export function statementPeriods(fyStart: string, cycle: PaygSettings['withholdingCycle']): StatementPeriod[] {
  const y = Number(fyStart.slice(0, 4));
  return cycle === 'monthly'
    ? Array.from({ length: 12 }, (_, i) => month(y, i))
    : ([1, 2, 3, 4] as const).map((q) => quarter(y, q));
}

export type StatementStatus = 'in_progress' | 'upcoming' | 'due_soon' | 'overdue' | 'lodged' | 'lodged_late' | 'changed';

export interface ActivityStatement {
  period: StatementPeriod;
  runCount: number;
  /** W1 — total salary, wages and other payments. */
  w1: number;
  /** W2 — amounts withheld from the payments at W1. */
  w2: number;
  /** T1 — instalment income (rate method). */
  t1: number;
  /** T2 — instalment rate percent. */
  t2: number;
  /** 5A — PAYG instalment for the period. */
  instalment: number;
  /** T1 has not been entered for a rate-method quarter. */
  instalmentIncomeMissing: boolean;
  totalPayable: number;
  status: StatementStatus;
  record?: LodgementRecord;
  fingerprint: string;
}

const isFinal = (r: PayRun) => r.status === 'approved' || r.status === 'posted';

/** W1 and W2 for payments made in a period. Signed reversal runs net off the run they reverse. */
export function withholdingTotals(runs: PayRun[], start: string, end: string) {
  let w1 = 0;
  let w2 = 0;
  let runCount = 0;
  runs.filter((r) => isFinal(r) && r.paymentDate >= start && r.paymentDate <= end).forEach((r) => {
    runCount += 1;
    r.lines.filter((l) => !l.excluded).forEach((l) => {
      // Amounts salary-sacrificed to super are not payments subject to withholding.
      w1 += l.grossPay - (l.salarySacrificeSuper ?? 0);
      w2 += l.paygTax + (l.lumpSumTax ?? 0);
    });
  });
  // The ATO form takes whole dollars at W1 and W2.
  return { w1: Math.trunc(round2(w1)), w2: Math.trunc(round2(w2)), runCount };
}

export function buildActivityStatement(
  runs: PayRun[],
  period: StatementPeriod,
  payg: PaygSettings,
  record: LodgementRecord | undefined,
  today: string,
): ActivityStatement {
  const { w1, w2, runCount } = withholdingTotals(runs, period.start, period.end);
  let t1 = 0;
  let t2 = 0;
  let instalment = 0;
  let instalmentIncomeMissing = false;
  if (period.instalmentQuarterKey && payg.instalmentMethod === 'rate') {
    const entered = payg.instalmentIncome[period.instalmentQuarterKey];
    instalmentIncomeMissing = entered === undefined;
    t1 = Math.trunc(entered ?? 0);
    t2 = payg.instalmentRatePct;
    instalment = Math.trunc(round2(t1 * t2 / 100));
  } else if (period.instalmentQuarterKey && payg.instalmentMethod === 'amount') {
    instalment = Math.trunc(payg.instalmentAmount);
  }
  const fingerprint = [w1, w2, instalment].join('|');
  let status: StatementStatus;
  if (record) {
    status = record.fingerprint !== fingerprint ? 'changed' : record.lodgedOn > period.dueDate ? 'lodged_late' : 'lodged';
  } else if (today <= period.end) status = 'in_progress';
  else if (today > period.dueDate) status = 'overdue';
  else if (addDays(today, 7) >= period.dueDate) status = 'due_soon';
  else status = 'upcoming';
  return { period, runCount, w1, w2, t1, t2, instalment, instalmentIncomeMissing, totalPayable: w2 + instalment, status, record, fingerprint };
}

export function activityStatementWorksheet(s: ActivityStatement): Record<string, string | number>[] {
  return [
    { label: 'Period', field: '', amount: s.period.label },
    { label: 'Total salary, wages and other payments', field: 'W1', amount: s.w1 },
    { label: 'Amount withheld from payments shown at W1', field: 'W2', amount: s.w2 },
    { label: 'Total amounts withheld (W2 + W4 + W3)', field: 'W5 / 4', amount: s.w2 },
    { label: 'PAYG instalment income', field: 'T1', amount: s.t1 },
    { label: 'Instalment rate %', field: 'T2', amount: s.t2 },
    { label: 'PAYG income tax instalment', field: '5A', amount: s.instalment },
    { label: 'Payroll amounts payable to the ATO', field: '4 + 5A', amount: s.totalPayable },
  ];
}
