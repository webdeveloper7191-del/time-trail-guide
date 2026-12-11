import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';

export default function ResetPassword() {
  const navigate = useNavigate();
  const [recovery, setRecovery] = useState(() => window.location.hash.includes('type=recovery'));
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => { if (event === 'PASSWORD_RECOVERY') setRecovery(true); });
    return () => data.subscription.unsubscribe();
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success('Password updated.');
    navigate('/payroll?tab=journal', { replace: true });
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-lg">Set a new password</CardTitle>
          <CardDescription>{recovery ? 'Choose a new password for your payroll sign-in.' : 'Open this page from the reset link in your email.'}</CardDescription>
        </CardHeader>
        <CardContent>
          {recovery ? (
            <form className="space-y-4" onSubmit={save}>
              <div className="space-y-2">
                <Label htmlFor="new-password">New password</Label>
                <Input id="new-password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <Button type="submit" disabled={saving}>Save password</Button>
            </form>
          ) : (
            <Button asChild variant="outline"><Link to="/payroll?tab=journal">Back to payroll</Link></Button>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
