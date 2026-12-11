import { supabase } from '@/integrations/supabase/client';
import { PayRun } from '@/types/payroll';

/**
 * Cloud-backed persistence for pay runs (audit retention). Live journal posting lives in booksConnection.
 * All server work happens in edge functions — the browser never holds
 * connector credentials or service-role keys.
 */

export async function fetchCloudRuns(): Promise<PayRun[]> {
  const { data, error } = await supabase.functions.invoke('payroll-archive', { method: 'GET' });
  if (error) throw error;
  return (data?.runs ?? []) as PayRun[];
}

export async function pushCloudRuns(runs: PayRun[]): Promise<void> {
  if (runs.length === 0) return;
  const { error } = await supabase.functions.invoke('payroll-archive', {
    body: { action: 'upsert', runs },
  });
  if (error) throw error;
}

export async function deleteCloudRun(id: string): Promise<void> {
  const { error } = await supabase.functions.invoke('payroll-archive', {
    body: { action: 'delete', id },
  });
  if (error) throw error;
}
