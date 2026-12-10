import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrimaryOffCanvas } from '@/components/ui/off-canvas';
import { getPayrollOperator } from '@/lib/payroll/operator';
import { LodgementRecord } from '@/lib/payroll/taxObligationsStore';
import { todayIso } from '@/lib/payroll/statutoryRates';
import { formatMoney } from './PayrollStatusPill';

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  /** Where the operator lodged, e.g. "ATO Online services for business". */
  lodgedWith: string;
  amountDue: number;
  fingerprint: string;
  existing?: LodgementRecord;
  onSave: (record: Omit<LodgementRecord, 'recordedAt'>) => void;
}

/** Records that a return was lodged (and optionally paid) outside the app. */
export function RecordLodgementSheet({ open, onClose, title, description, lodgedWith, amountDue, fingerprint, existing, onSave }: Props) {
  const today = todayIso();
  const [lodgedOn, setLodgedOn] = useState(today);
  const [paidOn, setPaidOn] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');

  useEffect(() => {
    if (!open) return;
    setLodgedOn(existing?.lodgedOn ?? today);
    setPaidOn(existing?.paidOn ?? '');
    setAmount(existing?.amountPaid !== undefined ? String(existing.amountPaid) : String(Math.max(0, amountDue)));
    setReference(existing?.reference ?? '');
  }, [open, existing, amountDue, today]);

  const save = () => {
    try {
      onSave({
        lodgedOn, reference: reference.trim(), fingerprint, recordedBy: getPayrollOperator(),
        paidOn: paidOn || undefined, amountPaid: paidOn ? Number(amount) : undefined,
      });
      toast.success('Lodgement record saved.');
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The record could not be saved.');
    }
  };

  return (
    <PrimaryOffCanvas open={open} onClose={onClose} title={title} description={description} size="lg"
      actions={[{ label: 'Cancel', variant: 'outlined', onClick: onClose }, { label: 'Save record', variant: 'primary', onClick: save }]}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          This records what you lodged in {lodgedWith}. Nothing is sent from here. Amount calculated: {formatMoney(amountDue)}.
        </p>
        <div className="space-y-2">
          <Label htmlFor="lodged-on">Date lodged</Label>
          <Input id="lodged-on" type="date" max={today} value={lodgedOn} onChange={(e) => setLodgedOn(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="lodgement-reference">Receipt or reference number</Label>
          <Input id="lodgement-reference" value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="paid-on">Date paid (leave blank if not yet paid)</Label>
            <Input id="paid-on" type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="amount-paid">Amount paid ($)</Label>
            <Input id="amount-paid" type="number" min="0" step="0.01" value={amount} disabled={!paidOn} onChange={(e) => setAmount(e.target.value)} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">A recorded payment also appears in the payroll journal as a payment from the bank account.</p>
      </div>
    </PrimaryOffCanvas>
  );
}
