import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrimaryOffCanvas } from '@/components/ui/off-canvas';
import { payrollStore } from '@/lib/payroll/payrollStore';
import { applyAwardLeaveEntry, awardLeaveCatalogue } from '@/lib/payroll/awardLeaveCatalogue';
import { LEAVE_LOADING_METHOD_LABELS, PENALTY_FIELDS, leaveLoadingRules } from '@/lib/payroll/leaveLoadingRules';

/** Pick an award by name and fill its leave-loading rule: loading, day-worker and shiftworker rules, penalties and thresholds. */
export function AwardLookupSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const catalogue = useMemo(() => awardLeaveCatalogue(), []);
  const [search, setSearch] = useState('');
  const [code, setCode] = useState('');
  useEffect(() => { if (open) { setSearch(''); setCode(''); } }, [open]);

  const q = search.trim().toLowerCase();
  const matches = catalogue.filter((e) => !q || e.awardName.toLowerCase().includes(q) || e.awardCode.toLowerCase().includes(q) || e.industry.toLowerCase().includes(q));
  const entry = catalogue.find((e) => e.awardCode === code);
  const settings = payrollStore.getSettings();
  const rules = leaveLoadingRules(settings);
  const existing = entry && rules.find((r) => r.awardCode === entry.awardCode || r.awardName.toLowerCase() === entry.awardName.toLowerCase());

  const apply = () => {
    if (!entry) { toast.error('Choose an award first.'); return; }
    payrollStore.updateSettings({ leaveLoadingRules: applyAwardLeaveEntry(rules, entry) });
    toast.success(`${entry.awardName}: leave loading, penalties and thresholds filled in.`);
    onClose();
  };

  const rows: [string, string][] = entry ? [
    ['Leave loading', `${entry.loadingPct}%`],
    ['Day workers', LEAVE_LOADING_METHOD_LABELS[entry.method]],
    ['Shiftworkers', LEAVE_LOADING_METHOD_LABELS[entry.shiftworkerMethod]],
    ...PENALTY_FIELDS.map((f): [string, string] => [`${f.label} penalty`, entry.penalties[f.key] ? `+${entry.penalties[f.key]}% on the ordinary rate` : 'None']),
    ['Ordinary hours in a week of leave', `${entry.ordinaryWeeklyHours}`],
    ['Weekly cap on loading', entry.weeklyLoadingCap ? `$${entry.weeklyLoadingCap}` : 'No cap'],
    ['Paid on leave taken', entry.payOnLeaveTaken ? 'Yes' : 'No'],
    ['Paid on termination', entry.payOnTermination ? 'Yes' : 'No'],
  ] : [];

  return (
    <PrimaryOffCanvas open={open} onClose={onClose} title="Award lookup" size="lg"
      description="Choose an award by name to fill in its leave loading, penalties and thresholds."
      actions={[{ label: 'Cancel', variant: 'outlined', onClick: onClose }, { label: existing ? 'Replace rule with these figures' : 'Add rule with these figures', variant: 'primary', onClick: apply }]}>
      <div className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="award-lookup-search">Search awards</Label>
          <Input id="award-lookup-search" placeholder="Award name, code or industry" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="award-lookup-select">Award</Label>
          <select id="award-lookup-select" className="w-full rounded-md border bg-background p-2 text-sm" value={code} onChange={(e) => setCode(e.target.value)}>
            <option value="">{matches.length ? 'Select an award' : 'No award matches that search'}</option>
            {matches.map((e) => <option key={e.awardCode} value={e.awardCode}>{e.awardName} ({e.awardCode})</option>)}
          </select>
          <p className="text-xs text-muted-foreground">
            {catalogue.length} awards are held in the award library. For an award or enterprise agreement that is not listed, close this and use "Add an award or enterprise agreement".
          </p>
        </div>

        {entry && (
          <div className="space-y-3" data-testid="award-lookup-preview">
            <div>
              <p className="text-sm font-semibold">{entry.awardName}</p>
              <p className="text-xs text-muted-foreground">{entry.awardCode} · {entry.industry} · rates edition {entry.version}{entry.note ? ` · ${entry.note}` : ''}</p>
            </div>
            <dl className="rounded-lg border divide-y">
              {rows.map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-right font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              {existing
                ? 'This award already has a rule; its business-wide figures will be replaced. Rates set for individual locations are kept.'
                : 'A new rule will be added for this award.'}{' '}
              These are the figures held in the award library. Check them against the current award before relying on them, and edit any that differ.
            </p>
          </div>
        )}
      </div>
    </PrimaryOffCanvas>
  );
}
