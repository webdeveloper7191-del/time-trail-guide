import { PayrollSettings } from '@/types/payroll';
import { australianAwards } from '@/data/australianAwards';

/**
 * Award-specific annual leave loading.
 *
 * Most modern awards pay 17.5% on annual leave, but they differ on whether a
 * shiftworker (or every employee) instead receives the weekend and shift
 * penalties they would have earned when those are higher. Each rule is
 * editable in Payroll settings; employees without a matching award rule use
 * the business default.
 */

export type LeaveLoadingMethod =
  /** The loading percentage only. */
  | 'loading_only'
  /** The higher of the loading percentage or the penalties the employee would have earned. */
  | 'greater_of_loading_or_penalties'
  /** No loading. */
  | 'none';

/**
 * Penalties an employee gives up while on leave, as the extra percentage on
 * top of the ordinary rate (Saturday paid at 150% is 50). Public holidays are
 * not leave days, so they have no entry.
 */
export interface LeavePenaltyRates { saturdayPct: number; sundayPct: number; afternoonPct: number; nightPct: number }

/** Ordinary hours of leave that would have attracted each penalty. */
export interface ForgoneHours { saturday?: number; sunday?: number; afternoon?: number; night?: number }

export const NO_PENALTIES: LeavePenaltyRates = { saturdayPct: 0, sundayPct: 0, afternoonPct: 0, nightPct: 0 };
export const DEFAULT_ORDINARY_WEEKLY_HOURS = 38;

export const PENALTY_FIELDS: { key: keyof LeavePenaltyRates; hours: keyof ForgoneHours; label: string }[] = [
  { key: 'saturdayPct', hours: 'saturday', label: 'Saturday' },
  { key: 'sundayPct', hours: 'sunday', label: 'Sunday' },
  { key: 'afternoonPct', hours: 'afternoon', label: 'Afternoon shift' },
  { key: 'nightPct', hours: 'night', label: 'Night shift' },
];

/** Penalties held for an award in the app's award library, by award code. */
export function awardLibraryPenalties(awardCode: string): LeavePenaltyRates | undefined {
  const award = australianAwards.find((a) => a.code === awardCode);
  if (!award) return undefined;
  const extra = (pct?: number) => Math.max(0, (pct ?? 100) - 100);
  return { saturdayPct: extra(award.saturdayPenalty), sundayPct: extra(award.sundayPenalty), afternoonPct: extra(award.eveningPenalty), nightPct: extra(award.nightPenalty) };
}

export interface LeaveLoadingRule {
  id: string;
  awardCode: string;
  awardName: string;
  /** Lower-case fragments that identify the award on an employee record. */
  match: string[];
  loadingPct: number;
  /** Employees who are not shiftworkers. */
  method: LeaveLoadingMethod;
  shiftworkerMethod: LeaveLoadingMethod;
  payOnLeaveTaken: boolean;
  /** Fair Work Act s 90(2): untaken leave is paid out at what the employee would have received had they taken it. */
  payOnTermination: boolean;
  /** The award's weekend and shift penalties, compared with the loading under a "higher of" rule. Unset uses the award library's. */
  penalties?: LeavePenaltyRates;
  /** Threshold: most loading (the percentage, not penalties) payable for each week of leave, in dollars. Unset means no cap. */
  weeklyLoadingCap?: number;
  /** Threshold: ordinary hours in a week of leave, used to pro-rate the weekly cap. */
  ordinaryWeeklyHours?: number;
  note?: string;
}

/** A rule's penalties: its own, else the award library's, else none. */
export const rulePenalties = (r: Pick<LeaveLoadingRule, 'penalties' | 'awardCode'>): LeavePenaltyRates =>
  r.penalties ?? awardLibraryPenalties(r.awardCode) ?? NO_PENALTIES;

export const LEAVE_LOADING_METHOD_LABELS: Record<LeaveLoadingMethod, string> = {
  loading_only: 'Loading only',
  greater_of_loading_or_penalties: 'Higher of loading or penalties',
  none: 'No loading',
};

const rule = (
  id: string, awardCode: string, awardName: string, match: string[],
  method: LeaveLoadingMethod, shiftworkerMethod: LeaveLoadingMethod, note?: string,
): LeaveLoadingRule => ({
  id, awardCode, awardName, match, loadingPct: 17.5, method, shiftworkerMethod,
  payOnLeaveTaken: true, payOnTermination: true, note,
});

const GREATER = 'greater_of_loading_or_penalties' as const;

export const DEFAULT_LEAVE_LOADING_RULES: LeaveLoadingRule[] = [
  rule('children-services-2020', 'MA000120', "Children's Services Award 2010", ['children'], 'loading_only', GREATER),
  rule('retail-2020', 'MA000004', 'General Retail Industry Award 2020', ['retail'], GREATER, GREATER,
    'Every employee receives the higher amount, not only shiftworkers.'),
  rule('hospitality-2020', 'MA000009', 'Hospitality Industry (General) Award 2020', ['hospitality'], 'loading_only', 'loading_only'),
  rule('aged-care-2010', 'MA000018', 'Aged Care Award 2010', ['aged care'], 'loading_only', GREATER),
  rule('nurses-2020', 'MA000034', 'Nurses Award 2020', ['nurses'], 'loading_only', GREATER),
  rule('health-professionals-2020', 'MA000027', 'Health Professionals and Support Services Award 2020', ['health professionals'], 'loading_only', GREATER),
  rule('social-2020', 'MA000100', 'Social, Community, Home Care and Disability Services Industry Award 2010', ['social, community', 'schads', 'disability services'], 'loading_only', GREATER),
];

/** Fields of a rule a location can set for itself. */
export type LeaveLoadingOverride = Partial<Pick<LeaveLoadingRule, 'loadingPct' | 'method' | 'shiftworkerMethod' | 'payOnLeaveTaken' | 'payOnTermination' | 'penalties' | 'weeklyLoadingCap' | 'ordinaryWeeklyHours'>>;

/** Key in a location's overrides for employees without an award rule; only the percentage applies. */
export const DEFAULT_RULE_KEY = 'default';

export interface LeaveLoadingLocation { locationId?: string; locationName?: string }

/** A location's own setting for a rule (by award rule id, or DEFAULT_RULE_KEY), looked up by location id then name. */
export function locationLeaveLoadingOverride(
  location: LeaveLoadingLocation | undefined, ruleKey: string, settings: PayrollSettings,
): LeaveLoadingOverride | undefined {
  const all = settings.leaveLoadingByLocation;
  if (!all || !location) return undefined;
  const forLocation = (location.locationId && all[location.locationId]) || (location.locationName && all[location.locationName]) || undefined;
  const found = forLocation?.[ruleKey];
  return found && Object.keys(found).length ? found : undefined;
}

export interface ResolvedLeaveLoading {
  /** The location has its own rate for this rule. */
  locationOverride: boolean;
  source: 'award' | 'default';
  ruleId?: string;
  awardName?: string;
  loadingPct: number;
  method: LeaveLoadingMethod;
  /** The award treats shiftworkers differently, so the operator must say which applies. */
  shiftworkerDiffers: boolean;
  payOnLeaveTaken: boolean;
  payOnTermination: boolean;
  /** Penalties compared with the loading under a "higher of" rule. */
  penalties: LeavePenaltyRates;
  weeklyLoadingCap?: number;
  ordinaryWeeklyHours: number;
}

export function leaveLoadingRules(settings: PayrollSettings): LeaveLoadingRule[] {
  return settings.leaveLoadingRules ?? DEFAULT_LEAVE_LOADING_RULES;
}

export function findLeaveLoadingRule(awardName: string | undefined, settings: PayrollSettings): LeaveLoadingRule | undefined {
  if (!awardName || settings.useAwardLeaveLoading === false) return undefined;
  const name = awardName.toLowerCase();
  return leaveLoadingRules(settings).find((r) => r.awardName.toLowerCase() === name || r.match.some((m) => name.includes(m)));
}

/**
 * The loading rule for an employee: their award's rule when one matches,
 * otherwise the business default. A rate set for the employee's location
 * replaces the business-wide one, field by field.
 */
export function resolveLeaveLoading(
  awardName: string | undefined,
  settings: PayrollSettings,
  opts: { shiftworker?: boolean; location?: LeaveLoadingLocation } = {},
): ResolvedLeaveLoading {
  const base = findLeaveLoadingRule(awardName, settings);
  if (!base) {
    const override = locationLeaveLoadingOverride(opts.location, DEFAULT_RULE_KEY, settings);
    return {
      locationOverride: override?.loadingPct !== undefined,
      source: 'default',
      loadingPct: override?.loadingPct ?? settings.annualLeaveLoadingPct,
      method: 'loading_only',
      shiftworkerDiffers: false,
      payOnLeaveTaken: settings.payLeaveLoadingOnLeaveTaken,
      payOnTermination: settings.payLeaveLoadingOnTermination,
      penalties: NO_PENALTIES,
      ordinaryWeeklyHours: DEFAULT_ORDINARY_WEEKLY_HOURS,
    };
  }
  const override = locationLeaveLoadingOverride(opts.location, base.id, settings);
  const found = { ...base, ...override };
  const method = opts.shiftworker ? found.shiftworkerMethod : found.method;
  return {
    locationOverride: !!override,
    source: 'award',
    ruleId: found.id,
    awardName: found.awardName,
    loadingPct: method === 'none' ? 0 : found.loadingPct,
    method,
    shiftworkerDiffers: found.method !== found.shiftworkerMethod,
    payOnLeaveTaken: found.payOnLeaveTaken && method !== 'none',
    payOnTermination: found.payOnTermination && method !== 'none',
    penalties: rulePenalties(found),
    weeklyLoadingCap: found.weeklyLoadingCap && found.weeklyLoadingCap > 0 ? found.weeklyLoadingCap : undefined,
    ordinaryWeeklyHours: found.ordinaryWeeklyHours && found.ordinaryWeeklyHours > 0 ? found.ordinaryWeeklyHours : DEFAULT_ORDINARY_WEEKLY_HOURS,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Penalties given up on leave: each penalty's hours at the ordinary rate times the award's extra percentage. */
export function forgonePenaltiesFromHours(hours: ForgoneHours | undefined, rate: number, penalties: LeavePenaltyRates): number {
  if (!hours) return 0;
  return round2(PENALTY_FIELDS.reduce((t, f) => t + Math.max(0, hours[f.hours] ?? 0) * rate * penalties[f.key] / 100, 0));
}

/** The most loading payable on these leave hours under the rule's weekly cap; undefined when there is no cap. */
export function loadingCapFor(leaveHours: number, rule: Pick<ResolvedLeaveLoading, 'weeklyLoadingCap' | 'ordinaryWeeklyHours'>): number | undefined {
  if (!rule.weeklyLoadingCap) return undefined;
  return round2(rule.weeklyLoadingCap * Math.max(0, leaveHours) / rule.ordinaryWeeklyHours);
}

/**
 * Loading payable on a leave payment. A cap limits the percentage loading only. Under a "higher of" rule the employee
 * receives the penalties they would have earned instead of the percentage
 * when those are greater — never both.
 */
export function leaveLoadingAmount(
  leavePay: number,
  loadingPct: number,
  method: LeaveLoadingMethod,
  forgonePenalties = 0,
  loadingCap?: number,
): { amount: number; basis: 'loading' | 'penalties' | 'none' } {
  if (method === 'none' || leavePay <= 0) return { amount: 0, basis: 'none' };
  const uncapped = round2(leavePay * loadingPct / 100);
  const loading = loadingCap && loadingCap > 0 ? Math.min(uncapped, round2(loadingCap)) : uncapped;
  if (method === 'greater_of_loading_or_penalties' && round2(forgonePenalties) > loading) {
    return { amount: round2(forgonePenalties), basis: 'penalties' };
  }
  return loading > 0 ? { amount: loading, basis: 'loading' } : { amount: 0, basis: 'none' };
}
