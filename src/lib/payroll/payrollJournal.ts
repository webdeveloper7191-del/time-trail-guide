import { AccountingConnection, PayComponentKind, PayRun } from '@/types/payroll';
import { SuperPaymentRecord } from './complianceStore';
import { JournalPostingRecord, LedgerAccounts, LodgementRecord } from './taxObligationsStore';

/**
 * Payroll journal and ledger.
 *
 * Every approved pay run becomes one balanced journal against the account
 * codes mapped for the chosen accounting system. Payments recorded elsewhere
 * in payroll (wages on posting, super, activity statements, payroll tax)
 * become settlement entries, so the ledger shows what payroll still owes.
 * The journal is a working paper: it is entered in the accounting books by
 * import or by hand, and the journal number is then recorded here.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;

export type LedgerAccountType = 'expense' | 'liability' | 'asset';

export interface JournalEntryLine {
  accountCode: string;
  accountName: string;
  type: LedgerAccountType;
  debit: number;
  credit: number;
}

export interface JournalEntry {
  id: string;
  date: string;
  kind: 'pay_run' | 'wages_paid' | 'super_paid' | 'payg_paid' | 'payroll_tax_paid';
  description: string;
  runId?: string;
  lines: JournalEntryLine[];
  debit: number;
  credit: number;
  balanced: boolean;
}

const EXPENSE_KINDS: PayComponentKind[] = ['ordinary', 'overtime', 'penalty', 'allowance', 'leave', 'termination'];

function account(conn: AccountingConnection, key: string, fallbackName: string) {
  const m = conn.mappings.find((x) => x.key === key);
  return { code: m?.accountCode || 'Unmapped', name: m?.label ?? fallbackName };
}

const dr = (code: string, name: string, type: LedgerAccountType, amount: number): JournalEntryLine =>
  amount >= 0 ? { accountCode: code, accountName: name, type, debit: round2(amount), credit: 0 }
    : { accountCode: code, accountName: name, type, debit: 0, credit: round2(-amount) };
const cr = (code: string, name: string, type: LedgerAccountType, amount: number) => dr(code, name, type, -amount);

function entry(base: Omit<JournalEntry, 'lines' | 'debit' | 'credit' | 'balanced'>, lines: JournalEntryLine[]): JournalEntry {
  const kept = lines.filter((l) => l.debit !== 0 || l.credit !== 0);
  const debit = round2(kept.reduce((s, l) => s + l.debit, 0));
  const credit = round2(kept.reduce((s, l) => s + l.credit, 0));
  return { ...base, lines: kept, debit, credit, balanced: Math.abs(debit - credit) < 0.005 };
}

/**
 * Pay run journal: earnings and employer super are expensed; tax withheld,
 * super (guarantee plus salary sacrifice), other deductions and net wages are
 * credited to the liabilities they are owed to. A reversal run produces the
 * mirror-image entry.
 */
export function buildPayRunJournal(run: PayRun, conn: AccountingConnection, accounts: LedgerAccounts): JournalEntry {
  const active = run.lines.filter((l) => !l.excluded);
  const sum = (pick: (l: PayRun['lines'][number]) => number) => round2(active.reduce((s, l) => s + pick(l), 0));
  const lines: JournalEntryLine[] = [];

  EXPENSE_KINDS.forEach((kind) => {
    const amount = sum((l) => l.components.filter((c) => c.kind === kind).reduce((s, c) => s + c.amount, 0));
    const a = account(conn, kind, kind);
    lines.push(dr(a.code, a.name, 'expense', amount));
  });

  const sg = sum((l) => l.superGuarantee);
  const sacrifice = sum((l) => l.salarySacrificeSuper ?? 0);
  const withheld = sum((l) => l.paygTax + (l.lumpSumTax ?? 0));
  const otherDeductions = round2(sum((l) => l.deductions) - sacrifice);
  const net = sum((l) => l.netPay);

  const superExp = account(conn, 'super', 'Superannuation');
  const payg = account(conn, 'payg', 'PAYG withholding');
  const wages = account(conn, 'net', 'Net wages payable');
  lines.push(dr(superExp.code, `${superExp.name} expense`, 'expense', sg));
  lines.push(cr(payg.code, `${payg.name} payable`, 'liability', withheld));
  lines.push(cr(accounts.superPayable, 'Superannuation payable', 'liability', round2(sg + sacrifice)));
  lines.push(cr(accounts.deductionsPayable, 'Payroll deductions payable', 'liability', otherDeductions));
  lines.push(cr(wages.code, wages.name, 'liability', net));

  return entry({
    id: `run:${run.id}`, date: run.paymentDate, kind: 'pay_run', runId: run.id,
    description: `${run.name} (${run.periodStart} to ${run.periodEnd})`,
  }, lines);
}

/** Changes whenever the journal amounts or account codes change. */
export const journalFingerprint = (e: JournalEntry) =>
  e.lines.map((l) => `${l.accountCode}:${l.debit}:${l.credit}`).join('|');

export interface LedgerSources {
  superPayments: Record<string, SuperPaymentRecord>;
  activityStatements: Record<string, LodgementRecord>;
  payrollTaxReturns: Record<string, LodgementRecord>;
}

const isFinal = (r: PayRun) => r.status === 'approved' || r.status === 'posted';

/** Every payroll journal entry dated in a range, oldest first. */
export function buildLedgerEntries(
  runs: PayRun[], conn: AccountingConnection, accounts: LedgerAccounts, sources: LedgerSources, start: string, end: string,
): JournalEntry[] {
  const inRange = (d?: string) => !!d && d >= start && d <= end;
  const out: JournalEntry[] = [];
  const payg = account(conn, 'payg', 'PAYG withholding');
  const wages = account(conn, 'net', 'Net wages payable');
  const bank = (amount: number) => cr(accounts.bank, 'Bank', 'asset', amount);

  runs.filter(isFinal).forEach((run) => {
    const journal = buildPayRunJournal(run, conn, accounts);
    if (inRange(run.paymentDate)) out.push(journal);

    // Posting a run is the point wages are released for payment.
    const net = round2(run.lines.filter((l) => !l.excluded).reduce((s, l) => s + l.netPay, 0));
    if (run.status === 'posted' && net !== 0 && inRange(run.paymentDate)) {
      out.push(entry({ id: `wages:${run.id}`, date: run.paymentDate, kind: 'wages_paid', runId: run.id, description: `Net wages paid — ${run.name}` },
        [dr(wages.code, wages.name, 'liability', net), bank(net)]));
    }

    const paid = sources.superPayments[run.id];
    if (paid && inRange(paid.paidOn)) {
      const owed = journal.lines.filter((l) => l.accountCode === accounts.superPayable && l.accountName === 'Superannuation payable')
        .reduce((s, l) => s + l.credit - l.debit, 0);
      if (owed !== 0) {
        out.push(entry({ id: `super:${run.id}`, date: paid.paidOn, kind: 'super_paid', runId: run.id, description: `Super paid — ${run.name}${paid.reference ? ` (${paid.reference})` : ''}` },
          [dr(accounts.superPayable, 'Superannuation payable', 'liability', owed), bank(owed)]));
      }
    }
  });

  Object.entries(sources.activityStatements).forEach(([key, rec]) => {
    if (!rec.paidOn || !rec.amountPaid || !inRange(rec.paidOn)) return;
    // Only the withholding part of an activity statement payment clears a payroll liability.
    const withheld = Number(rec.fingerprint.split('|')[1] ?? 0);
    const amount = Math.min(rec.amountPaid, withheld);
    if (amount <= 0) return;
    out.push(entry({ id: `payg:${key}`, date: rec.paidOn, kind: 'payg_paid', description: `PAYG withholding paid — activity statement ${key} (${rec.reference})` },
      [dr(payg.code, `${payg.name} payable`, 'liability', amount), bank(amount)]));
  });

  Object.entries(sources.payrollTaxReturns).forEach(([key, rec]) => {
    if (!rec.paidOn || !rec.amountPaid || !inRange(rec.paidOn)) return;
    out.push(entry({ id: `ptax:${key}`, date: rec.paidOn, kind: 'payroll_tax_paid', description: `Payroll tax paid — ${key.replace(':', ' ')} (${rec.reference})` },
      [dr(accounts.payrollTaxExpense, 'Payroll tax', 'expense', rec.amountPaid), bank(rec.amountPaid)]));
  });

  return out.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

export interface LedgerAccountBalance {
  accountCode: string;
  accountName: string;
  type: LedgerAccountType;
  debit: number;
  credit: number;
  /** Expenses and assets: debit less credit. Liabilities: credit less debit (amount still owed). */
  balance: number;
}

export function buildTrialBalance(entries: JournalEntry[]): LedgerAccountBalance[] {
  const map = new Map<string, LedgerAccountBalance>();
  entries.forEach((e) => e.lines.forEach((l) => {
    const key = `${l.accountCode}|${l.accountName}`;
    const row = map.get(key) ?? { accountCode: l.accountCode, accountName: l.accountName, type: l.type, debit: 0, credit: 0, balance: 0 };
    row.debit = round2(row.debit + l.debit);
    row.credit = round2(row.credit + l.credit);
    row.balance = round2(row.type === 'liability' ? row.credit - row.debit : row.debit - row.credit);
    map.set(key, row);
  }));
  const order: LedgerAccountType[] = ['expense', 'liability', 'asset'];
  return Array.from(map.values()).sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.accountCode.localeCompare(b.accountCode));
}

export type BooksStatus = 'not_posted' | 'exported' | 'posted' | 'changed';

export function booksStatus(run: PayRun, journal: JournalEntry, record: JournalPostingRecord | undefined): BooksStatus {
  if (record) return record.fingerprint === journalFingerprint(journal) ? 'posted' : 'changed';
  return run.exports.some((x) => ['xero', 'myob', 'quickbooks', 'zoho'].includes(x.platform)) ? 'exported' : 'not_posted';
}

export function journalCsvRows(entries: JournalEntry[]): Record<string, string | number>[] {
  return entries.flatMap((e) => e.lines.map((l) => ({
    date: e.date, journal: e.id, description: e.description, accountCode: l.accountCode, account: l.accountName,
    debit: l.debit.toFixed(2), credit: l.credit.toFixed(2),
  })));
}
