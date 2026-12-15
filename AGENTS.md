# Architecture rules

- Keep SurveyJS, spreadsheet and PDF dependencies in separate Vite output chunks; combining them with the app causes Vite 5's build import-analysis parser to fail.

- Roster policy design screens save browser-only drafts with field-level location overrides; they do not apply scheduling rules, and existing operational configuration stays authoritative to avoid competing live settings.

- Performance task records and skills/career collections use shared browserState hooks in performanceLocalData; per-person gaps and manager insights are keyed by staff ID so switching people cannot reuse another person's edits.
- Calibration distribution derives from saved ratings in non-cancelled sessions, preferring calibrated values and rounding to the nearest rating bucket; wellbeing analysis upserts indicators for all staff with check-ins and uses their latest dated entry.
- Performance settings persist before reporting success, refresh drafts on drawer opening, and write existing goal, survey and reward policies through their authoritative stores.

- Role-preview dashboards derive read-only summaries from shared module stores with explicit timesheet date/location filters; attendance is never labelled roster coverage and preview profiles never imply authenticated access.
- Staff dashboard and employee portal share one preview profile and portal tab query links, so self-service navigation uses a consistent identity and destination.

- Employee schedule clock records are distinct from rostered shifts and filtered through `employeeSchedule`; actual attendance must not inflate scheduled hours or offer roster-only actions.
- Employee portal sample attendance is labelled and used only when no employee timesheets exist; it must not be presented as saved staff data.
- Scheduling rule categories share the existing constraint editor and category-specific context; presentation must distinguish contract templates from independent roster-wide checks because their configurations are not synchronised.
- AI features call Lovable AI Gateway only from Supabase Edge Functions (e.g. `candidate-fit`) with shared helpers in `supabase/functions/_shared/`; the key and prompts never reach the browser.
- Training records (courses, enrolments, certificates, learning paths) live in the shared `lmsStore` so admin and staff learning screens stay in sync; certificates are issued centrally when an enrolment completes.
- Timesheets live in the shared `timesheetStore` (admin edits, payroll reads approved only); award minimums are effective-dated via `awardRateSchedule` and back pay is detected from approved/posted runs in `backPayEngine` with a ledger, so rates and underpayments stay consistent across screens and are never paid twice.
- Recognition feeds use `recognitionStore`, engagement collections use `browserState`, and analysis is local in `engagementLogic`; browser-only persistence and calendar downloads must not imply online delivery or cross-device collaboration.
- Forms templates persist in `formTemplatesStore`; recognition surveys link by stable template ID through `surveyForms`, retaining recognition lifecycle, anonymity and duplicate-response checks so editing and completion share one survey definition.
- Value-based nominations use `recognitionWorkflowStore`, separate from review-feedback nominations; approval publishes a stable-ID post and an idempotent points ledger entry so repeated decisions cannot duplicate awards. Local approver selections are workflow configuration, not account permissions.
- Staff rewards use the shared `rewardsStore` wallet and ledger; milestone rewards run on workspace opening rather than implying a background scheduler or real-money fulfilment.

- Performance experience drafts are keyed by user/review/stage; analytics use dated records and privacy thresholds, and scorecards withhold fixed-weight totals when evidence is incomplete so missing sources never change the formula.
- Browser learning downloads store course snapshots in browserState and media in Cache Storage, with actual saved-progress checks and one shared course assessment player across screen sizes; no action implies server synchronisation.
- Development journeys persist explicit review, skill, plan, enrolment and follow-up review links; calibration from talent saves an assessed-staff snapshot and ratings, so navigation retains evidence context.
- Reviews snapshot cycle IDs, competencies and scale points at creation, merge stage-specific evidence and reject failed writes before draft removal; weighted scores use that immutable evidence for consistent comparisons.
- Scorecard 360 evidence must meet each request's threshold, including its anonymous subset, before aggregation; pooling cannot bypass privacy limits.
- Course authoring uses one lossless conversion to the shared LMS store; browser persistence precedes success and certificate issuance honours course/global policies and local completion approvals.
- Development setup persists a pending journey with stable linked IDs before child writes and resumes idempotently, preventing duplicate goals, reviews or plans after partial failures.
- Payroll statutory figures (withholding coefficients, study loan bands, super rate and contribution base, termination caps, minimum wage) are effective-dated in `statutoryRates` and selected by each run's payment date, so recalculating an old run never applies a later year's rules.
- Super payment, STP lodgement and finalisation entries in `complianceStore` are evidence the operator records after paying or lodging elsewhere; payroll screens never claim to pay funds or transmit to the ATO.
- Year-end reconciliation uses payment-date financial years and signed final pay-run lines; reported service figures require explicit evidence, and finalisation snapshots flag later payroll changes rather than implying ATO acceptance.
- Leave liability uses the latest approved unreversed staff rate and separately estimates annual loading from the existing termination policy; missing rates are unavailable, not zero-valued proof of no liability.
- Leave loading resolves through `leaveLoadingRules` (award rule by the line's award name, else the business default) for leave taken, termination payouts and leave liability, so all three always agree.
- Activity statement, payroll tax and payroll journal figures derive from approved/posted runs by payment date; `taxObligationsStore` holds only settings and operator-recorded evidence with a figure fingerprint, so later payroll changes are flagged rather than silently altering a lodged record.
- State payroll tax schedules are effective-dated per financial year in `payrollTax` with per-state overrides; unsupported surcharges, regional rates and exemptions are named on screen, never estimated.
- Every accounting system's posting function is a `serveBooks` adapter from `_shared/booksPosting.ts` (list organisations, post, reverse), so sign-in, validation and once-only posting cannot differ between systems.
- Payroll edge functions (the `*-post-journal` functions and `payroll-archive`) call `requirePayrollAdmin` from `_shared/payrollAuth.ts` first; roles live in `public.user_roles` and are checked with the caller's token, because these endpoints expose payroll data and write to real books.
- Live journal posting claims a row in `payroll_journal_postings` before calling the accounting system and the browser only mirrors those rows into `taxObligationsStore`, so a pay run cannot be posted twice and the server stays the source of truth.
- Lodgement readiness comes from `lodgementChecks` (period ended, runs approved, figures complete block; books mismatch warns); lodgement is submitted in the official portal and screens never claim transmission.
- Leave loading resolves location override → tenant award rule → business default inside `resolveLeaveLoading` (callers pass the pay line as `location`), so pay runs, termination pay and leave liability cannot disagree on a site's rate.
- Lodgement identity (legal name, ABN, contact) is read from the tenant's STP settings via `lodgingBusiness`; `taxObligationsStore.business` holds only registrations (branch, PRN, state client numbers), so the tenant's ABN exists once.
- A pay line's payroll tax state is `stateOfLine`: explicit mapping, then the location record's address state, then the tenant home state.
- Forgone leave penalties are priced by `forgonePenaltiesFromHours` from the resolved rule's penalties (rule → award library), and a rule's weekly cap limits only the percentage loading; leave taken and termination both go through `leaveLoadingAmount` so they cannot diverge.
- Award lookup (`awardLeaveCatalogue`) is derived from the `australianAwards` library, never a second hand-kept list, so an award added to the library appears in the lookup with the same penalties the roster uses.
- Every screen that opens the guided lodgement builds it with `lodgementSheets` (`activityStatementLodgement`, `payrollTaxLodgement`), so the Lodgements tab and the per-tax tabs show identical figures and checks.
