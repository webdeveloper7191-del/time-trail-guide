import { useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { locations as businessLocations } from '@/data/mockTimesheets';
import { mockLocations } from '@/data/mockLocationData';
import { payrollStore, usePayroll } from '@/lib/payroll/payrollStore';
import { payrollLocations } from '@/lib/payroll/payrollTax';
import {
  DEFAULT_RULE_KEY, LEAVE_LOADING_METHOD_LABELS, LeaveLoadingMethod, LeaveLoadingOverride, LeaveLoadingRule, leaveLoadingRules,
} from '@/lib/payroll/leaveLoadingRules';

const methods = Object.keys(LEAVE_LOADING_METHOD_LABELS) as LeaveLoadingMethod[];
const ALL = 'all';

export function LeaveLoadingRulesCard() {
  usePayroll();
  const settings = payrollStore.getSettings();
  const enabled = settings.useAwardLeaveLoading !== false;
  const rules = leaveLoadingRules(settings);
  const customised = settings.leaveLoadingRules !== undefined;
  const [scope, setScope] = useState(ALL);
  const [newAward, setNewAward] = useState('');

  const locations = [...businessLocations.map((l) => ({ key: l.id, name: l.name }))];
  [...mockLocations.map((l) => ({ key: l.id, name: l.name })), ...payrollLocations(payrollStore.getRuns())].forEach((l) => { if (!locations.some((x) => x.key === l.key || x.name === l.name)) locations.push(l); });
  const location = locations.find((l) => l.key === scope);
  const byLocation = settings.leaveLoadingByLocation ?? {};
  const overrides = location ? byLocation[location.key] ?? {} : {};
  const overrideCount = (key: string) => Object.values(byLocation[key] ?? {}).filter((o) => Object.keys(o).length).length;

  const setOverride = (ruleKey: string, next: LeaveLoadingOverride | undefined) => {
    if (!location) return;
    const forLocation = { ...overrides };
    if (next && Object.keys(next).length) forLocation[ruleKey] = next; else delete forLocation[ruleKey];
    const all = { ...byLocation };
    if (Object.keys(forLocation).length) all[location.key] = forLocation; else delete all[location.key];
    payrollStore.updateSettings({ leaveLoadingByLocation: Object.keys(all).length ? all : undefined });
  };

  /** Edits apply to the chosen location only, or to the whole business when no location is chosen. */
  const update = (r: LeaveLoadingRule, patch: LeaveLoadingOverride) => {
    if (location) setOverride(r.id, { ...overrides[r.id], ...patch });
    else payrollStore.updateSettings({ leaveLoadingRules: rules.map((x) => (x.id === r.id ? { ...x, ...patch } : x)) });
  };

  const addAward = () => {
    const name = newAward.trim();
    if (!name) { toast.error('Enter the award or agreement name.'); return; }
    if (rules.some((r) => r.awardName.toLowerCase() === name.toLowerCase())) { toast.error('That award is already listed.'); return; }
    payrollStore.updateSettings({
      leaveLoadingRules: [...rules, {
        id: `custom-${Date.now()}`, awardCode: 'Added by you', awardName: name, match: [name.toLowerCase()], loadingPct: 17.5,
        method: 'loading_only', shiftworkerMethod: 'loading_only', payOnLeaveTaken: true, payOnTermination: true,
      }],
    });
    setNewAward('');
    toast.success(`${name} added. Set its loading and rules in the table.`);
  };

  const methodSelect = (r: LeaveLoadingRule, shown: LeaveLoadingRule, field: 'method' | 'shiftworkerMethod', label: string) => (
    <Select value={shown[field]} onValueChange={(v) => update(r, { [field]: v as LeaveLoadingMethod })} disabled={!enabled}>
      <SelectTrigger className="h-9 min-w-[190px]" aria-label={`${label} for ${r.awardName}`}><SelectValue /></SelectTrigger>
      <SelectContent>{methods.map((m) => <SelectItem key={m} value={m}>{LEAVE_LOADING_METHOD_LABELS[m]}</SelectItem>)}</SelectContent>
    </Select>
  );

  const defaultOverride = overrides[DEFAULT_RULE_KEY]?.loadingPct;

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <CardTitle className="text-base">Leave loading by award and location</CardTitle>
            <CardDescription className="mt-1 max-w-3xl">
              Each employee's annual leave loading follows the award on their staff record. Set the business-wide rate for each award,
              then choose a location to give it its own rate — for example where an enterprise agreement pays more at one site.
            </CardDescription>
          </div>
          <div className="flex items-center gap-3">
            {customised && !location && (
              <Button variant="outline" size="sm" onClick={() => { payrollStore.updateSettings({ leaveLoadingRules: undefined }); toast.success('Award leave loading rules reset.'); }}>
                <RotateCcw className="h-4 w-4 mr-2" />Reset to award defaults
              </Button>
            )}
            <div className="flex items-center gap-2">
              <span className="text-sm">Use award rules</span>
              <Switch checked={enabled} onCheckedChange={(v) => payrollStore.updateSettings({ useAwardLeaveLoading: v })} aria-label="Use award leave loading rules" />
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <Label htmlFor="leave-loading-scope">Rates for</Label>
          <select id="leave-loading-scope" className="rounded-md border bg-background p-2 text-sm" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value={ALL}>All locations (business-wide)</option>
            {locations.map((l) => <option key={l.key} value={l.key}>{l.name}{overrideCount(l.key) ? ` — ${overrideCount(l.key)} own rate${overrideCount(l.key) === 1 ? '' : 's'}` : ''}</option>)}
          </select>
          {location && (
            <span className="text-sm text-muted-foreground">
              Changes here apply only to employees paid at {location.name}. Everything else follows the business-wide rate.
            </span>
          )}
        </div>

        <div className="rounded-lg border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Award</TableHead>
                <TableHead>Loading %</TableHead>
                <TableHead>Day workers</TableHead>
                <TableHead>Shiftworkers</TableHead>
                <TableHead>On leave taken</TableHead>
                <TableHead>On termination</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.map((r) => {
                const own = location ? overrides[r.id] : undefined;
                const hasOwn = !!own && Object.keys(own).length > 0;
                const shown = { ...r, ...own };
                return (
                  <TableRow key={r.id} className={enabled ? '' : 'opacity-60'}>
                    <TableCell className="min-w-[220px]">
                      <p className="text-sm font-medium">{r.awardName}</p>
                      <p className="text-xs text-muted-foreground">{r.awardCode}{r.note ? ` · ${r.note}` : ''}</p>
                      {location && <Badge variant={hasOwn ? 'default' : 'secondary'} className="mt-1 font-normal">{hasOwn ? `Own rate for ${location.name}` : 'Business-wide rate'}</Badge>}
                    </TableCell>
                    <TableCell>
                      <Input type="number" step="0.5" min="0" className="h-9 w-20" disabled={!enabled} aria-label={`Loading percentage for ${r.awardName}`}
                        value={shown.loadingPct} onChange={(e) => update(r, { loadingPct: Math.max(0, Number(e.target.value)) })} />
                    </TableCell>
                    <TableCell>{methodSelect(r, shown, 'method', 'Day worker rule')}</TableCell>
                    <TableCell>{methodSelect(r, shown, 'shiftworkerMethod', 'Shiftworker rule')}</TableCell>
                    <TableCell><Switch checked={shown.payOnLeaveTaken} disabled={!enabled} onCheckedChange={(v) => update(r, { payOnLeaveTaken: v })} aria-label={`Pay loading on leave taken for ${r.awardName}`} /></TableCell>
                    <TableCell><Switch checked={shown.payOnTermination} disabled={!enabled} onCheckedChange={(v) => update(r, { payOnTermination: v })} aria-label={`Pay loading on termination for ${r.awardName}`} /></TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {hasOwn && <Button variant="ghost" size="sm" onClick={() => setOverride(r.id, undefined)} aria-label={`Use business-wide rate for ${r.awardName}`}>Use business-wide</Button>}
                      {!location && r.id.startsWith('custom-') && (
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remove ${r.awardName}`}
                          onClick={() => payrollStore.updateSettings({ leaveLoadingRules: rules.filter((x) => x.id !== r.id) })}><Trash2 className="h-4 w-4" /></Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              <TableRow>
                <TableCell className="min-w-[220px]">
                  <p className="text-sm font-medium">Employees without an award rule</p>
                  <p className="text-xs text-muted-foreground">No award on the staff record, or an award not listed above</p>
                  {location && <Badge variant={defaultOverride !== undefined ? 'default' : 'secondary'} className="mt-1 font-normal">{defaultOverride !== undefined ? `Own rate for ${location.name}` : 'Business-wide rate'}</Badge>}
                </TableCell>
                <TableCell>
                  <Input type="number" step="0.5" min="0" className="h-9 w-20" aria-label="Loading percentage for employees without an award rule"
                    value={defaultOverride ?? settings.annualLeaveLoadingPct}
                    onChange={(e) => {
                      const pct = Math.max(0, Number(e.target.value));
                      if (location) setOverride(DEFAULT_RULE_KEY, { loadingPct: pct }); else payrollStore.updateSettings({ annualLeaveLoadingPct: pct });
                    }} />
                </TableCell>
                <TableCell colSpan={4} className="text-xs text-muted-foreground">Loading only. When it is paid follows Leave &amp; termination pay above.</TableCell>
                <TableCell className="text-right">
                  {defaultOverride !== undefined && <Button variant="ghost" size="sm" onClick={() => setOverride(DEFAULT_RULE_KEY, undefined)}>Use business-wide</Button>}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>

        {!location && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="new-award-name">Add an award or enterprise agreement</Label>
              <Input id="new-award-name" className="w-80 max-w-full" placeholder="Name exactly as on the staff record" value={newAward} onChange={(e) => setNewAward(e.target.value)} />
            </div>
            <Button variant="outline" onClick={addAward}><Plus className="h-4 w-4 mr-2" />Add award</Button>
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          "Higher of loading or penalties" pays the weekend and shift penalties the employee would have earned instead of the percentage
          when those are greater; you enter that amount when adding the leave payment to a pay run. An employee's location is the one on
          their pay run line. The listed awards start at the usual 17.5% — replace them with the rates in your award or enterprise
          agreement, which can differ.
        </p>
      </CardContent>
    </Card>
  );
}
