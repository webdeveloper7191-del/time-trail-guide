import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PayRun } from '@/types/payroll';
import { ActivityStatement, activityStatementWorksheet, buildActivityStatement, statementPeriods } from '@/lib/payroll/activityStatement';
import { PaygSettings, taxObligationsStore, useTaxObligations } from '@/lib/payroll/taxObligationsStore';
import { financialYearOf, todayIso } from '@/lib/payroll/statutoryRates';
import { downloadFile } from '@/lib/payroll/accountingExport';
import { toCsv } from '@/lib/payroll/payrollReports';
import { formatAuDate, formatMoney } from './PayrollStatusPill';
import { ObligationStatusPill, financialYearOptions } from './obligationStatus';
import { RecordLodgementSheet } from './RecordLodgementSheet';
import { ATO_PORTAL, lodgementChecks } from '@/lib/payroll/lodgementChecks';
import { payrollStore, usePayroll } from '@/lib/payroll/payrollStore';
import { businessDetailIssues, lodgingBusiness, lodgingForLines } from '@/lib/payroll/businessTaxDetails';
import { BusinessTaxDetailsCard } from './BusinessTaxDetailsCard';

export function ActivityStatementPanel({ runs }: { runs: PayRun[] }) {
  usePayroll();
  const state = useTaxObligations();
  const today = todayIso();
  const current = financialYearOf(today);
  const [fyStart, setFyStart] = useState(current.start);
  const [recording, setRecording] = useState<ActivityStatement | null>(null);
  const payg = state.payg;
  const business = lodgingBusiness(state.business, payrollStore.getStpSettings());
  const years = financialYearOptions(current.start, runs.map((r) => financialYearOf(r.paymentDate).start));
  const statements = statementPeriods(fyStart, payg.withholdingCycle)
    .map((p) => buildActivityStatement(runs, p, payg, state.activityStatements[p.key], today));
  const outstanding = statements.filter((s) => !s.record && s.status !== 'in_progress');
  const nextDue = outstanding[0];
  const withheldYtd = statements.reduce((t, s) => t + s.w2, 0);
  const instalmentYtd = statements.reduce((t, s) => t + s.instalment, 0);

  const save = (fn: () => void) => { try { fn(); } catch (e) { toast.error(e instanceof Error ? e.message : 'The change could not be saved.'); } };
  const download = (s: ActivityStatement) => {
    downloadFile(toCsv(activityStatementWorksheet(s)), `activity-statement-${s.period.key}.csv`);
    toast.success('Activity statement worksheet downloaded.');
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">PAYG &amp; activity statement</CardTitle>
          <CardDescription className="max-w-3xl">
            PAYG withholding is totalled from approved pay runs by payment date; the PAYG instalment uses the rate or amount the ATO
            has notified. Choose Prepare &amp; lodge on a period to check the figures, make the declaration, submit the statement in ATO
            Online services (or through your BAS agent) and save the receipt and payment.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Label htmlFor="bas-year">Financial year</Label>
            <select id="bas-year" className="rounded-md border bg-background p-2 text-sm" value={fyStart} onChange={(e) => setFyStart(e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{financialYearOf(y).label}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Next statement due', nextDue ? formatAuDate(nextDue.period.dueDate) : 'Nothing due', nextDue ? nextDue.period.label : 'All ended periods are recorded'],
              ['Amount on next statement', nextDue ? formatMoney(nextDue.totalPayable) : '—', 'Withholding plus instalment'],
              ['PAYG withheld this year', formatMoney(withheldYtd), 'Label W2 across all periods'],
              ['PAYG instalments this year', formatMoney(instalmentYtd), payg.instalmentMethod === 'none' ? 'Instalments not set up' : 'Label 5A across all quarters'],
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

      <BusinessTaxDetailsCard />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Reporting set-up</CardTitle>
          <CardDescription>Use the cycle and instalment details shown on your ATO activity statement or instalment notice.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <div className="space-y-2">
            <Label>Withholding reported</Label>
            <Select value={payg.withholdingCycle} onValueChange={(v) => save(() => taxObligationsStore.updatePayg({ withholdingCycle: v as PaygSettings['withholdingCycle'] }))}>
              <SelectTrigger aria-label="Withholding reporting cycle"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="quarterly">Quarterly (small withholder)</SelectItem>
                <SelectItem value="monthly">Monthly (medium withholder)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Large withholders pay within days of each payday and are not covered here.</p>
          </div>
          <div className="space-y-2">
            <Label>PAYG instalments</Label>
            <Select value={payg.instalmentMethod} onValueChange={(v) => save(() => taxObligationsStore.updatePayg({ instalmentMethod: v as PaygSettings['instalmentMethod'] }))}>
              <SelectTrigger aria-label="PAYG instalment method"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not required</SelectItem>
                <SelectItem value="rate">Instalment rate × income (option 2)</SelectItem>
                <SelectItem value="amount">Instalment amount from the ATO (option 1)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Instalments prepay the business's own income tax each quarter.</p>
          </div>
          {payg.instalmentMethod === 'rate' && (
            <div className="space-y-2">
              <Label htmlFor="instalment-rate">Instalment rate % (T2)</Label>
              <Input id="instalment-rate" type="number" min="0" step="0.01" value={payg.instalmentRatePct}
                onChange={(e) => save(() => taxObligationsStore.updatePayg({ instalmentRatePct: Math.max(0, Number(e.target.value)) }))} />
            </div>
          )}
          {payg.instalmentMethod === 'amount' && (
            <div className="space-y-2">
              <Label htmlFor="instalment-amount">Instalment amount per quarter $ (T7)</Label>
              <Input id="instalment-amount" type="number" min="0" step="1" value={payg.instalmentAmount}
                onChange={(e) => save(() => taxObligationsStore.updatePayg({ instalmentAmount: Math.max(0, Number(e.target.value)) }))} />
            </div>
          )}
        </CardContent>
      </Card>

      <div className="rounded-lg border bg-card overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Period</TableHead>
              <TableHead>Due</TableHead>
              <TableHead className="text-right">Wages (W1)</TableHead>
              <TableHead className="text-right">Withheld (W2)</TableHead>
              {payg.instalmentMethod === 'rate' && <TableHead>Instalment income (T1)</TableHead>}
              <TableHead className="text-right">Instalment (5A)</TableHead>
              <TableHead className="text-right">Payable</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {statements.map((s) => (
              <TableRow key={s.period.key}>
                <TableCell className="whitespace-nowrap font-medium">{s.period.label}<span className="block text-xs font-normal text-muted-foreground">{s.runCount} pay run{s.runCount === 1 ? '' : 's'}</span></TableCell>
                <TableCell className="whitespace-nowrap text-sm">{formatAuDate(s.period.dueDate)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(s.w1)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(s.w2)}</TableCell>
                {payg.instalmentMethod === 'rate' && (
                  <TableCell>
                    {s.period.instalmentQuarterKey ? (
                      <Input type="number" min="0" step="1" className="h-9 w-32" aria-label={`Instalment income for ${s.period.label}`}
                        placeholder="Enter income"
                        value={payg.instalmentIncome[s.period.instalmentQuarterKey] ?? ''}
                        onChange={(e) => save(() => taxObligationsStore.setInstalmentIncome(s.period.instalmentQuarterKey!, Number(e.target.value)))} />
                    ) : <span className="text-xs text-muted-foreground">Quarter end only</span>}
                  </TableCell>
                )}
                <TableCell className="text-right tabular-nums">{s.instalmentIncomeMissing ? <span className="text-xs text-muted-foreground">Income not entered</span> : formatMoney(s.instalment)}</TableCell>
                <TableCell className="text-right tabular-nums font-medium">{formatMoney(s.totalPayable)}</TableCell>
                <TableCell>
                  <ObligationStatusPill status={s.status} />
                  {s.record && <p className="text-xs text-muted-foreground mt-1">{formatAuDate(s.record.lodgedOn)} · {s.record.reference}{s.record.paidOn ? ` · paid ${formatMoney(s.record.amountPaid ?? 0)}` : ' · not paid'}</p>}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  <Button variant="ghost" size="sm" onClick={() => download(s)} aria-label={`Download worksheet for ${s.period.label}`}><Download className="h-4 w-4" /></Button>
                  <Button variant="outline" size="sm" disabled={s.status === 'in_progress'} onClick={() => setRecording(s)}>{s.record ? 'Update lodgement' : 'Prepare & lodge'}</Button>
                  {s.record && <Button variant="ghost" size="sm" onClick={() => save(() => { taxObligationsStore.clearActivityStatement(s.period.key); toast.success('Lodgement record removed.'); })}>Undo</Button>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        W1 is gross payments less amounts salary-sacrificed to super; W2 includes tax withheld on termination lump sums. Whole dollars, as
        on the ATO form. GST, fringe benefits tax instalments and withholding from suppliers without an ABN (W4) or investments (W3) are
        outside payroll and are not included. Due dates falling on a weekend or national public holiday move to the next business day;
        state public holidays and agent lodgement concessions are not applied. The statement is submitted in ATO Online services; lodgement records save in this browser only.
      </p>

      <RecordLodgementSheet
        open={!!recording} onClose={() => setRecording(null)}
        title="Lodge activity statement" description={recording ? `${recording.period.label} · due ${formatAuDate(recording.period.dueDate)}` : ''}
        portal={ATO_PORTAL} lodgingFor={lodgingForLines(business)} amountDue={recording?.totalPayable ?? 0}
        figures={recording ? activityStatementWorksheet(recording).slice(1).map((r) => ({
          field: String(r.field), label: String(r.label), value: r.field === 'T2' ? `${r.amount}%` : formatMoney(Number(r.amount)),
        })) : []}
        checks={recording ? lodgementChecks({
          runs, start: recording.period.start, end: recording.period.end, today, journalPostings: state.journalPostings,
          missingFigures: recording.instalmentIncomeMissing ? ['instalment income (T1)'] : [],
          businessIssues: businessDetailIssues(business),
        }) : []}
        fingerprint={recording?.fingerprint ?? ''} existing={recording?.record}
        onSave={(record) => taxObligationsStore.recordActivityStatement(recording!.period.key, record, today)}
      />
    </div>
  );
}
