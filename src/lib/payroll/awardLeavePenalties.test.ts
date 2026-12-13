import { describe, expect, it } from 'vitest';
import { defaultPayrollSettings, PayRunLine } from '@/types/payroll';
import { adjustmentComponents } from './payRunEngine';
import { forgonePenaltiesFromHours, leaveLoadingAmount, loadingCapFor, resolveLeaveLoading, DEFAULT_LEAVE_LOADING_RULES } from './leaveLoadingRules';
import { applyAwardLeaveEntry, awardLeaveCatalogue, findAwardLeaveEntry } from './awardLeaveCatalogue';

const settings = { ...defaultPayrollSettings };
const retail = 'General Retail Industry Award 2020';
const line = { id: 'l1', staffId: 's1', baseRate: 30, awardName: retail } as PayRunLine;

describe('award penalties in leave loading', () => {
  it('prices forgone penalties from the award rule (retail: Saturday +25%, Sunday +100%)', () => {
    const rule = resolveLeaveLoading(retail, settings);
    expect(rule.penalties).toMatchObject({ saturdayPct: 25, sundayPct: 100 });
    // 4 Saturday hours and 4 Sunday hours at $30: 4×30×0.25 + 4×30×1.0
    expect(forgonePenaltiesFromHours({ saturday: 4, sunday: 4 }, 30, rule.penalties)).toBe(150);
  });

  it('pays penalties over the loading when they are higher, and the loading when they are not', () => {
    const base = { id: 'a', lineId: 'l1', staffId: 's1', kind: 'leave' as const, label: 'Annual leave paid', leaveTypeCode: 'AL', hours: 20, rate: 30 };
    const loading = (forgonePenalties?: number) => adjustmentComponents({ ...base, forgonePenalties }, line, settings).filter((c) => c.stpCode === 'LeaveLoading');
    // $600 leave: 17.5% is $105. Penalties of $180 win; penalties of $60 lose.
    expect(loading(180)[0]).toMatchObject({ amount: 180, label: 'Annual leave penalties in place of 17.5% loading' });
    expect(loading(60)[0].amount).toBe(105);
    expect(loading()[0].amount).toBe(105);
  });

  it('pays penalties over the loading on unused leave at termination', () => {
    const term = { id: 't', lineId: 'l1', staffId: 's1', kind: 'termination' as const, label: 'Termination pay', rate: 30, unusedAnnualLeaveHours: 20, unusedLeaveLoadingPct: 17.5 };
    const unused = (extra: object) => adjustmentComponents({ ...term, ...extra }, line, settings).find((c) => c.stpCode === 'UnusedLeave-A')!.amount;
    expect(unused({})).toBe(705);
    expect(unused({ unusedLeaveLoadingMethod: 'greater_of_loading_or_penalties', unusedLeaveForgonePenalties: 180 })).toBe(780);
    expect(unused({ unusedLeaveLoadingMethod: 'loading_only', unusedLeaveForgonePenalties: 180 })).toBe(705);
  });

  it('caps the percentage loading per week of leave but never the penalties', () => {
    const capped = { ...settings, leaveLoadingRules: DEFAULT_LEAVE_LOADING_RULES.map((r) => (r.id === 'retail-2020' ? { ...r, weeklyLoadingCap: 100 } : r)) };
    const rule = resolveLeaveLoading(retail, capped);
    expect(loadingCapFor(19, rule)).toBe(50);
    expect(loadingCapFor(19, resolveLeaveLoading(retail, settings))).toBeUndefined();
    expect(leaveLoadingAmount(600, 17.5, 'greater_of_loading_or_penalties', 0, 50)).toEqual({ amount: 50, basis: 'loading' });
    expect(leaveLoadingAmount(600, 17.5, 'greater_of_loading_or_penalties', 180, 50)).toEqual({ amount: 180, basis: 'penalties' });
  });

  it('lets a location set its own penalties for an award', () => {
    const local = { ...settings, leaveLoadingByLocation: { loc1: { 'retail-2020': { penalties: { saturdayPct: 25, sundayPct: 50, afternoonPct: 0, nightPct: 0 } } } } };
    expect(resolveLeaveLoading(retail, local, { location: { locationId: 'loc1' } }).penalties.sundayPct).toBe(50);
    expect(resolveLeaveLoading(retail, local, { location: { locationId: 'loc2' } }).penalties.sundayPct).toBe(100);
  });
});

describe('award lookup', () => {
  it('finds an award by name and fills loading, penalties and thresholds', () => {
    const entry = findAwardLeaveEntry('nurses award 2020')!;
    expect(entry).toMatchObject({ awardCode: 'MA000034', loadingPct: 17.5, method: 'loading_only', shiftworkerMethod: 'greater_of_loading_or_penalties', ordinaryWeeklyHours: 38 });
    expect(entry.penalties).toEqual({ saturdayPct: 50, sundayPct: 75, afternoonPct: 12.5, nightPct: 25 });
    expect(awardLeaveCatalogue().length).toBeGreaterThanOrEqual(7);
  });

  it('replaces the existing rule in place and adds a rule for an award with none', () => {
    const entry = findAwardLeaveEntry('Nurses Award 2020')!;
    const edited = DEFAULT_LEAVE_LOADING_RULES.map((r) => (r.id === 'nurses-2020' ? { ...r, loadingPct: 25 } : r));
    const replaced = applyAwardLeaveEntry(edited, entry);
    expect(replaced).toHaveLength(edited.length);
    expect(replaced.find((r) => r.id === 'nurses-2020')).toMatchObject({ loadingPct: 17.5, penalties: entry.penalties });
    const added = applyAwardLeaveEntry(DEFAULT_LEAVE_LOADING_RULES.filter((r) => r.id !== 'nurses-2020'), entry);
    expect(added).toHaveLength(DEFAULT_LEAVE_LOADING_RULES.length);
    expect(resolveLeaveLoading('Nurses Award 2020', { ...settings, leaveLoadingRules: added }, { shiftworker: true })).toMatchObject({ source: 'award', method: 'greater_of_loading_or_penalties' });
  });
});
