import { describe, it, expect } from 'vitest';
import { calculateWithholding, stslWeeklyComponent } from './atoTaxScales';
import { superGuaranteeFor } from './payRunEngine';
import { addBusinessDays, superDeadlineFor, superObligationFor } from './paydaySuper';
import { isValidAbn, isValidTfn, stpStatusFor, taxTreatmentCode, finalisationDueDate } from './stpEvents';
import { statutoryRatesFor } from './statutoryRates';
import { defaultPayrollSettings, PayRun } from '@/types/payroll';

const weekly = (gross: number, scale: Parameters<typeof calculateWithholding>[0]['scale'], paymentDate = '2026-07-10') =>
  calculateWithholding({ taxableGross: gross, cycle: 'weekly', scale, paymentDate }).tax;

describe('PAYG withholding from 1 July 2026 (ATO Schedule 1 sample data)', () => {
  it('withholds $181 on $1,134 a week with the tax-free threshold', () => {
    expect(weekly(1134, 'scale2')).toBe(181);
  });
  it('withholds nothing on $361 and $1 on $370 with the tax-free threshold', () => {
    expect(weekly(361, 'scale2')).toBe(0);
    expect(weekly(370, 'scale2')).toBe(1);
  });
  it('withholds $227 on $931 a week without the tax-free threshold', () => {
    expect(weekly(931, 'scale1')).toBe(227);
  });
  it('withholds $109 on $362 a week for a foreign resident', () => {
    expect(weekly(362, 'scale3')).toBe(109);
  });
  it('withholds $203 on $1,281 with a full Medicare levy exemption', () => {
    expect(weekly(1281, 'scale5')).toBe(203);
  });
  it('withholds $170 on $1,134 and $391 on $1,845 with a half Medicare levy exemption', () => {
    expect(weekly(1134, 'scale6')).toBe(170);
    expect(weekly(1845, 'scale6')).toBe(391);
  });
  it('withholds $744 on a $3,461.54 fortnight', () => {
    expect(calculateWithholding({ taxableGross: 3461.54, cycle: 'fortnightly', scale: 'scale2', paymentDate: '2026-12-10' }).tax).toBe(744);
  });
  it('withholds 47% of whole dollars when no TFN is quoted', () => {
    expect(weekly(1000.75, 'scale4')).toBe(470);
  });
  it('uses the earlier schedule for a payday on 30 June 2026', () => {
    expect(weekly(1000, 'scale2', '2026-06-30')).toBe(143);
    expect(weekly(1000, 'scale2', '2026-07-01')).toBe(138);
  });
});

describe('study loan withholding', () => {
  it('starts above $69,528 a year in 2026–27 and $67,000 in 2025–26', () => {
    expect(stslWeeklyComponent(69528 / 52, '2026-08-01')).toBe(0);
    expect(stslWeeklyComponent(1300, '2026-08-01')).toBe(0); // $67,600 a year
    expect(stslWeeklyComponent(1300, '2026-06-01')).toBeGreaterThan(0);
  });
  it('withholds 15c per dollar over the threshold', () => {
    // $90,000 a year: (90,000 − 69,528) × 15% ÷ 52
    expect(stslWeeklyComponent(90000 / 52, '2026-08-01')).toBe(59);
  });
});

describe('super guarantee', () => {
  const settings = defaultPayrollSettings;
  it('is 12% of qualifying earnings under Payday Super', () => {
    expect(superGuaranteeFor(3000, 'fortnightly', settings, { paymentDate: '2026-07-10' }).superGuarantee).toBe(360);
  });
  it('never falls below the 12% minimum when the setting is lower', () => {
    expect(superGuaranteeFor(1000, 'weekly', { ...settings, superRate: 11 }, { paymentDate: '2026-07-10' }).superGuarantee).toBe(120);
  });
  it('stops at the $270,830 annual maximum contribution base', () => {
    const result = superGuaranteeFor(3000, 'fortnightly', settings, { paymentDate: '2027-05-07', ytdQualifyingEarnings: 270000 });
    expect(result.superableAfterCap).toBe(830);
    expect(result.cappedAmount).toBe(2170);
    expect(result.superGuarantee).toBe(99.6);
    expect(superGuaranteeFor(3000, 'fortnightly', settings, { paymentDate: '2027-05-21', ytdQualifyingEarnings: 270830 }).superGuarantee).toBe(0);
  });
  it('uses the $62,500 quarterly base for paydays before 1 July 2026', () => {
    // Monthly cap = 62,500 × 4 ÷ 12 = 20,833.33
    expect(superGuaranteeFor(30000, 'monthly', settings, { paymentDate: '2026-06-15' }).superGuarantee).toBe(2500);
  });
});

describe('Payday Super deadline', () => {
  it('is 7 business days after payday', () => {
    expect(superDeadlineFor('2026-07-10').dueDate).toBe('2026-07-21');
  });
  it('skips weekends and the Christmas public holidays', () => {
    expect(addBusinessDays('2026-12-18', 7)).toBe('2026-12-31');
  });
  it('stays quarterly for paydays before 1 July 2026', () => {
    expect(superDeadlineFor('2026-05-15')).toMatchObject({ dueDate: '2026-07-28', regime: 'quarterly' });
  });
  it('marks unpaid super overdue after the deadline and late when paid after it', () => {
    const run = {
      id: 'r1', name: 'Run', paymentDate: '2026-07-10', status: 'approved',
      lines: [{ staffId: 's1', staffName: 'Ann', superGuarantee: 360, superFundName: 'Fund' }],
    } as unknown as PayRun;
    expect(superObligationFor(run, undefined, '2026-07-21').status).toBe('due_soon');
    expect(superObligationFor(run, undefined, '2026-07-22').status).toBe('overdue');
    const paid = { runId: 'r1', paidOn: '2026-07-21', recordedBy: 'P', recordedAt: '' };
    expect(superObligationFor(run, paid, '2026-08-01').status).toBe('paid_on_time');
    expect(superObligationFor(run, { ...paid, paidOn: '2026-07-22' }, '2026-08-01').status).toBe('paid_late');
  });
});

describe('Single Touch Payroll', () => {
  it('checks ABN and TFN check digits', () => {
    expect(isValidAbn('51 824 753 556')).toBe(true);
    expect(isValidAbn('51 824 753 557')).toBe(false);
    expect(isValidTfn('123 456 782')).toBe(true);
    expect(isValidTfn('123 456 789')).toBe(false);
  });
  it('is due on or before payday', () => {
    const run = { id: 'r1', paymentDate: '2026-12-10', status: 'approved' } as PayRun;
    expect(stpStatusFor(run, undefined, '2026-12-10')).toBe('due');
    expect(stpStatusFor(run, undefined, '2026-12-11')).toBe('overdue');
    expect(stpStatusFor(run, { runId: 'r1', lodgedOn: '2026-12-10', recordedBy: 'P', recordedAt: '' }, '2026-12-20')).toBe('lodged_on_time');
    expect(stpStatusFor(run, { runId: 'r1', lodgedOn: '2026-12-11', recordedBy: 'P', recordedAt: '' }, '2026-12-20')).toBe('lodged_late');
  });
  it('maps tax scales to Phase 2 tax treatment codes', () => {
    expect(taxTreatmentCode('scale2', false, true)).toBe('RTXXXX');
    expect(taxTreatmentCode('scale2', true, true)).toBe('RTSXXX');
    expect(taxTreatmentCode('scale1', false, true)).toBe('RNXXXX');
    expect(taxTreatmentCode('scale2', false, false)).toBe('NAXXXX');
  });
  it('finalisation is due by 14 July', () => {
    expect(finalisationDueDate('2026-07-01')).toBe('2027-07-14');
  });
});

describe('termination figures', () => {
  it('2026–27 genuine redundancy is tax-free up to $13,598 plus $6,801 per year of service', () => {
    const rates = statutoryRatesFor('2026-12-10');
    expect(rates.redundancyTaxFreeBase + rates.redundancyTaxFreePerYear * 10).toBe(81608);
    expect(defaultPayrollSettings.redundancyTaxFreeBase).toBe(13598);
    expect(defaultPayrollSettings.redundancyTaxFreePerYear).toBe(6801);
    expect(rates.etpCap).toBe(270000);
  });
});
