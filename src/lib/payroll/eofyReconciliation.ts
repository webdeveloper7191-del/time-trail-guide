import { PayRun, StpSettings } from '@/types/payroll';
import { EofyReportedAmounts } from './complianceStore';
import { financialYearOf } from './statutoryRates';
import { stpAmountsForLine, StpAmounts } from './stpEvents';

const round = (n: number) => Math.round(n * 100) / 100;
export interface EofyRow {
  staffId: string;
  name: string;
  payrollId: string;
  amounts: StpAmounts;
  taxableGross: number;
  scales: string[];
  missingTaxProfile: boolean;
  runCount: number;
  reported?: EofyReportedAmounts;
  variance?: { gross: number; payg: number; super: number };
  status: 'not_compared' | 'variance' | 'matched';
}

/** Payment date, not the worked period, determines the financial year. Reversal lines are already signed. */
export function buildEofyReconciliation(runs: PayRun[], start: string, stp: StpSettings,
  reported: Record<string, EofyReportedAmounts> = {}, taxProfileIds: string[] = []): EofyRow[] {
  const fy = financialYearOf(start);
  const map = new Map<string, EofyRow>();
  runs.filter((r) => (r.status === 'approved' || r.status === 'posted') && r.paymentDate >= fy.start && r.paymentDate <= fy.end)
    .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.createdAt.localeCompare(b.createdAt))
    .forEach((run) => run.lines.filter((l) => !l.excluded).forEach((line) => {
      const amounts = stpAmountsForLine(line, stp, Boolean(run.reversalOfRunId));
      const row = map.get(line.staffId) ?? {
        staffId: line.staffId, name: line.staffName, payrollId: line.payrollId ?? line.employeeNumber ?? line.staffId,
        amounts: Object.fromEntries(Object.keys(amounts).map((k) => [k, 0])) as unknown as StpAmounts,
        taxableGross: 0, scales: [], missingTaxProfile: false, runCount: 0, status: 'not_compared' as const,
      };
      for (const key of Object.keys(amounts) as (keyof StpAmounts)[]) row.amounts[key] = round(row.amounts[key] + amounts[key]);
      row.taxableGross = round(row.taxableGross + line.taxableGross);
      if (line.taxScaleUsed && !row.scales.includes(line.taxScaleUsed)) row.scales.push(line.taxScaleUsed);
      row.missingTaxProfile ||= !taxProfileIds.includes(line.staffId) && !taxProfileIds.includes(line.staffRecordId ?? '');
      row.runCount++;
      row.reported = reported[line.staffId];
      map.set(line.staffId, row);
    }));
  return [...map.values()].map((row) => {
    if (!row.reported) return row;
    const variance = { gross: round(row.amounts.gross - row.reported.gross),
      payg: round(row.amounts.paygWithheld - row.reported.payg), super: round(row.amounts.superLiability - row.reported.super) };
    return { ...row, variance, status: Object.values(variance).some((v) => Math.abs(v) >= 0.01) ? 'variance' as const : 'matched' as const };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** Stable evidence stamp changes when a run's amounts, status or employee scope changes. */
export function eofyFingerprint(runs: PayRun[], start: string): string {
  const fy = financialYearOf(start);
  return JSON.stringify(runs.filter((r) => r.paymentDate >= fy.start && r.paymentDate <= fy.end)
    .sort((a, b) => a.id.localeCompare(b.id)).map((r) => [r.id, r.status, r.paymentDate, r.reversedAt,
      r.lines.map((l) => [l.id, l.staffId, l.excluded, l.grossPay, l.taxableGross, l.paygTax, l.lumpSumTax,
        l.superGuarantee, l.salarySacrificeSuper, l.components]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]));
}

export function finalisationDateError(start: string, date: string, today: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return 'Enter a valid finalisation date.';
  if (date > today) return 'A finalisation record cannot be dated in the future.';
  if (date <= financialYearOf(start).end) return 'Finalisation must be recorded after the financial year ends.';
}