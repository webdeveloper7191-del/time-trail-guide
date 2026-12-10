import { useMemo, useState } from 'react';
import { Download, FileCheck2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PrimaryOffCanvas } from '@/components/ui/off-canvas';
import { PayRun } from '@/types/payroll';
import { payrollStore } from '@/lib/payroll/payrollStore';
import { complianceStore, usePayrollCompliance } from '@/lib/payroll/complianceStore';
import {
  buildStpEventCsv, buildStpPayEvent, finalisationDueDate, StpEventStatus, StpIssue, StpPayEvent,
  stpStatusFor, validateStpEvent,
} from '@/lib/payroll/stpEvents';
import { downloadFile } from '@/lib/payroll/accountingExport';
import { getPayrollOperator } from '@/lib/payroll/operator';
import { financialYearOf, todayIso } from '@/lib/payroll/statutoryRates';
import { PayrollStatusPill, PayrollTone, ToneIcon, formatAuDate, formatMoney } from './PayrollStatusPill';

const statusView: Record<StpEventStatus, { tone: PayrollTone; label: string }> = {
  not_ready: { tone: 'neutral', label: 'Run not approved' },
  due: { tone: 'attention', label: 'Ready to lodge' },
  overdue: { tone: 'action', label: 'Overdue' },
  lodged_on_time: { tone: 'ok', label: 'Lodged on time' },
  lodged_late: { tone: 'attention', label: 'Lodged late' },
};

interface Row {
  run: PayRun;
  event: StpPayEvent;
  issues: StpIssue[];
  status: StpEventStatus;
}

export function StpPayEventsPanel({ runs }: { runs: PayRun[] }) {
  usePayrollCompliance();
  const stp = payrollStore.getStpSettings();
  const today = todayIso();
  const [viewing, setViewing] = useState<Row | null>(null);
  const [lodgedOn, setLodgedOn] = useState(today);
  const [receipt, setReceipt] = useState('');

  const rows: Row[] = useMemo(
    () =>
      runs.map((run) => {
        const event = buildStpPayEvent(run, runs, stp);
        return { run, event, issues: validateStpEvent(event, stp), status: stpStatusFor(run, complianceStore.stpLodgement(run.id), today) };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runs, stp, today, complianceStore.getSnapshot()],
  );

  const fy = financialYearOf(today);
  const previousFy = financialYearOf(`${Number(fy.start.slice(0, 4)) - 1}-07-01`);
  const years = [previousFy, fy].filter((y) =>
    runs.some((r) => (r.status === 'approved' || r.status === 'posted') && r.paymentDate >= y.start && r.paymentDate <= y.end),
  );

  const open = (row: Row) => {
    const record = complianceStore.stpLodgement(row.run.id);
    setViewing(row);
    setLodgedOn(record?.lodgedOn ?? today);
    setReceipt(record?.receiptNumber ?? '');
  };

  const errorsOf = (row: Row) => row.issues.filter((i) => i.severity === 'error');

  const exportEvent = (row: Row) => {
    if (errorsOf(row).length) { toast.error('Fix the errors before exporting this pay event.'); return; }
    const file = buildStpEventCsv(row.event);
    downloadFile(file.content, file.fileName);
    payrollStore.recordExport(row.run.id, {
      id: crypto.randomUUID(), platform: 'stp', exportedAt: new Date().toISOString(), fileName: file.fileName, lineCount: file.rowCount,
    });
    toast.success('Pay event file downloaded.');
  };

  const saveLodgement = () => {
    if (!viewing) return;
    if (!lodgedOn) { toast.error('Enter the date the pay event was lodged.'); return; }
    try {
      complianceStore.recordStpLodgement({
        runId: viewing.run.id, lodgedOn, receiptNumber: receipt.trim() || undefined, recordedBy: getPayrollOperator(),
      });
      toast.success(lodgedOn <= viewing.run.paymentDate ? 'Lodgement recorded — on time.' : 'Lodgement recorded as late.');
      setViewing(null);
    } catch {
      toast.error('The lodgement could not be saved. Nothing was recorded.');
    }
  };

  const toggleFinalisation = (start: string, done: boolean) => {
    try {
      if (done) complianceStore.clearStpFinalisation(start);
      else complianceStore.recordStpFinalisation({ financialYearStart: start, finalisedOn: today, declaredBy: getPayrollOperator() });
      toast.success(done ? 'Finalisation record removed.' : 'Finalisation recorded.');
    } catch {
      toast.error('The finalisation could not be saved.');
    }
  };

  const viewingFinal = viewing && viewing.status !== 'not_ready';
  const viewingRecord = viewing ? complianceStore.stpLodgement(viewing.run.id) : undefined;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Send className="h-4 w-4" />STP pay events</CardTitle>
          <CardDescription className="max-w-3xl">
            Each approved pay run creates a Single Touch Payroll Phase 2 pay event, due on or before payday. Check it,
            download the file for your STP sending service, then record the ATO receipt. Lodgement itself happens in
            your sending service, not here.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pay run</TableHead>
                  <TableHead>Due (payday)</TableHead>
                  <TableHead className="text-right">Payees</TableHead>
                  <TableHead className="text-right">Gross</TableHead>
                  <TableHead className="text-right">PAYG withheld</TableHead>
                  <TableHead className="text-right">Super liability</TableHead>
                  <TableHead>Checks</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && (
                  <TableRow><TableCell colSpan={9} className="py-10 text-center text-sm text-muted-foreground">
                    Pay events appear here once a pay run is created.
                  </TableCell></TableRow>
                )}
                {rows.map((row) => {
                  const view = statusView[row.status];
                  const errors = errorsOf(row).length;
                  const warnings = row.issues.length - errors;
                  return (
                    <TableRow key={row.run.id}>
                      <TableCell className="font-medium min-w-[180px]">{row.run.name}</TableCell>
                      <TableCell className="text-sm whitespace-nowrap">{formatAuDate(row.run.paymentDate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.event.payees.length}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.event.totals.gross)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.event.totals.paygWithheld)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.event.totals.superLiability)}</TableCell>
                      <TableCell>
                        <PayrollStatusPill tone={errors ? 'action' : warnings ? 'attention' : 'ok'}>
                          {errors ? `${errors} error${errors === 1 ? '' : 's'}` : warnings ? `${warnings} warning${warnings === 1 ? '' : 's'}` : 'Passed'}
                        </PayrollStatusPill>
                      </TableCell>
                      <TableCell><PayrollStatusPill tone={view.tone}>{view.label}</PayrollStatusPill></TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <Button variant="outline" size="sm" onClick={() => open(row)}>Review</Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {years.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><FileCheck2 className="h-4 w-4" />End-of-year finalisation</CardTitle>
            <CardDescription>
              Make the finalisation declaration in your STP sending service by 14 July so employees' income statements
              show as tax ready, then record it here.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {years.map((y) => {
              const record = complianceStore.stpFinalisation(y.start);
              const due = finalisationDueDate(y.start);
              const tone: PayrollTone = record ? 'ok' : today > due ? 'action' : today > y.end ? 'attention' : 'neutral';
              return (
                <div key={y.start} className="rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">Financial year {y.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {record ? `Declared ${formatAuDate(record.finalisedOn)} by ${record.declaredBy}` : `Due ${formatAuDate(due)}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <PayrollStatusPill tone={tone}>
                      {record ? 'Finalised' : today > due ? 'Overdue' : today > y.end ? 'Due' : 'Year in progress'}
                    </PayrollStatusPill>
                    {(record || today > y.end) && (
                      <Button variant="outline" size="sm" onClick={() => toggleFinalisation(y.start, !!record)}>
                        {record ? 'Undo' : 'Record finalisation'}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <PrimaryOffCanvas
        open={!!viewing}
        onClose={() => setViewing(null)}
        title="STP pay event"
        description={viewing ? `${viewing.run.name} · due ${formatAuDate(viewing.run.paymentDate)}` : undefined}
        icon={Send}
        size="3xl"
        actions={[
          { label: 'Close', variant: 'outlined', onClick: () => setViewing(null) },
          ...(viewing ? [{ label: 'Download pay event', variant: 'outlined' as const, icon: <Download className="h-4 w-4" />, onClick: () => exportEvent(viewing) }] : []),
          ...(viewingFinal && !viewingRecord ? [{ label: 'Record lodgement', variant: 'primary' as const, onClick: saveLodgement }] : []),
        ]}
      >
        {viewing && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: 'Payer ABN', value: viewing.event.payer.abn || 'Not set' },
                { label: 'BMS ID', value: viewing.event.payer.bmsId || 'Not set' },
                { label: 'Financial year', value: viewing.event.financialYear },
                { label: 'Payees', value: String(viewing.event.payees.length) },
              ].map((f) => (
                <div key={f.label} className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">{f.label}</p>
                  <p className="text-sm font-medium break-all">{f.value}</p>
                </div>
              ))}
            </div>

            <section>
              <h3 className="text-sm font-medium mb-2">Checks</h3>
              {viewing.issues.length === 0 ? (
                <p className="text-sm text-muted-foreground flex items-center gap-2"><ToneIcon tone="ok" />All checks passed.</p>
              ) : (
                <ul className="rounded-lg border divide-y">
                  {viewing.issues.map((i, idx) => (
                    <li key={idx} className="p-3 text-sm flex items-start gap-2">
                      <ToneIcon tone={i.severity === 'error' ? 'action' : 'attention'} className="mt-0.5" />
                      {i.message}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="text-sm font-medium mb-2">Payee year-to-date amounts</h3>
              <div className="rounded-lg border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Payee</TableHead>
                      <TableHead>Tax treatment</TableHead>
                      <TableHead className="text-right">Salary &amp; wages</TableHead>
                      <TableHead className="text-right">Paid leave</TableHead>
                      <TableHead className="text-right">Allowances</TableHead>
                      <TableHead className="text-right">Overtime</TableHead>
                      <TableHead className="text-right">Lump sums / ETP</TableHead>
                      <TableHead className="text-right">PAYG</TableHead>
                      <TableHead className="text-right">Super liability</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {viewing.event.payees.map((p) => (
                      <TableRow key={p.staffId}>
                        <TableCell className="font-medium whitespace-nowrap">
                          {p.name}
                          <span className="block text-xs text-muted-foreground">{p.payrollId} · {p.incomeStream} · {p.employmentBasis}</span>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{p.taxTreatment}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatMoney(p.ytd.salaryAndWages)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatMoney(p.ytd.paidLeave)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatMoney(p.ytd.allowances)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatMoney(p.ytd.overtime)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatMoney(p.ytd.lumpSums + p.ytd.etp)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatMoney(p.ytd.paygWithheld)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatMoney(p.ytd.superLiability)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>

            {viewingRecord ? (
              <div className="rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">
                  Lodged {formatAuDate(viewingRecord.lodgedOn)}
                  {viewingRecord.receiptNumber ? ` · receipt ${viewingRecord.receiptNumber}` : ''} · recorded by {viewingRecord.recordedBy}
                </p>
                <Button
                  variant="ghost" size="sm"
                  onClick={() => { try { complianceStore.clearStpLodgement(viewing.run.id); setViewing(null); toast.success('Lodgement record removed.'); } catch { toast.error('The record could not be removed.'); } }}
                >
                  Undo
                </Button>
              </div>
            ) : viewingFinal ? (
              <section className="rounded-lg border p-4 space-y-3">
                <h3 className="text-sm font-medium">Record lodgement</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="stp-lodged-on">Date lodged with the ATO</Label>
                    <Input id="stp-lodged-on" type="date" value={lodgedOn} onChange={(e) => setLodgedOn(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="stp-receipt">ATO receipt number (optional)</Label>
                    <Input id="stp-receipt" value={receipt} onChange={(e) => setReceipt(e.target.value)} />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">This keeps a record only. It does not send anything to the ATO.</p>
              </section>
            ) : (
              <p className="text-sm text-muted-foreground">Approve the pay run before lodging its pay event.</p>
            )}
          </div>
        )}
      </PrimaryOffCanvas>
    </div>
  );
}
