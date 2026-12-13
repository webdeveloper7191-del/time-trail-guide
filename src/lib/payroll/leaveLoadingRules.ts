import { PayrollSettings } from '@/types/payroll';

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
  note?: string;
}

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
export type LeaveLoadingOverride = Partial<Pick<LeaveLoadingRule, 'loadingPct' | 'method' | 'shiftworkerMethod' | 'payOnLeaveTaken' | 'payOnTermination'>>;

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
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Loading payable on a leave payment. Under a "higher of" rule the employee
 * receives the penalties they would have earned instead of the percentage
 * when those are greater — never both.
 */
export function leaveLoadingAmount(
  leavePay: number,
  loadingPct: number,
  method: LeaveLoadingMethod,
  forgonePenalties = 0,
): { amount: number; basis: 'loading' | 'penalties' | 'none' } {
  if (method === 'none' || leavePay <= 0) return { amount: 0, basis: 'none' };
  const loading = round2(leavePay * loadingPct / 100);
  if (method === 'greater_of_loading_or_penalties' && round2(forgonePenalties) > loading) {
    return { amount: round2(forgonePenalties), basis: 'penalties' };
  }
  return loading > 0 ? { amount: loading, basis: 'loading' } : { amount: 0, basis: 'none' };
}
