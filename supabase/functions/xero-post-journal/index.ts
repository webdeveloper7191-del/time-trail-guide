import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3';
import { requirePayrollAdmin } from '../_shared/payrollAuth.ts';

/**
 * Posts approved pay run journals into the connected Xero organisation.
 *
 * Callers must be signed-in payroll admins. Each pay run is recorded in
 * payroll_journal_postings before Xero is called, so a run cannot be posted
 * twice; voiding the Xero journal removes the record so it can be re-posted.
 */

const GATEWAY_URL = 'https://connector-gateway.lovable.dev/xero';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const Line = z.object({
  accountCode: z.string().trim().min(1).max(20),
  description: z.string().max(300).optional(),
  debit: z.number().min(0).max(1e9),
  credit: z.number().min(0).max(1e9),
});

const Body = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('check') }),
  z.object({ mode: z.literal('list') }),
  z.object({ mode: z.literal('void'), runId: z.string().min(1).max(120) }),
  z.object({
    mode: z.literal('post'),
    runId: z.string().min(1).max(120),
    fingerprint: z.string().min(1).max(4000),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    narration: z.string().min(1).max(200),
    tenantId: z.string().max(80).optional(),
    lines: z.array(Line).min(2).max(200),
  }),
]);

const STALE_PENDING_MS = 10 * 60 * 1000;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const caller = await requirePayrollAdmin(req);
  if (caller instanceof Response) return caller;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'invalid_request', message: 'The request was not valid.', fields: parsed.error.flatten() }, 400);
  const body = parsed.data;

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    if (body.mode === 'list') {
      const { data, error } = await db.from('payroll_journal_postings').select('*').eq('status', 'posted');
      if (error) throw new Error(error.message);
      return json({ ok: true, postings: data ?? [] });
    }

    const lovableKey = Deno.env.get('LOVABLE_API_KEY');
    const xeroKey = Deno.env.get('XERO_API_KEY');
    if (!xeroKey || !lovableKey) {
      if (body.mode === 'check') return json({ ok: true, connected: false, tenants: [] });
      return json({ error: 'not_connected', message: 'Xero is not connected to this app yet.' }, 503);
    }
    const baseHeaders = {
      Authorization: `Bearer ${lovableKey}`,
      'X-Connection-Api-Key': xeroKey,
      Accept: 'application/json',
    };
    const xero = async (path: string, tenantId?: string, init?: { method: string; body: unknown }) => {
      const res = await fetch(`${GATEWAY_URL}${path}`, {
        method: init?.method ?? 'GET',
        headers: {
          ...baseHeaders,
          ...(tenantId ? { 'xero-tenant-id': tenantId } : {}),
          ...(init ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init ? JSON.stringify(init.body) : undefined,
      });
      const text = await res.text();
      if (!res.ok) console.error(`Xero ${path} failed [${res.status}]: ${text}`);
      return { ok: res.ok, status: res.status, text };
    };
    const xeroError = (what: string, r: { status: number; text: string }) =>
      json({ error: 'xero_error', message: `${what} (Xero returned ${r.status}).`, status: r.status, details: r.text.slice(0, 2000) }, r.status >= 400 && r.status < 600 ? r.status : 502);

    const tenantsRes = await xero('/connections');
    if (!tenantsRes.ok) return xeroError('Xero organisations could not be listed', tenantsRes);
    const tenants = (JSON.parse(tenantsRes.text) as { tenantId: string; tenantName: string }[])
      .map((t) => ({ tenantId: t.tenantId, tenantName: t.tenantName }));

    if (body.mode === 'check') return json({ ok: true, connected: tenants.length > 0, tenants });

    if (body.mode === 'void') {
      const { data: row, error } = await db.from('payroll_journal_postings').select('*').eq('run_id', body.runId).maybeSingle();
      if (error) throw new Error(error.message);
      if (!row) return json({ ok: true, voided: false });
      if (row.status === 'posted' && row.external_id) {
        const res = await xero(`/api.xro/2.0/ManualJournals/${row.external_id}`, row.tenant_id ?? undefined, {
          method: 'POST',
          body: { ManualJournals: [{ ManualJournalID: row.external_id, Status: 'VOIDED' }] },
        });
        if (!res.ok) return xeroError('Xero would not void the journal', res);
      }
      const { error: delError } = await db.from('payroll_journal_postings').delete().eq('run_id', body.runId);
      if (delError) throw new Error(delError.message);
      return json({ ok: true, voided: true });
    }

    // ---- post ----
    const tenant = body.tenantId ? tenants.find((t) => t.tenantId === body.tenantId) : tenants[0];
    if (!tenant) return json({ error: 'no_organisation', message: 'No Xero organisation is available for this connection.' }, 400);

    const lines = body.lines
      .map((l) => ({
        AccountCode: l.accountCode,
        Description: l.description ?? '',
        LineAmount: Number((l.debit - l.credit).toFixed(2)),
      }))
      .filter((l) => l.LineAmount !== 0);
    if (lines.length < 2) return json({ error: 'invalid_journal', message: 'A journal needs at least two lines.' }, 400);
    const out = lines.reduce((s, l) => s + l.LineAmount, 0);
    if (Math.abs(out) > 0.005) return json({ error: 'invalid_journal', message: `The journal is out of balance by ${out.toFixed(2)}.` }, 400);

    const accountsRes = await xero('/api.xro/2.0/Accounts', tenant.tenantId);
    if (!accountsRes.ok) return xeroError('The Xero chart of accounts could not be read', accountsRes);
    const chart = new Map<string, { Status: string; Type: string }>(
      ((JSON.parse(accountsRes.text)?.Accounts ?? []) as { Code?: string; Status: string; Type: string }[])
        .filter((a) => a.Code)
        .map((a) => [a.Code as string, a]),
    );
    const codes = [...new Set(lines.map((l) => l.AccountCode))];
    const missing = codes.filter((c) => chart.get(c)?.Status !== 'ACTIVE');
    const bank = codes.filter((c) => chart.get(c)?.Type === 'BANK');
    if (missing.length || bank.length) {
      const parts = [
        missing.length ? `These account codes are not active in ${tenant.tenantName}: ${missing.join(', ')}.` : '',
        bank.length ? `Xero does not allow journals to bank accounts: ${bank.join(', ')}.` : '',
      ].filter(Boolean);
      return json({ error: 'unknown_accounts', message: `${parts.join(' ')} Fix the account mapping and try again.`, missing, bank }, 422);
    }

    const total = Number(lines.filter((l) => l.LineAmount > 0).reduce((s, l) => s + l.LineAmount, 0).toFixed(2));
    const claim = {
      run_id: body.runId, platform: 'xero', status: 'pending', tenant_id: tenant.tenantId, tenant_name: tenant.tenantName,
      fingerprint: body.fingerprint, journal_date: body.date, total, posted_by: caller.userId, posted_by_email: caller.email,
      posted_at: new Date().toISOString(),
    };
    let { error: claimError } = await db.from('payroll_journal_postings').insert(claim);
    if (claimError?.code === '23505') {
      const { data: existing } = await db.from('payroll_journal_postings').select('*').eq('run_id', body.runId).maybeSingle();
      if (existing?.status === 'posted') {
        return json({ error: 'already_posted', message: 'This pay run is already in Xero. Reverse it there before posting again.', posting: existing }, 409);
      }
      if (existing && Date.now() - new Date(existing.posted_at).getTime() < STALE_PENDING_MS) {
        return json({ error: 'in_progress', message: 'This pay run is being posted right now. Try again in a few minutes.' }, 409);
      }
      await db.from('payroll_journal_postings').delete().eq('run_id', body.runId).eq('status', 'pending');
      ({ error: claimError } = await db.from('payroll_journal_postings').insert(claim));
    }
    if (claimError) throw new Error(claimError.message);

    const postRes = await xero('/api.xro/2.0/ManualJournals', tenant.tenantId, {
      method: 'POST',
      body: {
        ManualJournals: [{ Narration: body.narration, Date: body.date, Status: 'POSTED', LineAmountTypes: 'NoTax', JournalLines: lines }],
      },
    });
    const journalId = postRes.ok ? (JSON.parse(postRes.text)?.ManualJournals?.[0]?.ManualJournalID as string | undefined) : undefined;
    if (!postRes.ok || !journalId) {
      await db.from('payroll_journal_postings').delete().eq('run_id', body.runId).eq('status', 'pending');
      return xeroError('Xero did not accept the journal', postRes.ok ? { status: 502, text: postRes.text } : postRes);
    }

    const { data: posting, error: saveError } = await db.from('payroll_journal_postings')
      .update({ status: 'posted', external_id: journalId, posted_at: new Date().toISOString() })
      .eq('run_id', body.runId).select('*').single();
    if (saveError) throw new Error(`The journal is in Xero (${journalId}) but could not be recorded here: ${saveError.message}`);
    return json({ ok: true, posting });
  } catch (err) {
    console.error('xero-post-journal failed:', err);
    return json({ error: 'unexpected', message: err instanceof Error ? err.message : 'Unexpected error' }, 500);
  }
});
