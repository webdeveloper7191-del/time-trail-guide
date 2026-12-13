import { PayRun } from '@/types/payroll';
import { ActivityStatement, activityStatementWorksheet } from '@/lib/payroll/activityStatement';
import { PayrollTaxReturn } from '@/lib/payroll/payrollTax';
import { LodgementRecord, taxObligationsStore } from '@/lib/payroll/taxObligationsStore';
import { ATO_PORTAL, LodgementCheck, LodgementPortal, REVENUE_PORTALS, lodgementChecks } from '@/lib/payroll/lodgementChecks';
import { LodgingBusiness, businessDetailIssues, lodgingForLines } from '@/lib/payroll/businessTaxDetails';
import { formatAuDate, formatMoney } from './PayrollStatusPill';
import type { LodgementFigure } from './RecordLodgementSheet';

/** Everything the guided lodgement needs for one return, so every screen that opens it shows the same figures and checks. */
export interface LodgementSheetContent {
  title: string;
  description: string;
  portal: LodgementPortal;
  lodgingFor: { label: string; value: string }[];
  amountDue: number;
  figures: LodgementFigure[];
  checks: LodgementCheck[];
  fingerprint: string;
  existing?: LodgementRecord;
  onSave: (record: Omit<LodgementRecord, 'recordedAt'>) => void;
}

interface Context { runs: PayRun[]; today: string; business: LodgingBusiness; journalPostings: Record<string, unknown> }

export function activityStatementLodgement(s: ActivityStatement, { runs, today, business, journalPostings }: Context): LodgementSheetContent {
  return {
    title: 'Lodge activity statement',
    description: `${s.period.label} · due ${formatAuDate(s.period.dueDate)}`,
    portal: ATO_PORTAL,
    lodgingFor: lodgingForLines(business),
    amountDue: s.totalPayable,
    figures: activityStatementWorksheet(s).slice(1).map((r) => ({
      field: String(r.field), label: String(r.label), value: r.field === 'T2' ? `${r.amount}%` : formatMoney(Number(r.amount)),
    })),
    checks: lodgementChecks({
      runs, start: s.period.start, end: s.period.end, today, journalPostings,
      missingFigures: s.instalmentIncomeMissing ? ['instalment income (T1)'] : [],
      businessIssues: businessDetailIssues(business),
    }),
    fingerprint: s.fingerprint,
    existing: s.record,
    onSave: (record) => taxObligationsStore.recordActivityStatement(s.period.key, record, today),
  };
}

export const payrollTaxAmountDue = (r: PayrollTaxReturn) => (r.kind === 'annual' ? r.balance ?? 0 : r.tax);

export function payrollTaxLodgement(r: PayrollTaxReturn, { runs, today, business, journalPostings }: Context): LodgementSheetContent {
  return {
    title: 'Lodge payroll tax return',
    description: `${r.state} · ${r.label} · due ${formatAuDate(r.dueDate)}`,
    portal: REVENUE_PORTALS[r.state],
    lodgingFor: lodgingForLines(business, r.state),
    amountDue: payrollTaxAmountDue(r),
    figures: [
      { label: 'Taxable wages', value: formatMoney(r.wages) },
      { label: 'Deduction', value: formatMoney(r.deduction) },
      { label: 'Rate', value: `${r.rate}%` },
      { label: 'Payroll tax', value: formatMoney(r.tax) },
      ...(r.kind === 'annual' ? [
        { label: 'Tax on monthly returns', value: formatMoney(r.periodicTax ?? 0) },
        { label: (r.balance ?? 0) >= 0 ? 'Balance payable' : 'Refund due', value: formatMoney(Math.abs(r.balance ?? 0)) },
      ] : []),
    ],
    checks: lodgementChecks({ runs, start: r.start, end: r.end, today, journalPostings, businessIssues: businessDetailIssues(business, r.state) }),
    fingerprint: r.fingerprint,
    existing: r.record,
    onSave: (record) => taxObligationsStore.recordPayrollTaxReturn(r.key, record, today),
  };
}
