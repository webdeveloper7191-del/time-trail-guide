import { useState } from 'react';
import { toast } from 'sonner';
import { LovableMark } from '@lovable.dev/cloud-auth-js/react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { lovable } from '@/integrations/lovable/index';
import { BooksStatusResult, PayrollSession, rememberReturnPath } from '@/lib/payroll/booksConnection';
import { PayrollStatusPill } from './PayrollStatusPill';

interface Props {
  session: PayrollSession;
  /** False when the journal is set to an accounting system that cannot be posted to directly. */
  liveSupported: boolean;
  platformName: string;
  status?: BooksStatusResult;
  statusLoading: boolean;
  statusError?: string;
  outstanding: number;
  busy: boolean;
  onPostAll: () => void;
  onRecheck: () => void;
}

const GoogleLogo = () => (
  <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18">
    <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
    <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
    <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
  </svg>
);

function SignInForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');

  const run = async (fn: () => Promise<string | void>) => {
    setWorking(true);
    setNotice('');
    try {
      const message = await fn();
      if (message) setNotice(message);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Sign-in failed.');
    } finally { setWorking(false); }
  };
  const signIn = () => run(async () => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
  });
  const signUp = () => run(async () => {
    rememberReturnPath();
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: window.location.origin } });
    if (error) throw error;
    if (!data.session) return 'Check your email and open the confirmation link, then sign in here.';
  });
  const forgot = () => run(async () => {
    if (!email.trim()) throw new Error('Enter your email first.');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` });
    if (error) throw error;
    return 'If that email has an account, a password reset link is on its way.';
  });
  const provider = (name: 'google' | 'lovable') => run(async () => {
    rememberReturnPath();
    const result = await lovable.auth.signInWithOAuth(name, { redirect_uri: window.location.origin });
    if (result.error) throw result.error;
  });

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); signIn(); }}>
        <div className="space-y-2">
          <Label htmlFor="books-email">Email</Label>
          <Input id="books-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="books-password">Password</Label>
          <Input id="books-password" type="password" autoComplete="current-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={working}>Sign in</Button>
          <Button type="button" variant="outline" disabled={working || !email || password.length < 8} onClick={signUp}>Create account</Button>
          <Button type="button" variant="link" className="px-1" disabled={working} onClick={forgot}>Forgot password?</Button>
        </div>
        {notice && <p className="text-sm text-muted-foreground" role="status">{notice}</p>}
      </form>
      <div className="flex flex-col gap-3 md:border-l md:pl-6">
        <p className="text-sm text-muted-foreground">Or use an existing account</p>
        <Button type="button" variant="outline" disabled={working} onClick={() => provider('google')}
          className="justify-center gap-[10px] border-[#747775] bg-white px-3 text-[#1F1F1F] hover:bg-white/90 hover:text-[#1F1F1F]">
          <GoogleLogo />Continue with Google
        </Button>
        <Button type="button" variant="outline" disabled={working} onClick={() => provider('lovable')} className="justify-center gap-[10px]">
          <LovableMark className="h-[18px] w-[18px]" />Continue with Lovable
        </Button>
      </div>
    </div>
  );
}

/** Sign-in and connection state for posting payroll journals into the real accounting books. */
export function BooksConnectionCard({ session, liveSupported, platformName, status, statusLoading, statusError, outstanding, busy, onPostAll, onRecheck }: Props) {
  const org = status?.tenants[0]?.tenantName;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Post to your accounting books</CardTitle>
            <CardDescription className="mt-1 max-w-3xl">
              Approved pay runs are posted straight into your ledger as journals for wages, tax withheld, super and net pay. Only
              signed-in payroll admins can post, and each pay run can be posted once.
            </CardDescription>
          </div>
          {session.email && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span>{session.email}</span>
              <Button variant="ghost" size="sm" onClick={() => supabase.auth.signOut()}>Sign out</Button>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {!liveSupported ? (
          <p className="text-sm text-muted-foreground">
            Direct posting is set up for Xero. With {platformName} selected below, download the journal file and record its journal number after importing it.
          </p>
        ) : session.loading ? (
          <p className="text-sm text-muted-foreground">Checking your sign-in…</p>
        ) : !session.userId ? (
          <SignInForm />
        ) : !session.isAdmin ? (
          <div className="space-y-1">
            <PayrollStatusPill tone="attention">Waiting for payroll admin approval</PayrollStatusPill>
            <p className="text-sm text-muted-foreground">This account is signed in but has not been approved to post payroll into the books. Ask the app owner to approve {session.email}.</p>
          </div>
        ) : statusLoading ? (
          <p className="text-sm text-muted-foreground">Checking the {platformName} connection…</p>
        ) : statusError ? (
          <div className="space-y-2">
            <PayrollStatusPill tone="action">Connection problem</PayrollStatusPill>
            <p className="text-sm text-destructive">{statusError}</p>
            <Button variant="outline" size="sm" onClick={onRecheck}>Check again</Button>
          </div>
        ) : !status?.connected ? (
          <div className="space-y-2">
            <PayrollStatusPill tone="attention">{platformName} not connected</PayrollStatusPill>
            <p className="text-sm text-muted-foreground">{platformName} has not been linked to this app yet. Once it is linked, approved pay runs can be posted from here.</p>
            <Button variant="outline" size="sm" onClick={onRecheck}>Check again</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <PayrollStatusPill tone="ok">Connected to {org ?? platformName}</PayrollStatusPill>
              <p className="text-sm text-muted-foreground">
                {outstanding ? `${outstanding} approved pay run${outstanding === 1 ? ' is' : 's are'} not in ${platformName} yet.` : `Every approved pay run in this year is in ${platformName}.`}
              </p>
            </div>
            <Button disabled={busy || !outstanding} onClick={onPostAll}>{busy ? 'Posting…' : `Post ${outstanding || ''} to ${platformName}`.replace('  ', ' ')}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
