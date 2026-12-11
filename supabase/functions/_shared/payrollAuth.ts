import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';

/**
 * Payroll functions read payroll records and write to real accounting books,
 * so every call must come from a signed-in person holding the payroll_admin
 * role. The role is checked with the caller's own token, never an admin client.
 */
export interface PayrollCaller {
  userId: string;
  email: string | null;
}

const deny = (status: number, error: string, message: string) =>
  new Response(JSON.stringify({ error, message }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

export async function requirePayrollAdmin(req: Request): Promise<PayrollCaller | Response> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return deny(401, 'not_signed_in', 'Sign in as a payroll admin to use this.');

  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY');
  if (!url || !key) return deny(500, 'not_configured', 'The backend sign-in settings are missing.');

  const client = createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) return deny(401, 'not_signed_in', 'Sign in as a payroll admin to use this.');

  const { data: isAdmin, error: roleError } = await client.rpc('has_role', {
    _user_id: data.user.id,
    _role: 'payroll_admin',
  });
  if (roleError) {
    console.error('Payroll role check failed:', roleError.message);
    return deny(500, 'role_check_failed', 'Your payroll access could not be checked. Try again.');
  }
  if (!isAdmin) return deny(403, 'not_payroll_admin', 'This account is not approved as a payroll admin.');

  return { userId: data.user.id, email: data.user.email ?? null };
}
