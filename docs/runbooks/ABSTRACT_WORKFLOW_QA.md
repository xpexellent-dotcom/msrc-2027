# MSRC 2027 abstract workflow QA runbook

Use this runbook to follow a synthetic abstract from the public form through
screening, optional AI advice, blinded review, the committee decision,
presentation and closeout. Record evidence for each case using the same
synthetic abstract reference from the participant receipt onward.

The runbook covers ABS-01–15, AI-01–06, REV-01–10, PRV-02/05/06, EML-01–05
and REL-03/05/06. [ORG-099](../DECISIONS.md#org-099--scientific-screening-reviewers-and-presentation-capacity-30-november-2026) ·
[ORG-040](../DECISIONS.md#org-040--deepseek-provider-and-china-processing-6-october-2026)

## Start a run

1. Record the environment, source commit, migration version, edition, tester,
   date and time in Riyadh, and whether the run uses a mock or a real test
   service. Use synthetic data and a private test inbox. The current browser
   suites use separate fixtures for each stage. A single persisted handoff
   across roles requires the isolated staging rehearsal.
2. Use separate sessions for a verified eligible applicant, a different
   applicant, a Super Admin, a Scientific Administrator assigned to the
   committee decision, two abstract reviewers, a replacement reviewer, a
   judging committee member, an assigned doctor and an unassigned doctor.
   Verify all edition grants. See [staging setup](STAGING_SETUP.md) and
   [approver rehearsal](APPROVER_REHEARSAL.md).
3. Choose four synthetic abstracts. Use **A** for a normal pass and acceptance,
   **B** for a manual similarity decision and split reviewer recommendations,
   **C** for a mandatory screening failure and rejection, and **D** for reviewer
   recusal and replacement. Use a second copy of B for the changed-evidence
   case, so the first B can still complete the review and decision flow.
4. Mark each case **Pass**, **Fail**, **Blocked** or **Not run**. A pass requires
   the expected result and evidence. Record a blocked case with the missing
   setup or feature, an owner and what must be rechecked. Retest a failure on
   the corrected commit and keep the original result.

| Role and entry point | What to open |
| --- | --- |
| Applicant | `/en/abstracts` or `/ar/abstracts`, then **My MSRC → Abstract workspace** at `/{locale}/abstracts/submit`. Research presentation and award results are at `/{locale}/my-msrc/research`. |
| Scientific Administrator or Super Admin | `/{locale}/staff/science?stage=screening` from the staff Overview or stage filter. Open the abstract by reference. Use **Advisory scoring** for the AI queue and `/{locale}/staff/email-previews` for the synthetic email preview. |
| Assigned abstract reviewer | `/en/staff/review`. Use the assigned blinded packet and scorecard. |
| Judging committee and assigned doctor | `/{locale}/staff/research-judging` for allocation and judging administration. The doctor opens `/en/judge/research` for assigned event scorecards. |

## 1. Submission and staff receipt

| Case | Exercise | Pass criteria |
| --- | --- | --- |
| IN-01 | Try the form signed out, with an unverified account, with an incomplete profile, and with an ineligible presenter. Repeat with the eligible applicant. | The verified, eligible applicant can proceed during the configured window. Other attempts receive an appropriate lock, status or explanation. |
| IN-02 | Enter the six English sections in both language layouts. Try 20 and 21 title words, 350 and 351 abstract words including headings, a missing result, and an incomplete supervisor or required declaration. | Valid boundary values work and invalid ones are blocked. Author order survives save, the conflict declaration follows the abstract body, and the preview matches the draft. Ethics and registration use conditional text fields at this stage. |
| IN-03 | Save and reopen the draft, then confirm final submission in two tabs. Refresh, including once after the intake deadline. | One final reference and immutable snapshot exist. The applicant can read their own receipt after cutoff. A late or repeated write cannot create a second submission. |
| IN-04 | Follow the same reference in the applicant’s receipt, My MSRC and the authorized staff queue before screening, after the first saved screening round, after assignment and after publication. Try a second participant and a different edition. | The owner’s summary shows only their reference, stage and recorded Riyadh time. A different participant receives only their own receipt. Staff can find the matching reference in the authorized queue. |
| IN-05 | With the native operator on disposable data, run the retention preview for 27, 28 and 29 January 2028 in Riyadh. Include a held owner, held messages and a second edition. | The report separates calendar states, counts only the research graph for MSRC 2027 and flags unresolved copies. Counts contain no personal fields, and a repeated preview leaves data unchanged. |

## 2. Receive and screen the abstract

| Case | Exercise | Pass criteria |
| --- | --- | --- |
| SC-01 | View the submission window and Gate 7 settings as Scientific Administrator and Super Admin. Save the fixed policy in the isolated edition. Try the window with a readiness check missing. | Only the Super Admin can save the approved policy. A saved policy alone cannot open intake. A missing readiness check blocks writes and preserves the session. |
| SC-02 | Open A and verify each of the seven checks. Record the ethics and relevance judgments and their reasons, then refresh. | Word count, sections, reported result, author/study completeness, ethics, relevance and similarity reflect the finalized version. The round records the authorized actor and rationale. Confidential evidence remains limited to Super Admins. |
| SC-03 | Run the seeded boundary cases immediately below, at and above 50 and 75. Add an identical draft and a finalized abstract from another edition, then a finalized same-edition match. | Below 50 passes Gate 7. From 50 to below 75 requires staff review. At 75 or above the abstract fails screening. Only finalized same-edition peers affect the unrounded result. |
| SC-04 | Open B, record a manual pass with a reason, and use a separate B fixture to record a manual failure. Add a newly finalized match that changes the leading evidence. Try to use the old judgment. | Both manual decisions are auditable. A changed comparison invalidates the earlier judgment. Staff must review current evidence before relying on the pass for review or publication. |
| SC-05 | Open an integrity investigation, attempt to decide, then record its resolution and recheck the gates. Open C and record its failure. | An open investigation blocks acceptance and rejection. Resolution is a new record with a reason. C can proceed to an authorized rejection decision. The applicant sees only a published decision. |
| SC-06 | On a configured synthetic screening pass, retry the same confirmation and inspect the supervisor notification status. | The recorded pass produces at most one held supervisor message for that version. A stale or failed screening round cannot still authorize delivery. |
| SC-07 | Seed a representative synthetic cohort. Search by part of a reference or title from a later page. Switch stage filters and pages, finalize a newer record, and open two records in quick succession. Exercise a failed settings read separately from the queue. | Each request returns up to 12 finalized records from the authorized edition. Counts follow the search and agree with the stage filter. Newer finalizations appear after refreshing the first page and do not duplicate rows on the next page. Delayed queue or detail responses cannot replace the current filter or selection. A setup error leaves available queue actions usable. |

## 3. Receive and review AI advice

Use the mock AI path for this rehearsal. The AI receives the staff-attested
blinded packet and produces observations and suggested scores for authorized
staff. The committee’s two human reviews and the Gate 7 check are separate.

| Case | Exercise | Pass criteria |
| --- | --- | --- |
| AI-01 | Open the abstract detail and **Advisory scoring** with AI disabled. Complete the human screening and review steps for A. | Staff can complete the flow without an AI result. No model request is queued or required. |
| AI-02 | Anonymize and attest the packet in the mock scenario. Inspect which abstract version goes into the AI queue and whether real-looking synthetic identifiers are caught. Submit the same run request twice. | Only finalized, attested, eligible versions are selectable. The packet excludes identities, contact details and attachments. The same request does not create duplicate jobs. |
| AI-03 | Open the result as an authorized scientific staff member. Copy an ethics or relevance observation into a draft note, confirm one suggestion, and leave the others unconfirmed. Try with applicant and reviewer sessions. | The result is marked advisory with rubric and source version. A copied note leaves the gate undecided. Confirmation creates a separate staff record. Reviewer scores, committee outcomes and applicant status follow their own workflows. Applicants and reviewers cannot read AI records. |
| AI-04 | Rehearse unavailable service, budget limit, invalid output, timeout and a stale result in mock tests. Check the queue and continue the human path. | The queue shows actionable status. Invalid and stale results cannot be applied. Retries are bounded and do not create duplicate results. |

## 4. Manual corrections, conflicts and additional reviews

| Case | Exercise | Pass criteria |
| --- | --- | --- |
| RV-01 | Edit a draft, finalize it, then attempt to return it for editing or resubmit it after failed screening. Separately correct a staff screening judgment and redact a blinded packet before attesting it. | Authors can edit drafts before finalization. Finalized source text stays locked. Corrected screening judgments append to history. Staff can edit the separate packet before attestation. |
| RV-02 | Assign the two independent reviewers. Test the wrong reviewer’s access and enter an incomplete scorecard. Complete both assigned cards, amend one before the review lock, then attempt the same edit after lock. | Reviewers see only their assigned blinded packet and card. Incomplete cards do not satisfy the review count. Eligible edits are versioned. An amended card invalidates an earlier prepared decision based on that card. |
| RV-03 | On D, declare an affiliation conflict, report a conflict on the assignment or decline it. In the staff detail, check the state, reason, open position and eligible replacement list. Try opening the recused packet again. Exercise balanced assignment with a vacancy and no eligible reviewer. | Recusal removes packet access and the score from the quorum. The staff panel keeps response history, excludes the previous reviewer from replacements, and explains when the list is exhausted. The replacement sees their own blinded packet. |
| RV-04 | On B, have one completed eligible review recommend acceptance and the other rejection. Find the committee action in **Decision**. Open both scorecards and record a committee reason. Try using a stale staff tab to request another review. | The queue routes the case directly after two eligible completed reviews. The server refuses an additional-review request on the split. Committee preparation requires a reason. The decision still needs a separate preview and publication before the applicant can see it. |
| RV-05 | In a separate fixture, exercise **Request additional review** for a reason covered by the applicable scoring or allocation policy. Record the reason and test what happens while the extra review is pending. | The request is explicit and audited. The raised review count applies to that case. A disagreement alone follows RV-04. |
| RV-06 | Have two authorized staff sessions try to assign different reviewers to the same last open position. On a separate split case, prepare and preview a committee decision while both cards are valid. Record a conflict on one of those cards before submitting the publish request. | The assignment fills once. The conflict removes its score from the quorum, and publication blocks even when the preview was valid. One eligible replacement can refill the position. |

## 5. Decision, publication and applicant view

| Case | Exercise | Pass criteria |
| --- | --- | --- |
| DE-01 | Record acceptance for A and rejection for C with both languages of applicant instructions and an internal reason. Preview those exact references. Check their accounts and an unrelated account before and after explicit publication, including after the intake deadline. | Draft and preview have no applicant-facing outcome. Publication gives each owner their own result and Riyadh publication time in My MSRC, with instructions in the selected language on the private receipt. Internal reasons, reviewer notes and evidence stay restricted. |
| DE-02 | After a batch preview, change an approval, screening result, scorecard or verified destination. Try publishing that batch, then create a valid fresh preview and repeat its successful publish request. | Invalid evidence or a changed destination blocks the entire old batch. A valid publication updates the intended owners and creates one held email each. Retrying the same successful request creates no duplicate. |
| DE-03 | In the batch, expand the held email previews for an acceptance and rejection. Compare the subject, English and Arabic texts, reference, outcome, signed-in receipt links and authored instructions with the published intent. Try a historical English-only draft. | Paired messages match the saved text in both languages. A legacy draft with missing Arabic shows the translation needed. Preview exposes no recipient address. Delivery is held and requires a separately approved template and controlled inbox rehearsal. |
| DE-04 | With a large synthetic selection, compare the decision count and intended outcomes before publication. Exercise a missing verified email and a selection with unusually long instructions. | A missing destination prevents preview and publication of the entire selection. An oversized preview asks for a smaller selection while preserving the individual decisions. |

## 6. Accepted presenters, onsite judging and closeout

| Case | Exercise | Pass criteria |
| --- | --- | --- |
| EV-01 | As a Scientific Administrator, create separate oral and poster sessions with bilingual labels and Riyadh start and end times. Try an overlapping session in the same room and one starting at the exact end. Prepare a matching place for an accepted abstract, then publish it and compare the two language views in My MSRC. Attempt the same staff action as a judging committee member. | Overlap is rejected and adjacent intervals are valid. Draft session details stay private. The owner's published session, room and time match the assigned version. Other accounts and public program pages receive none of the private schedule. Committee members can read the staff view. |
| EV-02 | On a published oral or poster allocation, use a Scientific Administrator or Super Admin to open a Riyadh-time RSVP deadline. Confirm as one accepted owner, decline as another, and leave a third invitation unanswered. Check My MSRC and staff after reload in both languages. Try an RSVP for another owner or an unpublished allocation and submit at the deadline. Prepare and publish a replacement, and retry a saved response and two simultaneous opposing responses. | Only the accepted owner can respond. Staff see the same status and timestamp. The deadline ends responses at the recorded instant. The first committed answer creates one receipt and an identical retry preserves it. An unpublished replacement preserves the current invitation and a published replacement retires it. |
| EV-07 | Prepare and preview a stage-two request on a published allocation. Verify the owner sees it only after explicit publication. Upload a permitted file, wait for its scan, then try a rejected replacement and a later clean replacement. Repeat with wrong MIME, oversized input, wrong owner and unauthorized staff. | Pending and rejected bytes remain quarantined. The owner and authorized Scientific Administrator or Super Admin see the active clean file. A clean replacement becomes active and the superseded version can no longer receive a new download link. |
| EV-08 | Prepare two placements for a one-place session. Attempt to publish both simultaneously, then retry the successful operation. Move the successful allocation to a different session and publish the waiting placement into the released place. Test an edited unoccupied session, a stale draft and attaching a schedule to a format-only publication with a saved RSVP. | Drafts use zero places. Concurrent publication secures one place with no duplicate on retry. A published move releases the old place atomically. The stale draft needs a fresh preparation against the edited session. Attaching the schedule preserves the existing RSVP. |
| EV-09 | Upload a permitted file just before the cutoff and finalize at the exact cutoff. On a second request finalize before the cutoff and complete the scan afterward. Exercise failed transfer, unavailable scanner, mismatched digest, lease expiry and repeated finalization. | The server rejects finalization at the cutoff. A timely receipt may become clean later. Missing bytes or a failed scan leave the previous clean version in place. Retries preserve finalized receipt and scan provenance. |
| EV-10 | Verify presenter registration linkage against the published attendance policy. | Registration follows the approved presenter attendance policy. Record **Blocked** until that policy and its linkage are ready. |
| EV-03 | On a published oral allocation, try to assign a doctor before PI verification, then record a verified PI account and try assigning that PI. Assign an eligible doctor. Test a no-match verification with an eligible-roster change. Change the published allocation and repeat the checks. | Missing or stale PI evidence blocks an oral assignment. The matched PI cannot judge that oral presentation. The judge reads only current eligible assignments, and the previous allocation's scorecards stay in private history. |
| EV-04 | Compare a category with a draft or missing scorecard, then complete its assigned cards using the same captured rubric. Set exact equal totals and two close unequal totals. Prepare a tied award without a resolution and try to reuse a stale reconciliation. | Only eligible completed scorecards count. Incomplete or incomparable categories cannot advance. Exact ties require a documented resolution and stale evidence blocks selection. |
| EV-13 | Open the selected owner's private supervisor request. Try the request or its saved ID as an unrelated participant. Replace the owner’s saved details while a Scientific Administrator has the original open. Try approval with the old receipt and with the latest receipt. | The request and details are owner-only on the participant side. Only authorized staff can verify the latest receipt. Stale confirmation fails and the owner sees a read-only receipt after approval. |
| EV-14 | Check the selected owner's My MSRC at selection, after submitting details and after approval. Publish explicitly, replay the request and retry with another operation ID. Try a second case where an eligible judge recuses after approval. Compare the selected and unselected accounts in both languages. | The award label and publication date appear only for the owner after authorized publication. Replay creates one publication. A changed award basis prevents release. Scores, staff reasons and verification notes stay private. |
| EV-05 | Set separate presenter and reviewer test policies. Use current and undone scans, a co-author, incomplete reviews and candidates awaiting sign-off. Approve the template and prepare a batch. Change a source record before release and compare the owner's receipt before release, while generation is pending and after issuance. Try opening the PDF from an unrelated signed-in account. | The configured policy and staff sign-off govern each recipient. A changed record invalidates the preview. Only a Super Admin releases it. The PDF appears only for its owner after issuance. |
| EV-06 | Before closeout, open a reviewer packet, a faculty scorecard and an approved attachment URL. After confirmed edition closure, reuse the old sessions and URLs, try mutations, and check authorized oversight and owner receipts. Repeat closure using the same operation ID. | Former assignment access, new assignments and changes stop. Closeout records one timestamp and audit event. Staff history, published owner receipts and other editions remain available. |
| EV-15A | An owner requests a correction. An unrelated user tries to read or change it. Staff reject one request, then approve and generate another. Check the owner workspace and both verification codes before and after generation. | Authorized staff record the decision. The first PDF and code stay current until the replacement is issued. After issue, the owner sees the corrected PDF, the old code says Replaced, and the new code verifies. |
| EV-15B | Prepare an archive record, try to publish it before consent, grant consent as its owner, publish, and then withdraw. Exercise anonymous, unrelated participant, reviewer and assigned staff views. | Staff review and owner consent history stay private. The public view shows only the approved name and award. Withdrawal hides the record, and renewed consent needs a fresh staff publication. |
| EV-15C | Rehearse both retention boundaries with due and held synthetic records, linked copies and certificate verification. Perform approved test deletion, verify surviving fields and rehearse filtering a restored copy. | Holds preserve the applicable records. The expired test payload is cleared and minimum verification survives. Record evidence for databases, Storage bytes, external copies and restore separately. |
| EV-11 | Release one current clean version to faculty. Try the same assignment and file IDs as an unassigned doctor, an unrelated account, and the assigned doctor with an unapproved file. Revoke an approval, clear a replacement file and test an old URL, then reapprove the current clean version. Recuse the assigned doctor and reuse their saved link. Assign a replacement and repeat the file request. | Every new download checks the current assignment and exact approval. Access stops on revocation, supersession, recusal or a change of allocation. The replacement can access the approved file and receives a fresh scorecard. |
| EV-12 | Save a draft and submit a scorecard before its deadline. Advance to the exact cutoff and attempt an edit from the same page and through the API. Declare a conflict, including after cutoff. Race a score or replacement request with the cutoff. | The saved scorecard uses its assigned rubric and deadline. A write reaching the cutoff is denied and the saved version remains. Recusal can still remove a conflicted score and file access at or after lock. Reassignment obeys the judging deadline. |

## Release evidence still needed

- **Intake and privacy.** Verify applicant progress on a single staged reference.
  Reconcile the [retention dry run](../features/ABSTRACT_RETENTION.md), then complete
  deletion and recovery proof across stored copies. Confirm the Riyadh calendar,
  final declarations and support ownership before the hosted drill. Measure
  the queue in native Supabase using a representative mix of screening and
  review stages, including current similarity evidence and concurrent staff reads.
- **Signed-in mixed-role rehearsal.** The repository documents a missing hosted
  staging sign-in runtime and private synthetic mail capture. Until these are
  available, a journey spanning all roles on one hosted reference is blocked.
  See [current staging limits](APPROVER_REHEARSAL.md).
- **Live AI and mail.** Verify AI with separate authorization, privacy and
  evaluation evidence, operating limits and a safe test provider setup. Verify
  held decision emails independently from controlled inbox delivery.
- **Reviewer readiness.** Repeat RV-02 to RV-05 with synthetic abstracts in
  signed-in staging. Confirm the reviewer roster, assignment loads and pilot
  rubric separately. Include a split with a provisional band and an independently
  justified extra-review request.
- **Presenter and event readiness.** Rehearse RSVP and schedule publication in
  signed-in staging. Use the approved session plan, capacity and overflow and
  tie handling. Complete registration linkage, commission the approved scanner,
  verify PI conflicts, and confirm role certificate rules.
  Deploy the reader that accepts both research event payload versions before
  applying the scheduling migration. The previous participant reader expects a
  fixed set of fields. After migration, verify the accepting owner's schedule,
  the staff-only draft and capacity, and the closed behavior with the flag off.
  Rehearse with staff using the approved program. Verify the required allocation,
  attendance and timing rules before using onsite scoring for the live event.
  Repeat EV-04, EV-13 and EV-14 with approved award categories, tie rule,
  supervisor evidence and cutoff. Deploy the compatible app reader before
  applying the award migration, then verify the database rejects approvals
  lacking the exact private supervisor receipt.
  Repeat EV-05 and EV-06 with approved role evidence, artwork, signature and
  attendance rules. Exercise release, worker recovery, owner verification and
  closure with distinct staff sessions on staging. Verify both certificate PDF
  access and delivery hold using synthetic accounts.

Review each stage’s unresolved cases at its [release gate](../ACCEPTANCE_AND_RELEASE.md).
Record a go/no-go for each stage and leave the public routes closed until the
applicable sign-off.

## Run the existing local checks

Use the pinned project setup in the [repository README](../../README.md).
Run these suites in order because the local configurations share ports. Add
`--ui` to an individual Playwright command to step through that mocked scenario.
Link its report as synthetic evidence and record cross-role staging separately.

```sh
pnpm build
pnpm exec playwright test --config playwright.abstracts.config.ts
pnpm exec playwright test --config playwright.participant.config.ts abstracts-closed.spec.ts
pnpm exec playwright test --config playwright.staff.config.ts research-workspace.spec.ts science-queue.spec.ts advisory-scoring.spec.ts blinded-review.spec.ts
pnpm exec playwright test --config playwright.decision-release.config.ts
pnpm exec playwright test --config playwright.research-judging.config.ts
pnpm ai:evaluate:mock
```

The `abstract_science_queue_page.test.sql` database suite checks edition scope,
stage counts and finalized records at identical timestamps. The
`abstract_screening_similarity_index.test.sql` suite compares the faster
current-pass check against the full similarity evidence at the 50 boundary,
after a peer version changes and after the manual evidence key changes. Run them
with the screening and review suites using `pnpm db:test` on a native local
Supabase instance. For release evidence use the native jobs in
[PR #169 checks](https://github.com/xpexellent-dotcom/msrc-2027/pull/169/checks)
or the equivalent checks on the later commit being reviewed. Browser runs use
mock providers and separate fixtures. Passing them does not prove delivery or
one persisted journey across all roles.

`abstract_blinded_review_routing.test.sql` verifies the assignment and conflict
records, committee routing, invalidation of stale decision evidence and the
reviewer access boundary. `blinded-review.spec.ts` exercises the same handoff
using independent synthetic sessions through the application endpoint.

`research_presenter_response.test.sql` checks role and owner access, immutable
deadlines and responses, replacement publication, RSVP independence from
registration and attendance, and retention counts. `presenter-rsvp.spec.ts`
exercises EV-02 through the staff and participant endpoints in both languages.

`research_presentation_schedule.test.sql` checks room overlap, editing and
stale versions, permission boundaries, capacity, placement history and RSVP
preservation. `presentation-schedule.spec.ts` exercises session planning,
publication, capacity and the RSVP connection through both application endpoints.

For EV-07 and EV-09, use the private research materials bucket and an isolated
test scanner. The application worker accepts a single authenticated POST at
`/api/jobs/research-materials/drain`. Configure
`RESEARCH_FINAL_MATERIALS_JOB_SECRET` for that caller. The authorized scanner at
`RESEARCH_FINAL_MATERIALS_SCAN_URL` receives the exact raw file bytes and SHA-256
header `x-content-sha256`, authenticated by `RESEARCH_FINAL_MATERIALS_SCAN_TOKEN`.
A complete scan returns only `verdict` (`clean` or `infected`) and the measured
`sha256`. Return failure for an unavailable, partial, encrypted, or unsupported
scan. The job retries failed checks and retains quarantine if attempts run out.
The app flag `RESEARCH_FINAL_MATERIALS_ENABLED` and the database `files_ready`
control both start closed. Before activation, verify the storage bucket, service
credentials, scanner privacy and configuration, throughput, retry backlog, and
cleanup of late or abandoned reservations with production-like synthetic sizes.
Rehearse a browser losing its response after Storage commits the bytes. The
same reservation can recover from an already-existing object response and
finalize once. The Storage signing token blocks overwrites. After a version
is superseded, existing download links expire within 60 seconds and fresh
links are available only for the active clean version. [Supabase upload behavior](https://supabase.com/docs/guides/storage/uploads/standard-uploads#overwriting-files) · [Signed-link expiry](https://supabase.com/docs/guides/storage/security/signing-keys)

For EV-11, judge download links call the authenticated application endpoint and
stream the file. Rehearse the largest approved file in hosted staging to verify
streaming and duration under realistic network conditions. Give the judge a
download, record a recusal, and confirm that the same application link now
returns denial. Files already downloaded stay on that device. [Function streaming](https://vercel.com/docs/functions/streaming-functions)

`research_onsite_judge_access.test.sql` checks assignment and file approvals,
oral PI verification and roster changes, recusal, replacement, exact-time
score locks and retained history. `onsite-judging.spec.ts` exercises the staff
and judge views and the authenticated attachment endpoint with synthetic files.

For EV-04, EV-13 and EV-14, `research_judging_awards.test.sql` covers the
baseline award and access rules. `research_award_reconciliation.test.sql`
checks exact ties, close unequal scores, supervisor replacement, stale and
legacy award recovery, owner projections and duplicate publication.
`award-release.spec.ts` uses shared synthetic staff, judge and participant
sessions to exercise the dashboard through publication and recovery.

`research_role_certificates.test.sql` covers role-specific attendance, eligible
review versions, organizer sign-off, preview validity, worker issuance and
owner access. The blinded review and onsite judging suites also exercise the
closeout decision against existing sessions. `research-certificates.spec.ts`
and `research-closeout.spec.ts` exercise EV-05 and EV-06 through the browser.
The local certificate journeys use the application PDF renderer and synthetic
providers. Rehearse final artwork and approved retention in the signed-in
staging environment.

For EV-15A, `certificate-corrections-ui.spec.ts` exercises the presenter and
reviewer account views, private downloads, authorization and both verification
codes. For EV-15B, `research_archive_consent.test.sql` checks the public
projection, exact consent versions and scoped private roles. For EV-15C,
`research_retention_rehearsal.test.sql` runs a rollback-only deletion and checks
the minimized verification record. Follow the
[retention guide](../features/ABSTRACT_RETENTION.md) for hosted copies and restore evidence.

## Evidence for each case

| Case | Tester and role | Commit and environment | Synthetic reference | Result | Evidence or issue | Owner and retest |
| --- | --- | --- | --- | --- | --- | --- |
| Example IN-03 | Participant tester | QA build and synthetic edition | One receipt reference | Pass / Fail / Blocked / Not run | Receipt and audit reference or bug link | Name and retest date |

Attach the screen or test report, the role, and the relevant recorded status.
For a failure, include the steps, expected result and observed result. Keep
screenshots and evidence private and exclude credentials and personal data.
