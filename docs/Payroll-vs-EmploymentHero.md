# Payroll & Finance comparison

Reviewed 10 December 2026. This compares the cited public resources with the code in this project, not all features of Employment Hero or a legal certification.

## Sources reviewed

- https://employmenthero.com/learn/payroll-finance/
- https://employmenthero.com/learn/payroll-finance/end-of-financial-year/
- https://employmenthero.com/learn/payroll-finance/leave-management/
- https://employmenthero.com/learn/payroll-finance/superannuation/
- https://employmenthero.com/learn/payroll-finance/tax-reporting/
- https://employmenthero.com/blog/preparing-for-eofy/

The category pages are resource collections, not a definitive software requirements specification. The detailed EOFY article recommends completed pay runs, STP-to-payroll reconciliation, employee/pay-category checks, super and salary sacrifice review, finalisation and retained evidence. It describes Employment Hero's sending service and clearing house, which are separate capabilities from a reporting worksheet.

## Verified gaps addressed

| Topic | Existing capability | Added capability |
| --- | --- | --- |
| EOFY | Per-run STP review and a simple finalisation record | Dedicated financial-year worksheet with all employees, payment-date boundaries, signed reversals, external reported figures and cent-level variances |
| Tax review | PAYG scattered across registers and pay events | Consolidated taxable earnings, PAYG including separate termination withholding, recorded scales and missing saved declarations |
| Finalisation | One-click record using today's date | Explicit external acceptance confirmation, actual finalisation date and receipt reference; payroll evidence stamp flags later changes |
| Leave loading | Leave adjustments and global loading settings | Separate annual-leave loading liability estimate; latest approved unreversed rate; no loading on LSL; unknown rates labelled unavailable |

## Scope and limitations

- Figures come from the workspace's stored approved/posted pay-run lines, not the ATO. Enter reported amounts from the accepted sending-service report; blank values mean not compared, not zero.
- No invented reported figures or auto-match. A match compares gross, PAYG and SG totals only; it is not proof that every STP Phase 2 category is correct.
- Reversal entries are signed and included with originals, rather than deleting history.
- Current leave liability ignores historical report filters. The loading estimate uses the existing termination-loading policy and is not an award interpretation. Award-dependent alternative penalty comparisons, special entitlements and future pay changes require separate validation.
- Prior-system opening balances, fringe benefits and external adjustments are not part of this worksheet. It is not a complete migration or finalisation payload.
- Recording external finalisation does not submit to the ATO or set myGov statements to tax ready. Keep receipts in a secure records system; browser storage is not a seven-year records solution.
- Direct STP sending, fund payments, super stapling and bank/accounting sync need authorised service integrations; none were fabricated.
- Earlier statutory tables and award coverage still require the validations already listed in the payroll roadmap. Third-party educational material was not used to silently change legal rates.