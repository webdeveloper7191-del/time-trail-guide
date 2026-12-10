import { useMemo, useState } from 'react';
import { Download, PiggyBank } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PrimaryOffCanvas } from '@/components/ui/off-canvas';
import { PayRun } from '@/types/payroll';
import { complianceStore, usePayrollCompliance } from '@/lib/payroll/complianceStore';
import { buildSuperContributionCsv, superObligationFor, SuperObligation, SuperObligationStatus } from '@/lib/payroll/paydaySuper';
import { downloadFile } from '@/lib/payroll/accountingExport';
import { getPayrollStaffDirectory } from '@/lib/payroll/payrollEmployeeBridge';
import { getPayrollOperator } from '@/lib/payroll/operator';
import { todayIso } from '@/lib/payroll/statutoryRates';
import { PayrollStatusPill, PayrollTone, formatAuDate, formatMoney } from './PayrollStatusPill';

const statusView: Record<SuperObligationStatus, { tone: PayrollTone; label: string }> = {
  not_ready: { tone: 'neutral', label: 'Run not approved' },
  none: { tone: 'neutral', label: 'No super owed' },
  upcoming: { tone: 'neutral', label: 'To pay' },
  due_soon: { tone: 'attention', label: 'Due soon' },
  overdue: { tone: 'action', label: 'Overdue' },
  paid_on_time: { tone: 'ok', label: 'Paid on time' },
  paid_late: { tone: 'attention', label: 'Paid late' },
};

export function SuperPaymentsPanel({ runs }: { runs: PayRun[] }) {
  usePayrollCompliance();
  const today = todayIso();
  const [recording, setRecording] = useState<SuperObligation | null>(null);
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState('');

  const obligations = useMemo(
    () =>
      runs
        .map((r) => superObligationFor(r, complianceStore.superPayment(r.id), today))
        .filter((o) => o.status !== 'none'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runs, today, complianceStore.getSnapshot()],
  );

  const outstanding = obligations.filter((o) => ['upcoming', 'due_soon', 'overdue'].includes(o.status));
  const overdue = obligations.filter((o) => o.status === 'overdue');
  const next = [...outstanding].sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];

  const openRecord = (o: SuperObligation) => {
    setRecording(o);
    setPaidOn(o.record?.paidOn ?? today);
    setReference(o.record?.reference ?? '');
  };

  const save = () => {
    if (!recording) return;
    if (!paidOn) { toast.error('Enter the date the funds received the contributions.'); return; }
    if (paidOn < recording.paymentDate) { toast.error('The date cannot be before payday.'); return; }
    try {
      complianceStore.recordSuperPayment({
        runId: recording.runId,
        paidOn,
        reference: reference.trim() || undefined,
        recordedBy: getPayrollOperator(),
      });
      toast.success(paidOn <= recording.dueDate ? 'Super payment recorded — on time.' : 'Super payment recorded as late.');
      setRecording(null);
    } catch {
      toast.error('The payment could not be saved. Nothing was recorded.');
    }
  };

  const undo = (o: SuperObligation) => {
    try {
      complianceStore.clearSuperPayment(o.runId);
      toast.success('Payment record removed.');
    } catch {
      toast.error('The record could not be removed.');
    }
  };

  const exportFile = (runId: string) => {
    const run = runs.find((r) => r.id === runId);
    if (!run) return;
    const file = buildSuperContributionCsv(run, getPayrollStaffDirectory());
    if (!file.rowCount) { toast.error('No super contributions in this pay run.'); return; }
    downloadFile(file.content, file.fileName);
    toast.success(`Contribution file downloaded for ${file.rowCount} employee${file.rowCount === 1 ? '' : 's'}.`);
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="p-4">
          <p className="text-xs text-muted-foreground">Super outstanding</p>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{formatMoney(outstanding.reduce((s, o) => s + o.amount, 0))}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{outstanding.length} pay run{outstanding.length === 1 ? '' : 's'}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-xs text-muted-foreground">Next deadline</p>
          <p className="text-xl font-semibold tracking-tight">{next ? formatAuDate(next.dueDate) : '—'}</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {next ? (next.businessDaysLeft >= 0 ? `${next.businessDaysLeft} business day${next.businessDaysLeft === 1 ? '' : 's'} left` : 'Deadline passed') : 'Nothing to pay'}
          </p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-xs text-muted-foreground">Overdue</p>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{formatMoney(overdue.reduce((s, o) => s + o.amount, 0))}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{overdue.length ? 'Late super attracts the super guarantee charge' : 'None'}</p>
        </CardContent></Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><PiggyBank className="h-4 w-4" />Payday Super</CardTitle>
          <CardDescription className="max-w-3xl">
            From 1 July 2026 super must reach each employee's fund within 7 business days of payday. Download the
            contribution file, pay it through your super clearing house, then record the date here. Deadlines count
            weekends and national public holidays.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pay run</TableHead>
                  <TableHead>Payday</TableHead>
                  <TableHead>Due</TableHead>
                  <TableHead className="text-right">Employees</TableHead>
                  <TableHead className="text-right">Super guarantee</TableHead>
                  <TableHead className="text-right">Salary sacrifice</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {obligations.length === 0 && (
                  <TableRow><TableCell colSpan={9} className="py-10 text-center text-sm text-muted-foreground">
                    Super appears here once a pay run is created.
                  </TableCell></TableRow>
                )}
                {obligations.map((o) => {
                  const view = statusView[o.status];
                  const final = o.status !== 'not_ready';
                  return (
                    <TableRow key={o.runId}>
                      <TableCell className="font-medium min-w-[180px]">
                        {o.runName}
                        {o.missingFund.length > 0 && (
                          <span className="block text-xs text-muted-foreground">
                            No fund on file: {o.missingFund.slice(0, 2).join(', ')}{o.missingFund.length > 2 ? ` +${o.missingFund.length - 2}` : ''}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">{formatAuDate(o.paymentDate)}</TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {formatAuDate(o.dueDate)}
                        <span className="block text-xs text-muted-foreground">{o.regime === 'payday' ? '7 business days' : 'Quarterly'}</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{o.employees}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(o.superGuarantee)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(o.salarySacrifice)}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium">{formatMoney(o.amount)}</TableCell>
                      <TableCell>
                        <PayrollStatusPill tone={view.tone}>{view.label}</PayrollStatusPill>
                        {o.record && (
                          <span className="block text-xs text-muted-foreground mt-1">
                            {formatAuDate(o.record.paidOn)}{o.record.reference ? ` · ${o.record.reference}` : ''}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <Button variant="ghost" size="sm" onClick={() => exportFile(o.runId)} aria-label={`Download contribution file for ${o.runName}`}>
                          <Download className="h-4 w-4 mr-1" />File
                        </Button>
                        {final && !o.record && <Button variant="outline" size="sm" onClick={() => openRecord(o)}>Record payment</Button>}
                        {o.record && <Button variant="ghost" size="sm" onClick={() => undo(o)}>Undo</Button>}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <PrimaryOffCanvas
        open={!!recording}
        onClose={() => setRecording(null)}
        title="Record super payment"
        description={recording ? `${recording.runName} · ${formatMoney(recording.amount)} due ${formatAuDate(recording.dueDate)}` : undefined}
        icon={PiggyBank}
        size="sm"
        actions={[
          { label: 'Cancel', variant: 'outlined', onClick: () => setRecording(null) },
          { label: 'Save record', variant: 'primary', onClick: save },
        ]}
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="super-paid-on">Date the funds received the contributions</Label>
            <Input id="super-paid-on" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              The deadline is met when the fund receives the money, not when you send it. Allow for your clearing
              house's processing time.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="super-reference">Clearing house reference (optional)</Label>
            <Input id="super-reference" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. batch or receipt number" />
          </div>
          <p className="text-xs text-muted-foreground">
            This keeps a record only. It does not pay the super funds.
          </p>
        </div>
      </PrimaryOffCanvas>
    </div>
  );
}
