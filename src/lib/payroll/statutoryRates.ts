/**
 * Effective-dated Australian statutory payroll rates.
 *
 * Every figure the pay run engine needs from legislation lives here, keyed by
 * the financial year of the PAYMENT DATE, so a run paid on 30 June and a run
 * paid on 1 July each use the tables in force on their own payday.
 *
 * Sources (checked December 2026):
 *  - ATO Schedule 1 (NAT 1004) statement of formulas, payments from 1 July 2026
 *  - ATO study and training loan repayment thresholds and rates
 *  - ATO Payday Super guidance and maximum contribution base
 *  - ATO key superannuation rates and thresholds (ETP cap, genuine redundancy)
 *  - Fair Work Commission Annual Wage Review decisions
 */

export interface Coefficient {
  /** Upper bound of weekly earnings (exclusive). */
  upTo: number;
  a: number;
  b: number;
}

export type CoefficientScale = 'scale1' | 'scale2' | 'scale3' | 'scale5' | 'scale6';

export interface StslBand {
  from: number;
  to: number;
  rate: number;
}

export interface StatutoryRates {
  id: string;
  label: string;
  /** First and last payment dates covered (yyyy-MM-dd). */
  from: string;
  to: string;
  /** Weekly withholding coefficients. Scales 5/6 fall back to scale 2 less the levy when absent. */
  taxScales: Partial<Record<CoefficientScale, Coefficient[]>> & Record<'scale1' | 'scale2' | 'scale3', Coefficient[]>;
  /** Flat rate when no TFN is quoted (resident). */
  noTfnRate: number;
  /** Marginal study-loan repayment bands on annualised income. */
  stslBands: StslBand[];
  /** At or above this income the repayment is a flat share of total income. */
  stslFlatFrom: number;
  stslFlatRate: number;
  /** Super guarantee percentage. */
  superGuaranteeRate: number;
  /** Payday Super applies: SG on qualifying earnings, due 7 business days after payday. */
  paydaySuper: boolean;
  /** Quarterly maximum contribution base (pre Payday Super). */
  maxContributionBaseQuarterly?: number;
  /** Annual maximum contribution base (Payday Super). */
  maxContributionBaseAnnual?: number;
  etpCap: number;
  wholeOfIncomeCap: number;
  redundancyTaxFreeBase: number;
  redundancyTaxFreePerYear: number;
  /** National minimum wage for an adult, per hour. */
  nationalMinimumHourly: number;
}

const FY_2025_26: StatutoryRates = {
  id: '2025-26',
  label: '2025–26',
  from: '2025-07-01',
  to: '2026-06-30',
  taxScales: {
    scale1: [
      { upTo: 150, a: 0.16, b: 0.16 },
      { upTo: 371, a: 0.2117, b: 7.755 },
      { upTo: 515, a: 0.189, b: -0.6702 },
      { upTo: 932, a: 0.3227, b: 68.2367 },
      { upTo: 2246, a: 0.32, b: 65.7202 },
      { upTo: 3303, a: 0.39, b: 222.951 },
      { upTo: Infinity, a: 0.47, b: 487.2587 },
    ],
    scale2: [
      { upTo: 361, a: 0, b: 0 },
      { upTo: 500, a: 0.16, b: 57.8462 },
      { upTo: 625, a: 0.26, b: 107.8462 },
      { upTo: 721, a: 0.18, b: 57.8462 },
      { upTo: 865, a: 0.189, b: 64.3365 },
      { upTo: 1282, a: 0.3227, b: 180.0385 },
      { upTo: 2596, a: 0.32, b: 176.5769 },
      { upTo: 3653, a: 0.39, b: 358.3077 },
      { upTo: Infinity, a: 0.47, b: 650.6154 },
    ],
    scale3: [
      { upTo: 2596, a: 0.3, b: 0.3 },
      { upTo: 3653, a: 0.37, b: 181.7308 },
      { upTo: Infinity, a: 0.45, b: 474.0385 },
    ],
  },
  noTfnRate: 0.47,
  stslBands: [
    { from: 67000, to: 125000, rate: 0.15 },
    { from: 125000, to: Infinity, rate: 0.17 },
  ],
  stslFlatFrom: 179286,
  stslFlatRate: 0.1,
  superGuaranteeRate: 12,
  paydaySuper: false,
  maxContributionBaseQuarterly: 62500,
  etpCap: 260000,
  wholeOfIncomeCap: 180000,
  redundancyTaxFreeBase: 13100,
  redundancyTaxFreePerYear: 6552,
  nationalMinimumHourly: 24.95,
};

/**
 * 2026–27: first marginal rate falls to 15%, study-loan thresholds indexed,
 * and Payday Super replaces quarterly super.
 * Scales 1–3 are the published ATO coefficients. Scales 5 and 6 follow the
 * published structure and were checked against the ATO weekly sample data
 * (e.g. $931 → $97 / $98, $1,281 → $203 / $216, $1,845 → $372 / $391).
 */
const FY_2026_27: StatutoryRates = {
  id: '2026-27',
  label: '2026–27',
  from: '2026-07-01',
  to: '2027-06-30',
  taxScales: {
    scale1: [
      { upTo: 188, a: 0.15, b: 0.15 },
      { upTo: 371, a: 0.2084, b: 11.0185 },
      { upTo: 515, a: 0.179, b: 0.1066 },
      { upTo: 932, a: 0.3227, b: 74.1674 },
      { upTo: 2246, a: 0.32, b: 71.6508 },
      { upTo: 3303, a: 0.39, b: 228.8816 },
      { upTo: Infinity, a: 0.47, b: 493.1893 },
    ],
    scale2: [
      { upTo: 362, a: 0, b: 0 },
      { upTo: 538, a: 0.15, b: 54.3462 },
      { upTo: 673, a: 0.25, b: 108.2135 },
      { upTo: 721, a: 0.17, b: 54.3473 },
      { upTo: 865, a: 0.179, b: 60.8377 },
      { upTo: 1282, a: 0.3227, b: 185.1935 },
      { upTo: 2596, a: 0.32, b: 181.7319 },
      { upTo: 3653, a: 0.39, b: 363.4627 },
      { upTo: Infinity, a: 0.47, b: 655.7704 },
    ],
    scale3: [
      { upTo: 2596, a: 0.3, b: 0.3 },
      { upTo: 3653, a: 0.37, b: 181.7308 },
      { upTo: Infinity, a: 0.45, b: 474.0385 },
    ],
    scale5: [
      { upTo: 362, a: 0, b: 0 },
      { upTo: 721, a: 0.15, b: 54.3462 },
      { upTo: 865, a: 0.159, b: 60.8365 },
      { upTo: 1282, a: 0.3027, b: 185.1923 },
      { upTo: 2596, a: 0.3, b: 181.7308 },
      { upTo: 3653, a: 0.37, b: 363.4615 },
      { upTo: Infinity, a: 0.45, b: 655.7692 },
    ],
    scale6: [
      { upTo: 362, a: 0, b: 0 },
      { upTo: 721, a: 0.15, b: 54.3462 },
      { upTo: 865, a: 0.159, b: 60.8365 },
      { upTo: 908, a: 0.3027, b: 185.1923 },
      { upTo: 1135, a: 0.3527, b: 230.5923 },
      { upTo: 1282, a: 0.3127, b: 185.1923 },
      { upTo: 2596, a: 0.31, b: 181.7308 },
      { upTo: 3653, a: 0.38, b: 363.4615 },
      { upTo: Infinity, a: 0.46, b: 655.7692 },
    ],
  },
  noTfnRate: 0.47,
  stslBands: [
    { from: 69528, to: 129717, rate: 0.15 },
    { from: 129717, to: Infinity, rate: 0.17 },
  ],
  stslFlatFrom: 186051,
  stslFlatRate: 0.1,
  superGuaranteeRate: 12,
  paydaySuper: true,
  maxContributionBaseAnnual: 270830,
  etpCap: 270000,
  wholeOfIncomeCap: 180000,
  redundancyTaxFreeBase: 13598,
  redundancyTaxFreePerYear: 6801,
  nationalMinimumHourly: 26.44,
};

/** Oldest first. Add a new entry each financial year; nothing else needs to change. */
export const STATUTORY_RATE_TABLES: StatutoryRates[] = [FY_2025_26, FY_2026_27];

/** First payday covered by Payday Super. */
export const PAYDAY_SUPER_START = '2026-07-01';

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Rates in force on a payment date. Dates before the first table use the
 * oldest table and dates after the last use the newest (see `ratesAreCurrent`).
 */
export function statutoryRatesFor(paymentDate?: string): StatutoryRates {
  const date = paymentDate || todayIso();
  const tables = STATUTORY_RATE_TABLES;
  if (date < tables[0].from) return tables[0];
  return tables.find((t) => date >= t.from && date <= t.to) ?? tables[tables.length - 1];
}

/** False when a payment date falls outside every loaded table (a new year has not been loaded). */
export function ratesAreCurrent(paymentDate?: string): boolean {
  const date = paymentDate || todayIso();
  return STATUTORY_RATE_TABLES.some((t) => date >= t.from && date <= t.to);
}

/** Financial year (1 July – 30 June) containing a date. */
export function financialYearOf(date: string): { start: string; end: string; label: string } {
  const [y, m] = date.split('-').map(Number);
  const startYear = m >= 7 ? y : y - 1;
  return {
    start: `${startYear}-07-01`,
    end: `${startYear + 1}-06-30`,
    label: `${startYear}–${String(startYear + 1).slice(2)}`,
  };
}
