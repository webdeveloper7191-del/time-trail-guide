import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { takeReturnPath } from '@/lib/payroll/booksConnection';

/** After a sign-in that left the page, returns the person to the screen they started from. */
export function AuthReturn() {
  const navigate = useNavigate();
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session || (event !== 'SIGNED_IN' && event !== 'INITIAL_SESSION')) return;
      const path = takeReturnPath();
      if (path && path !== `${window.location.pathname}${window.location.search}`) navigate(path, { replace: true });
    });
    return () => data.subscription.unsubscribe();
  }, [navigate]);
  return null;
}
