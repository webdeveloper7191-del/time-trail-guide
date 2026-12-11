import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PrimaryOffCanvas } from '@/components/ui/off-canvas';
import { AccountingPlatform, PayRun } from '@/types/payroll';
import { payrollStore, usePayroll } from '@/lib/payroll/payrollStore';
import { usePayrollCompliance } from '@/lib/payroll/complianceStore';
import { LedgerAccounts, taxObligationsStore, useTaxObligations } from '@/lib/payroll/taxObligationsStore';
import {
  BooksStatus, JournalEntry, booksStatus, buildLedgerEntries, buildPayRunJournal, buildTrialBalance, journalCsvRows, journalFingerprint,
} from '@/lib/payroll/payrollJournal';
import { financialYearOf, todayIso } from '@/lib/payroll/statutoryRates';
import { downloadFile, platformLabel } from '@/lib/payroll/accountingExport';
import { toCsv } from '@/lib/payroll/payrollReports';
import { getPayrollOperator } from '@/lib/payroll/operator';
import { PayrollStatusPill, PayrollTone, formatAuDate, formatMoney } from './PayrollStatusPill';
import { financialYearOptions } from './obligationStatus';
import { BooksConnectionCard } from './BooksConnectionCard';
import { booksApi, useBooks, usePayrollSession } from '@/lib/payroll/booksConnection';

const booksTone: Record<BooksStatus, { tone: PayrollTone; label: string }> = {
  not_posted: { tone: 'attention', label: 'Not in the books' },
  exported: { tone: 'neutral', label: 'File exported — journal number not recorded' },
  posted: { tone: 'ok', label: 'In the books' },
  changed: { tone: 'action', label: 'Changed since posting' },
};
const typeLabel = { expense: 'Expense', liability: 'Liability — still owed', asset: 'Bank' } as const;
const amount = (n: number) => (n ? formatMoney(n) : '');

export function PayrollJournalPanel({ runs, onOpenTab }: { runs: PayRun[]; onOpenTab: (tab: string) => void }) {
  usePayroll();
  const compliance = usePayrollCompliance();
  const store = useTaxObligations();
  const accounts = store.accounts;
  const conn = payrollStore.getConnection(accounts.platform);
  const today = todayIso();
  const current = financialYearOf(today);
  const [fyStart, setFyStart] = useState(current.start);
  const fy = financialYearOf(fyStart);
  const years = financialYearOptions(current.start, runs.map((r) => financialYearOf(r.paymentDate).start));
  const entries = buildLedgerEntries(runs, conn, accounts, {
    superPayments: compliance.superPayments, activityStatements: store.activityStatements, payrollTaxReturns: store.payrollTaxReturns,
  }, fy.start, fy.end);
  const trial = buildTrialBalance(entries);
  const runEntries = entries.filter((e) => e.kind === 'pay_run').reverse();
  const runById = new Map(runs.map((r) => [r.id, r]));
  const owed = trial.filter((a) => a.type === 'liability').reduce((t, a) => t + a.balance, 0);
  const expense = trial.filter((a) => a.type === 'expense').reduce((t, a) => t + a.balance, 0);
  const statusOf = (e: JournalEntry) => booksStatus(runById.get(e.runId!)!, e, store.journalPostings[e.runId!]);
  const notInBooks = runEntries.filter((e) => statusOf(e) !== 'posted').length;
  const unbalanced = entries.filter((e) => !e.balanced).length;
  const unmapped = trial.some((a) => a.accountCode === 'Unmapped' || !a.accountCode);

  const [viewing, setViewing] = useState<JournalEntry | null>(null);
  const [posting, setPosting] = useState<JournalEntry | null>(null);
  const [postedOn, setPostedOn] = useState(today);
  const [reference, setReference] = useState('');

  // ---- Live posting into the accounting books ----
  const queryClient = useQueryClient();
  const session = usePayrollSession();
  const platform = accounts.platform;
  const books = useBooks(platform, session.isAdmin);
  const live = session.isAdmin && books.status.data?.connected === true;
  const [busy, setBusy] = useState(false);
  const serverPostings = books.postings.data;

  // Mirror journals posted by the backend into the local evidence, and drop mirrored ones that were reversed.
  useEffect(() => {
    if (!serverPostings) return;
    const local = taxObligationsStore.getSnapshot().journalPostings;
    const byRun = new Map(serverPostings.map((p) => [p.run_id, p]));
    try {
      serverPostings.forEach((p) => {
        if (!p.external_id || local[p.run_id]?.externalId === p.external_id) return;
        const postedOn = p.posted_at.slice(0, 10);
        taxObligationsStore.recordJournalPosting(p.run_id, {
          postedOn: postedOn > today ? today : postedOn, reference: p.external_id, recordedBy: p.posted_by_email ?? 'Payroll admin',
          fingerprint: p.fingerprint, source: p.platform as AccountingPlatform, externalId: p.external_id,
        }, today);
      });
      Object.entries(local).forEach(([runId, rec]) => { if (rec.source && !byRun.has(runId)) taxObligationsStore.clearJournalPosting(runId); });
    } catch {/* storage full: the server record remains the source of truth */}
  }, [serverPostings, today]);

  const postEntry = async (e: JournalEntry) => {
    const run = runById.get(e.runId!)!;
    const journal = buildPayRunJournal(run, conn, accounts);
    if (!journal.balanced) throw new Error(`${run.name} is out of balance.`);
    if (journal.lines.some((l) => !l.accountCode || l.accountCode === 'Unmapped')) throw new Error(`${run.name} has amounts with no account code.`);
    await booksApi.post(platform, {
      runId: run.id, fingerprint: journalFingerprint(journal), date: journal.date,
      narration: `Payroll — ${run.name} (${run.periodStart} to ${run.periodEnd})`.slice(0, 200),
      lines: journal.lines.map((l) => ({ accountCode: l.accountCode, description: l.accountName, debit: l.debit, credit: l.credit })),
    });
  };
  const refreshPostings = () => queryClient.invalidateQueries({ queryKey: ['payroll-books', 'postings'] });
  const postMany = async (list: JournalEntry[]) => {
    setBusy(true);
    let done = 0;
    try {
      for (const e of list) { await postEntry(e); done += 1; }
      toast.success(`${done} pay run journal${done === 1 ? '' : 's'} posted to ${platformLabel[accounts.platform]}.`);
    } catch (err) {
      toast.error(`${done ? `${done} posted, then stopped. ` : ''}${err instanceof Error ? err.message : 'Posting failed.'}`);
    } finally { await refreshPostings(); setBusy(false); }
  };
  const reverseEntry = async (e: JournalEntry) => {
    setBusy(true);
    try {
      await booksApi.reverse(postingOf(e)?.source ?? platform, e.runId!);
      taxObligationsStore.clearJournalPosting(e.runId!);
      toast.success(`Journal reversed in ${platformLabel[accounts.platform]}.`);
    } catch (err) { toast.error(err instanceof Error ? err.message : 'The journal could not be reversed.'); }
    finally { await refreshPostings(); setBusy(false); }
  };
  const postingOf = (e: JournalEntry) => store.journalPostings[e.runId!];
  const outstandingEntries = runEntries.filter((e) => !store.journalPostings[e.runId!] && e.balanced).reverse();

  const save = (fn: () => void) => { try { fn(); return true; } catch (e) { toast.error(e instanceof Error ? e.message : 'The change could not be saved.'); return false; } };
  const setAccount = (patch: Partial<LedgerAccounts>) => save(() => taxObligationsStore.updateAccounts(patch));
  const download = (list: JournalEntry[], name: string) => {
    if (!list.length) { toast.error('There are no journal entries to download.'); return; }
    downloadFile(toCsv(journalCsvRows(list)), name);
    toast.success('Journal downloaded.');
  };
  const savePosting = () => {
    if (!posting) return;
    const journal = buildPayRunJournal(runById.get(posting.runId!)!, conn, accounts);
    if (save(() => taxObligationsStore.recordJournalPosting(posting.runId!, {
      postedOn, reference: reference.trim(), recordedBy: getPayrollOperator(), fingerprint: journalFingerprint(journal),
    }, today))) { setPosting(null); toast.success('Journal number recorded.'); }
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle className="text-lg">Payroll journal</CardTitle>
              <CardDescription className="mt-1 max-w-3xl">
                Every approved pay run becomes a balanced journal using your {platformLabel[accounts.platform]} account codes. Payments you
                record for wages, super, activity statements and payroll tax clear the amounts owed. Post each journal to your
                accounting books from here, or enter it by hand and record its journal number so both sets of records match.
              </CardDescription>
            </div>
            <Button variant="outline" onClick={() => download(entries, `payroll-journal-${fy.label}.csv`)}><Download className="h-4 w-4 mr-2" />Download journal</Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Label htmlFor="journal-year">Financial year</Label>
            <select id="journal-year" className="rounded-md border bg-background p-2 text-sm" value={fyStart} onChange={(e) => setFyStart(e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{financialYearOf(y).label}</option>)}
            </select>
            <span className="text-sm text-muted-foreground">By payment date · {entries.length} journal entries</span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Payroll expense', formatMoney(expense), 'Wages, employer super and payroll tax paid'],
              ['Still owed', formatMoney(owed), 'Tax, super, deductions and wages not yet paid'],
              ['Pay runs not in the books', String(notInBooks), `of ${runEntries.length} approved pay runs`],
              ['Journals out of balance', String(unbalanced), unbalanced ? 'Open the pay run and recalculate' : 'Debits equal credits'],
            ].map(([label, value, hint]) => (
              <div key={label} className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-xl font-semibold tracking-tight tabular-nums">{value}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>
              </div>
            ))}
          </div>
          {unmapped && <p className="text-sm text-destructive">Some amounts have no account code. Complete the account mapping below or under Accounting exports.</p>}
        </CardContent>
      </Card>

      <BooksConnectionCard
        session={session} platformName={platformLabel[accounts.platform]}
        status={books.status.data} statusLoading={books.status.isLoading}
        statusError={books.status.error instanceof Error ? books.status.error.message : undefined}
        outstanding={outstandingEntries.length} busy={busy}
        onPostAll={() => postMany(outstandingEntries)} onRecheck={() => books.status.refetch()}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Accounts used in the journal</CardTitle>
          <CardDescription>
            Wage, tax and net pay accounts come from the account mapping under Accounting exports.{' '}
            <Button variant="link" className="h-auto p-0" onClick={() => onOpenTab('accounting')}>Open account mapping</Button>
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-2">
            <Label htmlFor="books-platform">Accounting system</Label>
            <select id="books-platform" className="w-full rounded-md border bg-background p-2 text-sm" value={accounts.platform}
              onChange={(e) => setAccount({ platform: e.target.value as AccountingPlatform })}>
              {(Object.keys(platformLabel) as AccountingPlatform[]).map((p) => <option key={p} value={p}>{platformLabel[p]}</option>)}
            </select>
          </div>
          {([['superPayable', 'Super payable account'], ['deductionsPayable', 'Deductions payable account'], ['bank', 'Bank account'], ['payrollTaxExpense', 'Payroll tax expense account']] as const).map(([key, label]) => (
            <div key={key} className="space-y-2">
              <Label htmlFor={`account-${key}`}>{label}</Label>
              <Input id={`account-${key}`} value={accounts[key]} onChange={(e) => setAccount({ [key]: e.target.value })} />
            </div>
          ))}
        </CardContent>
      </Card>

      <div>
        <h3 className="text-sm font-semibold mb-2">Pay run journals</h3>
        <div className="rounded-lg border bg-card overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Pay run</TableHead>
                <TableHead>Journal date</TableHead>
                <TableHead className="text-right">Debits</TableHead>
                <TableHead className="text-right">Credits</TableHead>
                <TableHead>Accounting books</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {runEntries.length === 0 && <TableRow><TableCell colSpan={6} className="py-10 text-center text-muted-foreground">No approved pay runs were paid in {fy.label}.</TableCell></TableRow>}
              {runEntries.map((e) => {
                const status = statusOf(e);
                const record = store.journalPostings[e.runId!];
                return (
                  <TableRow key={e.id}>
                    <TableCell className="font-medium min-w-[200px]">{e.description}{!e.balanced && <span className="block text-xs font-normal text-destructive">Out of balance by {formatMoney(Math.abs(e.debit - e.credit))}</span>}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm">{formatAuDate(e.date)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(e.debit)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(e.credit)}</TableCell>
                    <TableCell>
                      <PayrollStatusPill tone={booksTone[status].tone}>{booksTone[status].label}</PayrollStatusPill>
                      {record && <p className="text-xs text-muted-foreground mt-1">{record.source ? `${platformLabel[record.source]} journal` : 'Journal'} {record.source === 'xero' ? record.reference.slice(0, 8) : record.reference} · {formatAuDate(record.postedOn)} · {record.recordedBy}</p>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <Button variant="ghost" size="sm" onClick={() => setViewing(e)}>View journal</Button>
                      {live && !record && <Button size="sm" disabled={busy || !e.balanced} onClick={() => postMany([e])}>Post to {platformLabel[accounts.platform]}</Button>}
                      {!record?.source && (
                        <Button variant="outline" size="sm" disabled={!e.balanced} onClick={() => { setPosting(e); setPostedOn(record?.postedOn ?? today); setReference(record?.reference ?? ''); }}>
                          {record ? 'Update journal number' : 'Record journal number'}
                        </Button>
                      )}
                      {record && !record.source && <Button variant="ghost" size="sm" onClick={() => { if (save(() => taxObligationsStore.clearJournalPosting(e.runId!))) toast.success('Journal number removed.'); }}>Undo</Button>}
                      {record?.source && session.isAdmin && <Button variant="outline" size="sm" disabled={busy} onClick={() => reverseEntry(e)}>{status === 'changed' ? 'Reverse to re-post' : `Reverse in ${platformLabel[record.source]}`}</Button>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </div>

      <div>
        <h3 className="text-sm font-semibold mb-2">Account balances, {fy.label}</h3>
        <div className="rounded-lg border bg-card overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Debits</TableHead>
                <TableHead className="text-right">Credits</TableHead>
                <TableHead className="text-right">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {trial.length === 0 && <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">No journal entries in {fy.label}.</TableCell></TableRow>}
              {trial.map((a) => (
                <TableRow key={`${a.accountCode}|${a.accountName}`}>
                  <TableCell><span className="font-medium">{a.accountCode}</span> · {a.accountName}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{typeLabel[a.type]}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(a.debit)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(a.credit)}</TableCell>
                  <TableCell className="text-right tabular-nums font-medium">{a.type === 'asset' ? `−${formatMoney(Math.abs(a.balance))}` : formatMoney(a.balance)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Net wages are treated as paid when a pay run is posted. Super, activity statement and payroll tax payments appear once you record
        them on their own tabs; only the withholding part of an activity statement payment clears the PAYG liability. Balances cover
        entries dated in this financial year, so amounts owed from an earlier year are not carried forward. Only pay run journals are
        posted to the accounting system; payments from the bank are matched there against your bank feed, so they are not posted from here.
      </p>

      <PrimaryOffCanvas open={!!viewing} onClose={() => setViewing(null)} title="Journal entry" description={viewing ? `${viewing.description} · ${formatAuDate(viewing.date)}` : ''} size="lg"
        actions={[{ label: 'Close', variant: 'outlined', onClick: () => setViewing(null) }, { label: 'Download journal', variant: 'primary', onClick: () => viewing && download([viewing], `payroll-journal-${viewing.runId}.csv`) }]}>
        {viewing && (
          <div className="rounded-lg border overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Account</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead></TableRow></TableHeader>
              <TableBody>
                {viewing.lines.map((l, i) => (
                  <TableRow key={i}>
                    <TableCell><span className="font-medium">{l.accountCode}</span> · {l.accountName}</TableCell>
                    <TableCell className="text-right tabular-nums">{amount(l.debit)}</TableCell>
                    <TableCell className="text-right tabular-nums">{amount(l.credit)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-muted/40 font-medium">
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(viewing.debit)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(viewing.credit)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        )}
      </PrimaryOffCanvas>

      <PrimaryOffCanvas open={!!posting} onClose={() => setPosting(null)} title="Record journal number" description={posting?.description ?? ''} size="lg"
        actions={[{ label: 'Cancel', variant: 'outlined', onClick: () => setPosting(null) }, { label: 'Save journal number', variant: 'primary', onClick: savePosting }]}>
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Enter the journal number {platformLabel[accounts.platform]} gave this entry after you imported or keyed it. If the pay run changes later, it will be flagged for re-posting.
          </p>
          <div className="space-y-2">
            <Label htmlFor="journal-posted-on">Date entered in the books</Label>
            <Input id="journal-posted-on" type="date" max={today} value={postedOn} onChange={(e) => setPostedOn(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="journal-reference">Journal number</Label>
            <Input id="journal-reference" value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
        </div>
      </PrimaryOffCanvas>
    </div>
  );
}
