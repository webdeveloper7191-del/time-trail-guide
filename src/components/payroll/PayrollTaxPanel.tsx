import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PayRun } from '@/types/payroll';
import {
  PayrollTaxReturn, buildPayrollTaxReturns, locationRecordState, payrollLocations, payrollTaxSchedule, payrollTaxScheduleSet, taxableWagesByState,
} from '@/lib/payroll/payrollTax';
import { AU_STATES, AuState, taxObligationsStore, useTaxObligations } from '@/lib/payroll/taxObligationsStore';
import { financialYearOf, todayIso } from '@/lib/payroll/statutoryRates';
import { downloadFile } from '@/lib/payroll/accountingExport';
import { toCsv } from '@/lib/payroll/payrollReports';
import { formatAuDate, formatMoney } from './PayrollStatusPill';
import { ObligationStatusPill, financialYearOptions } from './obligationStatus';
import { RecordLodgementSheet } from './RecordLodgementSheet';
import { REVENUE_PORTALS, lodgementChecks } from '@/lib/payroll/lodgementChecks';
import { payrollStore, usePayroll } from '@/lib/payroll/payrollStore';
import { businessDetailIssues, lodgingBusiness, lodgingForLines } from '@/lib/payroll/businessTaxDetails';
import { BusinessTaxDetailsCard } from './BusinessTaxDetailsCard';

const selectClass = 'rounded-md border bg-background p-2 text-sm';

export function PayrollTaxPanel({ runs }: { runs: PayRun[] }) {
  usePayroll();
  const store = useTaxObligations();
  const settings = store.payrollTax;
  const business = lodgingBusiness(store.business, payrollStore.getStpSettings());
  const today = todayIso();
  const current = financialYearOf(today);
  const [fyStart, setFyStart] = useState(current.start);
  const fy = financialYearOf(fyStart);
  const years = financialYearOptions(current.start, runs.map((r) => financialYearOf(r.paymentDate).start));
  const wages = taxableWagesByState(runs, fy.start, fy.end, settings);
  const statesWithWages = AU_STATES.filter((s) => wages[s] !== 0);
  const [picked, setPicked] = useState<AuState | null>(null);
  const state = picked ?? statesWithWages[0] ?? settings.defaultState;
  const schedule = payrollTaxSchedule(state, fyStart, settings);
  const returns = buildPayrollTaxReturns(runs, state, fyStart, settings, store.payrollTaxReturns, today);
  const annual = returns[returns.length - 1];
  const other = settings.otherAustralianWages[fyStart] ?? 0;
  const australian = AU_STATES.reduce((t, s) => t + wages[s], 0) + other;
  const locations = payrollLocations(runs);
  const [recording, setRecording] = useState<PayrollTaxReturn | null>(null);
  const nextDue = returns.find((r) => !r.record && ['upcoming', 'due_soon', 'overdue'].includes(r.status));

  const save = (fn: () => void) => { try { fn(); } catch (e) { toast.error(e instanceof Error ? e.message : 'The change could not be saved.'); } };
  const override = (field: 'rateOverride' | 'thresholdOverride' | 'monthlyDeduction', value: string) => {
    const next = { ...settings[field] };
    if (value.trim() === '' || Number(value) < 0) delete next[state]; else next[state] = Number(value);
    save(() => taxObligationsStore.updatePayrollTax({ [field]: next }));
  };
  const amountDue = (r: PayrollTaxReturn) => (r.kind === 'annual' ? r.balance ?? 0 : r.tax);
  const download = () => {
    downloadFile(toCsv(returns.map((r) => ({
      state: r.state, period: r.label, due: r.dueDate, taxableWages: r.wages.toFixed(2), deduction: r.deduction.toFixed(2), ratePercent: r.rate,
      tax: r.tax.toFixed(2), periodicTax: r.periodicTax?.toFixed(2) ?? '', balance: r.balance?.toFixed(2) ?? '', status: r.status,
      lodgedOn: r.record?.lodgedOn ?? '', reference: r.record?.reference ?? '', amountPaid: r.record?.amountPaid ?? '',
    }))), `payroll-tax-${state}-${fy.label}.csv`);
    toast.success('Payroll tax worksheet downloaded.');
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle className="text-lg">Payroll tax</CardTitle>
              <CardDescription className="mt-1 max-w-3xl">
                Estimates each state's payroll tax from approved pay runs: gross wages plus employer super, by payment date. Choose
                Prepare &amp; lodge on a return to check the figures, make the declaration, submit it in the revenue office's portal and
                save the receipt and payment.
              </CardDescription>
            </div>
            <Button variant="outline" onClick={download}><Download className="h-4 w-4 mr-2" />Download worksheet</Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Label htmlFor="ptax-year">Financial year</Label>
            <select id="ptax-year" className={selectClass} value={fyStart} onChange={(e) => setFyStart(e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{financialYearOf(y).label}</option>)}
            </select>
            <Label htmlFor="ptax-state">State or territory</Label>
            <select id="ptax-state" className={selectClass} value={state} onChange={(e) => setPicked(e.target.value as AuState)}>
              {AU_STATES.map((s) => <option key={s} value={s}>{s}{wages[s] ? ` — ${formatMoney(wages[s])}` : ''}</option>)}
            </select>
            <span className="text-sm text-muted-foreground">{schedule.revenueOffice} · {payrollTaxScheduleSet(fyStart).label} schedule</span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              [`Taxable wages in ${state}`, formatMoney(wages[state]), `Australian wages ${formatMoney(australian)}`],
              ['Annual deduction', formatMoney(annual.deduction), `Threshold ${formatMoney(schedule.threshold)}`],
              ['Estimated tax for the year', formatMoney(annual.tax), `Rate ${annual.rate}%`],
              ['Next return due', nextDue ? formatAuDate(nextDue.dueDate) : 'Nothing due', nextDue ? `${nextDue.label} · ${formatMoney(amountDue(nextDue))}` : 'No ended period is waiting'],
            ].map(([label, value, hint]) => (
              <div key={label} className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-xl font-semibold tracking-tight tabular-nums">{value}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>
              </div>
            ))}
          </div>
          {wages[state] > 0 && australian <= schedule.threshold && (
            <p className="text-sm text-muted-foreground">Australian wages so far are under the {formatMoney(schedule.threshold)} threshold, so no {state} payroll tax is estimated. Registration is still required once wages pass the weekly or monthly threshold.</p>
          )}
          {schedule.notCalculated && <p className="text-sm text-muted-foreground">Not calculated for {state}: {schedule.notCalculated}</p>}
        </CardContent>
      </Card>

      <BusinessTaxDetailsCard state={state} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Where wages are taxed</CardTitle>
            <CardDescription>Wages are taxed in the state where the work is done. Each location uses the state on its own address; locations without one use the business's home state. Choose a state here only to correct one.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="ptax-default-state">Business's home state (locations with no state on their address)</Label>
              <select id="ptax-default-state" className={selectClass} value={settings.defaultState}
                onChange={(e) => save(() => taxObligationsStore.updatePayrollTax({ defaultState: e.target.value as AuState }))}>
                {AU_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            {locations.length === 0 && <p className="text-sm text-muted-foreground">No locations appear on pay runs yet.</p>}
            {locations.map((l) => (
              <div key={l.key} className="flex items-center justify-between gap-3">
                <span className="text-sm">{l.name}</span>
                <select className={selectClass} aria-label={`State for ${l.name}`} value={settings.locationStates[l.key] ?? ''}
                  onChange={(e) => {
                    const next = { ...settings.locationStates };
                    if (e.target.value) next[l.key] = e.target.value as AuState; else delete next[l.key];
                    save(() => taxObligationsStore.updatePayrollTax({ locationStates: next }));
                  }}>
                  <option value="">{locationRecordState({ locationId: l.key, locationName: l.name }) ? `From location address (${locationRecordState({ locationId: l.key, locationName: l.name })})` : `Business's home state (${settings.defaultState})`}</option>
                  {AU_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{state} rate and deduction</CardTitle>
            <CardDescription>Leave a field blank to use the published {payrollTaxScheduleSet(fyStart).label} figure. Confirm figures with {schedule.revenueOffice} before lodging.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ptax-rate">Rate %</Label>
              <Input id="ptax-rate" type="number" min="0" step="0.01" placeholder={String(payrollTaxScheduleSet(fyStart).states[state].rate)}
                value={settings.rateOverride[state] ?? ''} onChange={(e) => override('rateOverride', e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ptax-threshold">Annual threshold ($)</Label>
              <Input id="ptax-threshold" type="number" min="0" step="1000" placeholder={String(payrollTaxScheduleSet(fyStart).states[state].threshold)}
                value={settings.thresholdOverride[state] ?? ''} onChange={(e) => override('thresholdOverride', e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ptax-monthly">Monthly deduction claimed ($)</Label>
              <Input id="ptax-monthly" type="number" min="0" step="1" placeholder={(schedule.threshold / 12).toFixed(2)}
                value={settings.monthlyDeduction[state] ?? ''} onChange={(e) => override('monthlyDeduction', e.target.value)} />
              <p className="text-xs text-muted-foreground">Use the amount your revenue office has approved if you pay wages in several states or are in a group.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ptax-other">Other Australian wages, {fy.label} ($)</Label>
              <Input id="ptax-other" type="number" min="0" step="1000" value={other || ''} placeholder="0"
                onChange={(e) => save(() => taxObligationsStore.updatePayrollTax({ otherAustralianWages: { ...settings.otherAustralianWages, [fyStart]: Math.max(0, Number(e.target.value)) } }))} />
              <p className="text-xs text-muted-foreground">Taxable wages paid by group members or outside this payroll. They reduce each state's share of the deduction.</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="rounded-lg border bg-card overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Return</TableHead>
              <TableHead>Due</TableHead>
              <TableHead className="text-right">Taxable wages</TableHead>
              <TableHead className="text-right">Deduction</TableHead>
              <TableHead className="text-right">Rate</TableHead>
              <TableHead className="text-right">Tax</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {returns.map((r) => (
              <TableRow key={r.key} className={r.kind === 'annual' ? 'bg-muted/40' : ''}>
                <TableCell className="whitespace-nowrap font-medium">{r.label}</TableCell>
                <TableCell className="whitespace-nowrap text-sm">{formatAuDate(r.dueDate)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(r.wages)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(r.deduction)}</TableCell>
                <TableCell className="text-right tabular-nums">{r.rate}%</TableCell>
                <TableCell className="text-right tabular-nums font-medium">
                  {formatMoney(r.tax)}
                  {r.kind === 'annual' && <span className="block text-xs font-normal text-muted-foreground">Monthly returns {formatMoney(r.periodicTax ?? 0)} · {(r.balance ?? 0) >= 0 ? 'balance payable' : 'refund'} {formatMoney(Math.abs(r.balance ?? 0))}</span>}
                </TableCell>
                <TableCell>
                  <ObligationStatusPill status={r.status} />
                  {r.record && <p className="text-xs text-muted-foreground mt-1">{formatAuDate(r.record.lodgedOn)} · {r.record.reference}{r.record.paidOn ? ` · paid ${formatMoney(r.record.amountPaid ?? 0)}` : ' · not paid'}</p>}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  <Button variant="outline" size="sm" disabled={r.status === 'in_progress'} onClick={() => setRecording(r)}>{r.record ? 'Update lodgement' : 'Prepare & lodge'}</Button>
                  {r.record && <Button variant="ghost" size="sm" onClick={() => save(() => { taxObligationsStore.clearPayrollTaxReturn(r.key); toast.success('Lodgement record removed.'); })}>Undo</Button>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        Monthly returns use the monthly deduction and the general rate; the annual reconciliation applies the full-year threshold, any
        deduction taper and each state's share of Australian wages, and takes the place of the June return. Exempt wages and rebates
        (for example some apprentice and trainee wages), contractor payments, fringe benefits, regional rates and surcharges on large
        payrolls are not calculated. Due dates are the standard dates and can differ by revenue office. Records save in this browser only.
      </p>

      <RecordLodgementSheet
        open={!!recording} onClose={() => setRecording(null)}
        title="Lodge payroll tax return" description={recording ? `${recording.state} · ${recording.label} · due ${formatAuDate(recording.dueDate)}` : ''}
        portal={REVENUE_PORTALS[state]} lodgingFor={lodgingForLines(business, state)} amountDue={recording ? amountDue(recording) : 0}
        figures={recording ? [
          { label: 'Taxable wages', value: formatMoney(recording.wages) },
          { label: 'Deduction', value: formatMoney(recording.deduction) },
          { label: 'Rate', value: `${recording.rate}%` },
          { label: 'Payroll tax', value: formatMoney(recording.tax) },
          ...(recording.kind === 'annual' ? [
            { label: 'Tax on monthly returns', value: formatMoney(recording.periodicTax ?? 0) },
            { label: (recording.balance ?? 0) >= 0 ? 'Balance payable' : 'Refund due', value: formatMoney(Math.abs(recording.balance ?? 0)) },
          ] : []),
        ] : []}
        checks={recording ? lodgementChecks({ runs, start: recording.start, end: recording.end, today, journalPostings: store.journalPostings, businessIssues: businessDetailIssues(business, recording.state) }) : []}
        fingerprint={recording?.fingerprint ?? ''} existing={recording?.record}
        onSave={(record) => taxObligationsStore.recordPayrollTaxReturn(recording!.key, record, today)}
      />
    </div>
  );
}
