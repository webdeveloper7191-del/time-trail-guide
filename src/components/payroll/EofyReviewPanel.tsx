import { useState } from 'react';
import { Download, FileCheck2, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PrimaryOffCanvas } from '@/components/ui/off-canvas';
import { PayRun } from '@/types/payroll';
import { payrollStore } from '@/lib/payroll/payrollStore';
import { complianceStore, usePayrollCompliance } from '@/lib/payroll/complianceStore';
import { buildEofyReconciliation, EofyRow, eofyFingerprint, finalisationDateError } from '@/lib/payroll/eofyReconciliation';
import { finalisationDueDate, buildStpPayEvent, validateStpEvent } from '@/lib/payroll/stpEvents';
import { financialYearOf, todayIso } from '@/lib/payroll/statutoryRates';
import { downloadFile } from '@/lib/payroll/accountingExport';
import { toCsv } from '@/lib/payroll/payrollReports';
import { getPayrollOperator } from '@/lib/payroll/operator';
import { formatAuDate, formatMoney, PayrollStatusPill } from './PayrollStatusPill';

export function EofyReviewPanel({ runs, onOpenTab }: { runs: PayRun[]; onOpenTab: (tab: string) => void }) {
  usePayrollCompliance();
  const today = todayIso();
  const current = financialYearOf(today);
  const years = [...new Set([current.start, `${Number(current.start.slice(0, 4)) - 1}-07-01`,
    ...runs.map((r) => financialYearOf(r.paymentDate).start)])].sort().reverse();
  const [start, setStart] = useState(current.start);
  const fy = financialYearOf(start);
  const stp = payrollStore.getStpSettings();
  const inYear = runs.filter((r) => r.paymentDate >= fy.start && r.paymentDate <= fy.end);
  const finalRuns = inYear.filter((r) => r.status === 'approved' || r.status === 'posted');
  const rows = buildEofyReconciliation(runs, start, stp, complianceStore.eofyReported(start), payrollStore.getTaxProfiles().map((p) => p.staffId));
  const fingerprint = eofyFingerprint(runs, start);
  const record = complianceStore.stpFinalisation(start);
  const changed = record && record.payrollFingerprint !== fingerprint;
  const [editing, setEditing] = useState<EofyRow | null>(null);
  const [gross, setGross] = useState('');
  const [payg, setPayg] = useState('');
  const [sup, setSup] = useState('');
  const [source, setSource] = useState('');
  const [recording, setRecording] = useState(false);
  const [date, setDate] = useState(today);
  const [receipt, setReceipt] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const totals = rows.reduce((t, r) => ({ gross: t.gross + r.amounts.gross, payg: t.payg + r.amounts.paygWithheld,
    sup: t.sup + r.amounts.superLiability, sacrifice: t.sacrifice + r.amounts.salarySacrificeSuper }), { gross: 0, payg: 0, sup: 0, sacrifice: 0 });
  const unmatched = rows.filter((r) => r.status === 'not_compared').length;
  const variances = rows.filter((r) => r.status === 'variance').length;
  const errors = finalRuns.reduce((n, run) => n + validateStpEvent(buildStpPayEvent(run, runs, stp), stp).filter((i) => i.severity === 'error').length, 0);
  const checks = [
    { label: 'Pay runs completed', count: inYear.length - finalRuns.length, text: 'draft or in-review runs excluded from totals', tab: 'runs' },
    { label: 'Employee tax declarations', count: rows.filter((r) => r.missingTaxProfile).length, text: 'employees without a saved tax declaration', tab: 'settings' },
    { label: 'STP event checks', count: errors, text: 'errors across approved pay events', tab: 'stp' },
    { label: 'Lodgement evidence', count: finalRuns.filter((r) => !complianceStore.stpLodgement(r.id)).length, text: 'pay events without recorded lodgement evidence', tab: 'stp' },
    { label: 'External amounts compared', count: unmatched + variances, text: `${unmatched} not compared; ${variances} with variances`, tab: '' },
  ];

  const exportReview = () => {
    if (!rows.length) { toast.error('No approved pay-run data for this financial year.'); return; }
    downloadFile(toCsv(rows.map((r) => ({ financialYear: fy.label, employee: r.name, payrollId: r.payrollId,
      ...r.amounts, taxableGross: r.taxableGross, taxScales: r.scales.join('; '), missingTaxDeclaration: r.missingTaxProfile ? 'Yes' : 'No',
      reportedGross: r.reported?.gross ?? '', reportedPayg: r.reported?.payg ?? '', reportedSuper: r.reported?.super ?? '',
      grossVariance: r.variance?.gross ?? '', paygVariance: r.variance?.payg ?? '', superVariance: r.variance?.super ?? '',
      sourceReference: r.reported?.source ?? '', sourceCapturedAt: r.reported?.capturedAt ?? '', comparison: r.status,
    }))), `eofy-reconciliation-${fy.label}.csv`);
    toast.success('Year-end reconciliation downloaded.');
  };
  const saveComparison = () => {
    if (!editing) return;
    if ([gross, payg, sup].some((v) => !v.trim())) { toast.error('Enter all three amounts, including zero where appropriate.'); return; }
    try {
      complianceStore.recordEofyReported(start, editing.staffId, { gross: Number(gross), payg: Number(payg), super: Number(sup), source });
      setEditing(null); toast.success('Sending-service amounts saved for comparison.');
    } catch (e) { toast.error(e instanceof Error ? e.message : 'The comparison could not be saved.'); }
  };
  const saveFinalisation = () => {
    const error = finalisationDateError(start, date, today);
    if (error) { toast.error(error); return; }
    if (!confirmed || !receipt.trim()) { toast.error('Confirm external finalisation and enter its receipt or reference.'); return; }
    try {
      complianceStore.recordStpFinalisation({ financialYearStart: start, finalisedOn: date, declaredBy: getPayrollOperator(),
        receiptNumber: receipt.trim(), payrollFingerprint: fingerprint });
      setRecording(false); toast.success('External finalisation evidence recorded.');
    } catch { toast.error('The finalisation record could not be saved.'); }
  };

  return <div className="space-y-5">
    <Card><CardHeader><div className="flex flex-wrap items-start justify-between gap-4"><div>
      <CardTitle className="text-lg">Year-end & tax review</CardTitle>
      <CardDescription className="mt-1 max-w-3xl">Review approved payroll totals, compare amounts from your STP sending service, then record external finalisation. This is a reconciliation worksheet, not an ATO lodgement file.</CardDescription>
    </div><Button variant="outline" onClick={exportReview} disabled={!rows.length}><Download className="mr-2 h-4 w-4" />Download reconciliation</Button></div></CardHeader>
    <CardContent className="space-y-4"><div className="flex flex-wrap items-center gap-3"><Label htmlFor="eofy-year">Financial year</Label>
      <select id="eofy-year" className="rounded-md border bg-background p-2 text-sm" value={start} onChange={(e) => setStart(e.target.value)}>{years.map((y) => <option key={y} value={y}>{financialYearOf(y).label}</option>)}</select>
      <span className="text-sm text-muted-foreground">By payment date · {finalRuns.length} approved / posted runs · {rows.length} employees</span></div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[['Gross earnings', totals.gross], ['PAYG including lump-sum tax', totals.payg], ['Super guarantee liability', totals.sup], ['Salary sacrifice super', totals.sacrifice]].map(([label, value]) => <div key={label} className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="text-xl font-semibold tabular-nums">{formatMoney(Number(value))}</p></div>)}</div>
      <p className="text-xs text-muted-foreground">Includes signed reversal entries and excludes draft runs. Amounts are from this workspace only; prior-system opening balances, fringe benefits and external adjustments are not included. Review these separately with your payroll adviser.</p>
    </CardContent></Card>
    <Card><CardHeader><CardTitle className="text-base">Before finalisation</CardTitle><CardDescription>These checks support review; they cannot verify what was actually accepted by the ATO.</CardDescription></CardHeader><CardContent className="grid gap-2 sm:grid-cols-2">{checks.map((c) => <div key={c.label} className="rounded-lg border p-3 flex justify-between gap-3"><div><p className="text-sm font-medium">{c.label}</p><p className="text-xs text-muted-foreground mt-1">{c.count} · {c.text}</p>{c.tab && <Button variant="link" size="sm" className="px-0" onClick={() => onOpenTab(c.tab)}>Open {c.tab === 'settings' ? 'payroll settings' : c.tab}</Button>}</div><PayrollStatusPill tone={!rows.length ? 'neutral' : c.count ? 'attention' : 'ok'}>{!rows.length ? 'No data' : c.count ? 'Review' : 'Checked'}</PayrollStatusPill></div>)}</CardContent></Card>
    <div className="rounded-lg border bg-card overflow-x-auto"><Table><TableHeader><TableRow>
      {['Employee / tax scale', 'Gross', 'Taxable earnings', 'PAYG', 'Super liability', 'Variance G / T / S', 'Comparison'].map((h) => <TableHead key={h}>{h}</TableHead>)}
    </TableRow></TableHeader><TableBody>{!rows.length && <TableRow><TableCell colSpan={7} className="text-center py-10 text-muted-foreground">No approved payroll records for {fy.label}.</TableCell></TableRow>}{rows.map((r) => <TableRow key={r.staffId}>
      <TableCell className="min-w-[190px]"><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground">{r.payrollId} · {r.scales.join(', ') || 'Scale not recorded'}</p>{r.missingTaxProfile && <p className="text-xs text-destructive">Tax declaration not saved</p>}</TableCell>
      {[r.amounts.gross, r.taxableGross, r.amounts.paygWithheld, r.amounts.superLiability].map((v, i) => <TableCell key={i} className="tabular-nums whitespace-nowrap">{formatMoney(v)}</TableCell>)}
      <TableCell className="text-xs whitespace-nowrap">{r.variance ? [r.variance.gross, r.variance.payg, r.variance.super].map(formatMoney).join(' / ') : 'Not compared'}</TableCell>
      <TableCell><PayrollStatusPill tone={r.status === 'matched' ? 'ok' : r.status === 'variance' ? 'action' : 'neutral'}>{r.status === 'matched' ? 'Matched' : r.status === 'variance' ? 'Variance' : 'Not compared'}</PayrollStatusPill>
        <Button variant="link" size="sm" className="block px-0" onClick={() => { setEditing(r); setGross(r.reported ? String(r.reported.gross) : ''); setPayg(r.reported ? String(r.reported.payg) : ''); setSup(r.reported ? String(r.reported.super) : ''); setSource(r.reported?.source ?? ''); }}>Compare {r.name}</Button></TableCell>
    </TableRow>)}</TableBody></Table></div>
    <Card><CardHeader><CardTitle className="text-base flex items-center gap-2"><FileCheck2 className="h-4 w-4" />External finalisation evidence</CardTitle><CardDescription>Standard deadline: {formatAuDate(finalisationDueDate(start))}. Confirm any applicable exceptions with your adviser. Recording here does not make employees tax ready in myGov.</CardDescription></CardHeader><CardContent className="space-y-3">
      <PayrollStatusPill tone={changed ? 'attention' : record ? 'ok' : 'neutral'}>{changed ? 'Payroll changed — review amendment' : record ? 'External finalisation recorded' : 'No finalisation evidence'}</PayrollStatusPill>
      {record && <p className="text-sm">Recorded for {formatAuDate(record.finalisedOn)} by {record.declaredBy} · Reference: {record.receiptNumber || 'Not recorded'}</p>}
      {changed && <p className="text-sm text-muted-foreground">Payroll data has changed since the evidence snapshot, or this older record has no snapshot. Review with your sending service before recording an amended finalisation.</p>}
      <Button variant="outline" disabled={today <= fy.end || !rows.length} onClick={() => { setRecording(true); setDate(today); setReceipt(''); setConfirmed(false); }}>{record ? 'Record amended finalisation' : 'Record external finalisation'}</Button>
      {today <= fy.end && <p className="text-xs text-muted-foreground">Year in progress. Evidence can be recorded after 30 June.</p>}
      <a className="text-sm text-primary flex items-center gap-1" href="https://employmenthero.com/blog/preparing-for-eofy/" target="_blank" rel="noreferrer">Year-end preparation reference <ExternalLink className="h-3 w-3" /></a>
      <p className="text-xs text-muted-foreground">Comparisons and evidence save in this browser. Keep your sending-service receipts and payroll records in your secure records system.</p>
    </CardContent></Card>
    <PrimaryOffCanvas open={!!editing} onClose={() => setEditing(null)} title="Compare sending-service amounts" description={editing ? `${editing.name} · ${fy.label}` : ''} size="lg" actions={[{ label: 'Cancel', variant: 'outlined', onClick: () => setEditing(null) }, { label: 'Save comparison', variant: 'primary', onClick: saveComparison }]}>
      <div className="space-y-4"><p className="text-sm text-muted-foreground">Copy this employee's year-to-date figures from an accepted report in your STP sending service. Do not copy payroll figures just to clear a variance.</p>
        {editing && <p className="text-sm">Payroll: gross {formatMoney(editing.amounts.gross)} · PAYG {formatMoney(editing.amounts.paygWithheld)} · SG {formatMoney(editing.amounts.superLiability)}</p>}
        {[['reported-gross', 'Reported gross earnings', gross, setGross], ['reported-payg', 'Reported PAYG withheld', payg, setPayg], ['reported-super', 'Reported super guarantee liability', sup, setSup]].map(([id, label, value, setter]) => <div key={String(id)} className="space-y-1"><Label htmlFor={String(id)}>{String(label)}</Label><Input id={String(id)} type="number" min="0" step="0.01" value={String(value)} onChange={(e) => (setter as (v: string) => void)(e.target.value)} /></div>)}
        <Label htmlFor="reported-source">Sending-service report / receipt reference</Label><Input id="reported-source" value={source} onChange={(e) => setSource(e.target.value)} />
      </div>
    </PrimaryOffCanvas>
    <PrimaryOffCanvas open={recording} onClose={() => setRecording(false)} title="Record external finalisation" description={`Financial year ${fy.label}`} size="lg" actions={[{ label: 'Cancel', variant: 'outlined', onClick: () => setRecording(false) }, { label: 'Save finalisation evidence', variant: 'primary', onClick: saveFinalisation }]}>
      <div className="space-y-4"><p className="text-sm text-muted-foreground">{checks.reduce((n, c) => n + c.count, 0)} review items remain. This records what you completed elsewhere; it does not submit a declaration.</p>
        <Label htmlFor="finalised-date">Date finalised in sending service</Label><Input id="finalised-date" type="date" min={`${Number(start.slice(0, 4)) + 1}-07-01`} max={today} value={date} onChange={(e) => setDate(e.target.value)} />
        <Label htmlFor="finalised-receipt">ATO receipt / sending-service reference</Label><Input id="finalised-receipt" value={receipt} onChange={(e) => setReceipt(e.target.value)} />
        <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-1" />I confirm finalisation was accepted in my sending service and I have retained the receipt.</label>
      </div>
    </PrimaryOffCanvas>
  </div>;
}