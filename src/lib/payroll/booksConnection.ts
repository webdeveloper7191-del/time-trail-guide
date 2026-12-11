import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { AccountingPlatform } from '@/types/payroll';

/**
 * Live link between the payroll journal and the accounting books.
 *
 * Posting happens in a backend function that accepts only signed-in payroll
 * admins; the role shown here is for display, the function decides access.
 */

export interface BooksPosting {
  run_id: string;
  platform: string;
  status: string;
  tenant_id: string | null;
  tenant_name: string | null;
  external_id: string | null;
  fingerprint: string;
  journal_date: string;
  total: number;
  posted_by_email: string | null;
  posted_at: string;
}

export interface BooksStatusResult {
  connected: boolean;
  tenants: { tenantId: string; tenantName: string }[];
}

export interface BooksJournalLine {
  accountCode: string;
  description?: string;
  debit: number;
  credit: number;
}

const functionFor: Record<AccountingPlatform, string> = {
  xero: 'xero-post-journal',
  myob: 'myob-post-journal',
  quickbooks: 'quickbooks-post-journal',
  zoho: 'zoho-books-post-journal',
};

async function call<T>(platform: AccountingPlatform, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(functionFor[platform], { body });
  if (error) {
    let message = error.message;
    if (error instanceof FunctionsHttpError) {
      const text = await error.context.text();
      try {
        const parsed = JSON.parse(text);
        message = String(parsed.message ?? parsed.error ?? text);
      } catch { message = text || message; }
    }
    throw new Error(message);
  }
  return data as T;
}

export const booksApi = {
  status: (platform: AccountingPlatform) => call<BooksStatusResult>(platform, { mode: 'check' }),
  /** Postings to every accounting system, so a run posted elsewhere is never posted again. */
  postings: async (platform: AccountingPlatform) => (await call<{ postings: BooksPosting[] }>(platform, { mode: 'list' })).postings,
  post: async (platform: AccountingPlatform, input: { runId: string; fingerprint: string; date: string; narration: string; lines: BooksJournalLine[] }) =>
    (await call<{ posting: BooksPosting }>(platform, { mode: 'post', ...input })).posting,
  reverse: (platform: AccountingPlatform, runId: string) => call<{ voided: boolean }>(platform, { mode: 'void', runId }),
};

const RETURN_KEY = 'payroll:returnTo';
/** Remember where to come back to after a sign-in that leaves the page. */
export const rememberReturnPath = () => {
  try { localStorage.setItem(RETURN_KEY, `${window.location.pathname}${window.location.search}`); } catch {/* noop */}
};
export const takeReturnPath = (): string | null => {
  try {
    const path = localStorage.getItem(RETURN_KEY);
    localStorage.removeItem(RETURN_KEY);
    return path && path.startsWith('/') && !path.startsWith('//') ? path : null;
  } catch { return null; }
};

export interface PayrollSession {
  loading: boolean;
  userId: string | null;
  email: string | null;
  isAdmin: boolean;
}

export function usePayrollSession(): PayrollSession {
  const [user, setUser] = useState<{ id: string; email: string | null } | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ? { id: session.user.id, email: session.user.email ?? null } : null);
      setReady(true);
    });
    supabase.auth.getSession().then(({ data: s }) => {
      setUser(s.session?.user ? { id: s.session.user.id, email: s.session.user.email ?? null } : null);
      setReady(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const role = useQuery({
    queryKey: ['payroll-role', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('user_roles').select('role').eq('user_id', user!.id).eq('role', 'payroll_admin');
      if (error) throw error;
      return (data ?? []).length > 0;
    },
  });

  return { loading: !ready || (!!user && role.isLoading), userId: user?.id ?? null, email: user?.email ?? null, isAdmin: !!user && role.data === true };
}

export function useBooks(platform: AccountingPlatform, enabled: boolean) {
  const status = useQuery({ queryKey: ['payroll-books', 'status', platform], enabled, queryFn: () => booksApi.status(platform), staleTime: 60_000, retry: false });
  const postings = useQuery({ queryKey: ['payroll-books', 'postings'], enabled, queryFn: () => booksApi.postings(platform), retry: false });
  return { status, postings };
}
