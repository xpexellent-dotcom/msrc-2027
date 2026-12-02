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
| Similarity | Below 50 passes Gate 7, between 50 and 75 requires manual review, and above 75 is automatically classified as a screening failure. At exactly 50 and 75, apply the explicitly saved outcomes. Save the approved corpus and precision before opening. Grey-band judgments require a reason and are tied to the current comparison evidence. An upstream change can require staff to review it again. Recording the round saves a high-band failure without a staff override. A recorded failure is eligible for a separate rejection decision. |
| Blinding and allocation to reviewers | Check the finalized version and prepare an anonymized scientific packet. Remove identifying text and attest to the packet before assignment. Once screening is current and the packet is ready, select an eligible reviewer or use the existing balanced assignment. Reviewers see their own assigned version and rubric, with conflict and decline actions. The private supervisor, declaration and administrative records remain outside blinded packets. |
| Scientific review | Use **Reviews** to track expected and completed reviews. Reviewers save drafts and submit rubric scores, comments and recommendations. Scientific staff can see criterion differences and request an additional independent review. The existing request raises the required count. The rule for treating the third review as decisive is pending. |
| Decisions and release | Draft the authorized accept or reject decision with recorded rationale and applicant instructions. A failed mandatory screen allows rejection without requiring scientific scores. An eligible abstract needs current screening and the required completed reviews. Select the drafted decisions, preview the exact references and outcomes, and explicitly publish. Applicants then see the published outcome. Decision emails are held drafts under the separate delivery workflow. |
| Acceptance and presentation | Use the separate research judging workspace for oral/poster allocation, attendance confirmation and assigning faculty judges. Approved capacities and verification of the PI restriction are pending. Judges and abstract reviewers have separate assignments and access. |

The Scientific Administration queue offers reference/title search, stage filters,
12-row display pages and selected decisions across pages. These controls use the
authorized list already returned by the server. A database-level page contract
and a large-cohort load rehearsal are still needed.

## Scientific decisions and rehearsal

- The organizer must provide the revised submission, review and decision dates,
  exact similarity boundaries, rounding, and approved comparison corpus.
- Dr. Reem is responsible for the physician roster. The student reviewer form
  and final reviewer counts are pending. Set reviewer loads after counts are
  known. Dr. Heba and a second person will run the 5–10 published-abstract
  pilot with two blinded reviews per abstract. The scientific score bands remain
  provisional until that review.
- Confirm the third-review decision rule, Dr. Heba’s conflict declaration
  guidance, private PI identification and oral/poster capacity. Measurements,
  existing draft thresholds and historical rubric examples confer no approval.
- Rehearse a complete synthetic journey in English and Arabic: draft, final
  receipt, elapsed-window access, pass/hold/fail screening, immutable history,
  blinded assignment, incomplete versus complete quorum, and draft versus
  published decision. Check denied and stale actions before release.

The repository migration is a separate release step. Taking submissions and
delivering real email require the existing operational approvals.
