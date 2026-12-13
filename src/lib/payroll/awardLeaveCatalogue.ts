import { australianAwards } from '@/data/australianAwards';
import {
  DEFAULT_LEAVE_LOADING_RULES, DEFAULT_ORDINARY_WEEKLY_HOURS, LeaveLoadingMethod, LeaveLoadingRule, LeavePenaltyRates, NO_PENALTIES, awardLibraryPenalties,
} from './leaveLoadingRules';

/**
 * Award lookup for leave loading: every award in the app's award library with
 * its loading percentage, day-worker and shiftworker rules, weekend and shift
 * penalties and thresholds. Choosing one fills a leave-loading rule; the
 * operator can still edit every figure afterwards.
 */
export interface AwardLeaveEntry {
  awardCode: string;
  awardName: string;
  industry: string;
  /** Rates edition held in the award library. */
  version: string;
  loadingPct: number;
  method: LeaveLoadingMethod;
  shiftworkerMethod: LeaveLoadingMethod;
  payOnLeaveTaken: boolean;
  payOnTermination: boolean;
  penalties: LeavePenaltyRates;
  weeklyLoadingCap?: number;
  ordinaryWeeklyHours: number;
  note?: string;
}

export function awardLeaveCatalogue(): AwardLeaveEntry[] {
  return australianAwards.map((a) => {
    const base = DEFAULT_LEAVE_LOADING_RULES.find((r) => r.awardCode === a.code);
    return {
      awardCode: a.code,
      awardName: a.name,
      industry: a.industry,
      version: a.version,
      loadingPct: base?.loadingPct ?? 17.5,
      method: base?.method ?? 'loading_only',
      shiftworkerMethod: base?.shiftworkerMethod ?? 'greater_of_loading_or_penalties',
      payOnLeaveTaken: base?.payOnLeaveTaken ?? true,
      payOnTermination: base?.payOnTermination ?? true,
      penalties: awardLibraryPenalties(a.code) ?? NO_PENALTIES,
      ordinaryWeeklyHours: DEFAULT_ORDINARY_WEEKLY_HOURS,
      note: base?.note,
    };
  }).sort((x, y) => x.awardName.localeCompare(y.awardName));
}

export const findAwardLeaveEntry = (query: string): AwardLeaveEntry | undefined => {
  const q = query.trim().toLowerCase();
  return q ? awardLeaveCatalogue().find((e) => e.awardName.toLowerCase() === q || e.awardCode.toLowerCase() === q) : undefined;
};

/**
 * Fills the leave-loading rule for an award from the lookup: the existing rule
 * for that award is replaced in place (keeping its id, so location rates still
 * point at it); otherwise a new rule is added.
 */
export function applyAwardLeaveEntry(rules: LeaveLoadingRule[], entry: AwardLeaveEntry): LeaveLoadingRule[] {
  const name = entry.awardName.toLowerCase();
  const existing = rules.find((r) => r.awardCode === entry.awardCode || r.awardName.toLowerCase() === name);
  const filled: LeaveLoadingRule = {
    id: existing?.id ?? `lookup-${entry.awardCode.toLowerCase()}`,
    awardCode: entry.awardCode,
    awardName: entry.awardName,
    match: [...new Set([...(existing?.match ?? []), name])],
    loadingPct: entry.loadingPct,
    method: entry.method,
    shiftworkerMethod: entry.shiftworkerMethod,
    payOnLeaveTaken: entry.payOnLeaveTaken,
    payOnTermination: entry.payOnTermination,
    penalties: { ...entry.penalties },
    weeklyLoadingCap: entry.weeklyLoadingCap,
    ordinaryWeeklyHours: entry.ordinaryWeeklyHours,
    note: entry.note,
  };
  return existing ? rules.map((r) => (r === existing ? filled : r)) : [...rules, filled];
}
