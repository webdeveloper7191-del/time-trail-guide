import { useSyncExternalStore } from 'react';
import { AccountingPlatform } from '@/types/payroll';

/**
 * Settings and evidence for the employer tax obligations that sit beside pay
 * runs: activity statements (PAYG withholding and PAYG instalments), state
 * payroll tax returns and payroll journals entered in the accounting books.
 *
 * Lodgement records are evidence the operator enters after lodging and paying
 * in the official portal — nothing here lodges with the ATO or a revenue
 * office. Journal records are either keyed by hand or mirrored from a live
 * posting made by the backend. Storage is written before memory changes.
 */

export type AuState = 'NSW' | 'VIC' | 'QLD' | 'SA' | 'WA' | 'TAS' | 'NT' | 'ACT';
export const AU_STATES: AuState[] = ['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT'];

export interface PaygSettings {
  /** Small withholders report quarterly, medium withholders monthly. */
  withholdingCycle: 'quarterly' | 'monthly';
  /** How the ATO has asked the business to pay PAYG instalments. */
  instalmentMethod: 'none' | 'rate' | 'amount';
  /** T2 — instalment rate notified by the ATO (percent). */
  instalmentRatePct: number;
  /** T7 — instalment amount notified by the ATO per quarter. */
  instalmentAmount: number;
  /** T1 — instalment income entered for each quarter (quarter key → dollars). */
  instalmentIncome: Record<string, number>;
}

export interface PayrollTaxSettings {
  /** State used for pay lines whose location has no state recorded. */
  defaultState: AuState;
  /** Location id or name → state. */
  locationStates: Record<string, AuState>;
  /** Taxable Australian wages paid outside this payroll (other group members or systems), per financial year start. */
  otherAustralianWages: Record<string, number>;
  /** Monthly deduction claimed on periodic returns, per state; unset uses one twelfth of the threshold. */
  monthlyDeduction: Partial<Record<AuState, number>>;
  /** Rate (percent) and threshold overrides per state; unset uses the published schedule. */
  rateOverride: Partial<Record<AuState, number>>;
  thresholdOverride: Partial<Record<AuState, number>>;
}

export interface LedgerAccounts {
  /** Accounting system whose account mapping the journal uses. */
  platform: AccountingPlatform;
  superPayable: string;
  deductionsPayable: string;
  bank: string;
  payrollTaxExpense: string;
}

/**
 * Lodgement registrations that sit beside the tenant's business identity.
 * The legal name, ABN and contact are the tenant's own, held once in the
 * payroll Single Touch Payroll set-up, and are never copied here.
 */
export interface BusinessTaxDetails {
  /** GST branch number, only for businesses the ATO has registered with branches. */
  branchNumber: string;
  /** ATO payment reference number (PRN) printed on the activity statement. */
  atoPaymentReference: string;
  /** Payroll tax client or registration number per state. */
  payrollTaxClientNumbers: Partial<Record<AuState, string>>;
}

export interface LodgementRecord {
  lodgedOn: string;
  /** Date the amount was paid, when it has been. */
  paidOn?: string;
  amountPaid?: number;
  reference: string;
  recordedBy: string;
  recordedAt: string;
  /** Who declared the figures true and correct before lodging, and when. */
  declaredBy?: string;
  declaredAt?: string;
  /** Snapshot of the calculated figures, to flag later payroll changes. */
  fingerprint: string;
}

export interface JournalPostingRecord {
  postedOn: string;
  reference: string;
  recordedBy: string;
  recordedAt: string;
  fingerprint: string;
  /** Set when the journal was posted straight into the accounting system rather than keyed by hand. */
  source?: AccountingPlatform;
  externalId?: string;
}

export interface TaxObligationsState {
  business: BusinessTaxDetails;
  payg: PaygSettings;
  payrollTax: PayrollTaxSettings;
  accounts: LedgerAccounts;
  /** Activity statement period key → record. */
  activityStatements: Record<string, LodgementRecord>;
  /** `${state}:${period key}` → record. */
  payrollTaxReturns: Record<string, LodgementRecord>;
  /** Pay run id → record. */
  journalPostings: Record<string, JournalPostingRecord>;
}

const KEY = 'payroll:taxObligations.v1';

const empty = (): TaxObligationsState => ({
  business: { branchNumber: '', atoPaymentReference: '', payrollTaxClientNumbers: {} },
  payg: { withholdingCycle: 'quarterly', instalmentMethod: 'none', instalmentRatePct: 0, instalmentAmount: 0, instalmentIncome: {} },
  payrollTax: { defaultState: 'NSW', locationStates: {}, otherAustralianWages: {}, monthlyDeduction: {}, rateOverride: {}, thresholdOverride: {} },
  accounts: { platform: 'xero', superPayable: '827', deductionsPayable: '814', bank: '090', payrollTaxExpense: '483' },
  activityStatements: {},
  payrollTaxReturns: {},
  journalPostings: {},
});

function load(): TaxObligationsState {
  const base = empty();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<TaxObligationsState>;
      return {
        ...base, ...saved,
        business: { ...base.business, ...saved.business },
        payg: { ...base.payg, ...saved.payg },
        payrollTax: { ...base.payrollTax, ...saved.payrollTax },
        accounts: { ...base.accounts, ...saved.accounts },
      };
    }
  } catch {/* unreadable storage falls back to defaults */}
  return base;
}

let state = load();
const listeners = new Set<() => void>();

function commit(next: TaxObligationsState) {
  localStorage.setItem(KEY, JSON.stringify(next)); // throws → memory is left unchanged
  state = next;
  listeners.forEach((fn) => fn());
}

const without = <T,>(map: Record<string, T>, key: string) => {
  const { [key]: _removed, ...rest } = map;
  return rest;
};

type NewRecord<T> = Omit<T, 'recordedAt'>;
const stamp = <T,>(record: NewRecord<T>) => ({ ...record, recordedAt: new Date().toISOString() }) as T;

function assertLodgement(record: NewRecord<LodgementRecord>, today: string) {
  if (!record.reference.trim()) throw new Error('Enter the receipt or reference from where you lodged.');
  if (!record.lodgedOn || record.lodgedOn > today) throw new Error('The lodgement date cannot be in the future.');
  if (record.paidOn && record.paidOn > today) throw new Error('The payment date cannot be in the future.');
  if (record.paidOn && !(Number(record.amountPaid) >= 0)) throw new Error('Enter the amount paid.');
}

export const taxObligationsStore = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
  getSnapshot: () => state,

  updateBusiness(patch: Partial<BusinessTaxDetails>) { commit({ ...state, business: { ...state.business, ...patch } }); },
  updatePayg(patch: Partial<PaygSettings>) { commit({ ...state, payg: { ...state.payg, ...patch } }); },
  setInstalmentIncome(quarterKey: string, amount: number) {
    if (!Number.isFinite(amount) || amount < 0) throw new Error('Instalment income cannot be negative.');
    commit({ ...state, payg: { ...state.payg, instalmentIncome: { ...state.payg.instalmentIncome, [quarterKey]: amount } } });
  },
  updatePayrollTax(patch: Partial<PayrollTaxSettings>) { commit({ ...state, payrollTax: { ...state.payrollTax, ...patch } }); },
  updateAccounts(patch: Partial<LedgerAccounts>) { commit({ ...state, accounts: { ...state.accounts, ...patch } }); },

  recordActivityStatement(periodKey: string, record: NewRecord<LodgementRecord>, today: string) {
    assertLodgement(record, today);
    commit({ ...state, activityStatements: { ...state.activityStatements, [periodKey]: stamp<LodgementRecord>(record) } });
  },
  clearActivityStatement(periodKey: string) {
    commit({ ...state, activityStatements: without(state.activityStatements, periodKey) });
  },

  recordPayrollTaxReturn(key: string, record: NewRecord<LodgementRecord>, today: string) {
    assertLodgement(record, today);
    commit({ ...state, payrollTaxReturns: { ...state.payrollTaxReturns, [key]: stamp<LodgementRecord>(record) } });
  },
  clearPayrollTaxReturn(key: string) {
    commit({ ...state, payrollTaxReturns: without(state.payrollTaxReturns, key) });
  },

  recordJournalPosting(runId: string, record: NewRecord<JournalPostingRecord>, today: string) {
    if (!record.reference.trim()) throw new Error('Enter the journal number from your accounting system.');
    if (!record.postedOn || record.postedOn > today) throw new Error('The posting date cannot be in the future.');
    commit({ ...state, journalPostings: { ...state.journalPostings, [runId]: stamp<JournalPostingRecord>(record) } });
  },
  clearJournalPosting(runId: string) {
    commit({ ...state, journalPostings: without(state.journalPostings, runId) });
  },

  /** Test helper. */
  reset() {
    try { localStorage.removeItem(KEY); } catch {/* noop */}
    state = empty();
    listeners.forEach((fn) => fn());
  },
};

export function useTaxObligations() {
  return useSyncExternalStore(taxObligationsStore.subscribe, taxObligationsStore.getSnapshot);
}
