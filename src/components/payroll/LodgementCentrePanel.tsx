import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PayRun } from '@/types/payroll';
import { buildActivityStatement, statementPeriods } from '@/lib/payroll/activityStatement';
import { buildPayrollTaxReturns, taxableWagesByState } from '@/lib/payroll/payrollTax';
import { AU_STATES, useTaxObligations } from '@/lib/payroll/taxObligationsStore';
import { financialYearOf, todayIso } from '@/lib/payroll/statutoryRates';
import { ATO_PORTAL, canLodge } from '@/lib/payroll/lodgementChecks';
import { lodgingBusiness } from '@/lib/payroll/businessTaxDetails';
import { payrollStore, usePayroll } from '@/lib/payroll/payrollStore';
import { formatAuDate, formatMoney, PayrollStatusPill } from './PayrollStatusPill';
import { ObligationStatusPill, financialYearOptions } from './obligationStatus';
import { RecordLodgementSheet } from './RecordLodgementSheet';
import { LodgementSheetContent, activityStatementLodgement, payrollTaxLodgement } from './lodgementSheets';

interface Row {
  key: string;
  authority: string;
  kind: string;
  label: string;
  dueDate: string;
  status: string;
  tab: 'payg' | 'payroll-tax';
  content: LodgementSheetContent;
}

type Filter = 'to_lodge' | 'lodged' | 'all';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'to_lodge', label: 'To lodge' }, { value: 'lodged', label: 'Lodged' }, { value: 'all', label: 'All returns' },
];

/**
 * One place for every return payroll produces: activity statements (PAYG
 * withholding and instalments) and each state's payroll tax. Figures come
 * from approved pay runs and are checked against the payroll journal; the
 * return is submitted in the official portal and the receipt is kept here.
 */
export function LodgementCentrePanel({ runs, onOpenTab }: { runs: PayRun[]; onOpenTab: (tab: string) => void }) {
  usePayroll();
  const store = useTaxObligations();
  const today = todayIso();
  const current = financialYearOf(today);
  const [fyStart, setFyStart] = useState(current.start);
  const [filter, setFilter] = useState<Filter>('to_lodge');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const fy = financialYearOf(fyStart);
  const years = financialYearOptions(current.start, runs.map((r) => financialYearOf(r.paymentDate).start));
  const business = lodgingBusiness(store.business, payrollStore.getStpSettings());
  const context = { runs, today, business, journalPostings: store.journalPostings };

  const wages = taxableWagesByState(runs, fy.start, fy.end, store.payrollTax);
  const rows: Row[] = [
    ...statementPeriods(fyStart, store.payg.withholdingCycle)
      .map((p) => buildActivityStatement(runs, p, store.payg, store.activityStatements[p.key], today))
      .map((s): Row => ({
        key: `bas-${s.period.key}`, authority: 'ATO', kind: 'Activity statement', label: s.period.label, dueDate: s.period.dueDate,
        status: s.status, tab: 'payg', content: activityStatementLodgement(s, context),
      })),
    ...AU_STATES.filter((st) => wages[st] !== 0).flatMap((st) =>
      buildPayrollTaxReturns(runs, st, fyStart, store.payrollTax, store.payrollTaxReturns, today)
        .filter((r) => r.status !== 'nil' || r.record)
        .map((r): Row => ({
          key: `ptax-${r.key}`, authority: payrollTaxLodgement(r, context).portal.name, kind: `Payroll tax · ${st}`, label: r.label, dueDate: r.dueDate,
          status: r.status, tab: 'payroll-tax', content: payrollTaxLodgement(r, context),
        }))),
  ].sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  const isLodged = (r: Row) => !!r.content.existing;
  const waiting = rows.filter((r) => !isLodged(r) && r.status !== 'in_progress');
  const ready = waiting.filter((r) => canLodge(r.content.checks));
  const overdue = waiting.filter((r) => r.status === 'overdue');
  const unpaid = rows.filter((r) => r.content.existing && !r.content.existing.paidOn && r.content.amountDue > 0);
  const shown = rows.filter((r) => (filter === 'all' ? true : filter === 'lodged' ? isLodged(r) : !isLodged(r)));
  const open = rows.find((r) => r.key === openKey);
  const blocker = (r: Row) => r.content.checks.find((c) => c.level === 'block')?.message;

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Lodgements</CardTitle>
          <CardDescription className="max-w-3xl">
            Every return payroll produces, in due-date order: activity statements with PAYG withholding and instalments, and payroll tax
            for each state where wages were paid. Figures come from approved pay runs and are checked against the payroll journal.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg border bg-muted/40 p-3 text-sm">
            <p className="font-medium">Returns are submitted in the official portal, not from this screen.</p>
            <p className="mt-1 text-muted-foreground">
              Only software registered with the ATO can send an activity statement, and each state revenue office accepts payroll tax
              returns in its own portal. Prepare &amp; lodge checks the figures, takes your declaration, opens the right portal with the
              figures ready to copy, and keeps the receipt and payment here.
            </p>
            <Button asChild variant="link" className="h-auto p-0 mt-1"><a href={ATO_PORTAL.url} target="_blank" rel="noopener noreferrer">Open {ATO_PORTAL.name}<ExternalLink className="ml-1 h-3.5 w-3.5" /></a></Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Label htmlFor="lodgement-year">Financial year</Label>
            <select id="lodgement-year" className="rounded-md border bg-background p-2 text-sm" value={fyStart} onChange={(e) => setFyStart(e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{financialYearOf(y).label}</option>)}
            </select>
            <Label htmlFor="lodgement-filter">Show</Label>
            <select id="lodgement-filter" className="rounded-md border bg-background p-2 text-sm" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
              {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Ready to lodge', String(ready.length), `${waiting.length} ended period${waiting.length === 1 ? '' : 's'} waiting`],
              ['Overdue', String(overdue.length), overdue[0] ? `Oldest due ${formatAuDate(overdue[0].dueDate)}` : 'Nothing overdue'],
              ['Amount on waiting returns', formatMoney(waiting.reduce((t, r) => t + Math.max(0, r.content.amountDue), 0)), 'Withholding, instalments and payroll tax'],
              ['Lodged, not yet paid', String(unpaid.length), unpaid.length ? formatMoney(unpaid.reduce((t, r) => t + r.content.amountDue, 0)) : 'Nothing outstanding'],
            ].map(([label, value, hint]) => (
              <div key={label} className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-xl font-semibold tracking-tight tabular-nums">{value}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="rounded-lg border bg-card overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Return</TableHead>
              <TableHead>Lodged with</TableHead>
              <TableHead>Due</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Ready?</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && (
              <TableRow><TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                {filter === 'lodged' ? 'No lodgements are recorded for this year yet.' : 'No returns to show for this year.'}
              </TableCell></TableRow>
            )}
            {shown.map((r) => {
              const record = r.content.existing;
              const block = blocker(r);
              return (
                <TableRow key={r.key}>
                  <TableCell className="whitespace-nowrap font-medium">{r.label}<span className="block text-xs font-normal text-muted-foreground">{r.kind}</span></TableCell>
                  <TableCell className="text-sm">{r.authority}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{formatAuDate(r.dueDate)}</TableCell>
                  <TableCell className="text-right tabular-nums font-medium">{formatMoney(r.content.amountDue)}</TableCell>
                  <TableCell>
                    <ObligationStatusPill status={r.status} />
                    {record && <p className="text-xs text-muted-foreground mt-1">{formatAuDate(record.lodgedOn)} · {record.reference || 'no receipt number'}{record.paidOn ? ` · paid ${formatMoney(record.amountPaid ?? 0)}` : ' · not paid'}</p>}
                  </TableCell>
                  <TableCell className="max-w-[280px] text-sm">
                    {record ? <span className="text-muted-foreground">Receipt saved</span>
                      : block ? <span className="text-muted-foreground">{block}</span>
                      : <PayrollStatusPill tone="ok">Ready to lodge</PayrollStatusPill>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    <Button variant="ghost" size="sm" onClick={() => onOpenTab(r.tab)}>Worksheet</Button>
                    <Button variant="outline" size="sm" disabled={r.status === 'in_progress'} onClick={() => setOpenKey(r.key)}
                      aria-label={`${record ? 'Update lodgement' : 'Prepare & lodge'} for ${r.kind} ${r.label}`}>{record ? 'Update lodgement' : 'Prepare & lodge'}</Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        Payroll tax appears for each state where wages were paid in the year. Set-up for instalments, state client numbers, rates and
        thresholds is on the PAYG &amp; activity statement and Payroll tax tabs. Lodgement records save in this browser only.
      </p>

      <RecordLodgementSheet open={!!open} onClose={() => setOpenKey(null)}
        title={open?.content.title ?? 'Lodge return'} description={open?.content.description ?? ''} portal={open?.content.portal ?? ATO_PORTAL}
        lodgingFor={open?.content.lodgingFor} amountDue={open?.content.amountDue ?? 0} figures={open?.content.figures ?? []} checks={open?.content.checks ?? []}
        fingerprint={open?.content.fingerprint ?? ''} existing={open?.content.existing} onSave={(record) => open?.content.onSave(record)} />
    </div>
  );
}
