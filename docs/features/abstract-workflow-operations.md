# MSRC 2027 abstract workflow

The public guide is `/{locale}/abstracts`. Participants work in
`/{locale}/abstracts/submit`, linked from My MSRC. Scientific Administrators and
Super Admins use `/{locale}/staff/science`. Assigned abstract reviewers score
their individual blinded packets at `/en/staff/review`. The participant and
scientific administration screens are bilingual. The scientific material and
reviewer workspace use English.

Requirements ABS-01/02/04/09/11/12/15, REV-01–10, ADM-01/02/04, LOC-01–03 and
REL-03. [Organizer rules](../DECISIONS.md#org-099--scientific-screening-reviewers-and-presentation-capacity-30-november-2026).

See the [development timeline](abstract-development-timeline.md) for the work still
needed, stage dependencies and release checks.
Use the [QA runbook](../runbooks/ABSTRACT_WORKFLOW_QA.md) to rehearse the workflow
and record the expected and observed result at each stage.

## Participant form and receipt

1. Sign in with a verified account and complete the participant profile. The
   eligible presenter is an undergraduate medical student or medical intern.
   Prepared drafts are editable during the approved submission window.
2. Enter the study title (up to 20 words), specialty, study type, authors and
   affiliations, supervising physician contact, and ethics and registration
   references where applicable. Only completed research within the approved
   three-year period is eligible. Provide a reported result.
3. Write the six English sections within **350 words including section
   headings**. Enter the conflict declaration directly after the abstract,
   then complete the other declarations and acknowledgments. Submit ethics and
   registration information as text. Organizers run the similarity check.
4. Save a draft, preview the complete submission and explicitly confirm
   finalization. The server allows one final submission per participant per
   edition and saves an immutable record. A finalized abstract has no editing
   or resubmission window after screening.
5. Return through My MSRC to see the saved receipt, reference, submitted time,
   current stage and any published decision. After the deadline, the signed-in
   participant can read their own saved record. An expired draft remains a
   draft. The server checks the deadline again before every write.

## Staff dashboard by stage

| Stage | Staff action and what moves it forward |
| --- | --- |
| Intake setup | A Super Admin enters the approved Riyadh-time opening and closing times in **Submission window** and reviews the saved readiness checks. Confirm participant accounts, privacy, mail, retention and server release controls. Save the approved Gate 7 policy under **Screening and provisional recommendations**. All release checks must pass during the saved window. |
| Screening | Open **Scientific Administration → Screening** or the matching Overview shortcut. Gates 1–4 check word limit, required sections, a reported result, and author/study completeness. Gate 5 checks ethics and registration completeness and requires staff confirmation. Gate 6 requires staff judgment on scientific relevance. Gate 7 uses internal similarity. Record staff judgments with brief reasons. An open integrity investigation blocks a final decision. |
| Similarity | Compare only finalized abstracts from MSRC 2027 and use the unrounded score. Below 50 passes Gate 7, 50 to below 75 requires manual review, and 75 or above fails screening automatically. Manual judgments require a reason and are tied to the current comparison evidence. An upstream change can require staff to review it again. A high-band failure is saved in the screening record and is eligible for a separate rejection decision. |
| Blinding and allocation to reviewers | Check the finalized version and prepare an anonymized scientific packet. Remove identifying text and attest to the packet before assignment. Once screening is current and the packet is ready, choose from the eligible reviewer list or use balanced assignment. The private assignment panel shows progress and why a conflict or decline left an open position. Use the same assignment controls to fill the position. Reviewers receive their own blinded packet and rubric. |
| Scientific review | Use **Reviews** to track two independent blinded reviews. Conflicted and declined assignments stop contributing to the review requirement. When the two completed eligible cards disagree, find the abstract under **Decision** with the committee action. Committee leaders consider both blinded scorecards and record a reason. The additional-review control appears for a separate request after the required reviews are complete and the abstract is eligible for that path. |
| Decisions and release | Record the authorized accept or reject decision with its internal reason and reviewed English and Arabic applicant instructions. A failed mandatory screen allows rejection without scientific scores. A screened abstract needs current screening and the required completed reviews. Select the drafted decisions and preview the exact references, outcomes and bilingual email drafts. Publish explicitly. My MSRC then shows the outcome and time, and the private receipt shows the instructions for the selected language. Publication queues one held email per decision. |
| Acceptance and presentation | In the research judging workspace, a Scientific Administrator or Super Admin prepares the oral or poster allocation, assigns a configured session and explicitly publishes the schedule. Open a presenter response window by entering the approved Riyadh-time deadline. Monitor pending, confirmed, declined and expired responses. Verify the PI for oral work, then assign eligible physicians to judge presentations onsite. Judges and abstract reviewers have separate assignments and access. |

The Scientific Administration queue searches finalized submissions throughout the
signed-in staff member's edition. Enter part of a reference or scientific title.
Each stage shows the number of records matching the search. The queue returns
up to 12 records at a time, newest finalizations first, with a fixed tiebreaker
for identical timestamps. Refresh to see newly finalized records at the top.
Selected decisions carry across pages and filters. Check the exact references
in the preview before publishing. The preview and publish steps each check
current eligibility, saved review evidence and verified email destinations. A
change to either the approved decision or its destination requires a fresh
preview. An English-only legacy draft can still publish to the portal and asks
for Arabic wording before the email preview can be completed. Split a selection
if its combined instructions exceed the hosted preview response limit.

## Presentation schedule and response

Scientific Administrators and Super Admins set up oral and poster sessions in
**Research Judging**. Record the English and Arabic session and room names, the
Riyadh start and end, and the number of presentations that fit. Overlapping
sessions in the same room are blocked. The session list shows booked and available
places by format. For an accepted abstract, prepare an allocation and select a
session in the same format. The draft is private. Publication reserves one place
and adds the session, room and time to the presenting author's account. If a
session fills first, choose another approved session before publishing. Publishing
a move releases the previous place. A saved decline remains visible and staff
handle any reassignment under the approved overflow and refill policy.

A historical format-only publication can receive a session without replacing
its allocation. This keeps any saved RSVP and timestamp. If a replacement format
is in draft, staff can select the current published allocation for scheduling.
An existing published schedule stays visible while staff prepare a move.
Organizers supply the approved capacity, program and allocation rules before
the hosted workflow opens.

Once an oral or poster allocation is published and staff open the response
window, the presenting author sees its deadline in My MSRC under Research.
They can confirm or decline once. The saved outcome and its Riyadh-time receipt
remain visible after reload, and the dashboard shows the same state. A pending
window expires at its deadline. A prepared replacement leaves the current
receipt available. Publishing the replacement gives staff a new allocation on
which to open a response window. The previous receipt stays in the private
audit history.

The public attendance rule (ORG-100) gives authors 10–14 days from receipt of
the acceptance email to confirm attendance or contact the organizers if they
are unsure. The allocation deadline does not track email receipt or Contact
messages. Before acting on an expired response, verify the applicable deadline,
when the author received the email and whether they contacted the organizers
in time. Expiry alone does not establish disqualification.

Scientific acceptance, RSVP, conference registration and onsite attendance
have separate records. Organizer approval of the attendance rules is needed for
registration linkage (REG-08).

## Stage-two final materials

After publishing the presentation allocation, a Scientific Administrator or
Super Admin can prepare a private request under **Research Judging**. Enter
English and Arabic instructions, each requested deliverable, the permitted
PDF, PPTX and DOCX formats, the per-file size cap, and the Riyadh deadline.
Review the draft and publish it explicitly. The presenting author opens the
request in **My MSRC → Research** and uploads each deliverable separately.

The completed upload must be registered before the deadline. My MSRC displays
its receipt while the background worker checks the file type and scans the
same private bytes. Scanning can finish after the deadline. Owners and approved
Scientific Administrators or Super Admins can download the active clean file.
While the window is open the owner can upload a replacement. The last clean
version stays available while the new file is pending, rejected or failed. A
clean replacement takes over and the previous version stays in the private
retention inventory. Scientific acceptance and presentation eligibility are
independent of the materials receipt.

## Onsite judging

For an oral allocation, a Scientific Administrator or Super Admin records the
private verification reference and the PI's matched faculty account, or verifies
that the PI is absent from the current eligible roster. A no-match verification
must be renewed after the eligible roster changes. Confirm the PI from approved
evidence before making that record. The presenter and supervisor fields serve
their own purposes. The PI account stays out of the judge packet and the PI
cannot be assigned to their own oral presentation.

Staff explicitly release a current clean file for the published allocation.
Assigned faculty judges see only that allocation's approved files. A newly clean
material version needs its own approval. Removing approval, recusal or loss of
assignment blocks new downloads. The download uses the current staff session.

Recusal remains available after the scorecard deadline. Before cutoff, staff can
assign an eligible replacement. The replacement starts with a fresh scorecard
and the prior record remains in history. The scorecard uses the rubric version
and Riyadh deadline captured when the assignment was made. An older assignment
with an unverified allocation link needs an explicit replacement before use.

## Research award approval and publication

Open **Award reconciliation** in the staff research workspace. The category
shows eligible completed scorecards against the configured judge count. When
every entry has the required count and the captured scoring criteria are
comparable, the system shows the exact total of recorded rubric points and
marks equal totals. Drafts and recused or ineligible assignments are excluded.
Incomplete or incomparable categories need attention before staff can proceed.

The committee selects an eligible entry and records the reason. A selected
tied entry or a tie for first place also requires a written resolution under
the configured rule. Selection opens a private supervisor details request in
the presenting author's My MSRC account (ABS-08, REV-10). The selected author
can update the details until the request closes or staff approve the award.
The supervisor step is independent of the author's published acceptance.

A Scientific Administrator or Super Admin checks the current private submission
against the configured supervisor evidence, records the verification, and
approves the award. Publication is a separate action. The system checks that the
same scorecards and verified supervisor submission still support the award.
The winner can see the award label and publication date in **My MSRC → Research**
after release. Supervisor details, scoring and the committee's reasoning stay
private. If the judging evidence changes before release, a Scientific
Administrator or Super Admin can withdraw the stale pending outcome, retain
its history, and prepare a new one when the scores reconcile. A published award
remains part of the owner's record.

The real rubric, categories, judge count, tie rule, acceptable supervisor
evidence and deadlines need organizer approval before use. The local release
rehearsal uses synthetic records. [Award QA cases](../runbooks/ABSTRACT_WORKFLOW_QA.md#6-accepted-presenters-onsite-judging-and-closeout)

## Research-role certificates and access closeout

The staff research workspace has separate presenter and reviewer certificate
policies under CRT-03/04. The organizer configures required attendance for each
role and the minimum number of completed eligible reviews for reviewers. The
attendance check counts distinct configured days with current scans on valid
tickets. Presenters need their own accepted submission and current published
allocation. Listing someone as a co-author does not grant a certificate.

A Scientific Administrator or Super Admin records sign-off against the current
role evidence. Changing a required attendance record, review card, or applicable
presentation placement can make the sign-off stale. Staff preview the exact
recipients. A Super Admin approves the current template and signature wording
and explicitly releases the batch. Release and generation recheck the saved
evidence. Presenters can check their status and download issued PDFs in My MSRC.
Reviewers use their own reviewer workspace. The certificate and its private
download become available after release and successful generation. Research
certificate notices stay on hold pending approval.

A Scientific Administrator or Super Admin explicitly closes research assignment
access for the edition. The action records a timestamp and reason. Previously
issued reviewer packet URLs and faculty file links stop working, and scorecards
and assignment changes are blocked. Authorized staff retain history. Participant
receipts and owner certificate access remain available. Archive publication and
data disposition follow separately approved consent and retention procedures.
[QA cases](../runbooks/ABSTRACT_WORKFLOW_QA.md#6-accepted-presenters-onsite-judging-and-closeout)

## Research corrections, archive and retention

An eligible owner requests a correction from the certificate attached to their
research account. A Super Admin can reject the request or approve corrected
issuance. The current PDF remains accessible while the document is generated.
After issuance, the owner sees the corrected PDF and the verification page
recognizes the previous code as replaced.
[Correction QA](../runbooks/ABSTRACT_WORKFLOW_QA.md#6-accepted-presenters-onsite-judging-and-closeout)

Scientific Administrators and Super Admins request consent for a published
research award. Its owner reviews the proposed name and award label in My MSRC.
Staff publish only the consented snapshot. Withdrawal removes the public record
and keeps the consent history in the restricted workspace. Renewed consent
requires renewed publication. [Archive workflow](research-archive.md)

The database rehearsal reconciles records due for removal, records under hold,
and verification data retained after PDF expiry. Use the retention guide to
confirm disposition of finalized records, object bytes, external copies and
restored data. [Retention procedure](ABSTRACT_RETENTION.md)

## Team preview

On the protected PR #169 branch preview, open **Abstract submission preview**,
choose **Load a sample abstract**, save and finalize it, then follow **Open
staff view**. The sample appears in the Scientific Administration queue in
the same browser and can be opened for screening. Review outcomes and email
previews in this workspace are simulated. The signed-in workflow, onsite
judging and closeout are covered by the local reproduction and staging cases.

## Scientific decisions and rehearsal

- The organizer must provide the revised submission, review and decision dates.
- Dr. Reem is responsible for the physician roster. The student reviewer form
  and final reviewer counts are pending. Set reviewer loads after counts are
  known. Dr. Heba and a second person will run the 5–10 published-abstract
  pilot with two blinded reviews per abstract. The scientific score bands remain
  provisional until that review.
- Confirm Dr. Heba’s conflict declaration guidance, private PI identification
  and oral/poster capacity. Score bands remain provisional until pilot review.
- Rehearse a complete synthetic journey in English and Arabic: draft, final
  receipt, elapsed-window access, pass/hold/fail screening, immutable history,
  blinded assignment, two completed reviews with different recommendations,
  and the committee’s draft and published decision. Check incomplete quorum,
  denied actions and stale scorecards before release.

The repository migration is a separate release step. Taking submissions and
delivering real email require the existing operational approvals.
