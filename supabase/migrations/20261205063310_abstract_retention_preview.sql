begin;

-- PRV-05/06, BL-SEC-07: this inventory is not a cleanup capability.
create function msrc_abstracts.retention_preview(edition text, observed_at timestamptz) returns jsonb
 language plpgsql stable security invoker set search_path='' as $$
declare
 deadline constant date := date '2028-01-28';
 observed_date date;
begin
 if current_user<>'postgres' then
  raise exception using errcode='42501',message='Native postgres operator required.';
 end if;
 if observed_at is null or not isfinite(observed_at) then
  raise exception using errcode='22023',message='A finite observation time is required.';
 end if;
 if edition is distinct from 'msrc-2027' then
  return jsonb_build_object('state','unsupported_edition');
 end if;
 if not exists(select 1 from msrc_authorization.edition_config c where c.edition_key=edition) then
  return jsonb_build_object('state','edition_not_configured');
 end if;

 observed_date := (observed_at at time zone 'Asia/Riyadh')::date;
 return (
  with submissions as (
   select s.id,s.actor_id,s.finalized_at from msrc_abstracts.submissions s where s.edition_key=edition
  ), decisions as (
   select d.id from msrc_abstracts.decisions d join submissions s on s.id=d.submission_id
  ), screenings as (
   select r.id from msrc_abstracts.screenings r join submissions s on s.id=r.submission_id
  ), review_assignments as (
   select a.id from msrc_abstracts.assignments a join submissions s on s.id=a.submission_id
  ), advisory_jobs as (
   select j.id,j.status from msrc_abstracts.advisory_jobs j join submissions s on s.id=j.submission_id
  ), advisory_records as (
   select r.id from msrc_abstracts.advisory_records r join advisory_jobs j on j.id=r.job_id
  ), allocations as (
   select a.id from msrc_research_event.allocations a join submissions s on s.id=a.submission_id
  ), event_assignments as (
   select a.id from msrc_research_event.assignments a join submissions s on s.id=a.submission_id
  ), awards as (
   select a.id from msrc_research_event.awards a join submissions s on s.id=a.submission_id
  ), outbox_links as (
   select n.outbox_id from msrc_abstracts.supervisor_notifications n join submissions s on s.id=n.submission_id
   union all
   -- The decision enqueue persists a digest, not a direct foreign key.
   select i.id from decisions d join msrc_outbox.identities i
    on i.key_hash=sha256(convert_to('abstract-decision/'||d.id::text,'UTF8'))
  ), outbox_messages as (
   select m.id,m.delivery_hold,m.status from msrc_outbox.messages m
   where m.template_key in('abstract_decision','abstract_supervisor')
     and exists(select 1 from outbox_links l where l.outbox_id=m.id)
  ), held_owners as (
   select h.actor_id from msrc_participant.retention_holds h
   where h.released_at is null and exists(select 1 from submissions s where s.actor_id=h.actor_id)
   group by h.actor_id
  ), activity as (
   select
    (select count(*) from held_owners) as held_owners,
    (select count(*) from outbox_messages where delivery_hold and status in('queued','failed_retryable')) as held_pending_messages,
    (select count(*) from advisory_jobs where status in('queued','processing')) as active_advisory_jobs
  )
  select jsonb_build_object(
   'state','preview',
   'edition',edition,
   'deletionDueDate',deadline,
   'observedRiyadhDate',observed_date,
   'dateState',case when observed_date<deadline then 'before_deadline'
    when observed_date=deadline then 'deadline_date' else 'after_deadline' end,
   'counts',jsonb_build_object(
    'intake',jsonb_build_object(
     'unfinalizedSubmissions',(select count(*) from submissions s where s.finalized_at is null),
     'finalizedSubmissions',(select count(*) from submissions s where s.finalized_at is not null),
     'snapshots',(select count(*) from msrc_abstracts.snapshots x join submissions s on s.id=x.submission_id),
     'authors',(select count(*) from msrc_abstracts.authors x join submissions s on s.id=x.submission_id),
     'operations',(select count(*) from msrc_abstracts.operations x where x.edition_key=edition),
     'audit',(select count(*) from msrc_abstracts.audit x where x.edition_key=edition),
     'ownersWithActiveHolds',activity.held_owners
    ),
    'review',jsonb_build_object(
     'packets',(select count(*) from msrc_abstracts.packets x join submissions s on s.id=x.submission_id),
     'screenings',(select count(*) from screenings),
     'screeningGates',(select count(*) from msrc_abstracts.screening_gates x join screenings r on r.id=x.screening_id),
     'additionalReviewRequests',(select count(*) from msrc_abstracts.additional_reviews x join submissions s on s.id=x.submission_id),
     'assignments',(select count(*) from review_assignments),
     'scorecardVersions',(select count(*) from msrc_abstracts.scorecard_versions x join review_assignments a on a.id=x.assignment_id),
     'advisoryRuns',(select count(*) from msrc_abstracts.advisory_runs x where x.edition_key=edition),
     'advisoryJobs',(select count(*) from advisory_jobs),
     'activeAdvisoryJobs',activity.active_advisory_jobs,
     'advisoryRecords',(select count(*) from advisory_records),
     'advisoryConfirmations',(select count(*) from msrc_abstracts.advisory_confirmations x join advisory_records r on r.id=x.advisory_id),
     'decisions',(select count(*) from decisions),
     'batches',(select count(*) from msrc_abstracts.batches x where x.edition_key=edition),
     'publications',(select count(*) from msrc_abstracts.publications x join decisions d on d.id=x.decision_id)
    ),
    'outbox',jsonb_build_object(
     'supervisorLinks',(select count(*) from msrc_abstracts.supervisor_notifications x join submissions s on s.id=x.submission_id),
     'linkedIdentities',(select count(distinct outbox_id) from outbox_links),
     'linkedMessages',(select count(*) from outbox_messages),
     'heldPendingMessages',activity.held_pending_messages
    ),
    'event',jsonb_build_object(
     'allocations',(select count(*) from allocations),
     'allocationPublications',(select count(*) from msrc_research_event.allocation_publications x join allocations a on a.id=x.allocation_id),
     'categories',(select count(*) from msrc_research_event.categories x join submissions s on s.id=x.submission_id),
     'assignments',(select count(*) from event_assignments),
     'scorecardVersions',(select count(*) from msrc_research_event.scorecard_versions x join event_assignments a on a.id=x.assignment_id),
     'conflicts',(select count(*) from msrc_research_event.conflicts x join submissions s on s.id=x.submission_id),
     'awards',(select count(*) from awards),
     'awardChanges',(select count(*) from msrc_research_event.award_changes x
      where exists(select 1 from awards a where a.id=x.award_id or a.id=x.replacement_id)),
     'winnerSupervisors',(select count(*) from msrc_research_event.supervisors x join awards a on a.id=x.award_id),
     'awardConfirmations',(select count(*) from msrc_research_event.confirmations x join awards a on a.id=x.award_id),
     'awardPublications',(select count(*) from msrc_research_event.award_publications x join awards a on a.id=x.award_id),
     'operations',(select count(*) from msrc_research_event.operations x where x.edition_key=edition),
     'audit',(select count(*) from msrc_research_event.audit x where x.edition_key=edition)
    )
   ),
   'flags',jsonb_build_object(
    'activeSubmitterHolds',activity.held_owners>0,
    'heldOutboxPending',activity.held_pending_messages>0,
    'activeAdvisoryJobs',activity.active_advisory_jobs>0,
    -- A bounded database inventory cannot clear these dependencies even when all counts are zero.
    'indirectReferencesRequireReconciliation',true,
    'schemaAndArtifactInventoryRequired',true,
    'externalStoresRequireVerification',true,
    'auditExceptionsAndRestoreEvidenceRequired',true
   )
  ) from activity
 );
end;
$$;

alter function msrc_abstracts.retention_preview(text,timestamptz) owner to postgres;
revoke all on function msrc_abstracts.retention_preview(text,timestamptz) from public,anon,authenticated,service_role;
comment on function msrc_abstracts.retention_preview(text,timestamptz) is
 'Native postgres only. Counts the current MSRC 2027 abstract records for review under PRV-05/06. Observed time classifies only the approved Riyadh calendar date. Direct relationships are counted; indirect references, external stores, exceptions and restore evidence require operator reconciliation. No data or job changes.';

commit;
