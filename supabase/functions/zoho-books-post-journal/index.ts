import { BooksError, providerFetch, serveBooks } from '../_shared/booksPosting.ts';

/** Posts pay run journals to Zoho Books as manual journals, through the Zoho Books connection. */
const GATEWAY_URL = 'https://connector-gateway.lovable.dev/zoho_books';

serveBooks('zoho', 'Zoho Books', async () => {
  const lovableKey = Deno.env.get('LOVABLE_API_KEY');
  const zohoKey = Deno.env.get('ZOHO_BOOKS_API_KEY');
  if (!lovableKey || !zohoKey) return null;

  const call = async (what: string, path: string, init?: { method: string; body?: unknown }) => {
    const { text } = await providerFetch(what, `${GATEWAY_URL}${path}`, {
      method: init?.method ?? 'GET',
      headers: { Authorization: `Bearer ${lovableKey}`, 'X-Connection-Api-Key': zohoKey, 'Content-Type': 'application/json' },
      body: init?.body ? JSON.stringify(init.body) : undefined,
    });
    const parsed = JSON.parse(text);
    // Zoho reports some failures inside a 2xx body.
    if (typeof parsed?.code === 'number' && parsed.code !== 0) throw new BooksError(502, `${what} failed: ${parsed.message ?? 'Zoho Books reported an error'}.`, text.slice(0, 2000));
    return parsed;
  };

  const orgs = ((await call('Listing Zoho Books organisations', '/organizations'))?.organizations ?? []) as { organization_id: string; name: string }[];

  return {
    tenants: orgs.map((o) => ({ tenantId: String(o.organization_id), tenantName: o.name })),
    async post(tenant, journal) {
      const org = encodeURIComponent(tenant.tenantId);
      const chart = ((await call('Reading the Zoho Books chart of accounts', `/chartofaccounts?organization_id=${org}`))?.chartofaccounts ?? []) as
        { account_id: string; account_code?: string; account_name: string; is_active?: boolean }[];
      const idFor = (code: string) => chart.find((a) => a.is_active !== false && (a.account_code === code || a.account_name === code))?.account_id;
      const missing = [...new Set(journal.lines.map((l) => l.accountCode))].filter((c) => !idFor(c));
      if (missing.length) throw new BooksError(422, `These accounts were not found in ${tenant.tenantName}: ${missing.join(', ')}. Fix the account mapping and try again.`);
      const res = await call('Posting the journal to Zoho Books', `/journals?organization_id=${org}`, {
        method: 'POST',
        body: {
          journal_date: journal.date,
          notes: journal.narration,
          status: 'published',
          line_items: journal.lines.map((l) => ({
            account_id: idFor(l.accountCode), description: l.description,
            debit_or_credit: l.debit > 0 ? 'debit' : 'credit', amount: l.debit > 0 ? l.debit : l.credit,
          })),
        },
      });
      return String(res?.journal?.journal_id ?? '');
    },
    async reverse(tenant, externalId) {
      await call('Deleting the Zoho Books journal', `/journals/${encodeURIComponent(externalId)}?organization_id=${encodeURIComponent(tenant.tenantId)}`, { method: 'DELETE' });
    },
  };
});
