import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ForgoneHours, LeavePenaltyRates, PENALTY_FIELDS, forgonePenaltiesFromHours } from '@/lib/payroll/leaveLoadingRules';

interface Props {
  idPrefix: string;
  penalties: LeavePenaltyRates;
  rate: number;
  hours: ForgoneHours;
  onHours: (next: ForgoneHours) => void;
  other: number;
  onOther: (next: number) => void;
  loadingPct: number;
  /** The percentage loading on this leave, after any cap. */
  loadingAmount: number;
}

const money = (n: number) => new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(n);

/** Hours of leave that would have earned each of the award's penalties, priced from the award rule. */
export function ForgonePenaltyInputs({ idPrefix, penalties, rate, hours, onHours, other, onOther, loadingPct, loadingAmount }: Props) {
  const fields = PENALTY_FIELDS.filter((f) => penalties[f.key] > 0);
  const fromHours = forgonePenaltiesFromHours(hours, rate, penalties);
  const total = Math.round((fromHours + other) * 100) / 100;
  return (
    <div className="space-y-3" data-testid={`${idPrefix}-forgone`}>
      <div>
        <p className="text-sm font-medium">Penalties they would have earned</p>
        <p className="text-xs text-muted-foreground">
          Enter the ordinary hours of this leave that would have been worked at each penalty. They are priced at the award's rates.
        </p>
      </div>
      {fields.length === 0 && (
        <p className="text-xs text-muted-foreground">This award rule has no penalty rates. Add them under Payroll Settings → Leave loading, or enter the amount below.</p>
      )}
      <div className="grid grid-cols-2 gap-3">
        {fields.map((f) => (
          <div key={f.key} className="space-y-1">
            <Label htmlFor={`${idPrefix}-${f.hours}`}>{f.label} hours (+{penalties[f.key]}%)</Label>
            <Input id={`${idPrefix}-${f.hours}`} type="number" min="0" step="0.1" value={hours[f.hours] ?? 0}
              onChange={(e) => onHours({ ...hours, [f.hours]: Math.max(0, Number(e.target.value)) })} />
          </div>
        ))}
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-other`}>Other penalties ($)</Label>
          <Input id={`${idPrefix}-other`} type="number" min="0" step="0.01" value={other} onChange={(e) => onOther(Math.max(0, Number(e.target.value)))} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Penalties {money(total)} against {loadingPct}% loading {money(loadingAmount)} — the higher is paid, never both.
      </p>
    </div>
  );
}
