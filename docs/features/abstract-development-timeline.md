# MSRC 2027 abstract workflow development timeline

**Planning baseline · 2 December 2026.** The scope runs from the public abstract
guide and participant form through screening, blinded review, decision release,
accepted presenter preparation, event judging and closeout. General registration,
check-in and certificate issuance enter this plan where a research stage depends
on them. The event is **7–8 April 2027**, Asia/Riyadh. The submission, review,
decision and presenter deadlines still require organizer approval.
[ORG-075](../DECISIONS.md#org-075--confirm-78-april-2027-and-correct-the-legal-pages-25-november-2026) · [ORG-099](../DECISIONS.md#org-099--scientific-screening-reviewers-and-presentation-capacity-30-november-2026)

## Starting point

- **Built locally.** The English and Arabic form supports eligibility, draft,
  preview, one immutable final submission, and a private receipt after intake
  closes. The staff queue has stage filters, title/reference search and
  browser-side pages. The ORG-099 migration implements internal similarity bands,
  reasoned manual decisions, and final screening failures. Staff already have
  blinded packets, assignment, scorecards and explicit batch publication.
  [Current walkthrough](abstract-workflow-operations.md)
- **Release status.** On 2 December, remote `main` was `074b7dc` and had no open
  PRs. The 30 November workflow changes were still in the local worktree.
  The public window endpoint returned closed with both dates unset. The recorded
  local checks passed 5,808 unit tests, 174 synthetic browser cases and 44
  disposable PostgreSQL checks. Native Supabase pgTAP, signed-in hosted rehearsal,
  large-cohort load and real inbox delivery still need evidence.
  [Local receipt](../PROGRESS.md#30-november-2026--abstract-submission-screening-and-scientific-administration) · [Public intake status](https://www.msrc2027.com/api/abstracts/window)

## Development workstreams

Weeks are **relative engineering estimates from kickoff**, with participant and
staff work running alongside platform/release work. The eight-week span is a
planning model. Approval delays move the dependent work and release gates. The
weeks do not schedule any public workflow opening or committee deadline.

| Workstream | Target | What to develop or complete | Exit evidence |
| --- | --- | --- | --- |
| **1. Baseline and PR** | Week 1 | Review the local diff, preserve unrelated changes, reconcile against current `main`, and open the intake/screening work for review as its own release slice. Confirm exact-head CI and ownership of each tranche. | Reviewed head with known compatibility and migration order. Existing work and the current closed release state are accounted for. `REL-03/06` |
| **2. Scientific decisions and pilot** | Weeks 1–3 | Record exact Riyadh dates for each stage and whether screening and assignment roll forward or start in a batch. Confirm the 50/75 boundary outcomes, precision and corpus, plus Dr. Heba’s COI guidance. Agree how staff verify the three-year completion requirement within the approved form scope. Dr. Reem prepares the physician roster. Confirm a staff owner to send the student interest form. Dr. Heba and a second person run the two-blind-review pilot on 5–10 published abstracts and review the bands. Define the decisive third-review trigger, scoring treatment and authority. | Signed decision record, approved policy and rubric/quorum, named pilot owners and results, reviewer availability. Set paper loads once actual reviewer and submission counts are known. `CFG-03`, `REV-02–05`, `ORG-099` |
| **3. Intake, account and privacy** | Weeks 1–3 | Keep the existing form. Finish release testing for account verification, completed profile/eligibility, English scientific content in the bilingual shell, deadline races and owned receipts. Add safe applicant stage and timestamp projection, so screening in progress is visible without exposing match scores or notes. Resolve the documented abstract author/document retention gap across drafts, snapshots, co-author identity, derived data and outbox. Define the audited withdrawal policy and close active review/jobs when a permitted withdrawal is implemented. | One final submission under concurrent requests. Late writes and cross-account reads denied. Owned receipt and published status survive intake close. Erasure, retention and recovery tested on synthetic copies. `ABS-01/02/04/07/12/13/15`, `PRV-02/05/06`, `REL-03` |
| **4. Screening desk and scale** | Weeks 2–4 | Move the Scientific Administration list to server-side search, stage filters, stable pagination and scoped counts. Reuse the current seven checks and ORG-099 decisions. Make pending manual cases, stale comparison evidence and integrity investigations actionable. Keep the immutable record and explicit preparation of a rejection. | Reach earlier records when new items arrive. Verify exact boundary and rounding combinations, corpus inclusion/exclusion, stale grey-band votes and policy changes, final failure, role denial and admin concurrency. Load-test the scoped queue at representative cohort size. `ABS-09/11/12/15`, `ADM-01/02/04`, `NFR-01/02` |
| **5. Blinded review and third review** | Weeks 2–5 | Harden packet redaction, reviewer onboarding, roster/availability, workload and reassignment after conflict or decline. Freeze the submission/rubric versions per assignment. Implement the approved disagreement trigger, independent third assignment, decisive result and score/audit handling. The current additional-review request only increases quorum. | Reviewer gets only the assigned blinded packet and cannot see colleagues' scores or identities. Reassignment, lock deadline, stale edits, disagreement cases and missing third review are tested. A release batch cannot bypass the approved quorum or adjudication rule. `REV-01–05`, `SEC-02` |
| **6. Committee decisions and email** | Weeks 3–5 | Complete bilingual applicant instructions, their persisted version and preview, and held-message release, retry and delivery status. Keep staff draft, review and explicit publish distinct. Cover screening rejection and scored decisions. Confirm and publish presenter attendance rules before releasing decisions. | Preview and publication match references and outcomes. Stale batches fail safely. An applicant sees only their published decision. Controlled email tests confirm the exact EN/AR message and no duplicate send. `REV-05–07`, `REG-08`, `EML-01–05` |
| **7. Accepted presenters and final materials** | Weeks 4–6 | Enforce approved oral/poster slots, overflow and tie handling. Publish format, approved instructions and the assigned session, time and room when ready. Build the missing presenter accept/decline action with a receipt and deadline. Link registration evidence under the approved presenter policy. Build authorized stage-two requests and private, scanned, versioned uploads for the approved deliverables. Keep material completion on its own record so the published accept and its reviewed version continue to authorize event judging. | Capacity protected under concurrent assignments. Correct participant receives their stage-two request. Verify declined/expired confirmation and wrong owner/type/size, quarantine, retry, replacement and late-upload handling. Acceptance and RSVP are separate from seat approval, ticket and check-in. `ABS-14/15`, `REV-05/06/10`, `REG-08`, `CFG-03/10` |
| **8. Event judging and closeout** | Weeks 5–7 | Add a named, role-scoped faculty judge picker, actionable conflict states and private verification of the PI restriction. Finalize category rubric, judge count, conflicts, ties, lock times and award review. Connect attendance evidence and approved research-role certificates. Prepare supervisor validation for selected winners and explicit award publication. | Wrong judge/PI and unassigned material access denied. Event staff rehearse the program, room roster, scorecard lock, score conflicts, fallback and reconciliation. Award and certificate outputs follow their separate evidence and authorization. `REV-10`, `CFG-04`, `CHK-01–05`, `CRT-01/03/04`, `REL-05` |
| **9. Staging, verification and release** | Weeks 1–8 | Start authenticated staging and a controlled inbox alongside the build. Run the full migration chain, native pgTAP and SQL lint, EN/AR desktop and mobile journeys, large-cohort/load rehearsal, incident drills and exact-head checks. Deploy reviewed app and database changes behind the existing gates and verify their exact versions. Obtain separate go/no-go for each live stage. | Staged signed-in role, failure, accountability and delivery evidence. Read back the serving revision, database migration and flags. Rehearsed freeze/recovery and named on-call owners. `REL-03/05/06`, `INF-04–06` |

## Stage gates and live sequence

### Before intake opens

1. Confirm the approved intake calendar, form and notice, internal screening
   configuration, and ownership of support and release. Store the actual
   Asia/Riyadh instants only after approval. Address the larger retention and
   erasure blocker. The existing supervisor-contact retention job covers only
   part of the abstract data. [Retention gap](abstract-submissions.md)
2. Rehearse a signed-in applicant through verification, profile completion,
   drafting, final confirmation, owned receipt and late submission denial.
   Verify cross-account denial and a double-submit race. Run native migrations,
   database grants/RLS tests, rollback/recovery rehearsal, and relevant browser
   and load cases. The existing staging runbook documents limitations around
   Preview sign-in and a private test email sink. Confirm or build isolated
   staging before counting that acceptance evidence.
   [Staging runbook](../runbooks/APPROVER_REHEARSAL.md#approver-rehearsal--synthetic-staging-only)
3. Review the ORG-099 schema and application together behind closed controls.
   The current app needs the new policy marker to open intake. The migration
   retires the old settings writer and older active screening results can require
   reconfirmation. Read back the migration and exact serving revision, confirm
   the closed behavior, and follow the authorized opening checklist.
   [Release requirements](../ACCEPTANCE_AND_RELEASE.md)

### Intake open → cutoff → screening → review lock

- Intake opens and closes at the approved times. Monitor error rate, receipt
  creation, account verification and support. The cutoff stops new writes and
  leaves participants' own records readable.
- Staff process the allowed screening work. The approved comparison corpus
  determines which cases may be screened during intake and which must be checked
  again after the cohort stabilizes. Resolve investigations and stale comparisons
  before relying on them for assignment or publication.
- Clear screened, anonymized work for blinded assignment. Track reviewer
  workload and throughput, and allow time for declinations, conflicts and the
  deciding third review before the authorized review lock. Intake open, intake
  close and the review lock have controls already. Confirm which additional
  calendar milestones require server enforcement and which are staff reminders.
  Display only approved milestones in the bilingual participant roadmap.

### Decisions → presenter preparation → 7–8 April

- After the pilot settings are approved, required reviews and adjudication are
  complete, and presenter attendance rules are published, the committee reviews
  and explicitly publishes decisions. Use the approved email workflow to release
  messages. Internal notes and similarity evidence stay private.
- Close the presenter confirmation and materials windows with time to resolve
  declines, missing files and room allocation before the final program and judge
  assignments are locked. The organizer sets these deadlines and operational
  buffers. Verify stage-two files and faculty assignments independently of the
  blinded abstract reviewer roles.
- On **7–8 April 2027**, operate the approved presentation schedule with trained
  staff, judge and scorecard permissions, check-in/attendance evidence and a
  rehearsed outage process. [Confirmed event dates](../PROJECT_BRIEF.md#current-facts-and-their-status)

### After the event

- Reconcile scorecards, ties, conflicts and attendance. Verify supervisor
  information for selected research winners through the award-stage workflow,
  then release approved awards and eligible research-role certificates. Keep
  the ordinary two-day certificate pathway tied to its own evidence and survey.
- Archive consented public outcomes, close reviewer/judge access as appropriate,
  reconcile notifications and reports, and follow the approved retention and
  certificate verification dates. ORG-075 records fixed dates of 28 January
  2028 for deletion and 28 January 2029 for certificate verification. Record
  exceptions and owner handover.

## What starts now

1. Prepare the existing local intake/screening changes for review and native
   database testing. Start the retention remediation and staging work in parallel.
2. Gather the first organizer inputs together: calendar, exact Gate 7 policy,
   conflict declaration guidance, pilot owners and the precise third-review rule.
3. Build server-side queue paging/counts and safe applicant stage visibility
   while the committee confirms those inputs. Work on stage two and event judging
   against synthetic records as their specific decisions become available.
