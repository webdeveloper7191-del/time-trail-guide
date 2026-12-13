import { StpSettings } from '@/types/payroll';
import { isValidAbn } from './stpEvents';
import { AuState, BusinessTaxDetails } from './taxObligationsStore';

/** Who a return is lodged for: the tenant's identity plus its lodgement registrations. */
export interface LodgingBusiness extends BusinessTaxDetails {
  legalName: string;
  abn: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
}

/**
 * The tenant's legal name, ABN and contact come from the one payroll
 * business set-up (also used for Single Touch Payroll), so every lodgement
 * identifies the tenant the same way.
 */
export function lodgingBusiness(details: BusinessTaxDetails, tenant: StpSettings): LodgingBusiness {
  return {
    ...details,
    legalName: tenant.payerName.trim(),
    abn: tenant.abn.trim(),
    contactName: tenant.contactName.trim(),
    contactPhone: tenant.contactPhone.trim(),
    contactEmail: tenant.contactEmail.trim(),
  };
}

export const formatAbn = (abn: string) => {
  const d = abn.replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}` : abn.trim();
};

/** What is still missing before a return can be lodged; pass a state for a payroll tax return. */
export function businessDetailIssues(business: LodgingBusiness, state?: AuState): string[] {
  const issues: string[] = [];
  if (!business.legalName) issues.push('legal business name');
  if (!business.abn) issues.push('ABN');
  else if (!isValidAbn(business.abn)) issues.push('a valid ABN (the number entered fails the ABN check)');
  if (state && !business.payrollTaxClientNumbers[state]?.trim()) issues.push(`${state} payroll tax client number`);
  return issues;
}

/** Identification lines to enter or confirm in the portal. */
export function lodgingForLines(business: LodgingBusiness, state?: AuState): { label: string; value: string }[] {
  const lines = [
    { label: 'Legal name', value: business.legalName },
    { label: 'ABN', value: formatAbn(business.abn) },
    ...(state
      ? [{ label: `${state} payroll tax client number`, value: business.payrollTaxClientNumbers[state] ?? '' }]
      : [{ label: 'Branch number', value: business.branchNumber }, { label: 'ATO payment reference number', value: business.atoPaymentReference }]),
    { label: 'Contact', value: [business.contactName, business.contactPhone, business.contactEmail].filter(Boolean).join(' · ') },
  ];
  return lines.filter((l) => l.value.trim());
}
