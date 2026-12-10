/**
 * ATO PAYG withholding — coefficient based (Schedule 1, NAT 1004).
 *
 * The ATO publishes withholding as a set of weekly coefficients per tax scale:
 *
 *     weekly withholding = round( a * x - b )
 *
 * where x is weekly earnings rounded down to a whole dollar plus 99 cents.
 * Fortnightly / monthly amounts are derived by converting the period earnings
 * to a weekly equivalent, computing the weekly withholding, and converting back
 * (monthly earnings use the ATO 13/3 rule).
 *
 * The coefficients are effective-dated in `statutoryRates.ts` and selected by
 * the PAYMENT DATE, so each pay uses the schedule in force on its payday.
 *
 * Study and Training Support Loans (STSL) are withheld as an additional
 * component using the marginal repayment rates for the same year.
 */

import { PayCycle } from '@/types/payroll';
import { CoefficientScale, StatutoryRates, statutoryRatesFor } from './statutoryRates';

export type AtoTaxScale =
  | 'scale1' // no tax-free threshold claimed
  | 'scale2' // tax-free threshold claimed (most employees)
  | 'scale3' // foreign resident
  | 'scale4' // no TFN provided
  | 'scale5' // full Medicare levy exemption
  | 'scale6'; // half Medicare levy exemption

export const TAX_SCALE_LABELS: Record<AtoTaxScale, string> = {
  scale1: 'Scale 1 — no tax-free threshold',
  scale2: 'Scale 2 — tax-free threshold claimed',
  scale3: 'Scale 3 — foreign resident',
  scale4: 'Scale 4 — no TFN provided',
  scale5: 'Scale 5 — full Medicare levy exemption',
  scale6: 'Scale 6 — half Medicare levy exemption',
};

const MEDICARE_LEVY = 0.02;

/** Weekly conversion factors. Monthly uses the ATO 13/3 rule. */
const WEEKS: Record<PayCycle, number> = { weekly: 1, fortnightly: 2, monthly: 13 / 3 };

const round2 = (n: number) => Math.round(n * 100) / 100;

function weeklyWithholding(weeklyEarnings: number, scale: AtoTaxScale, rates: StatutoryRates): number {
  if (weeklyEarnings <= 0) return 0;

  // No TFN: flat rate on whole dollars of earnings, cents ignored.
  if (scale === 'scale4') return Math.floor(Math.floor(weeklyEarnings) * rates.noTfnRate);

  // x = whole dollars + 99 cents, per the ATO instructions.
  const x = Math.floor(weeklyEarnings) + 0.99;
  const published = rates.taxScales[scale as CoefficientScale];
  const table = published ?? rates.taxScales.scale2;
  const row = table.find((r) => x < r.upTo) ?? table[table.length - 1];
  let withheld = row.a * x - row.b;

  // Years without published exemption tables: scale 2 includes the full levy,
  // so remove all or half of it.
  if (!published && scale === 'scale5') withheld -= x * MEDICARE_LEVY;
  if (!published && scale === 'scale6') withheld -= x * (MEDICARE_LEVY / 2);

  return Math.max(0, Math.round(withheld));
}

/** Weekly study and training support loan component for the year of the payment date. */
export function stslWeeklyComponent(weeklyEarnings: number, paymentDate?: string): number {
  const rates = statutoryRatesFor(paymentDate);
  const annual = weeklyEarnings * 52;
  if (annual >= rates.stslFlatFrom) return Math.max(0, Math.round((annual * rates.stslFlatRate) / 52));
  const repayment = rates.stslBands.reduce(
    (sum, band) => sum + Math.max(0, Math.min(annual, band.to) - band.from) * band.rate,
    0,
  );
  return Math.max(0, Math.round(repayment / 52));
}

export interface WithholdingInput {
  taxableGross: number;
  cycle: PayCycle;
  scale: AtoTaxScale;
  hasStsl?: boolean;
  /** Payday (yyyy-MM-dd) — selects the schedule in force. Defaults to today. */
  paymentDate?: string;
}

export interface WithholdingResult {
  /** Total withheld (tax + STSL) — what goes on the payslip as PAYG. */
  total: number;
  /** Income tax component only. */
  tax: number;
  /** Study and training support loan component. */
  stsl: number;
}

/** Withholding for a pay period using the ATO weekly coefficients. */
export function calculateWithholding({ taxableGross, cycle, scale, hasStsl, paymentDate }: WithholdingInput): WithholdingResult {
  if (taxableGross <= 0) return { total: 0, tax: 0, stsl: 0 };

  const rates = statutoryRatesFor(paymentDate);
  const weeks = WEEKS[cycle];
  const weekly = taxableGross / weeks;

  const weeklyTax = weeklyWithholding(weekly, scale, rates);
  // STSL never applies when no TFN was provided (already withheld at the top rate).
  const weeklyStsl = hasStsl && scale !== 'scale4' ? stslWeeklyComponent(weekly, paymentDate) : 0;

  // The ATO rounds the period amount to the nearest dollar.
  const tax = Math.round(weeklyTax * weeks);
  const stsl = Math.round(weeklyStsl * weeks);
  return { total: round2(tax + stsl), tax, stsl };
}

/** Map the legacy payroll-settings scale onto an ATO scale. */
export function legacyScaleToAto(scale: 'resident' | 'no_tfn' | 'none'): AtoTaxScale | null {
  if (scale === 'none') return null;
  if (scale === 'no_tfn') return 'scale4';
  return 'scale2';
}
