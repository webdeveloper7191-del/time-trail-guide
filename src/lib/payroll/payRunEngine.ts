import { Timesheet, ClockEntry } from '@/types/timesheet';
import { leaveLoadingAmount, loadingCapFor, resolveLeaveLoading } from './leaveLoadingRules';
import { calculateAllowanceTotal } from '@/types/allowances';
import { StaffMember } from '@/types/staff';
import { getDayType } from '@/lib/awardInterpreter';
import {
  PayComponent,
  PayRun,
  PayRunAdjustment,
  PayRunLine,
  PayRunTotals,
  PayCycle,
  PayrollSettings,
  StandingDeduction,
} from '@/types/payroll';
import { payrollStore } from './payrollStore';
import { AtoTaxScale, calculateWithholding } from './atoTaxScales';
import { financialYearOf, statutoryRatesFor } from './statutoryRates';
import {
  EmployeePayProfile,
  getPayrollStaffDirectory,
  resolveEmployeePayProfile,
  rosteredHoursByStaff,
} from './payrollEmployeeBridge';

/**
 * Pay run engine.
 *
 * Prices approved timesheets against real employee data:
 *   • base rate resolved from the staff member's pay conditions / award floor
 *   • casual loading for casual employment types
 *   • Saturday / Sunday / public holiday penalties from the award
 *   • overtime at the award's first-2-hours / thereafter steps (or a flat multiplier)
 *   • allowances applied on the timesheet plus the staff member's standing allowances
 *   • PAYG withholding, super guarantee and net pay from the payroll settings
 *
 * Rostered hours from the schedule are attached for pay-vs-roster variance checks.
 * All maths is pure and deterministic so a run can be regenerated at any time.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface BuildPayRunInput {
  name: string;
  cycle: PayCycle;
  periodStart: string; // yyyy-MM-dd
  periodEnd: string;   // yyyy-MM-dd
  paymentDate: string; // yyyy-MM-dd
  timesheets: Timesheet[];
  settings: PayrollSettings;
  /** Only include approved timesheets (default true) */
  approvedOnly?: boolean;
  locationIds?: string[];
  /** Workforce directory override (defaults to the live staff list). */
  staff?: StaffMember[];
  calendarId?: string;
}

/** Annualisation factors used to gross up a period for the tax scale. */
const PERIODS_PER_YEAR: Record<PayCycle, number> = {
  weekly: 52,
  fortnightly: 26,
  monthly: 12,
};

/**
 * Simplified resident PAYG withholding using the ATO annual thresholds.
 * Kept as a fallback when ATO coefficient scales are switched off.
 */
export function calculatePaygTax(taxableGross: number, cycle: PayCycle, scale: PayrollSettings['taxScale']): number {
  if (scale === 'none' || taxableGross <= 0) return 0;
  if (scale === 'no_tfn') return round2(taxableGross * 0.47);

  const periods = PERIODS_PER_YEAR[cycle];
  const annual = taxableGross * periods;

  let tax = 0;
  if (annual <= 18200) tax = 0;
  else if (annual <= 45000) tax = (annual - 18200) * 0.16;
  else if (annual <= 135000) tax = 4288 + (annual - 45000) * 0.3;
  else if (annual <= 190000) tax = 31288 + (annual - 135000) * 0.37;
  else tax = 51638 + (annual - 190000) * 0.45;

  // Medicare levy (2%) above the low-income threshold
  if (annual > 27222) tax += annual * 0.02;

  return round2(tax / periods);
}

/**
 * Resolve the ATO scale for an employee: their tax declaration when recorded,
 * otherwise the payroll default, downgraded to scale 4 when no TFN is held.
 */
export function resolveTaxScale(
  staffId: string | undefined,
  staffRecordId: string | undefined,
  hasTfn: boolean | undefined,
  settings: PayrollSettings,
): { scale: AtoTaxScale; hasStsl: boolean } {
  const profile = staffId ? payrollStore.getTaxProfile(staffId, staffRecordId) : undefined;
  let scale = (profile?.scale as AtoTaxScale) ?? (settings.defaultAtoScale as AtoTaxScale) ?? 'scale2';
  if (hasTfn === false) scale = 'scale4';
  return { scale, hasStsl: Boolean(profile?.hasStsl) };
}

/** PAYG withholding for a line: ATO coefficient scales incl. STSL, or the legacy model. */
export function withholdingFor(
  args: { staffId?: string; staffRecordId?: string; hasTfn?: boolean; taxableGross: number; cycle: PayCycle; paymentDate?: string },
  settings: PayrollSettings,
): { total: number; tax: number; stsl: number; scaleUsed: string } {
  const { taxableGross, cycle } = args;
  if (settings.taxScale === 'none' || taxableGross <= 0) {
    return { total: 0, tax: 0, stsl: 0, scaleUsed: 'none' };
  }
  if (!settings.useAtoTaxScales) {
    const legacy: PayrollSettings['taxScale'] = args.hasTfn === false ? 'no_tfn' : settings.taxScale;
    return { total: calculatePaygTax(taxableGross, cycle, legacy), tax: calculatePaygTax(taxableGross, cycle, legacy), stsl: 0, scaleUsed: legacy };
  }
  const { scale, hasStsl } = resolveTaxScale(args.staffId, args.staffRecordId, args.hasTfn, settings);
  const result = calculateWithholding({ taxableGross, cycle, scale, hasStsl, paymentDate: args.paymentDate });
  return { ...result, scaleUsed: scale };
}

/** Payday context for statutory calculations on a line. */
export interface PayContext {
  /** Payday (yyyy-MM-dd) — selects the tax schedule and super regime in force. */
  paymentDate?: string;
  /** Qualifying earnings already paid to the employee this financial year (after the cap). */
  ytdQualifyingEarnings?: number;
}

/**
 * Qualifying earnings already paid to an employee in the financial year of a
 * payday, from approved / posted runs paid on or before it. Reversed runs and
 * their reversals cancel out and are ignored.
 */
export function ytdQualifyingEarningsBefore(
  staffId: string,
  paymentDate: string,
  excludeRunId?: string,
  runs: PayRun[] = payrollStore.getRuns(),
): number {
  const fy = financialYearOf(paymentDate);
  return round2(
    runs
      .filter((r) => r.id !== excludeRunId)
      .filter((r) => (r.status === 'approved' || r.status === 'posted') && !r.reversedAt && !r.reversalOfRunId)
      .filter((r) => r.paymentDate >= fy.start && r.paymentDate <= paymentDate)
      .flatMap((r) => r.lines)
      .filter((l) => !l.excluded && l.staffId === staffId)
      .reduce((sum, l) => sum + (l.superableGross ?? 0), 0),
  );
}

/**
 * Super guarantee with the maximum contribution base applied.
 *
 * Paydays from 1 July 2026 (Payday Super): SG is the statutory rate on
 * qualifying earnings, with the ANNUAL maximum contribution base applied
 * against the employee's year-to-date qualifying earnings.
 * Earlier paydays: the quarterly base, pro-rated to the pay period.
 */
export function superGuaranteeFor(
  superableGross: number,
  cycle: PayCycle,
  settings: PayrollSettings,
  ctx: PayContext = {},
): { superGuarantee: number; cappedAmount: number; superableAfterCap: number } {
  const rates = statutoryRatesFor(ctx.paymentDate);
  let base = superableGross;
  let cappedAmount = 0;

  if (rates.paydaySuper) {
    if (base <= 0) return { superGuarantee: 0, cappedAmount: 0, superableAfterCap: 0 };
    const annualCap = settings.superMaxContributionBaseAnnual || rates.maxContributionBaseAnnual || 0;
    if (settings.applySuperMaxContributionBase && annualCap > 0) {
      const remaining = Math.max(0, round2(annualCap - (ctx.ytdQualifyingEarnings ?? 0)));
      if (base > remaining) {
        cappedAmount = round2(base - remaining);
        base = remaining;
      }
    }
    // The super rate can be set above the statutory minimum (award / agreement) but never below it.
    const rate = Math.max(settings.superRate, rates.superGuaranteeRate);
    return { superGuarantee: round2(base * (rate / 100)), cappedAmount, superableAfterCap: round2(base) };
  }

  const monthlyEquivalent = superableGross * (PERIODS_PER_YEAR[cycle] / 12);
  if (monthlyEquivalent < settings.superMonthlyThreshold) {
    return { superGuarantee: 0, cappedAmount: 0, superableAfterCap: 0 };
  }
  if (settings.applySuperMaxContributionBase && settings.superMaxContributionBaseQuarterly > 0) {
    // Quarterly cap → per-period cap (4 quarters per year).
    const perPeriodCap = round2((settings.superMaxContributionBaseQuarterly * 4) / PERIODS_PER_YEAR[cycle]);
    if (base > perPeriodCap) {
      cappedAmount = round2(base - perPeriodCap);
      base = perPeriodCap;
    }
  }
  return {
    superGuarantee: round2(base * (settings.superRate / 100)),
    cappedAmount,
    superableAfterCap: round2(base),
  };
}

function inPeriod(dateStr: string, start: string, end: string) {
  return dateStr >= start && dateStr <= end;
}

interface Bucket {
  hours: number;
  multiplier: number;
  label: string;
}

/** Split a day's paid hours into ordinary/penalty buckets and overtime steps. */
function bucketEntry(
  entry: ClockEntry,
  profile: EmployeePayProfile,
  settings: PayrollSettings,
): { ordinary: Bucket[]; overtime: Bucket[] } {
  const paidHours = Math.max(entry.netHours ?? 0, 0);
  const overtimeHours = Math.min(Math.max(entry.overtime ?? 0, 0), paidHours);
  const ordinaryHours = round2(paidHours - overtimeHours);

  const award = profile.award;
  const dayType = getDayType(entry.date);

  let multiplier = 1;
  let label = 'Ordinary hours';
  if (settings.useAwardPenalties && award) {
    if (dayType === 'saturday' && award.saturdayRate) {
      multiplier = award.saturdayRate / 100;
      label = 'Saturday penalty';
    } else if (dayType === 'sunday' && award.sundayRate) {
      multiplier = award.sundayRate / 100;
      label = 'Sunday penalty';
    } else if (dayType === 'public_holiday' && award.publicHolidayRate) {
      multiplier = award.publicHolidayRate / 100;
      label = 'Public holiday penalty';
    } else if (award.penaltyRates) {
      const startHour = Number((entry.clockIn ?? '00:00').split(':')[0]);
      const endHour = Number((entry.clockOut ?? '00:00').split(':')[0]);
      if (award.penaltyRates.night && (startHour >= 22 || endHour >= 22 || endHour < 6)) {
        multiplier = award.penaltyRates.night / 100;
        label = 'Night penalty';
      } else if (award.penaltyRates.earlyMorning && startHour < 6) {
        multiplier = award.penaltyRates.earlyMorning / 100;
        label = 'Early morning penalty';
      } else if (award.penaltyRates.evening && endHour >= 18) {
        multiplier = award.penaltyRates.evening / 100;
        label = 'Evening penalty';
      }
    }
  }

  const ordinary: Bucket[] = ordinaryHours > 0 ? [{ hours: ordinaryHours, multiplier, label }] : [];

  const overtime: Bucket[] = [];
  if (overtimeHours > 0) {
    if (settings.useAwardOvertimeRates && award?.overtimeRates) {
      const first = Math.min(overtimeHours, 2);
      const rest = round2(overtimeHours - first);
      if (first > 0) overtime.push({ hours: round2(first), multiplier: award.overtimeRates.first2Hours / 100, label: `Overtime first 2 hrs (${award.overtimeRates.first2Hours}%)` });
      if (rest > 0) overtime.push({ hours: rest, multiplier: award.overtimeRates.after2Hours / 100, label: `Overtime thereafter (${award.overtimeRates.after2Hours}%)` });
    } else {
      overtime.push({ hours: round2(overtimeHours), multiplier: settings.overtimeMultiplier, label: `Overtime x${settings.overtimeMultiplier}` });
    }
  }

  return { ordinary, overtime };
}

function mergeBuckets(buckets: Bucket[]): Bucket[] {
  const map = new Map<string, Bucket>();
  buckets.forEach((b) => {
    const key = `${b.label}|${b.multiplier}`;
    const existing = map.get(key);
    if (existing) existing.hours = round2(existing.hours + b.hours);
    else map.set(key, { ...b });
  });
  return Array.from(map.values());
}


// ---------------------------------------------------------------------------
// Deductions, salary sacrifice, leave payments and termination pay
// ---------------------------------------------------------------------------

const pct = (amount: number, rate: number) => round2(amount * (rate / 100));

/** Build the pay components for a one-off adjustment on a line. */
export function adjustmentComponents(
  adj: PayRunAdjustment,
  line: PayRunLine,
  settings: PayrollSettings,
): PayComponent[] {
  const out: PayComponent[] = [];
  const rate = adj.rate ?? line.baseRate;

  if (adj.kind === 'leave') {
    const hours = adj.hours ?? 0;
    const amount = round2(hours * rate);
    out.push({
      id: `${adj.id}-leave`,
      kind: 'leave',
      label: adj.label || 'Paid leave',
      units: hours,
      rate,
      amount,
      superable: true,
      taxable: true,
      source: 'adjustment',
      stpCode: adj.leaveTypeCode ? `PaidLeave-${adj.leaveTypeCode}` : 'PaidLeave',
    });
    const isAnnual = !adj.leaveTypeCode || adj.leaveTypeCode === 'AL';
    const resolved = resolveLeaveLoading(line.awardName, settings, { shiftworker: adj.shiftworker, location: line });
    const loadingPct = adj.loadingPct ?? (isAnnual && resolved.payOnLeaveTaken ? resolved.loadingPct : 0);
    const method = adj.loadingMethod ?? (loadingPct > 0 ? resolved.method : 'none');
    const loading = isAnnual
      ? leaveLoadingAmount(amount, loadingPct, loadingPct > 0 || (adj.forgonePenalties ?? 0) > 0 ? method : 'none', adj.forgonePenalties,
        adj.loadingCap ?? loadingCapFor(hours, resolved))
      : { amount: 0, basis: 'none' as const };
    if (loading.amount > 0) {
      out.push({
        id: `${adj.id}-loading`,
        kind: 'leave',
        label: loading.basis === 'penalties'
          ? `Annual leave penalties in place of ${loadingPct}% loading`
          : `Annual leave loading ${loadingPct}%`,
        units: 1,
        rate: loading.amount,
        amount: loading.amount,
        superable: true,
        taxable: true,
        source: 'adjustment',
        stpCode: 'LeaveLoading',
      });
    }
    return out;
  }

  if (adj.kind === 'deduction') {
    const amount = round2(adj.amount ?? 0);
    out.push({
      id: `${adj.id}-ded`,
      kind: 'deduction',
      label: adj.label || 'Deduction',
      units: 1,
      rate: amount,
      amount,
      superable: false,
      taxable: false,
      category: adj.category ?? 'post_tax',
      source: 'adjustment',
    });
    return out;
  }

  if (adj.kind === 'back_pay') {
    const hours = adj.backPayHours ?? 0;
    const diff = adj.backPayRateDifference ?? 0;
    const amount = round2(adj.amount ?? hours * diff);
    const period = adj.backPayFrom && adj.backPayTo ? ` (${adj.backPayFrom} → ${adj.backPayTo})` : '';
    out.push({
      id: `${adj.id}-backpay`,
      kind: 'ordinary',
      label: `${adj.label || 'Back pay'}${period}`,
      units: hours || 1,
      rate: hours ? round2(amount / hours) : amount,
      amount,
      superable: adj.superable !== false,
      taxable: true,
      source: 'adjustment',
      stpCode: 'BackPay',
    });
    return out;
  }

  // Termination pay
  const leaveTaxRate = settings.terminationLeaveTaxRate;
  const etpRate = settings.etpTaxRate;
  const termLoading = resolveLeaveLoading(line.awardName, settings, { shiftworker: adj.shiftworker, location: line });
  const loadingPct = adj.unusedLeaveLoadingPct ?? (termLoading.payOnTermination ? termLoading.loadingPct : 0);

  const annualHours = adj.unusedAnnualLeaveHours ?? 0;
  if (annualHours > 0) {
    const base = round2(annualHours * rate);
    const termMethod = loadingPct > 0 || (adj.unusedLeaveForgonePenalties ?? 0) > 0 ? adj.unusedLeaveLoadingMethod ?? 'loading_only' : 'none';
    const onUnused = leaveLoadingAmount(base, loadingPct, termMethod, adj.unusedLeaveForgonePenalties,
      adj.unusedLeaveLoadingCap ?? loadingCapFor(annualHours, termLoading));
    const amount = round2(base + onUnused.amount);
    out.push({
      id: `${adj.id}-unused-al`,
      kind: 'termination',
      label: `Unused annual leave${onUnused.basis === 'penalties' ? ` (incl. penalties in place of ${loadingPct}% loading)` : onUnused.amount > 0 ? ` (incl. ${loadingPct}% loading)` : ''}`,
      units: annualHours,
      rate,
      amount,
      superable: settings.superOnTerminationPay,
      taxable: false,
      lumpSumTax: pct(amount, leaveTaxRate),
      source: 'adjustment',
      stpCode: 'UnusedLeave-A',
    });
  }

  const lslHours = adj.unusedLslHours ?? 0;
  if (lslHours > 0) {
    const amount = round2(lslHours * rate);
    out.push({
      id: `${adj.id}-unused-lsl`,
      kind: 'termination',
      label: 'Unused long service leave',
      units: lslHours,
      rate,
      amount,
      superable: settings.superOnTerminationPay,
      taxable: false,
      lumpSumTax: pct(amount, leaveTaxRate),
      source: 'adjustment',
      stpCode: 'LumpSumA',
    });
  }

  const piln = round2(adj.paymentInLieuAmount ?? 0);
  if (piln > 0) {
    out.push({
      id: `${adj.id}-piln`,
      kind: 'termination',
      label: 'Payment in lieu of notice (ETP)',
      units: 1,
      rate: piln,
      amount: piln,
      superable: false,
      taxable: false,
      lumpSumTax: pct(piln, etpRate),
      source: 'adjustment',
      stpCode: 'ETP-O',
    });
  }

  const redundancy = round2(adj.redundancyAmount ?? 0);
  if (redundancy > 0) {
    const years = adj.completedYearsOfService ?? 0;
    const cap = adj.genuineRedundancy === false
      ? 0
      : round2(settings.redundancyTaxFreeBase + settings.redundancyTaxFreePerYear * years);
    const taxFree = Math.min(redundancy, cap);
    const taxable = round2(redundancy - taxFree);
    if (taxFree > 0) {
      out.push({
        id: `${adj.id}-redundancy-free`,
        kind: 'termination',
        label: `Genuine redundancy — tax-free (${years} yrs service)`,
        units: 1,
        rate: taxFree,
        amount: taxFree,
        superable: false,
        taxable: false,
        lumpSumTax: 0,
        source: 'adjustment',
        stpCode: 'LumpSumD',
      });
    }
    if (taxable > 0) {
      out.push({
        id: `${adj.id}-redundancy-etp`,
        kind: 'termination',
        label: 'Redundancy above the tax-free cap (ETP)',
        units: 1,
        rate: taxable,
        amount: taxable,
        superable: false,
        taxable: false,
        lumpSumTax: pct(taxable, etpRate),
        source: 'adjustment',
        stpCode: 'ETP-R',
      });
    }
  }

  const etp = round2(adj.etpTaxableAmount ?? 0);
  if (etp > 0) {
    out.push({
      id: `${adj.id}-etp`,
      kind: 'termination',
      label: 'Employment termination payment (taxable)',
      units: 1,
      rate: etp,
      amount: etp,
      superable: false,
      taxable: false,
      lumpSumTax: pct(etp, etpRate),
      source: 'adjustment',
      stpCode: 'ETP-O',
    });
  }

  return out;
}

/** Build the components for the standing deductions and salary sacrifice that apply to a line. */
export function standingDeductionComponents(
  line: PayRunLine,
  grossForPercent: number,
  deductions: StandingDeduction[],
): PayComponent[] {
  return deductions.map((d) => {
    const amount = d.calc === 'percent_gross' ? pct(grossForPercent, d.amount) : round2(d.amount);
    return {
      id: `${line.id}-${d.id}`,
      kind: 'deduction' as const,
      label: d.reference ? `${d.name} (${d.reference})` : d.name,
      units: 1,
      rate: amount,
      amount,
      superable: false,
      taxable: false,
      category: d.category,
      source: 'standing_deduction' as const,
    };
  });
}

const isPreTax = (c: PayComponent) => c.category === 'pre_tax';
const isSacrifice = (c: PayComponent) => c.category === 'salary_sacrifice_super';

/**
 * Recompute a line's money from its components: gross, salary sacrifice,
 * pre/post-tax deductions, PAYG, lump-sum tax, super and net.
 */
export function composeLine(
  line: PayRunLine,
  settings: PayrollSettings,
  cycle: PayCycle,
  adjustments: PayRunAdjustment[] = [],
  deductions?: StandingDeduction[],
  ctx: PayContext = {},
): PayRunLine {
  const earnings = line.components.filter((c) => c.source !== 'adjustment' && c.source !== 'standing_deduction' && c.kind !== 'deduction');

  const adjComponents = adjustments
    .filter((a) => a.lineId === line.id || a.staffId === line.staffId)
    .flatMap((a) => adjustmentComponents(a, line, settings));

  const earningsAll = [...earnings, ...adjComponents.filter((c) => c.kind !== 'deduction')];
  const grossOrdinary = round2(earningsAll.filter((c) => c.kind !== 'termination').reduce((s, c) => s + c.amount, 0));

  const standing = deductions ?? payrollStore.getDeductionsForStaff(line.staffId, line.staffRecordId);
  const deductionComponents = [
    ...standingDeductionComponents(line, grossOrdinary, standing),
    ...adjComponents.filter((c) => c.kind === 'deduction'),
  ];

  const components = [...earningsAll, ...deductionComponents];

  const grossPay = round2(earningsAll.reduce((s, c) => s + c.amount, 0));
  const leavePay = round2(earningsAll.filter((c) => c.kind === 'leave').reduce((s, c) => s + c.amount, 0));
  const terminationPay = round2(earningsAll.filter((c) => c.kind === 'termination').reduce((s, c) => s + c.amount, 0));

  const salarySacrificeSuper = round2(deductionComponents.filter(isSacrifice).reduce((s, c) => s + c.amount, 0));
  const preTaxDeductions = round2(deductionComponents.filter(isPreTax).reduce((s, c) => s + c.amount, 0));
  let postTaxDeductions = round2(
    deductionComponents.filter((c) => !isPreTax(c) && !isSacrifice(c)).reduce((s, c) => s + c.amount, 0),
  );

  const taxableEarnings = round2(earningsAll.filter((c) => c.taxable).reduce((s, c) => s + c.amount, 0));
  const taxableGross = Math.max(0, round2(taxableEarnings - preTaxDeductions - salarySacrificeSuper));

  const withholding = withholdingFor(
    {
      staffId: line.staffId,
      staffRecordId: line.staffRecordId,
      hasTfn: line.dataSource === 'staff_record' ? line.hasTfn : undefined,
      taxableGross,
      cycle,
      paymentDate: ctx.paymentDate,
    },
    settings,
  );
  const paygTax = withholding.total;
  const lumpSumTax = round2(earningsAll.reduce((s, c) => s + (c.lumpSumTax ?? 0), 0));

  const superableGrossRaw = round2(earningsAll.filter((c) => c.superable).reduce((s, c) => s + c.amount, 0));
  const superResult = superGuaranteeFor(superableGrossRaw, cycle, settings, ctx);
  const superGuarantee = superResult.superGuarantee;
  const backPay = round2(
    earningsAll.filter((c) => c.id.includes('-backpay')).reduce((s, c) => s + c.amount, 0),
  );

  // Protected earnings: trim post-tax deductions so net never falls below the floor.
  const floor = Math.max(0, ...standing.filter((d) => d.protectedEarnings).map((d) => d.protectedEarnings ?? 0));
  let netPay = round2(grossPay - preTaxDeductions - salarySacrificeSuper - postTaxDeductions - paygTax - lumpSumTax);
  const warnings = line.warnings.filter(
    (w) => !w.startsWith('Deduction reduced') && !w.includes('maximum contribution base'),
  );
  if (floor > 0 && netPay < floor && postTaxDeductions > 0) {
    const shortfall = round2(floor - netPay);
    const trim = Math.min(shortfall, postTaxDeductions);
    postTaxDeductions = round2(postTaxDeductions - trim);
    netPay = round2(netPay + trim);
    warnings.push(`Deduction reduced by $${trim.toFixed(2)} to protect the $${floor.toFixed(2)} minimum net pay.`);
  }
  if (superResult.cappedAmount > 0) {
    warnings.push(`$${superResult.cappedAmount.toFixed(2)} of earnings is above the super maximum contribution base — no super accrues on it.`);
  }

  return {
    ...line,
    components,
    grossPay,
    taxableGross,
    paygTax,
    superGuarantee,
    deductions: round2(preTaxDeductions + salarySacrificeSuper + postTaxDeductions),
    netPay: settings.roundNetToCents ? round2(netPay) : netPay,
    preTaxDeductions,
    postTaxDeductions,
    salarySacrificeSuper,
    leavePay,
    terminationPay,
    backPay,
    lumpSumTax,
    taxScaleUsed: withholding.scaleUsed,
    stslWithheld: withholding.stsl,
    superableGross: superResult.superableAfterCap,
    superCappedAmount: superResult.cappedAmount || undefined,
    totalSuperContribution: round2(superGuarantee + salarySacrificeSuper),
    isTermination: terminationPay > 0,
    warnings,
  };
}

function buildLine(
  timesheets: Timesheet[],
  settings: PayrollSettings,
  cycle: PayCycle,
  staff: StaffMember[],
  rosterHours: Record<string, number>,
  periodStart: string,
  periodEnd: string,
  paymentDate?: string,
): PayRunLine {
  const first = timesheets[0];
  const profile = resolveEmployeePayProfile(first.employee, settings, staff, periodStart);
  const warnings: string[] = [...profile.notes];

  const loadedRate = round2(profile.baseRate * (1 + profile.casualLoadingPct / 100));
  if (!loadedRate) warnings.push('No hourly rate on file — line pays $0 until a rate is set.');

  const ordinaryBuckets: Bucket[] = [];
  const overtimeBuckets: Bucket[] = [];

  timesheets.forEach((t) => {
    t.entries
      .filter((e) => inPeriod(e.date, periodStart, periodEnd))
      .forEach((e) => {
        const { ordinary, overtime } = bucketEntry(e, profile, settings);
        ordinaryBuckets.push(...ordinary);
        overtimeBuckets.push(...overtime);
      });
  });

  const components: PayComponent[] = [];

  mergeBuckets(ordinaryBuckets).forEach((b, i) => {
    const rate = round2(loadedRate * b.multiplier);
    components.push({
      id: `${first.employee.id}-ord-${i}`,
      kind: b.multiplier > 1 ? 'penalty' : 'ordinary',
      label: profile.casualLoadingPct ? `${b.label} (incl. ${profile.casualLoadingPct}% casual loading)` : b.label,
      units: b.hours,
      rate,
      amount: round2(b.hours * rate),
      superable: true,
      taxable: true,
    });
  });

  mergeBuckets(overtimeBuckets).forEach((b, i) => {
    const rate = round2(loadedRate * b.multiplier);
    components.push({
      id: `${first.employee.id}-ot-${i}`,
      kind: 'overtime',
      label: b.label,
      units: b.hours,
      rate,
      amount: round2(b.hours * rate),
      superable: settings.superOnOvertime,
      taxable: true,
    });
  });

  // Allowances captured on the timesheet
  timesheets.forEach((t) => {
    (t.appliedAllowances ?? []).forEach((a, i) => {
      components.push({
        id: `${t.id}-allow-${i}`,
        kind: 'allowance',
        label: a.allowanceType?.name ?? 'Allowance',
        units: a.quantity ?? 1,
        rate: a.rate ?? 0,
        amount: round2(a.total ?? calculateAllowanceTotal([a])),
        superable: a.allowanceType?.superIncluded ?? false,
        taxable: a.allowanceType?.taxable ?? true,
      });
    });
  });

  const ordinaryHours = round2(mergeBuckets(ordinaryBuckets).reduce((s, b) => s + b.hours, 0));
  const overtimeHours = round2(mergeBuckets(overtimeBuckets).reduce((s, b) => s + b.hours, 0));
  const penaltyHours = round2(mergeBuckets(ordinaryBuckets).filter((b) => b.multiplier > 1).reduce((s, b) => s + b.hours, 0));
  const shiftCount = timesheets.reduce((s, t) => s + t.entries.filter((e) => inPeriod(e.date, periodStart, periodEnd)).length, 0);

  // Standing allowances from the staff record (award + custom)
  const record = staff.find((s) => s.id === profile.staffRecordId);
  const standing = [...(profile.award?.allowances ?? []), ...(record?.customAllowances ?? [])];
  standing.forEach((a, i) => {
    const units = a.type === 'per_hour' ? round2(ordinaryHours + overtimeHours) : a.type === 'per_shift' ? shiftCount : 1;
    if (!units) return;
    components.push({
      id: `${profile.staffRecordId ?? first.employee.id}-standing-${a.id ?? i}`,
      kind: 'allowance',
      label: `${a.name} (${a.type.replace('_', ' ')})`,
      units,
      rate: a.amount,
      amount: round2(units * a.amount),
      superable: a.superGuarantee,
      taxable: a.taxable,
    });
  });

  const grossPay = round2(components.filter((c) => c.kind !== 'deduction').reduce((s, c) => s + c.amount, 0));
  const deductions = round2(components.filter((c) => c.kind === 'deduction').reduce((s, c) => s + c.amount, 0));
  const taxableGross = round2(components.filter((c) => c.taxable && c.kind !== 'deduction').reduce((s, c) => s + c.amount, 0));
  const superableGross = round2(components.filter((c) => c.superable).reduce((s, c) => s + c.amount, 0));

  const withholding = withholdingFor(
    {
      staffId: first.employee.id,
      staffRecordId: profile.staffRecordId,
      hasTfn: profile.dataSource === 'staff_record' ? profile.hasTfn : undefined,
      taxableGross,
      cycle,
      paymentDate,
    },
    settings,
  );
  const paygTax = withholding.total;
  const payCtx: PayContext = {
    paymentDate,
    ytdQualifyingEarnings: paymentDate ? ytdQualifyingEarningsBefore(first.employee.id, paymentDate) : 0,
  };
  const superResult = superGuaranteeFor(superableGross, cycle, settings, payCtx);
  const superGuarantee = superResult.superGuarantee;
  if (superResult.cappedAmount > 0) {
    warnings.push(`$${superResult.cappedAmount.toFixed(2)} of earnings is above the super maximum contribution base — no super accrues on it.`);
  }
  const rawNet = grossPay - paygTax - deductions;
  const netPay = settings.roundNetToCents ? round2(rawNet) : rawNet;

  const unapproved = timesheets.filter((t) => t.status !== 'approved');
  if (unapproved.length) warnings.push(`${unapproved.length} timesheet(s) not approved.`);
  if (timesheets.some((t) => t.entries.some((e) => !e.clockOut))) warnings.push('Open clock entry with no clock-out.');
  if (timesheets.some((t) => t.entries.some((e) => e.exception && !e.exception.resolved))) warnings.push('Unresolved timesheet exception.');

  let rosteredHours: number | undefined;
  let rosterVarianceHours: number | undefined;
  if (settings.compareToRoster && profile.rosterStaffId) {
    rosteredHours = rosterHours[profile.rosterStaffId] ?? 0;
    rosterVarianceHours = round2(ordinaryHours + overtimeHours - rosteredHours);
    if (Math.abs(rosterVarianceHours) > settings.rosterVarianceToleranceHours) {
      warnings.push(
        `Paid hours differ from the roster by ${rosterVarianceHours > 0 ? '+' : ''}${rosterVarianceHours}h (rostered ${rosteredHours}h).`,
      );
    }
  }

  const baseLine: PayRunLine = {
    id: `line-${first.employee.id}`,
    staffId: first.employee.id,
    staffName: first.employee.name,
    employeeNumber: profile.employeeNumber ?? first.employee.id,
    payrollId: profile.payrollId,
    locationId: first.location?.id,
    locationName: first.location?.name,
    employmentType: profile.employmentType ?? first.employee.position,
    timesheetIds: timesheets.map((t) => t.id),
    components,
    ordinaryHours,
    overtimeHours,
    grossPay,
    taxableGross,
    paygTax,
    superGuarantee,
    deductions,
    netPay,
    warnings,
    staffRecordId: profile.staffRecordId,
    dataSource: profile.dataSource,
    baseRate: profile.baseRate,
    rateSource: profile.rateSource,
    awardName: profile.award?.awardName,
    classification: profile.award ? `${profile.award.classification} ${profile.award.level}` : profile.payCondition?.classification,
    casualLoadingPct: profile.casualLoadingPct || undefined,
    penaltyHours,
    rosteredHours,
    rosterVarianceHours,
    superFundName: profile.superFundName,
    bankAccountMasked: profile.bankAccountMasked,
    bankBsb: profile.bankBsb,
    bankAccountNumber: profile.bankAccountNumber,
    bankAccountName: profile.bankAccountName,

    hasTfn: profile.hasTfn,
    incomeStream: profile.incomeStream,
  };

  // Apply standing deductions / salary sacrifice and finalise the money.
  return composeLine(baseLine, settings, cycle, [], undefined, payCtx);
}

export function summariseTotals(lines: PayRunLine[]): PayRunTotals {
  const active = lines.filter((l) => !l.excluded);
  const sum = (fn: (l: PayRunLine) => number) => round2(active.reduce((s, l) => s + fn(l), 0));
  return {
    headcount: active.length,
    ordinaryHours: sum((l) => l.ordinaryHours),
    overtimeHours: sum((l) => l.overtimeHours),
    grossPay: sum((l) => l.grossPay),
    paygTax: sum((l) => l.paygTax),
    superGuarantee: sum((l) => l.superGuarantee),
    deductions: sum((l) => l.deductions),
    netPay: sum((l) => l.netPay),
    salarySacrificeSuper: sum((l) => l.salarySacrificeSuper ?? 0),
    leavePay: sum((l) => l.leavePay ?? 0),
    terminationPay: sum((l) => l.terminationPay ?? 0),
  };
}

export function buildPayRun(input: BuildPayRunInput): PayRun {
  const { periodStart, periodEnd, settings, cycle, approvedOnly = true } = input;
  const staff = input.staff ?? getPayrollStaffDirectory();

  const eligible = input.timesheets.filter((t) => {
    if (approvedOnly && t.status !== 'approved') return false;
    if (input.locationIds?.length && !input.locationIds.includes(t.location?.id ?? '')) return false;
    // include the timesheet when its week overlaps the pay period
    return inPeriod(t.weekStartDate, periodStart, periodEnd) || inPeriod(t.weekEndDate, periodStart, periodEnd);
  });

  const byStaff = new Map<string, Timesheet[]>();
  eligible.forEach((t) => {
    const list = byStaff.get(t.employee.id) ?? [];
    list.push(t);
    byStaff.set(t.employee.id, list);
  });

  const rosterHours = settings.compareToRoster ? rosteredHoursByStaff(periodStart, periodEnd) : {};

  const lines = Array.from(byStaff.values())
    .map((ts) => buildLine(ts, settings, cycle, staff, rosterHours, periodStart, periodEnd, input.paymentDate))
    .sort((a, b) => a.staffName.localeCompare(b.staffName));

  return {
    id: `PR-${Date.now().toString(36).toUpperCase()}`,
    name: input.name,
    cycle,
    periodStart,
    periodEnd,
    paymentDate: input.paymentDate,
    status: 'draft',
    createdAt: new Date().toISOString(),
    lines,
    totals: summariseTotals(lines),
    exports: [],
  };
}

/**
 * Recalculate a run: reapplies standing deductions and one-off adjustments
 * (leave payments, ad-hoc deductions, termination pay) to every line.
 */
export function recalcRun(run: PayRun, settings?: PayrollSettings): PayRun {
  const s = settings ?? payrollStore.getSettings();
  const lines = run.lines.map((l) =>
    composeLine(l, s, run.cycle, run.adjustments ?? [], undefined, {
      paymentDate: run.paymentDate,
      ytdQualifyingEarnings: ytdQualifyingEarningsBefore(l.staffId, run.paymentDate, run.id),
    }),
  );
  return { ...run, lines, totals: summariseTotals(lines) };
}
