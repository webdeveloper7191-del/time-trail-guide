import { useSyncExternalStore } from 'react';

/**
 * Evidence of payroll obligations being met: when super for a pay run reached
 * the funds, and when its STP pay event was lodged.
 *
 * These are records the payroll officer enters after paying / lodging through
 * their clearing house and STP sending service. Nothing here pays a fund or
 * lodges with the ATO. Browser storage is written before memory changes so a
 * failed save is never reported as recorded.
 */

export interface SuperPaymentRecord {
  runId: string;
  /** Date the contributions were received by the funds (yyyy-MM-dd). */
  paidOn: string;
  reference?: string;
  method?: string;
  recordedBy: string;
  recordedAt: string;
}

export interface StpLodgementRecord {
  runId: string;
  /** Date the pay event was lodged with the ATO (yyyy-MM-dd). */
  lodgedOn: string;
  receiptNumber?: string;
  recordedBy: string;
  recordedAt: string;
}

export interface StpFinalisationRecord {
  /** Financial year start, e.g. 2026-07-01. */
  financialYearStart: string;
  finalisedOn: string;
  declaredBy: string;
  recordedAt: string;
  receiptNumber?: string;
  payrollFingerprint?: string;
}

export interface EofyReportedAmounts {
  gross: number;
  payg: number;
  super: number;
  source: string;
  capturedAt: string;
}

interface ComplianceState {
  superPayments: Record<string, SuperPaymentRecord>;
  stpLodgements: Record<string, StpLodgementRecord>;
  stpFinalisations: Record<string, StpFinalisationRecord>;
  eofyReported: Record<string, Record<string, EofyReportedAmounts>>;
}

const KEY = 'payroll:compliance.v1';
const empty = (): ComplianceState => ({ superPayments: {}, stpLodgements: {}, stpFinalisations: {}, eofyReported: {} });

function load(): ComplianceState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...empty(), ...(JSON.parse(raw) as Partial<ComplianceState>) };
  } catch {/* unreadable storage falls back to empty */}
  return empty();
}

let state = load();
const listeners = new Set<() => void>();

function commit(next: ComplianceState) {
  localStorage.setItem(KEY, JSON.stringify(next)); // throws → memory is left unchanged
  state = next;
  listeners.forEach((fn) => fn());
}

const without = <T,>(map: Record<string, T>, key: string) => {
  const { [key]: _removed, ...rest } = map;
  return rest;
};

export const complianceStore = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
  getSnapshot: () => state,

  superPayment: (runId: string): SuperPaymentRecord | undefined => state.superPayments[runId],
  recordSuperPayment(record: Omit<SuperPaymentRecord, 'recordedAt'>) {
    commit({
      ...state,
      superPayments: { ...state.superPayments, [record.runId]: { ...record, recordedAt: new Date().toISOString() } },
    });
  },
  clearSuperPayment(runId: string) {
    commit({ ...state, superPayments: without(state.superPayments, runId) });
  },

  stpLodgement: (runId: string): StpLodgementRecord | undefined => state.stpLodgements[runId],
  recordStpLodgement(record: Omit<StpLodgementRecord, 'recordedAt'>) {
    commit({
      ...state,
      stpLodgements: { ...state.stpLodgements, [record.runId]: { ...record, recordedAt: new Date().toISOString() } },
    });
  },
  clearStpLodgement(runId: string) {
    commit({ ...state, stpLodgements: without(state.stpLodgements, runId) });
  },

  stpFinalisation: (fyStart: string): StpFinalisationRecord | undefined => state.stpFinalisations[fyStart],
  recordStpFinalisation(record: Omit<StpFinalisationRecord, 'recordedAt'>) {
    commit({
      ...state,
      stpFinalisations: {
        ...state.stpFinalisations,
        [record.financialYearStart]: { ...record, recordedAt: new Date().toISOString() },
      },
    });
  },
  clearStpFinalisation(fyStart: string) {
    commit({ ...state, stpFinalisations: without(state.stpFinalisations, fyStart) });
  },

  eofyReported: (fyStart: string) => state.eofyReported[fyStart] ?? {},
  recordEofyReported(fyStart: string, staffId: string, amounts: Omit<EofyReportedAmounts, 'capturedAt'>) {
    if (!amounts.source.trim() || ![amounts.gross, amounts.payg, amounts.super].every((n) => Number.isFinite(n) && n >= 0)) {
      throw new Error('Enter non-negative amounts and a sending-service source reference.');
    }
    commit({ ...state, eofyReported: { ...state.eofyReported, [fyStart]: {
      ...state.eofyReported[fyStart], [staffId]: { ...amounts, source: amounts.source.trim(), capturedAt: new Date().toISOString() },
    } } });
  },

  /** Test helper. */
  reset() {
    try { localStorage.removeItem(KEY); } catch {/* noop */}
    state = empty();
    listeners.forEach((fn) => fn());
  },
};

export function usePayrollCompliance() {
  return useSyncExternalStore(complianceStore.subscribe, complianceStore.getSnapshot);
}
