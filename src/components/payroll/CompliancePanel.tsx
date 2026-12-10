import { useMemo } from 'react';
import { ArrowRight, Landmark, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PayRun } from '@/types/payroll';
import { payrollStore } from '@/lib/payroll/payrollStore';
import { usePayrollCompliance } from '@/lib/payroll/complianceStore';
import { buildComplianceChecks, complianceSummary, ComplianceArea, ComplianceCheck } from '@/lib/payroll/complianceChecks';
import { statutoryRatesFor, todayIso } from '@/lib/payroll/statutoryRates';
import { PayrollStatusPill, ToneIcon, formatAuDate, formatMoney } from './PayrollStatusPill';

const AREAS: ComplianceArea[] = ['Tax', 'Super', 'Single Touch Payroll', 'Payslips', 'Wages', 'Records'];
const statusLabel = { ok: 'Compliant', attention: 'Review', action: 'Action needed' } as const;

export function CompliancePanel({ runs, onOpenTab }: { runs: PayRun[]; onOpenTab: (tab: string) => void }) {
  usePayrollCompliance();
  const settings = payrollStore.getSettings();
  const stp = payrollStore.getStpSettings();
  const today = todayIso();
  const checks = useMemo(() => buildComplianceChecks(runs, settings, stp, today), [runs, settings, stp, today]);
  const summary = complianceSummary(checks);
  const rates = statutoryRatesFor(today);

  const facts = [
    { label: 'Tax schedule', value: `ATO ${rates.label}`, note: `Payments from ${formatAuDate(rates.from)}` },
    { label: 'Super guarantee', value: `${rates.superGuaranteeRate}%`, note: rates.paydaySuper ? 'Of qualifying earnings, each payday' : 'Of ordinary time earnings' },
    {
      label: 'Maximum contribution base',
      value: formatMoney(rates.maxContributionBaseAnnual ?? rates.maxContributionBaseQuarterly ?? 0),
      note: rates.paydaySuper ? 'Per employee, per financial year' : 'Per employee, per quarter',
    },
    { label: 'Super deadline', value: rates.paydaySuper ? '7 business days' : '28 days after quarter', note: rates.paydaySuper ? 'After each payday' : 'Quarterly' },
    { label: 'Study loan threshold', value: formatMoney(rates.stslBands[0].from), note: 'Annual income before repayments start' },
    { label: 'Adult minimum wage', value: `${formatMoney(rates.nationalMinimumHourly)}/h`, note: 'National minimum' },
    { label: 'Redundancy tax-free', value: formatMoney(rates.redundancyTaxFreeBase), note: `Plus ${formatMoney(rates.redundancyTaxFreePerYear)} per year of service` },
    { label: 'ETP cap', value: formatMoney(rates.etpCap), note: 'Life benefit termination payments' },
  ];

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        {([
          { tone: 'action', label: 'Action needed', value: summary.action },
          { tone: 'attention', label: 'To review', value: summary.attention },
          { tone: 'ok', label: 'Compliant', value: summary.ok },
        ] as const).map((s) => (
          <Card key={s.label}>
            <CardContent className="p-4 flex items-center gap-3">
              <ToneIcon tone={s.tone} className="h-5 w-5" />
              <div>
                <p className="text-2xl font-semibold tracking-tight tabular-nums">{s.value}</p>
                <p className="text-xs text-muted-foreground">{s.label}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><ShieldCheck className="h-4 w-4" />Compliance checks</CardTitle>
          <CardDescription>Checked against your saved pay runs and payroll settings as at {formatAuDate(today)}.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {AREAS.map((area) => {
            const items = checks.filter((c) => c.area === area);
            if (!items.length) return null;
            return (
              <section key={area}>
                <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-2">{area}</h3>
                <ul className="rounded-lg border divide-y">
                  {items.map((c: ComplianceCheck) => (
                    <li key={c.id} className="p-4 flex flex-wrap items-start gap-3">
                      <ToneIcon tone={c.status} className="mt-0.5" />
                      <div className="flex-1 min-w-[220px]">
                        <p className="text-sm font-medium">{c.title}</p>
                        <p className="text-sm text-muted-foreground mt-0.5">{c.detail}</p>
                        <p className="text-xs text-muted-foreground mt-1.5">{c.basis}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <PayrollStatusPill tone={c.status}>{statusLabel[c.status]}</PayrollStatusPill>
                        {c.tab && c.status !== 'ok' && (
                          <Button variant="outline" size="sm" onClick={() => onOpenTab(c.tab!)}>
                            Open<ArrowRight className="h-3.5 w-3.5 ml-1" />
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Landmark className="h-4 w-4" />Rates in force today</CardTitle>
          <CardDescription>
            Statutory figures are dated, so each pay run uses the rates that apply on its own payday.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {facts.map((f) => (
              <div key={f.label} className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{f.label}</p>
                <p className="text-base font-semibold tracking-tight">{f.value}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{f.note}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground mt-4 max-w-3xl">
            These checks support your payroll process and are not tax or legal advice. Confirm award coverage, state
            payroll tax and workers compensation with your adviser.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
