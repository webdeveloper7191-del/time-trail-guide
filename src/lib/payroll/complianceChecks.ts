import { PayRun, PayrollSettings, StpSettings } from '@/types/payroll';
import { complianceStore } from './complianceStore';
import { addBusinessDays, superObligationFor } from './paydaySuper';
import { isValidAbn, stpStatusFor, finalisationDueDate } from './stpEvents';
import { financialYearOf, ratesAreCurrent, statutoryRatesFor } from './statutoryRates';
import { eofyFingerprint } from './eofyReconciliation';

/**
 * Payroll compliance overview: one list of checks against Australian tax,
 * super, STP, Fair Work payslip and minimum wage obligations, derived from
 * saved pay runs and settings.
 */

export type ComplianceStatus = 'ok' | 'attention' | 'action';
export type ComplianceArea = 'Tax' | 'Super' | 'Single Touch Payroll' | 'Payslips' | 'Wages' | 'Records';

export interface ComplianceCheck {
  id: string;
  area: ComplianceArea;
  title: string;
  status: ComplianceStatus;
  detail: string;
  /** The rule the check is based on. */
  basis: string;
  /** Hub tab that resolves the check. */
  tab?: 'runs' | 'super' | 'stp' | 'settings' | 'eofy';
}

const money = (n: number) => `$${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const isFinal = (r: PayRun) => (r.status === 'approved' || r.status === 'posted') && !r.reversedAt && !r.reversalOfRunId;

export function buildComplianceChecks(
  runs: PayRun[],
  settings: PayrollSettings,
  stp: StpSettings,
  today: string,
): ComplianceCheck[] {
  const rates = statutoryRatesFor(today);
  const finalRuns = runs.filter(isFinal);
  const checks: ComplianceCheck[] = [];

  // --- Tax ---------------------------------------------------------------
  checks.push(
    !ratesAreCurrent(today)
      ? {
          id: 'tax-tables', area: 'Tax', status: 'action', tab: 'settings',
          title: 'Withholding schedule is out of date',
          detail: `No tax tables are loaded for today's date. The ${rates.label} schedule is being used.`,
          basis: 'ATO Schedule 1 (NAT 1004) changes each 1 July.',
        }
      : settings.taxScale === 'none'
        ? {
            id: 'tax-tables', area: 'Tax', status: 'action', tab: 'settings',
            title: 'PAYG withholding is switched off',
            detail: 'No tax is being withheld from pay runs.',
            basis: 'Employers must withhold PAYG from payments to employees.',
          }
        : !settings.useAtoTaxScales
          ? {
              id: 'tax-tables', area: 'Tax', status: 'attention', tab: 'settings',
              title: 'Simplified tax estimate in use',
              detail: 'Turn on ATO tax scales so withholding follows the published formulas.',
              basis: 'ATO Schedule 1 (NAT 1004).',
            }
          : {
              id: 'tax-tables', area: 'Tax', status: 'ok',
              title: `ATO ${rates.label} withholding schedule applied`,
              detail: `Each pay uses the schedule in force on its payday (from ${rates.from}), including study loan thresholds.`,
              basis: 'ATO Schedule 1 (NAT 1004) and Schedule 8.',
            },
  );

  const latest = finalRuns[0] ?? runs[0];
  const noTfn = latest ? latest.lines.filter((l) => !l.excluded && l.hasTfn === false) : [];
  checks.push({
    id: 'tfn', area: 'Tax', tab: 'runs',
    status: noTfn.length ? 'attention' : 'ok',
    title: noTfn.length ? `${plural(noTfn.length, 'employee')} without a TFN` : 'TFN held for every employee paid',
    detail: noTfn.length
      ? `${noTfn.map((l) => l.staffName).slice(0, 4).join(', ')}${noTfn.length > 4 ? '…' : ''} — withheld at ${rates.noTfnRate * 100}% until a TFN declaration is received.`
      : latest ? `Checked against ${latest.name}.` : 'No pay runs yet.',
    basis: 'No-TFN withholding applies 28 days after an employee starts without quoting a TFN.',
  });

  // --- Super -------------------------------------------------------------
  const superRateLow = settings.superRate < rates.superGuaranteeRate;
  checks.push({
    id: 'sg-rate', area: 'Super', tab: 'settings',
    status: superRateLow ? 'attention' : 'ok',
    title: superRateLow
      ? `Super rate setting (${settings.superRate}%) is below the ${rates.superGuaranteeRate}% minimum`
      : `Super guarantee at ${Math.max(settings.superRate, rates.superGuaranteeRate)}%`,
    detail: superRateLow
      ? `Pay runs paid from ${rates.from} use the ${rates.superGuaranteeRate}% minimum regardless. Update the setting to match.`
      : rates.paydaySuper
        ? `Calculated on qualifying earnings, up to the ${money(rates.maxContributionBaseAnnual ?? 0)} annual maximum contribution base.`
        : 'Calculated on ordinary time earnings.',
    basis: 'Superannuation Guarantee (Administration) Act 1992.',
  });

  const obligations = finalRuns.map((r) => superObligationFor(r, complianceStore.superPayment(r.id), today));
  const overdue = obligations.filter((o) => o.status === 'overdue');
  const late = obligations.filter((o) => o.status === 'paid_late');
  const dueSoon = obligations.filter((o) => o.status === 'due_soon' || o.status === 'upcoming');
  checks.push(
    overdue.length
      ? {
          id: 'super-due', area: 'Super', status: 'action', tab: 'super',
          title: `Super overdue for ${plural(overdue.length, 'pay run')}`,
          detail: `${money(overdue.reduce((s, o) => s + o.amount, 0))} has passed its deadline with no payment recorded. Late super attracts the super guarantee charge.`,
          basis: 'Payday Super: contributions must reach the fund within 7 business days of payday.',
        }
      : dueSoon.length
        ? {
            id: 'super-due', area: 'Super', status: 'attention', tab: 'super',
            title: `Super to pay for ${plural(dueSoon.length, 'pay run')}`,
            detail: `${money(dueSoon.reduce((s, o) => s + o.amount, 0))} outstanding — next deadline ${dueSoon.map((o) => o.dueDate).sort()[0]}.`,
            basis: 'Payday Super: contributions must reach the fund within 7 business days of payday.',
          }
        : {
            id: 'super-due', area: 'Super', status: late.length ? 'attention' : 'ok', tab: 'super',
            title: late.length ? `${plural(late.length, 'pay run')} had super recorded late` : 'No super outstanding',
            detail: late.length
              ? 'Late contributions may need a super guarantee charge assessment.'
              : 'Every approved pay run has its super payment recorded.',
            basis: 'Payday Super: contributions must reach the fund within 7 business days of payday.',
          },
  );

  const noFund = latest
    ? latest.lines.filter((l) => !l.excluded && l.superGuarantee > 0 && !l.superFundName)
    : [];
  checks.push({
    id: 'super-fund', area: 'Super', tab: 'super',
    status: noFund.length ? 'action' : 'ok',
    title: noFund.length ? `${plural(noFund.length, 'employee')} with no super fund on file` : 'Super fund held for every employee owed super',
    detail: noFund.length
      ? `${noFund.map((l) => l.staffName).slice(0, 4).join(', ')}${noFund.length > 4 ? '…' : ''} — request a stapled fund from the ATO if the employee has not chosen one.`
      : latest ? `Checked against ${latest.name}.` : 'No pay runs yet.',
    basis: 'Choice of fund and stapled super fund rules.',
  });

  // --- STP ---------------------------------------------------------------
  const abnOk = isValidAbn(stp.abn);
  checks.push({
    id: 'stp-setup', area: 'Single Touch Payroll', tab: 'settings',
    status: stp.enabled && abnOk && stp.payerName.trim() ? 'ok' : 'action',
    title: stp.enabled && abnOk && stp.payerName.trim() ? 'STP Phase 2 payer details complete' : 'STP payer details incomplete',
    detail: !stp.enabled
      ? 'STP reporting is switched off.'
      : !abnOk
        ? 'The payer ABN is missing or fails the ABN check digit.'
        : !stp.payerName.trim()
          ? 'The payer name is missing.'
          : `ABN ${stp.abn} · BMS ID ${stp.bmsId}.`,
    basis: 'Employers must report payroll to the ATO through STP each payday.',
  });

  const stpStatuses = finalRuns.map((r) => stpStatusFor(r, complianceStore.stpLodgement(r.id), today));
  const stpOverdue = stpStatuses.filter((s) => s === 'overdue').length;
  const stpDue = stpStatuses.filter((s) => s === 'due').length;
  checks.push({
    id: 'stp-events', area: 'Single Touch Payroll', tab: 'stp',
    status: stpOverdue ? 'action' : stpDue ? 'attention' : 'ok',
    title: stpOverdue
      ? `${plural(stpOverdue, 'pay event')} not lodged by payday`
      : stpDue
        ? `${plural(stpDue, 'pay event')} ready to lodge`
        : 'Every pay event has a lodgement recorded',
    detail: stpOverdue || stpDue
      ? 'Export the pay event, lodge it through your STP sending service, then record the receipt.'
      : 'Lodgement dates and receipts are kept against each pay run.',
    basis: 'STP pay events are due on or before payday.',
  });

  const previousFyStart = financialYearOf(`${Number(financialYearOf(today).start.slice(0, 4)) - 1}-07-01`).start;
  const previousFy = financialYearOf(previousFyStart);
  const hadRunsLastFy = finalRuns.some((r) => r.paymentDate >= previousFy.start && r.paymentDate <= previousFy.end);
  if (hadRunsLastFy) {
    const finalised = complianceStore.stpFinalisation(previousFy.start);
    const changed = finalised && finalised.payrollFingerprint !== eofyFingerprint(runs, previousFy.start);
    const due = finalisationDueDate(previousFy.start);
    checks.push({
      id: 'stp-finalisation', area: 'Single Touch Payroll', tab: 'eofy',
      status: changed ? 'attention' : finalised ? 'ok' : today > due ? 'action' : 'attention',
      title: changed ? `${previousFy.label} finalisation needs amendment review` : finalised ? `${previousFy.label} finalisation evidence recorded` : `${previousFy.label} finalisation ${today > due ? 'overdue' : 'due'}`,
      detail: changed ? 'Payroll changed since the evidence snapshot, or the older record has no snapshot. Review with your sending service.' : finalised ? `Recorded for ${finalised.finalisedOn} by ${finalised.declaredBy}.` : `Due ${due}.`,
      basis: 'STP finalisation declarations are due by 14 July.',
    });
  }

  // --- Payslips ----------------------------------------------------------
  const payslipLate = finalRuns.filter((r) => !r.payslipsPublishedAt && today > addBusinessDays(r.paymentDate, 1));
  checks.push({
    id: 'payslips', area: 'Payslips', tab: 'runs',
    status: payslipLate.length ? 'action' : 'ok',
    title: payslipLate.length
      ? `Payslips not issued for ${plural(payslipLate.length, 'pay run')}`
      : 'Payslips issued for every paid run',
    detail: payslipLate.length
      ? `${payslipLate.map((r) => r.name).slice(0, 3).join(', ')}${payslipLate.length > 3 ? '…' : ''} — publish payslips from the pay run.`
      : 'Payslips show employer ABN, pay period, rates, loadings, deductions and super with fund name.',
    basis: 'Fair Work Act s 536: payslips within 1 working day of payday.',
  });

  // --- Wages -------------------------------------------------------------
  const underMinimum = latest
    ? latest.lines.filter((l) => {
        if (l.excluded || !l.baseRate) return false;
        const floor = statutoryRatesFor(latest.paymentDate).nationalMinimumHourly;
        return l.baseRate < floor;
      })
    : [];
  checks.push({
    id: 'minimum-wage', area: 'Wages', tab: 'runs',
    status: underMinimum.length ? 'attention' : 'ok',
    title: underMinimum.length
      ? `${plural(underMinimum.length, 'employee')} paid below the adult national minimum`
      : 'Base rates at or above the national minimum wage',
    detail: underMinimum.length
      ? `${underMinimum.map((l) => `${l.staffName} (${money(l.baseRate)}/h)`).slice(0, 3).join(', ')}${underMinimum.length > 3 ? '…' : ''} — confirm a junior, apprentice, trainee or supported wage rate applies.`
      : `National minimum ${money(statutoryRatesFor(latest?.paymentDate ?? today).nationalMinimumHourly)} per hour for adults; award rates are checked in each pay run.`,
    basis: 'Fair Work Commission Annual Wage Review; intentional underpayment is a criminal offence from 1 January 2025.',
  });

  // --- Records -----------------------------------------------------------
  checks.push({
    id: 'records', area: 'Records',
    status: 'ok',
    title: 'Approved pay runs are kept and cannot be deleted',
    detail: 'Approved and posted runs can only be corrected by reversal, which keeps the original and its audit trail. Export the payroll register each period for your own 7-year archive.',
    basis: 'Fair Work Regulations: employee pay records must be kept for 7 years.',
  });

  return checks;
}

export function complianceSummary(checks: ComplianceCheck[]) {
  return {
    ok: checks.filter((c) => c.status === 'ok').length,
    attention: checks.filter((c) => c.status === 'attention').length,
    action: checks.filter((c) => c.status === 'action').length,
  };
}
