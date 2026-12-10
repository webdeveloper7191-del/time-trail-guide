import { PayrollStatusPill, PayrollTone } from './PayrollStatusPill';

const map: Record<string, { tone: PayrollTone; label: string }> = {
  in_progress: { tone: 'neutral', label: 'Period in progress' },
  upcoming: { tone: 'neutral', label: 'Not yet due' },
  due_soon: { tone: 'attention', label: 'Due within 7 days' },
  overdue: { tone: 'action', label: 'Overdue' },
  lodged: { tone: 'ok', label: 'Lodged' },
  lodged_late: { tone: 'attention', label: 'Lodged late' },
  changed: { tone: 'attention', label: 'Payroll changed since lodged' },
  nil: { tone: 'neutral', label: 'No wages' },
};

export function ObligationStatusPill({ status }: { status: string }) {
  const s = map[status] ?? map.upcoming;
  return <PayrollStatusPill tone={s.tone}>{s.label}</PayrollStatusPill>;
}

/** Financial years offered in a year picker: this year, last year and any year with pay runs. */
export function financialYearOptions(currentStart: string, runStarts: string[]): string[] {
  return [...new Set([currentStart, `${Number(currentStart.slice(0, 4)) - 1}-07-01`, ...runStarts])].sort().reverse();
}
