import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StpSettings } from '@/types/payroll';
import { payrollStore, usePayroll } from '@/lib/payroll/payrollStore';
import { isValidAbn } from '@/lib/payroll/stpEvents';
import { businessDetailIssues, lodgingBusiness } from '@/lib/payroll/businessTaxDetails';
import { AuState, BusinessTaxDetails, taxObligationsStore, useTaxObligations } from '@/lib/payroll/taxObligationsStore';

type TenantField = 'payerName' | 'abn' | 'contactName' | 'contactPhone' | 'contactEmail';

/**
 * Who a return is lodged for. The legal name, ABN and contact are the
 * tenant's own business details (shared with Single Touch Payroll); the
 * branch, payment reference and state client numbers are lodgement
 * registrations saved beside them.
 */
export function BusinessTaxDetailsCard({ state }: { state?: AuState }) {
  usePayroll();
  const registrations = useTaxObligations().business;
  const tenant = payrollStore.getStpSettings();
  const issues = businessDetailIssues(lodgingBusiness(registrations, tenant), state);
  const abnInvalid = !!tenant.abn.trim() && !isValidAbn(tenant.abn);

  const saveRegistration = (patch: Partial<BusinessTaxDetails>) => {
    try { taxObligationsStore.updateBusiness(patch); } catch { toast.error('The business details could not be saved.'); }
  };
  const tenantField = (key: TenantField, label: string, type = 'text') => (
    <div className="space-y-2">
      <Label htmlFor={`business-${key}`}>{label}</Label>
      <Input id={`business-${key}`} type={type} value={tenant[key]} aria-invalid={key === 'abn' && abnInvalid}
        onChange={(e) => payrollStore.updateStpSettings({ [key]: e.target.value } as Partial<StpSettings>)} />
      {key === 'abn' && abnInvalid && <p className="text-xs text-destructive">This number fails the ABN check. Re-enter it from the ABN registration.</p>}
    </div>
  );
  const registrationField = (key: 'branchNumber' | 'atoPaymentReference', label: string, hint: string) => (
    <div className="space-y-2">
      <Label htmlFor={`business-${key}`}>{label}</Label>
      <Input id={`business-${key}`} value={registrations[key]} onChange={(e) => saveRegistration({ [key]: e.target.value })} />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Business details for lodgement</CardTitle>
        <CardDescription>
          Returns are lodged under your business's own legal name and ABN — the same details used for Single Touch Payroll, so a
          change here applies to both.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          {tenantField('payerName', 'Legal business name')}
          {tenantField('abn', 'ABN')}
          {state ? (
            <div className="space-y-2">
              <Label htmlFor="business-ptax-client">{state} payroll tax client number</Label>
              <Input id="business-ptax-client" value={registrations.payrollTaxClientNumbers[state] ?? ''}
                onChange={(e) => saveRegistration({ payrollTaxClientNumbers: { ...registrations.payrollTaxClientNumbers, [state]: e.target.value } })} />
              <p className="text-xs text-muted-foreground">Given by the revenue office when the business registered for payroll tax in {state}.</p>
            </div>
          ) : (
            <>
              {registrationField('branchNumber', 'Branch number (if any)', 'Only if the ATO has registered separate branches.')}
              {registrationField('atoPaymentReference', 'ATO payment reference number (PRN)', 'Printed on the activity statement; used when paying.')}
            </>
          )}
          {tenantField('contactName', 'Contact name')}
          {tenantField('contactPhone', 'Contact phone', 'tel')}
          {tenantField('contactEmail', 'Contact email', 'email')}
        </div>
        <p className={`text-sm ${issues.length ? 'text-destructive' : 'text-muted-foreground'}`}>
          {issues.length ? `Needed before you can lodge: ${issues.join(', ')}.` : 'Business details are complete for lodgement.'}
        </p>
      </CardContent>
    </Card>
  );
}
