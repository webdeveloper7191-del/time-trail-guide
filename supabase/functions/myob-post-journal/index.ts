import { readToken, writeToken } from '../_shared/accountingTokens.ts';
import { BooksError, providerFetch, serveBooks } from '../_shared/booksPosting.ts';

/**
 * Posts pay run journals to MYOB AccountRight (GeneralLedger/GeneralJournal).
 *
 * Auth: OAuth2 refresh-token flow against secure.myob.com. Seed
 * MYOB_REFRESH_TOKEN once; the rotated token is persisted in accounting_tokens.
 */
const TOKEN_URL = 'https://secure.myob.com/oauth2/v1/authorize';
const API_ROOT = 'https://api.myob.com/accountright';

serveBooks('myob', 'MYOB', async () => {
  const clientId = Deno.env.get('MYOB_CLIENT_ID');
  const clientSecret = Deno.env.get('MYOB_CLIENT_SECRET');
  const seedRefresh = Deno.env.get('MYOB_REFRESH_TOKEN');
  const cfToken = Deno.env.get('MYOB_CF_TOKEN') ?? '';
  if (!clientId || !clientSecret || !seedRefresh) return null;

  const stored = await readToken('myob');
  const refreshToken = stored?.refresh_token ?? seedRefresh;
  const tokenJson = JSON.parse((await providerFetch('MYOB sign-in', TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
  })).text);
  if (tokenJson.refresh_token && tokenJson.refresh_token !== refreshToken) {
    await writeToken('myob', { refresh_token: tokenJson.refresh_token, company_file_id: stored?.company_file_id ?? null });
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${tokenJson.access_token}`,
    'x-myobapi-key': clientId,
    'x-myobapi-version': 'v2',
    Accept: 'application/json',
  };
  if (cfToken) headers['x-myobapi-cftoken'] = cfToken;

  const files = JSON.parse((await providerFetch('Listing MYOB company files', `${API_ROOT}/`, { headers })).text) as { Id: string; Name: string; Uri: string }[];
  const wanted = Deno.env.get('MYOB_COMPANY_FILE_ID') ?? stored?.company_file_id;
  const ordered = wanted ? [...files.filter((f) => f.Id === wanted), ...files.filter((f) => f.Id !== wanted)] : files;
  const uriFor = (tenantId: string) => (files.find((f) => f.Id === tenantId)?.Uri ?? `${API_ROOT}/${tenantId}`).replace(/\/$/, '');

  return {
    tenants: ordered.map((f) => ({ tenantId: f.Id, tenantName: f.Name })),
    async post(tenant, journal) {
      const cfUri = uriFor(tenant.tenantId);
      // MYOB posts against account UIDs, so resolve them from the display IDs.
      const uidByCode = new Map<string, string>();
      for (const code of new Set(journal.lines.map((l) => l.accountCode))) {
        const res = await providerFetch('Looking up the MYOB account', `${cfUri}/GeneralLedger/Account?$filter=DisplayID eq '${encodeURIComponent(code.replace(/'/g, "''"))}'`, { headers });
        const uid = JSON.parse(res.text)?.Items?.[0]?.UID;
        if (!uid) throw new BooksError(422, `MYOB account ${code} was not found in ${tenant.tenantName}. Fix the account mapping and try again.`);
        uidByCode.set(code, uid);
      }
      const res = await providerFetch('Posting the journal to MYOB', `${cfUri}/GeneralLedger/GeneralJournal`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          DateOccurred: journal.date,
          Memo: journal.narration,
          Lines: journal.lines.map((l) => ({
            Account: { UID: uidByCode.get(l.accountCode) }, Amount: l.debit > 0 ? l.debit : l.credit, IsCredit: l.credit > 0, Memo: l.description || 'Payroll',
          })),
        }),
      });
      return res.headers.get('Location')?.split('/').pop() ?? '';
    },
    async reverse(tenant, externalId) {
      await providerFetch('Deleting the MYOB journal', `${uriFor(tenant.tenantId)}/GeneralLedger/GeneralJournal/${encodeURIComponent(externalId)}`, { method: 'DELETE', headers });
    },
  };
});
