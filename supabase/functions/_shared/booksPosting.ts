import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3';
import { requirePayrollAdmin } from './payrollAuth.ts';

/**
 * Shared flow for posting approved pay run journals into an accounting system.
 *
 * Callers must be signed-in payroll admins. Each pay run is claimed in
 * payroll_journal_postings before the accounting system is called, so a run
 * cannot be posted twice (in any system); reversing the journal removes the
 * record so it can be re-posted. Each accounting system supplies a session
 * that knows how to list organisations, post a journal and reverse one.
 */

export class BooksError extends Error {
  constructor(public status: number, message: string, public details?: string) {
    super(message);
  }
}

export interface BooksTenant { tenantId: string; tenantName: string }
export interface BooksLine { accountCode: string; description: string; debit: number; credit: number }
export interface BooksJournal { date: string; narration: string; lines: BooksLine[] }

export interface BooksSession {
  tenants: BooksTenant[];
  /** Posts the journal and returns the accounting system's id for it. */
  post(tenant: BooksTenant, journal: BooksJournal): Promise<string>;
  reverse(tenant: BooksTenant, externalId: string): Promise<void>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const Line = z.object({
  accountCode: z.string().trim().min(1).max(80),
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

/** Fetch helper for adapters: throws a BooksError carrying the provider's status and body. */
export async function providerFetch(what: string, url: string, init?: RequestInit): Promise<{ text: string; headers: Headers }> {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) {
    console.error(`${what} failed [${res.status}]: ${text}`);
    throw new BooksError(res.status, `${what} failed (the accounting system returned ${res.status}).`, text.slice(0, 2000));
  }
  return { text, headers: res.headers };
}

export function serveBooks(platform: string, label: string, open: () => Promise<BooksSession | null>) {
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
    const table = () => db.from('payroll_journal_postings');

    try {
      if (body.mode === 'list') {
        const { data, error } = await table().select('*').eq('status', 'posted');
        if (error) throw new Error(error.message);
        return json({ ok: true, postings: data ?? [] });
      }

      const session = await open();
      if (!session) {
        if (body.mode === 'check') return json({ ok: true, connected: false, tenants: [] });
        return json({ error: 'not_connected', message: `${label} is not connected to this app yet.` }, 503);
      }
      if (body.mode === 'check') return json({ ok: true, connected: session.tenants.length > 0, tenants: session.tenants });

      if (body.mode === 'void') {
        const { data: row, error } = await table().select('*').eq('run_id', body.runId).maybeSingle();
        if (error) throw new Error(error.message);
        if (!row) return json({ ok: true, voided: false });
        if (row.platform !== platform) return json({ error: 'other_system', message: 'This pay run was posted to a different accounting system. Reverse it from that system.' }, 409);
        if (row.status === 'posted' && row.external_id) {
          await session.reverse({ tenantId: row.tenant_id ?? '', tenantName: row.tenant_name ?? '' }, row.external_id);
        }
        const { error: delError } = await table().delete().eq('run_id', body.runId);
        if (delError) throw new Error(delError.message);
        return json({ ok: true, voided: true });
      }

      // ---- post ----
      const tenant = body.tenantId ? session.tenants.find((t) => t.tenantId === body.tenantId) : session.tenants[0];
      if (!tenant) return json({ error: 'no_organisation', message: `No ${label} organisation is available for this connection.` }, 400);

      const lines = body.lines
        .map((l) => ({ accountCode: l.accountCode, description: l.description ?? '', net: Number((l.debit - l.credit).toFixed(2)) }))
        .filter((l) => l.net !== 0)
        .map((l) => ({ accountCode: l.accountCode, description: l.description, debit: l.net > 0 ? l.net : 0, credit: l.net < 0 ? -l.net : 0 }));
      if (lines.length < 2) return json({ error: 'invalid_journal', message: 'A journal needs at least two lines.' }, 400);
      const total = Number(lines.reduce((s, l) => s + l.debit, 0).toFixed(2));
      const credits = Number(lines.reduce((s, l) => s + l.credit, 0).toFixed(2));
      if (Math.abs(total - credits) > 0.005) return json({ error: 'invalid_journal', message: `The journal is out of balance by ${(total - credits).toFixed(2)}.` }, 400);

      const claim = {
        run_id: body.runId, platform, status: 'pending', tenant_id: tenant.tenantId, tenant_name: tenant.tenantName,
        fingerprint: body.fingerprint, journal_date: body.date, total, posted_by: caller.userId, posted_by_email: caller.email,
        posted_at: new Date().toISOString(),
      };
      let { error: claimError } = await table().insert(claim);
      if (claimError?.code === '23505') {
        const { data: existing } = await table().select('*').eq('run_id', body.runId).maybeSingle();
        if (existing?.status === 'posted') {
          return json({ error: 'already_posted', message: 'This pay run is already in the accounting books. Reverse that journal before posting again.', posting: existing }, 409);
        }
        if (existing && Date.now() - new Date(existing.posted_at).getTime() < STALE_PENDING_MS) {
          return json({ error: 'in_progress', message: 'This pay run is being posted right now. Try again in a few minutes.' }, 409);
        }
        await table().delete().eq('run_id', body.runId).eq('status', 'pending');
        ({ error: claimError } = await table().insert(claim));
      }
      if (claimError) throw new Error(claimError.message);

      let externalId: string;
      try {
        externalId = await session.post(tenant, { date: body.date, narration: body.narration, lines });
        if (!externalId) throw new BooksError(502, `${label} accepted the journal but returned no journal number.`);
      } catch (err) {
        await table().delete().eq('run_id', body.runId).eq('status', 'pending');
        throw err;
      }

      const { data: posting, error: saveError } = await table()
        .update({ status: 'posted', external_id: externalId, posted_at: new Date().toISOString() })
        .eq('run_id', body.runId).select('*').single();
      if (saveError) throw new Error(`The journal is in ${label} (${externalId}) but could not be recorded here: ${saveError.message}`);
      return json({ ok: true, posting });
    } catch (err) {
      if (err instanceof BooksError) {
        return json({ error: 'provider_error', message: err.message, status: err.status, details: err.details }, err.status >= 400 && err.status < 600 ? err.status : 502);
      }
      console.error(`${platform} posting failed:`, err);
      return json({ error: 'unexpected', message: err instanceof Error ? err.message : 'Unexpected error' }, 500);
    }
  });
}
