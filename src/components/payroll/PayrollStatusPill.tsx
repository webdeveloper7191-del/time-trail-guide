import { AlertTriangle, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export type PayrollTone = 'ok' | 'attention' | 'action' | 'neutral';

const toneClass: Record<PayrollTone, string> = {
  ok: 'bg-success-bg',
  attention: 'bg-warning-bg',
  action: 'bg-destructive/10',
  neutral: 'bg-muted',
};

const iconClass: Record<PayrollTone, string> = {
  ok: 'text-success',
  attention: 'text-warning',
  action: 'text-destructive',
  neutral: 'text-muted-foreground',
};

const icons = { ok: CheckCircle2, attention: AlertTriangle, action: XCircle, neutral: Clock };

export function ToneIcon({ tone, className }: { tone: PayrollTone; className?: string }) {
  const Icon = icons[tone];
  return <Icon className={cn('h-4 w-4 shrink-0', iconClass[tone], className)} aria-hidden />;
}

/** Status pill with a coloured icon on a tinted background and standard text colour for contrast. */
export function PayrollStatusPill({ tone, children }: { tone: PayrollTone; children: React.ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-foreground whitespace-nowrap', toneClass[tone])}>
      <ToneIcon tone={tone} className="h-3.5 w-3.5" />
      {children}
    </span>
  );
}

export const formatAuDate = (iso?: string) => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

export const formatMoney = (n: number) =>
  `$${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
