import { BooksError, providerFetch, serveBooks } from '../_shared/booksPosting.ts';

/** Posts pay run journals to Xero as manual journals, through the Xero connection. */
const GATEWAY_URL = 'https://connector-gateway.lovable.dev/xero';

serveBooks('xero', 'Xero', async () => {
  const lovableKey = Deno.env.get('LOVABLE_API_KEY');
  const xeroKey = Deno.env.get('XERO_API_KEY');
  if (!lovableKey || !xeroKey) return null;

  const call = (what: string, path: string, tenantId?: string, init?: { method: string; body: unknown }) =>
    providerFetch(what, `${GATEWAY_URL}${path}`, {
      method: init?.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${lovableKey}`,
        'X-Connection-Api-Key': xeroKey,
        Accept: 'application/json',
        ...(tenantId ? { 'xero-tenant-id': tenantId } : {}),
        ...(init ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init ? JSON.stringify(init.body) : undefined,
    });

  const tenants = (JSON.parse((await call('Listing Xero organisations', '/connections')).text) as { tenantId: string; tenantName: string }[])
    .map((t) => ({ tenantId: t.tenantId, tenantName: t.tenantName }));

  return {
    tenants,
    async post(tenant, journal) {
      const chartText = (await call('Reading the Xero chart of accounts', '/api.xro/2.0/Accounts', tenant.tenantId)).text;
      const chart = new Map<string, { Status: string; Type: string }>(
        ((JSON.parse(chartText)?.Accounts ?? []) as { Code?: string; Status: string; Type: string }[]).filter((a) => a.Code).map((a) => [a.Code as string, a]),
      );
      const codes = [...new Set(journal.lines.map((l) => l.accountCode))];
      const missing = codes.filter((c) => chart.get(c)?.Status !== 'ACTIVE');
      const bank = codes.filter((c) => chart.get(c)?.Type === 'BANK');
      if (missing.length || bank.length) {
        throw new BooksError(422, [
          missing.length ? `These account codes are not active in ${tenant.tenantName}: ${missing.join(', ')}.` : '',
          bank.length ? `Xero does not allow journals to bank accounts: ${bank.join(', ')}.` : '',
          'Fix the account mapping and try again.',
        ].filter(Boolean).join(' '));
      }
      const res = await call('Posting the journal to Xero', '/api.xro/2.0/ManualJournals', tenant.tenantId, {
        method: 'POST',
        body: {
          ManualJournals: [{
            Narration: journal.narration, Date: journal.date, Status: 'POSTED', LineAmountTypes: 'NoTax',
            JournalLines: journal.lines.map((l) => ({ AccountCode: l.accountCode, Description: l.description, LineAmount: Number((l.debit - l.credit).toFixed(2)) })),
          }],
        },
      });
      return JSON.parse(res.text)?.ManualJournals?.[0]?.ManualJournalID ?? '';
    },
    async reverse(tenant, externalId) {
      await call('Voiding the Xero journal', `/api.xro/2.0/ManualJournals/${externalId}`, tenant.tenantId, {
        method: 'POST',
        body: { ManualJournals: [{ ManualJournalID: externalId, Status: 'VOIDED' }] },
      });
    },
  };
});
