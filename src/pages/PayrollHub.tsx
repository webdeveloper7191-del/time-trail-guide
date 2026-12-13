import { useMemo, useState } from 'react';
import { Plus, Receipt, Trash2 } from 'lucide-react';
import { AdminSidebar } from '@/components/timesheet/AdminSidebar';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useTimesheets } from '@/lib/timesheetStore';
import { BackPayPanel } from '@/components/payroll/BackPayPanel';
import { PayRun, PayRunStatus } from '@/types/payroll';
import { payrollStore, usePayroll } from '@/lib/payroll/payrollStore';
import { periodContaining } from '@/lib/payroll/payCalendar';
import { PayPeriodApprovalsPanel } from '@/components/payroll/PayPeriodApprovalsPanel';
import { payPeriodApprovalStore, usePayPeriodApprovals } from '@/lib/payroll/payPeriodApprovalStore';
import { NewPayRunPanel } from '@/components/payroll/NewPayRunPanel';
import { PayRunDetailPanel } from '@/components/payroll/PayRunDetailPanel';
import { AccountingIntegrationsPanel } from '@/components/payroll/AccountingIntegrationsPanel';
import { StpSummaryPanel } from '@/components/payroll/StpSummaryPanel';
import { PayrollReportsPanel } from '@/components/payroll/PayrollReportsPanel';
import { CompliancePanel } from '@/components/payroll/CompliancePanel';
import { LodgementCentrePanel } from '@/components/payroll/LodgementCentrePanel';
import { SuperPaymentsPanel } from '@/components/payroll/SuperPaymentsPanel';
import { StpPayEventsPanel } from '@/components/payroll/StpPayEventsPanel';
import { PayrollStatusPill, formatAuDate } from '@/components/payroll/PayrollStatusPill';
import { complianceStore, usePayrollCompliance } from '@/lib/payroll/complianceStore';
import { buildComplianceChecks, complianceSummary } from '@/lib/payroll/complianceChecks';
import { superObligationFor } from '@/lib/payroll/paydaySuper';
import { financialYearOf, todayIso } from '@/lib/payroll/statutoryRates';
import { Link } from 'react-router-dom';
import { Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { useSearchParams } from 'react-router-dom';
import { EofyReviewPanel } from '@/components/payroll/EofyReviewPanel';
import { ActivityStatementPanel } from '@/components/payroll/ActivityStatementPanel';
import { PayrollTaxPanel } from '@/components/payroll/PayrollTaxPanel';
import { PayrollJournalPanel } from '@/components/payroll/PayrollJournalPanel';

const currency = (n: number) => `$${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const statusVariant: Record<PayRunStatus, 'default' | 'secondary' | 'outline'> = {
  draft: 'outline',
  review: 'secondary',
  approved: 'default',
  posted: 'default',
};

export default function PayrollHub() {
  usePayroll();
  usePayPeriodApprovals();
  const timesheets = useTimesheets();
  const runs = payrollStore.getRuns();
  const pendingApprovals = payPeriodApprovalStore.byStatus('pending').length;
  const settings = payrollStore.getSettings();
  const calendar = payrollStore.getCalendar(settings.defaultCalendarId);
  const stp = payrollStore.getStpSettings();
  const [newOpen, setNewOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selected: PayRun | null = useMemo(
    () => runs.find((r) => r.id === selectedId) ?? null,
    [runs, selectedId],
  );

  usePayrollCompliance();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') || 'runs';
  const setTab = (value: string) => setSearchParams((previous) => { const next = new URLSearchParams(previous); next.set('tab', value); return next; });
  const today = todayIso();
  const fy = financialYearOf(today);
  const isFinal = (r: PayRun) => r.status === 'approved' || r.status === 'posted';
  const ytd = runs
    .filter((r) => isFinal(r) && r.paymentDate >= fy.start && r.paymentDate <= fy.end)
    .reduce((s, r) => s + r.totals.grossPay, 0);
  const pending = runs.filter((r) => r.status === 'draft' || r.status === 'review').length;
  const compliance = complianceSummary(buildComplianceChecks(runs, settings, stp, today));
  const nextSuper = runs
    .map((r) => superObligationFor(r, complianceStore.superPayment(r.id), today))
    .filter((o) => ['upcoming', 'due_soon', 'overdue'].includes(o.status))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];

  return (
    <div className="flex min-h-screen bg-background">
      <AdminSidebar />
      <main className="flex-1 min-w-0 p-8">
        <div className="max-w-7xl mx-auto">
          <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">Payroll</h1>
              <p className="text-muted-foreground mt-1">
                Turn approved timesheets into pay runs, then stay on top of tax, Payday Super and Single Touch Payroll deadlines.
              </p>
            </div>
            <Button onClick={() => setNewOpen(true)}><Plus className="h-4 w-4 mr-2" />New pay run</Button>
          </header>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Awaiting approval</p>
                <p className="text-xl font-semibold tracking-tight tabular-nums">{pending}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {timesheets.filter((t) => t.status === 'approved').length} approved timesheets available
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Gross paid {fy.label}</p>
                <p className="text-xl font-semibold tracking-tight tabular-nums">{currency(ytd)}</p>
                <p className="text-xs text-muted-foreground mt-0.5">Approved and posted pay runs</p>
              </CardContent>
            </Card>
            <Card className="cursor-pointer transition-colors hover:bg-muted/50" onClick={() => setTab('super')}>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Next super deadline</p>
                <p className="text-xl font-semibold tracking-tight">{nextSuper ? formatAuDate(nextSuper.dueDate) : 'Nothing due'}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {nextSuper ? `${currency(nextSuper.amount)} · ${nextSuper.runName}` : 'No super outstanding'}
                </p>
              </CardContent>
            </Card>
            <Card className="cursor-pointer transition-colors hover:bg-muted/50" onClick={() => setTab('compliance')}>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Compliance</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {compliance.action > 0 && <PayrollStatusPill tone="action">{compliance.action} action needed</PayrollStatusPill>}
                  {compliance.attention > 0 && <PayrollStatusPill tone="attention">{compliance.attention} to review</PayrollStatusPill>}
                  {compliance.action === 0 && compliance.attention === 0 && <PayrollStatusPill tone="ok">All checks passed</PayrollStatusPill>}
                </div>
                <p className="text-xs text-muted-foreground mt-1.5">Tax, super, STP and payslips</p>
              </CardContent>
            </Card>
          </div>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="h-auto flex-wrap justify-start">
              <TabsTrigger value="runs">Pay runs</TabsTrigger>
              <TabsTrigger value="compliance">Compliance</TabsTrigger>
              <TabsTrigger value="super">Super</TabsTrigger>
              <TabsTrigger value="stp">Single Touch Payroll</TabsTrigger>
              <TabsTrigger value="lodgements">Lodgements</TabsTrigger>
              <TabsTrigger value="payg">PAYG &amp; activity statement</TabsTrigger>
              <TabsTrigger value="payroll-tax">Payroll tax</TabsTrigger>
              <TabsTrigger value="eofy">Year-end & tax</TabsTrigger>
              <TabsTrigger value="backpay">Back pay</TabsTrigger>
              <TabsTrigger value="approvals">Period approvals{pendingApprovals ? ` (${pendingApprovals})` : ''}</TabsTrigger>
              <TabsTrigger value="journal">Payroll journal</TabsTrigger>
              <TabsTrigger value="accounting">Accounting exports</TabsTrigger>
              <TabsTrigger value="reports">Reports</TabsTrigger>
              <TabsTrigger value="settings">Settings</TabsTrigger>
            </TabsList>

            <TabsContent value="backpay" className="mt-4">
              <BackPayPanel timesheets={timesheets} />
            </TabsContent>

            <TabsContent value="runs" className="mt-4">
              <div className="rounded-lg border overflow-hidden bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pay run</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead>Payment date</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Employees</TableHead>
                      <TableHead className="text-right">Gross</TableHead>
                      <TableHead className="text-right">PAYG</TableHead>
                      <TableHead className="text-right">Super</TableHead>
                      <TableHead className="text-right">Net</TableHead>
                      <TableHead className="w-20" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {runs.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={10} className="py-12 text-center">
                          <Receipt className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
                          <p className="text-sm text-muted-foreground">No pay runs yet. Create one from approved timesheets.</p>
                        </TableCell>
                      </TableRow>
                    )}
                    {runs.map((r) => (
                      <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelectedId(r.id)}>
                        <TableCell className="font-medium">{r.name}<span className="block text-xs text-muted-foreground">{r.id} · {r.cycle}</span></TableCell>
                        <TableCell className="text-sm whitespace-nowrap">{formatAuDate(r.periodStart)} – {formatAuDate(r.periodEnd)}</TableCell>
                        <TableCell className="text-sm whitespace-nowrap">{formatAuDate(r.paymentDate)}</TableCell>
                        <TableCell><Badge variant={statusVariant[r.status]} className="capitalize">{r.status}</Badge></TableCell>
                        <TableCell className="text-right tabular-nums">{r.totals.headcount}</TableCell>
                        <TableCell className="text-right tabular-nums">{currency(r.totals.grossPay)}</TableCell>
                        <TableCell className="text-right tabular-nums">{currency(r.totals.paygTax)}</TableCell>
                        <TableCell className="text-right tabular-nums">{currency(r.totals.superGuarantee)}</TableCell>
                        <TableCell className="text-right tabular-nums font-medium">{currency(r.totals.netPay)}</TableCell>
                        <TableCell>
                          {!isFinal(r) && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={(e) => { e.stopPropagation(); payrollStore.deleteRun(r.id); toast.success('Pay run deleted.'); }}
                              aria-label={`Delete ${r.name}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </TabsContent>

            <TabsContent value="approvals" className="mt-4">
              <PayPeriodApprovalsPanel onCreateRunFor={() => setNewOpen(true)} />
            </TabsContent>

            <TabsContent value="accounting" className="mt-4">
              <AccountingIntegrationsPanel runs={runs} />
            </TabsContent>

            <TabsContent value="reports" className="mt-4">
              <PayrollReportsPanel runs={runs} />
            </TabsContent>

            <TabsContent value="compliance" className="mt-4">
              <CompliancePanel runs={runs} onOpenTab={setTab} />
            </TabsContent>

            <TabsContent value="super" className="mt-4">
              <SuperPaymentsPanel runs={runs} />
            </TabsContent>

            <TabsContent value="stp" className="mt-4 space-y-6">
              <StpPayEventsPanel runs={runs} onOpenYearEnd={() => setTab('eofy')} />
              <StpSummaryPanel runs={runs} />
            </TabsContent>

            <TabsContent value="lodgements" className="mt-4">
              <LodgementCentrePanel runs={runs} onOpenTab={setTab} />
            </TabsContent>

            <TabsContent value="payg" className="mt-4">
              <ActivityStatementPanel runs={runs} />
            </TabsContent>

            <TabsContent value="payroll-tax" className="mt-4">
              <PayrollTaxPanel runs={runs} />
            </TabsContent>

            <TabsContent value="journal" className="mt-4">
              <PayrollJournalPanel runs={runs} onOpenTab={setTab} />
            </TabsContent>

            <TabsContent value="eofy" className="mt-4">
              <EofyReviewPanel runs={runs} onOpenTab={setTab} />
            </TabsContent>

            <TabsContent value="settings" className="mt-4">
              <Card>
                <CardContent className="p-6 space-y-4">
                  <div>
                    <h2 className="text-base font-semibold">Payroll configuration</h2>
                    <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
                      Pay calendars, calculation rules, accounting account mappings and STP Phase 2 payer details are
                      managed in Settings and applied to every pay run generated here.
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      { label: 'Default pay calendar', value: calendar ? `${calendar.name}` : 'Not set' },
                      { label: 'Current period', value: calendar ? `${periodContaining(calendar).periodStart} → ${periodContaining(calendar).periodEnd}` : '—' },
                      { label: 'Super guarantee', value: `${settings.superRate}%` },
                      { label: 'STP Phase 2', value: stp.enabled ? `Enabled · ABN ${stp.abn || 'not set'}` : 'Disabled' },
                    ].map((i) => (
                      <div key={i.label} className="rounded-lg border p-3">
                        <p className="text-xs text-muted-foreground">{i.label}</p>
                        <p className="text-sm font-medium">{i.value}</p>
                      </div>
                    ))}
                  </div>
                  <Button asChild><Link to="/settings/payroll"><Settings2 className="h-4 w-4 mr-2" />Open payroll settings</Link></Button>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      </main>

      <NewPayRunPanel
        open={newOpen}
        onClose={() => setNewOpen(false)}
        timesheets={timesheets}
        onCreated={(id) => setSelectedId(id)}
      />
      <PayRunDetailPanel run={selected} open={!!selected} onClose={() => setSelectedId(null)} />
    </div>
  );
}
