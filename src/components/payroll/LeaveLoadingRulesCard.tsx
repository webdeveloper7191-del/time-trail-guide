import { RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { payrollStore, usePayroll } from '@/lib/payroll/payrollStore';
import {
  LEAVE_LOADING_METHOD_LABELS, LeaveLoadingMethod, LeaveLoadingRule, leaveLoadingRules,
} from '@/lib/payroll/leaveLoadingRules';

const methods = Object.keys(LEAVE_LOADING_METHOD_LABELS) as LeaveLoadingMethod[];

export function LeaveLoadingRulesCard() {
  usePayroll();
  const settings = payrollStore.getSettings();
  const enabled = settings.useAwardLeaveLoading !== false;
  const rules = leaveLoadingRules(settings);
  const customised = settings.leaveLoadingRules !== undefined;

  const update = (id: string, patch: Partial<LeaveLoadingRule>) =>
    payrollStore.updateSettings({ leaveLoadingRules: rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) });

  const methodSelect = (r: LeaveLoadingRule, field: 'method' | 'shiftworkerMethod', label: string) => (
    <Select value={r[field]} onValueChange={(v) => update(r.id, { [field]: v as LeaveLoadingMethod })} disabled={!enabled}>
      <SelectTrigger className="h-9 min-w-[190px]" aria-label={`${label} for ${r.awardName}`}><SelectValue /></SelectTrigger>
      <SelectContent>{methods.map((m) => <SelectItem key={m} value={m}>{LEAVE_LOADING_METHOD_LABELS[m]}</SelectItem>)}</SelectContent>
    </Select>
  );

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <CardTitle className="text-base">Leave loading by award</CardTitle>
            <CardDescription className="mt-1 max-w-3xl">
              Each employee's annual leave loading follows the award on their staff record. Employees with no award, or an award not
              listed here, use the default loading in Leave &amp; termination pay.
            </CardDescription>
          </div>
          <div className="flex items-center gap-3">
            {customised && (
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
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.map((r) => (
                <TableRow key={r.id} className={enabled ? '' : 'opacity-60'}>
                  <TableCell className="min-w-[220px]">
                    <p className="text-sm font-medium">{r.awardName}</p>
                    <p className="text-xs text-muted-foreground">{r.awardCode}{r.note ? ` · ${r.note}` : ''}</p>
                  </TableCell>
                  <TableCell>
                    <Input type="number" step="0.5" min="0" className="h-9 w-20" disabled={!enabled} aria-label={`Loading percentage for ${r.awardName}`}
                      value={r.loadingPct} onChange={(e) => update(r.id, { loadingPct: Math.max(0, Number(e.target.value)) })} />
                  </TableCell>
                  <TableCell>{methodSelect(r, 'method', 'Day worker rule')}</TableCell>
                  <TableCell>{methodSelect(r, 'shiftworkerMethod', 'Shiftworker rule')}</TableCell>
                  <TableCell><Switch checked={r.payOnLeaveTaken} disabled={!enabled} onCheckedChange={(v) => update(r.id, { payOnLeaveTaken: v })} aria-label={`Pay loading on leave taken for ${r.awardName}`} /></TableCell>
                  <TableCell><Switch checked={r.payOnTermination} disabled={!enabled} onCheckedChange={(v) => update(r.id, { payOnTermination: v })} aria-label={`Pay loading on termination for ${r.awardName}`} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-xs text-muted-foreground">
          "Higher of loading or penalties" pays the weekend and shift penalties the employee would have earned instead of the percentage
          when those are greater; you enter that amount when adding the leave payment to a pay run. Loading on termination follows the
          Fair Work Act rule that unused leave is paid at what the employee would have received had they taken it. These defaults are a
          starting point — check them against the current award or your enterprise agreement, which can differ.
        </p>
      </CardContent>
    </Card>
  );
}
