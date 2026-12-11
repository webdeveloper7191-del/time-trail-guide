import { readToken, writeToken } from '../_shared/accountingTokens.ts';
import { BooksError, providerFetch, serveBooks } from '../_shared/booksPosting.ts';

/**
 * Posts pay run journals to QuickBooks Online as JournalEntry records.
 *
 * Auth: Intuit OAuth2 refresh-token flow. Seed QBO_REFRESH_TOKEN once; the
 * rotated token is persisted in accounting_tokens.
 */
const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const MINOR_VERSION = '70';

serveBooks('quickbooks', 'QuickBooks', async () => {
  const clientId = Deno.env.get('QBO_CLIENT_ID');
  const clientSecret = Deno.env.get('QBO_CLIENT_SECRET');
  const seedRefresh = Deno.env.get('QBO_REFRESH_TOKEN');
  const sandbox = (Deno.env.get('QBO_ENVIRONMENT') ?? 'production').toLowerCase() === 'sandbox';
  const apiRoot = sandbox ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  if (!clientId || !clientSecret || !seedRefresh) return null;

  const stored = await readToken('quickbooks');
  const realmId = stored?.realm_id ?? Deno.env.get('QBO_REALM_ID');
  if (!realmId) return null;
  const refreshToken = stored?.refresh_token ?? seedRefresh;
  const tokenJson = JSON.parse((await providerFetch('QuickBooks sign-in', TOKEN_URL, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  })).text);
  if (tokenJson.refresh_token && tokenJson.refresh_token !== refreshToken) {
    await writeToken('quickbooks', { refresh_token: tokenJson.refresh_token, realm_id: realmId });
  }

  const headers = { Authorization: `Bearer ${tokenJson.access_token}`, Accept: 'application/json', 'Content-Type': 'application/json' };
  const company = `${apiRoot}/v3/company/${realmId}`;
  const query = async (what: string, statement: string) =>
    JSON.parse((await providerFetch(what, `${company}/query?minorversion=${MINOR_VERSION}&query=${encodeURIComponent(statement)}`, { headers })).text);

  const info = await query('Reading the QuickBooks company', 'select * from CompanyInfo');
  const name = info?.QueryResponse?.CompanyInfo?.[0]?.CompanyName ?? `QuickBooks company ${realmId}`;

  return {
    tenants: [{ tenantId: String(realmId), tenantName: name }],
    async post(tenant, journal) {
      // Resolve QuickBooks account Ids from account numbers, falling back to the account's full name.
      const rows = ((await query('Reading the QuickBooks chart of accounts', 'select Id, Name, FullyQualifiedName, AcctNum from Account maxresults 1000'))
        ?.QueryResponse?.Account ?? []) as { Id: string; Name: string; FullyQualifiedName?: string; AcctNum?: string }[];
      const idFor = (code: string) => rows.find((a) => a.AcctNum === code)?.Id ?? rows.find((a) => a.FullyQualifiedName === code || a.Name === code)?.Id;
      const missing = [...new Set(journal.lines.map((l) => l.accountCode))].filter((c) => !idFor(c));
      if (missing.length) throw new BooksError(422, `These accounts were not found in ${tenant.tenantName}: ${missing.join(', ')}. Fix the account mapping and try again.`);
      const res = await providerFetch('Posting the journal to QuickBooks', `${company}/journalentry?minorversion=${MINOR_VERSION}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          TxnDate: journal.date,
          PrivateNote: journal.narration,
          Line: journal.lines.map((l) => ({
            Description: l.description || 'Payroll', Amount: l.debit > 0 ? l.debit : l.credit, DetailType: 'JournalEntryLineDetail',
            JournalEntryLineDetail: { PostingType: l.debit > 0 ? 'Debit' : 'Credit', AccountRef: { value: idFor(l.accountCode) } },
          })),
        }),
      });
      return String(JSON.parse(res.text)?.JournalEntry?.Id ?? '');
    },
    async reverse(_tenant, externalId) {
      const current = JSON.parse((await providerFetch('Reading the QuickBooks journal', `${company}/journalentry/${encodeURIComponent(externalId)}?minorversion=${MINOR_VERSION}`, { headers })).text);
      await providerFetch('Deleting the QuickBooks journal', `${company}/journalentry?operation=delete&minorversion=${MINOR_VERSION}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ Id: externalId, SyncToken: current?.JournalEntry?.SyncToken }),
      });
    },
  };
});
