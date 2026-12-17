# Abstract retention inventory and dry run

Privacy Policy v1.2 and ORG-075 fix the research-submission deletion date at
**28 January 2028**. The distinct minimal certificate-verification record follows
its own **28 January 2029** limit. The 30-day never-verified account cleanup is
a separate workflow. This inventory covers the abstract portion of BL-SEC-07,
PRV-05/06, DAT-04 and AT-17. [Approved policy](../policies/privacy-policy-v1.2.en.md#7-how-long-we-keep-information) ·
[Retention backlog](../backlog/21-privacy-security.md#bl-sec-07)

## Data to reconcile before cleanup

| Store | Data and dependencies to verify | Responsible role |
| --- | --- | --- |
| Submission, snapshots, authors, saved request results | Drafts and finalized versions carry the study text, author and co-author details, supervisor details, and consent or ethics fields. Normalized author rows and cached operation results are additional copies. Include drafts created without a completed profile. | Privacy owner and data engineer |
| Screening, gates and additional review | History can carry reasons, comments and top similarity matches with titles and references. Trace references stored on other records as well as rows owned by the submission. | Scientific lead and data engineer |
| Blinded packets, assignments and scorecards | Separate science packets and free-text review notes can still carry identifiable content. Verify assignment and rubric references. Classify reviewer directory and staff profiles under their own approved policy. | Scientific lead |
| Advisory runs, jobs, results and confirmations | Compare pending work, validated results and confirmed observations. Reconcile provider records with the approved processing policy separately. | Scientific lead and privacy owner |
| Decisions, publication, batches and email | Batches retain arrays of decision IDs. Supervisor and decision outbox messages can be held and retain addresses and payload data. Follow the supervisor link and decision idempotency key to the associated messages. Review provider delivery records independently. | Scientific lead and mail operator |
| Presentation, judging and awards | Allocations, private schedule drafts and publications, session versions, response windows and receipts, judge assignments, scorecards, conflicts, awards and private winner supervisor evidence can point back to the accepted submission. Inventory superseded allocations, assigned places and receipts, category score snapshots, supervisor response versions and the approval's exact receipt reference. Reconcile approved archive and certificate evidence before deleting linked private records. | Judging committee and privacy owner |
| Research-role certificates and access closeout | Inventory policy and sign-off versions, sealed batch recipient lists, issued PDFs and held notices. Closeout records contain the authorized staff action and reason. Review the separate certificate verification deadline and approval for retained audit evidence. | Scientific administrator and privacy owner |
| Stage-two final materials | Reconcile request drafts and publications, issued reservations, completed uploads, scan jobs and verdicts, current and superseded versions, and objects in `msrc-research-final-materials`. Include private bytes uploaded against a reservation that was never finalized. Verify scanner handling and disposal, logs, backup expiry and restore suppression separately. | Scientific administrator and privacy owner |
| Onsite judging authority | Reconcile private PI account and verification references, judge assignment and replacement history, approvals and revocations of exact file versions, and pinning of scores to published allocations. Include superseded versions and review authorized retained evidence with the privacy owner. | Scientific administrator and privacy owner |
| Audit, controlled files, exports, logs and backups | Operational IDs can remain identifying through links. Inventory each approved retained field, private object and export location, inbox and provider records, backup expiry, and the evidence needed to suppress restored deleted data. | Privacy owner and recovery operator |

## Run the database preview

After replaying the migrations in a disposable or approved environment, use
the restricted native PostgreSQL operator account. The procedure is an
aggregate read. It returns the edition, date classification, groups of known
dependent record counts, submitter hold counts and remaining reconciliation
items. Record the commit and environment with the aggregate evidence.

```sql
select msrc_abstracts.retention_preview('msrc-2027', statement_timestamp());
```

On synthetic data, pass a fixed timestamp on each side of the deadline in
Asia/Riyadh. The timestamp classifies the calendar. Counts always describe the
records visible in the current transaction. Check that a second edition is
excluded, held jobs are counted, and the tally changes no records. Test denied
access as `anon`, `authenticated` and `service_role`.

The operator still needs reviewed disposition rules for published research,
retained scientific and audit evidence, and co-author requests that cannot be
matched to a verified account. Reconcile controlled copies and rehearse backup
restoration before implementing and activating cleanup under BL-SEC-08. The
existing supervisor-only redaction and never-verified cleanup solve narrower
cases. [QA runbook](../runbooks/ABSTRACT_WORKFLOW_QA.md)

## Rehearse research data disposition

Use `retention_rehearsal` with the same native PostgreSQL account. Run it in a
read-only transaction and retain the aggregate result with the environment and
migration version.

```sql
begin read only;
select msrc_abstracts.retention_rehearsal('msrc-2027', statement_timestamp());
rollback;
```

The report includes the existing inventory and adds the following checks.

| Result | How to read it |
| --- | --- |
| `submissions` | `held`, `notDue`, and `dueForReconciliation` partition the current edition's submissions. Active submitter holds take precedence on every observation date. The last group starts at Riyadh midnight on 28 January 2028. Snapshot and draft counts identify which relationships need investigation. Released holds return to the calendar classification. |
| `researchCertificates` | Counts pending generation, revoked or replaced records, private PDFs, configured dates exceeding policy dates, corrections, linked audit rows and held notices. The separate 28 January 2029 verification date is shown independently. The sample projection uses only name, certificate number, and date. Current runtime lookup still uses the broader immutable certificate record, so approved minimal verification storage, verification cutover, and disposition after expiry remain open. Correction and replacement linkage need their own approved handling. |
| `archive` | Counts records awaiting permission, consented records awaiting approval, exact approved publications under current consent, and withdrawn consent. Historical publication, consent and operation counts are separate. The public setting is reported separately from permission status. Evidence disposition remains subject to the privacy owner's approval. |
| `storageMetadata` | Compares file reservations to Storage metadata for the edition's material requests. Check uploads without a receipt, missing receipt paths, changed object identities, and paths with a known request prefix but no reservation. A null value indicates the required metadata columns are unavailable. Files without an attributable request, earlier object versions, and the bytes themselves require independent Storage reconciliation. |
| `closeoutReceipts` and `flags` | Count the private closeout record and identify the approval and external-copy checks still open. The output carries aggregate counts and policy dates. Reads do not schedule cleanup. |

The observation timestamp classifies deadlines and configured PDF expiry. The
database rows, holds, and workflow status are the current transaction's view.
For example, a submission with a released hold is due for reconciliation on the
deadline date even if the report is being run earlier on synthetic data. A due
count does not authorize deletion.

Run the pgTAP rehearsal after migrating a disposable local Supabase instance.

```sh
supabase test db supabase/tests/database/research_retention_rehearsal.test.sql supabase/tests/database/abstract_retention_preview.test.sql --local --network-id msrc2027-local
```

The test records the Riyadh midnight transitions for both dates, rejects API
roles, and checks exclusion of a second edition. It demonstrates that foreign
keys and immutable audit and snapshot protections prevent ad hoc deletion of
finalized research. Inside its rollback, it deletes one explicitly identified
synthetic draft and exercises the existing certificate maintenance on one
expired synthetic PDF. The test retains the synthetic held draft and notice,
checks the three-field verification sample, and suppresses the deleted draft
from a temporary restore sample. It also verifies that withdrawing archive
consent removes the public snapshot and leaves the historical counts available
to the operator. The fixtures use synthetic records and preserve the database
guards. [Rehearsal assertions](../../supabase/tests/database/research_retention_rehearsal.test.sql)

## Close the remaining disposition checks

1. Have the privacy owner approve the disposition for snapshots, assessment
   evidence, audit and correction linkage, publishable award content, and each
   claimed exception. Record the purpose, exact retained fields, owner and end
   date. Confirm that the approved archive projection reflects current
   permission and test withdrawal against controlled copies.
2. Reconcile current, reserved, superseded and unlinked object paths. In the
   approved environment, use the Storage API for object disposition and verify
   the remaining bytes and any older versions separately. A metadata count
   measures rows in PostgreSQL. [Supabase object deletion](https://supabase.com/docs/guides/storage/management/delete-objects)
3. Obtain dated evidence from the owners of controlled exports, scanner and AI
   records, application and provider logs, mailbox, and delivery systems. Record
   separate backup expiry rules with the recovery owner.
4. Rehearse a provider restore in an isolated environment before exposing it.
   Reapply the approved deletion, access revocation and consent withdrawal
   records, then compare counts and check that the withdrawn or deleted
   samples cannot be found through authenticated or public access. The fixture
   in this task proves the filtering logic against a temporary table only.

Hosted Storage, external-copy disposition, the backup restore, and a scheduled
cleanup job have not been executed. The resulting evidence is a local
rehearsal for the retention decision and release gates.
