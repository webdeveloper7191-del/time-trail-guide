import { mockLocations } from '@/data/mockLocationData';
import { PayRun } from '@/types/payroll';
import { addDays } from './paydaySuper';
import { nextBusinessDay } from './activityStatement';
import { AuState, AU_STATES, LodgementRecord, PayrollTaxSettings } from './taxObligationsStore';

/**
 * State and territory payroll tax estimates from approved pay runs.
 *
 * Covers the general rate, the tax-free threshold, the published deduction
 * tapers and apportionment of the deduction by each state's share of
 * Australian wages. Not calculated: surcharges and levies on large payrolls,
 * regional rates, exemptions and rebates (for example apprentices), and
 * grouping beyond the "other Australian wages" figure the business enters.
 * Returns are lodged in each revenue office's own portal.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number) => String(n).padStart(2, '0');

export interface PayrollTaxSchedule {
  state: AuState;
  revenueOffice: string;
  /** Annual tax-free threshold / maximum deduction. */
  threshold: number;
  /** General rate, percent. */
  rate: number;
  /** Deduction reduces from this level of Australian wages … */
  taperStart?: number;
  /** … to nil at this level. */
  nilAt?: number;
  /** A higher rate on all taxable wages once Australian wages pass a level. */
  higherRate?: { above: number; rate: number };
  /** Marginal band: wages between the threshold and `upTo` are taxed at `rate`; the general rate applies above. */
  lowerBand?: { upTo: number; rate: number };
  /** Day in July the annual reconciliation is due. */
  annualDueDay: number;
  notCalculated?: string;
}

interface ScheduleSet { effectiveFrom: string; label: string; states: Record<AuState, PayrollTaxSchedule> }

const FY_2026_27: ScheduleSet = {
  effectiveFrom: '2026-07-01',
  label: '2026–27',
  states: {
    NSW: { state: 'NSW', revenueOffice: 'Revenue NSW', threshold: 1_200_000, rate: 5.45, annualDueDay: 28 },
    VIC: { state: 'VIC', revenueOffice: 'State Revenue Office Victoria', threshold: 1_000_000, rate: 4.85, taperStart: 3_000_000, nilAt: 5_000_000, annualDueDay: 21,
      notCalculated: 'Regional rate (1.2125%) and the mental health and COVID debt surcharges above $10 million.' },
    QLD: { state: 'QLD', revenueOffice: 'Queensland Revenue Office', threshold: 1_300_000, rate: 4.75, taperStart: 1_300_000, nilAt: 10_400_000, higherRate: { above: 6_500_000, rate: 4.95 }, annualDueDay: 21,
      notCalculated: 'Regional discount and the mental health levy above $10 million.' },
    SA: { state: 'SA', revenueOffice: 'RevenueSA', threshold: 1_500_000, rate: 4.95, taperStart: 1_500_000, nilAt: 1_700_000, annualDueDay: 28 },
    WA: { state: 'WA', revenueOffice: 'RevenueWA', threshold: 1_000_000, rate: 5.5, taperStart: 1_000_000, nilAt: 7_500_000, annualDueDay: 21 },
    TAS: { state: 'TAS', revenueOffice: 'State Revenue Office of Tasmania', threshold: 1_250_000, rate: 6.1, lowerBand: { upTo: 2_000_000, rate: 4 }, annualDueDay: 21 },
    NT: { state: 'NT', revenueOffice: 'Territory Revenue Office', threshold: 2_500_000, rate: 5.5, taperStart: 2_500_000, nilAt: 7_500_000, annualDueDay: 21,
      notCalculated: 'The 6.5% rate for Australian wages of $100 million or more.' },
    ACT: { state: 'ACT', revenueOffice: 'ACT Revenue Office', threshold: 1_750_000, rate: 6.75, annualDueDay: 28,
      notCalculated: 'Higher rate bands for Australian wages above $20 million.' },
  },
};

const FY_2025_26: ScheduleSet = {
  effectiveFrom: '2025-07-01',
  label: '2025–26',
  states: {
    ...FY_2026_27.states,
    ACT: { state: 'ACT', revenueOffice: 'ACT Revenue Office', threshold: 2_000_000, rate: 6.85, annualDueDay: 28,
      notCalculated: 'Surcharges for Australian wages above $50 million.' },
    NT: { ...FY_2026_27.states.NT, notCalculated: undefined },
  },
};

export const PAYROLL_TAX_SCHEDULES = [FY_2025_26, FY_2026_27];

export function payrollTaxScheduleSet(fyStart: string): ScheduleSet {
  const applicable = PAYROLL_TAX_SCHEDULES.filter((s) => s.effectiveFrom <= fyStart);
  return applicable[applicable.length - 1] ?? PAYROLL_TAX_SCHEDULES[0];
}

/** Published schedule with the business's own rate / threshold overrides applied. */
export function payrollTaxSchedule(state: AuState, fyStart: string, settings: PayrollTaxSettings): PayrollTaxSchedule {
  const base = payrollTaxScheduleSet(fyStart).states[state];
  const threshold = settings.thresholdOverride[state] ?? base.threshold;
  return {
    ...base,
    rate: settings.rateOverride[state] ?? base.rate,
    threshold,
    // A taper that starts at the threshold moves with an overridden threshold.
    taperStart: base.taperStart === base.threshold ? threshold : base.taperStart,
  };
}

/** Deduction for a full year at a level of Australian wages, before apportionment. */
export function annualDeduction(s: PayrollTaxSchedule, australianWages: number): number {
  if (s.nilAt === undefined || s.taperStart === undefined || australianWages <= s.taperStart) return s.threshold;
  if (australianWages >= s.nilAt) return 0;
  return round2(s.threshold * (s.nilAt - australianWages) / (s.nilAt - s.taperStart));
}

export interface AnnualLiability { deduction: number; rate: number; tax: number }

/**
 * Annual liability in one state. The deduction is shared between states in
 * proportion to that state's share of Australian wages.
 */
export function annualPayrollTax(s: PayrollTaxSchedule, stateWages: number, australianWages: number): AnnualLiability {
  const total = Math.max(australianWages, stateWages);
  if (stateWages <= 0 || total <= 0) return { deduction: 0, rate: s.rate, tax: 0 };
  const share = stateWages / total;
  const deduction = round2(annualDeduction(s, total) * share);
  if (s.lowerBand) {
    const lower = Math.max(0, Math.min(total, s.lowerBand.upTo) - s.threshold) * s.lowerBand.rate / 100;
    const upper = Math.max(0, total - s.lowerBand.upTo) * s.rate / 100;
    return { deduction, rate: total > s.lowerBand.upTo ? s.rate : s.lowerBand.rate, tax: round2((lower + upper) * share) };
  }
  const rate = s.higherRate && total > s.higherRate.above ? s.higherRate.rate : s.rate;
  return { deduction, rate, tax: round2(Math.max(0, stateWages - deduction) * rate / 100) };
}

const isFinal = (r: PayRun) => r.status === 'approved' || r.status === 'posted';

const STATE_NAMES: Record<string, AuState> = {
  'new south wales': 'NSW', victoria: 'VIC', queensland: 'QLD', 'south australia': 'SA', 'western australia': 'WA',
  tasmania: 'TAS', 'northern territory': 'NT', 'australian capital territory': 'ACT',
};

/** The state on a location's own record (its address), when the location is known and its state is Australian. */
export function locationRecordState(location: { locationId?: string; locationName?: string }): AuState | undefined {
  const record = mockLocations.find((l) => l.id === location.locationId || (!!location.locationName && l.name === location.locationName));
  const raw = record?.address.state?.trim();
  if (!raw) return undefined;
  return AU_STATES.find((s) => s === raw.toUpperCase()) ?? STATE_NAMES[raw.toLowerCase()];
}

/** A pay line's state: the state chosen for its location here, else the location's own address, else the business's home state. */
export function stateOfLine(line: { locationId?: string; locationName?: string }, settings: PayrollTaxSettings): AuState {
  return (line.locationId && settings.locationStates[line.locationId])
    || (line.locationName && settings.locationStates[line.locationName])
    || locationRecordState(line)
    || settings.defaultState;
}

/** Locations seen on pay lines, for mapping each to a state. */
export function payrollLocations(runs: PayRun[]): { key: string; name: string }[] {
  const seen = new Map<string, string>();
  runs.forEach((r) => r.lines.forEach((l) => {
    const key = l.locationId ?? l.locationName;
    if (key && !seen.has(key)) seen.set(key, l.locationName ?? key);
  }));
  return Array.from(seen, ([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Taxable wages by state for payments in a date range: gross earnings
 * (wages, allowances, leave, termination payments) plus employer super.
 * Gross already includes any salary-sacrificed amount, so only the super
 * guarantee is added. Signed reversal runs net off the run they reverse.
 */
export function taxableWagesByState(runs: PayRun[], start: string, end: string, settings: PayrollTaxSettings): Record<AuState, number> {
  const totals = Object.fromEntries(AU_STATES.map((s) => [s, 0])) as Record<AuState, number>;
  runs.filter((r) => isFinal(r) && r.paymentDate >= start && r.paymentDate <= end).forEach((r) =>
    r.lines.filter((l) => !l.excluded).forEach((l) => {
      totals[stateOfLine(l, settings)] += l.grossPay + l.superGuarantee;
    }));
  AU_STATES.forEach((s) => { totals[s] = round2(totals[s]); });
  return totals;
}

export type ReturnStatus = 'in_progress' | 'upcoming' | 'due_soon' | 'overdue' | 'lodged' | 'lodged_late' | 'changed' | 'nil';

export interface PayrollTaxReturn {
  key: string;
  state: AuState;
  kind: 'monthly' | 'annual';
  label: string;
  start: string;
  end: string;
  dueDate: string;
  wages: number;
  deduction: number;
  rate: number;
  tax: number;
  /** Annual only: tax already calculated on the year's monthly returns. */
  periodicTax?: number;
  /** Annual only: reconciliation balance (positive = payable, negative = refund). */
  balance?: number;
  status: ReturnStatus;
  record?: LodgementRecord;
  fingerprint: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function statusFor(record: LodgementRecord | undefined, fingerprint: string, end: string, due: string, today: string, hasWages: boolean): ReturnStatus {
  if (record) return record.fingerprint !== fingerprint ? 'changed' : record.lodgedOn > due ? 'lodged_late' : 'lodged';
  if (today <= end) return 'in_progress';
  if (!hasWages) return 'nil';
  if (today > due) return 'overdue';
  return addDays(today, 7) >= due ? 'due_soon' : 'upcoming';
}

/**
 * The returns for one state in a financial year: July–May monthly returns
 * (due on the 7th of the following month) and the annual reconciliation,
 * which takes the place of the June return.
 */
export function buildPayrollTaxReturns(
  runs: PayRun[],
  state: AuState,
  fyStart: string,
  settings: PayrollTaxSettings,
  records: Record<string, LodgementRecord>,
  today: string,
): PayrollTaxReturn[] {
  const schedule = payrollTaxSchedule(state, fyStart, settings);
  const y = Number(fyStart.slice(0, 4));
  const monthlyDeduction = settings.monthlyDeduction[state] ?? round2(schedule.threshold / 12);
  const monthlyRate = schedule.lowerBand?.rate ?? schedule.rate;
  const out: PayrollTaxReturn[] = [];
  let periodicTax = 0;

  for (let i = 0; i < 11; i += 1) {
    const m = ((6 + i) % 12) + 1;
    const year = m >= 7 ? y : y + 1;
    const start = `${year}-${pad(m)}-01`;
    const end = `${year}-${pad(m)}-${pad(new Date(Date.UTC(year, m, 0)).getUTCDate())}`;
    const dueMonth = m === 12 ? 1 : m + 1;
    const dueDate = nextBusinessDay(`${m === 12 ? year + 1 : year}-${pad(dueMonth)}-07`);
    const wages = taxableWagesByState(runs, start, end, settings)[state];
    const tax = round2(Math.max(0, wages - monthlyDeduction) * monthlyRate / 100);
    periodicTax = round2(periodicTax + tax);
    const key = `${state}:${year}-${pad(m)}`;
    const fingerprint = [wages, tax].join('|');
    out.push({
      key, state, kind: 'monthly', label: `${MONTHS[m - 1]} ${year}`, start, end, dueDate,
      wages, deduction: monthlyDeduction, rate: monthlyRate, tax,
      status: statusFor(records[key], fingerprint, end, dueDate, today, wages !== 0), record: records[key], fingerprint,
    });
  }

  const fyEnd = `${y + 1}-06-30`;
  const byState = taxableWagesByState(runs, fyStart, fyEnd, settings);
  const australian = round2(AU_STATES.reduce((s, st) => s + byState[st], 0) + (settings.otherAustralianWages[fyStart] ?? 0));
  const annual = annualPayrollTax(schedule, byState[state], australian);
  const key = `${state}:${y}-annual`;
  const fingerprint = [byState[state], annual.tax, periodicTax].join('|');
  const dueDate = nextBusinessDay(`${y + 1}-07-${pad(schedule.annualDueDay)}`);
  out.push({
    key, state, kind: 'annual', label: `Annual reconciliation ${y}–${String(y + 1).slice(2)}`, start: fyStart, end: fyEnd, dueDate,
    wages: byState[state], deduction: annual.deduction, rate: annual.rate, tax: annual.tax,
    periodicTax, balance: round2(annual.tax - periodicTax),
    status: statusFor(records[key], fingerprint, fyEnd, dueDate, today, byState[state] !== 0), record: records[key], fingerprint,
  });
  return out;
}
