import { PayRun } from '@/types/payroll';
import { AuState } from './taxObligationsStore';

/**
 * Checks run before an activity statement or payroll tax return is lodged.
 * The app cannot transmit to the ATO or a revenue office (that needs a
 * registered sending service), so lodgement happens in the official portal;
 * these checks decide whether the figures are ready to be taken there.
 */

export interface LodgementCheck {
  id: 'business' | 'period' | 'unapproved' | 'books' | 'figures';
  level: 'ok' | 'warn' | 'block';
  message: string;
}

export interface LodgementCheckInput {
  runs: PayRun[];
  start: string;
  end: string;
  today: string;
  /** Pay run id → evidence the journal is in the accounting books. */
  journalPostings: Record<string, unknown>;
  /** Figures still missing from the return, e.g. instalment income. */
  missingFigures?: string[];
  /** Business details the return cannot be lodged without; pass an empty list when they are complete. */
  businessIssues?: string[];
}

export function lodgementChecks({ runs, start, end, today, journalPostings, missingFigures = [], businessIssues }: LodgementCheckInput): LodgementCheck[] {
  const inPeriod = runs.filter((r) => r.paymentDate >= start && r.paymentDate <= end);
  const unapproved = inPeriod.filter((r) => r.status === 'draft' || r.status === 'review');
  const final = inPeriod.filter((r) => r.status === 'approved' || r.status === 'posted');
  const notInBooks = final.filter((r) => !journalPostings[r.id]);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

  const business: LodgementCheck[] = businessIssues === undefined ? [] : [businessIssues.length
    ? { id: 'business', level: 'block', message: `Business details to complete: ${businessIssues.join(', ')}.` }
    : { id: 'business', level: 'ok', message: 'Business details for the return are complete.' }];

  return [
    ...business,
    today <= end
      ? { id: 'period', level: 'block', message: 'The period has not ended, so the figures can still change.' }
      : { id: 'period', level: 'ok', message: 'The period has ended.' },
    unapproved.length
      ? { id: 'unapproved', level: 'block', message: `${plural(unapproved.length, 'pay run')} paid in this period ${unapproved.length === 1 ? 'is' : 'are'} not approved and ${unapproved.length === 1 ? 'is' : 'are'} missing from the figures.` }
      : { id: 'unapproved', level: 'ok', message: final.length ? `All ${plural(final.length, 'pay run')} paid in this period ${final.length === 1 ? 'is' : 'are'} approved.` : 'No pay runs were paid in this period.' },
    missingFigures.length
      ? { id: 'figures', level: 'block', message: `Still to enter: ${missingFigures.join(', ')}.` }
      : { id: 'figures', level: 'ok', message: 'All figures for the return are complete.' },
    notInBooks.length
      ? { id: 'books', level: 'warn', message: `${plural(notInBooks.length, 'pay run journal')} for this period ${notInBooks.length === 1 ? 'is' : 'are'} not in the accounting books yet, so the books will not match this return.` }
      : { id: 'books', level: 'ok', message: 'Every pay run journal for this period is in the accounting books.' },
  ];
}

export const canLodge = (checks: LodgementCheck[]) => !checks.some((c) => c.level === 'block');

export interface LodgementPortal { name: string; url: string }

export const ATO_PORTAL: LodgementPortal = { name: 'ATO Online services for business', url: 'https://onlineservices.ato.gov.au/business' };

export const REVENUE_PORTALS: Record<AuState, LodgementPortal> = {
  NSW: { name: 'Revenue NSW', url: 'https://www.revenue.nsw.gov.au/' },
  VIC: { name: 'State Revenue Office Victoria', url: 'https://www.sro.vic.gov.au/' },
  QLD: { name: 'Queensland Revenue Office', url: 'https://qro.qld.gov.au/' },
  SA: { name: 'RevenueSA', url: 'https://www.revenuesa.sa.gov.au/' },
  WA: { name: 'RevenueWA', url: 'https://www.wa.gov.au/organisation/department-of-finance' },
  TAS: { name: 'State Revenue Office of Tasmania', url: 'https://www.sro.tas.gov.au/' },
  NT: { name: 'Territory Revenue Office', url: 'https://treasury.nt.gov.au/dtf/territory-revenue-office' },
  ACT: { name: 'ACT Revenue Office', url: 'https://www.revenue.act.gov.au/' },
};
