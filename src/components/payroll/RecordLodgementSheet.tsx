import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrimaryOffCanvas } from '@/components/ui/off-canvas';
import { getPayrollOperator } from '@/lib/payroll/operator';
import { LodgementRecord } from '@/lib/payroll/taxObligationsStore';
import { LodgementCheck, LodgementPortal, canLodge } from '@/lib/payroll/lodgementChecks';
import { todayIso } from '@/lib/payroll/statutoryRates';
import { formatMoney } from './PayrollStatusPill';

export interface LodgementFigure { field?: string; label: string; value: string }

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  /** Official portal where the return is submitted. */
  portal: LodgementPortal;
  /** Business details the return is lodged for. */
  lodgingFor?: { label: string; value: string }[];
  /** Figures to enter in the portal, in form order. */
  figures: LodgementFigure[];
  checks: LodgementCheck[];
  amountDue: number;
  fingerprint: string;
  existing?: LodgementRecord;
  onSave: (record: Omit<LodgementRecord, 'recordedAt'>) => void;
}

const checkIcon = {
  ok: <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />,
  warn: <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />,
  block: <XCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />,
};

const Step = ({ n, title, children }: { n: number; title: string; children: React.ReactNode }) => (
  <section className="space-y-3">
    <h3 className="flex items-center gap-2 text-sm font-semibold">
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-xs tabular-nums">{n}</span>{title}
    </h3>
    {children}
  </section>
);

/**
 * Guided lodgement: review the figures, pass the checks, declare, submit in
 * the official portal, then save the receipt and payment. The return itself is
 * submitted in the portal — only registered sending services can transmit it.
 */
export function RecordLodgementSheet({ open, onClose, title, description, portal, lodgingFor = [], figures, checks, amountDue, fingerprint, existing, onSave }: Props) {
  const today = todayIso();
  const [declared, setDeclared] = useState(false);
  const [lodgedOn, setLodgedOn] = useState(today);
  const [paidOn, setPaidOn] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const ready = canLodge(checks);

  useEffect(() => {
    if (!open) return;
    setDeclared(!!existing?.declaredAt);
    setLodgedOn(existing?.lodgedOn ?? today);
    setPaidOn(existing?.paidOn ?? '');
    setAmount(existing?.amountPaid !== undefined ? String(existing.amountPaid) : String(Math.max(0, amountDue)));
    setReference(existing?.reference ?? '');
  }, [open, existing, amountDue, today]);

  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); toast.success('Copied.'); } catch { toast.error('Copying is blocked in this browser.'); }
  };

  const save = () => {
    if (!ready) { toast.error('Resolve the checks marked in red before lodging.'); return; }
    if (!declared) { toast.error('Tick the declaration before saving the lodgement.'); return; }
    try {
      const operator = getPayrollOperator();
      onSave({
        lodgedOn, reference: reference.trim(), fingerprint, recordedBy: operator,
        declaredBy: existing?.declaredBy ?? operator, declaredAt: existing?.declaredAt ?? new Date().toISOString(),
        paidOn: paidOn || undefined, amountPaid: paidOn ? Number(amount) : undefined,
      });
      toast.success('Lodgement saved.');
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The lodgement could not be saved.');
    }
  };

  return (
    <PrimaryOffCanvas open={open} onClose={onClose} title={title} description={description} size="lg"
      actions={[{ label: 'Cancel', variant: 'outlined', onClick: onClose }, { label: 'Save lodgement', variant: 'primary', onClick: save }]}>
      <div className="space-y-6">
        <Step n={1} title="Check the figures are ready">
          <ul className="space-y-2">
            {checks.map((c) => (
              <li key={c.id} className="flex items-start gap-2 text-sm">{checkIcon[c.level]}<span className={c.level === 'block' ? 'text-destructive' : ''}>{c.message}</span></li>
            ))}
          </ul>
        </Step>

        <Step n={2} title="Figures for the return">
          {lodgingFor.length > 0 && (
            <div className="rounded-lg border bg-muted/40 px-3 py-2">
              <p className="text-xs font-medium text-muted-foreground">Lodging for</p>
              <dl className="mt-1 space-y-1">
                {lodgingFor.map((l) => (
                  <div key={l.label} className="flex items-center justify-between gap-3 text-sm">
                    <dt className="text-muted-foreground">{l.label}</dt>
                    <dd className="flex items-center gap-1 text-right font-medium">
                      {l.value}
                      <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`Copy ${l.label}`} onClick={() => copy(l.value)}><Copy className="h-3.5 w-3.5" /></Button>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          <div className="rounded-lg border divide-y">
            {figures.map((f) => (
              <div key={`${f.field}-${f.label}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span>{f.field && <span className="mr-2 inline-block min-w-10 font-semibold">{f.field}</span>}{f.label}</span>
                <span className="flex items-center gap-1 whitespace-nowrap">
                  <span className="tabular-nums font-medium">{f.value}</span>
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`Copy ${f.field ?? f.label}`} onClick={() => copy(f.value.replace(/[$,%]/g, ''))}><Copy className="h-3.5 w-3.5" /></Button>
                </span>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">Amount to pay: <span className="font-medium text-foreground tabular-nums">{formatMoney(amountDue)}</span></p>
        </Step>

        <Step n={3} title="Declaration">
          <div className="flex items-start gap-3">
            <Checkbox id="lodgement-declaration" checked={declared} disabled={!ready} onCheckedChange={(v) => setDeclared(v === true)} />
            <Label htmlFor="lodgement-declaration" className="text-sm font-normal leading-5">
              I declare that these figures are true and correct and that I am authorised to lodge this return for the business.
              {existing?.declaredBy && <span className="block text-xs text-muted-foreground">Declared by {existing.declaredBy}</span>}
            </Label>
          </div>
        </Step>

        <Step n={4} title={`Lodge with ${portal.name}`}>
          <p className="text-sm text-muted-foreground">
            The return is submitted in the official portal, which gives you a receipt. Open it, enter the figures above and submit.
          </p>
          {ready && declared
            ? <Button asChild variant="outline"><a href={portal.url} target="_blank" rel="noopener noreferrer">Open {portal.name}<ExternalLink className="ml-2 h-4 w-4" /></a></Button>
            : <Button variant="outline" disabled>Open {portal.name}<ExternalLink className="ml-2 h-4 w-4" /></Button>}
        </Step>

        <Step n={5} title="Receipt and payment">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="lodged-on">Date lodged</Label>
              <Input id="lodged-on" type="date" max={today} value={lodgedOn} onChange={(e) => setLodgedOn(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lodgement-reference">Receipt or reference number</Label>
              <Input id="lodgement-reference" value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="paid-on">Date paid (leave blank if not yet paid)</Label>
              <Input id="paid-on" type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="amount-paid">Amount paid ($)</Label>
              <Input id="amount-paid" type="number" min="0" step="0.01" value={amount} disabled={!paidOn} onChange={(e) => setAmount(e.target.value)} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">A payment recorded here clears the amount owed in the payroll journal.</p>
        </Step>
      </div>
    </PrimaryOffCanvas>
  );
}
