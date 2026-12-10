-- REV-06/07, ABS-14, PRV-05/06. An RSVP belongs to a published allocation.
-- Scientific acceptance, registration, attendance, capacity, and files stay separate.
begin;

create table msrc_research_event.presenter_response_windows (
 allocation_id uuid primary key references msrc_research_event.allocation_publications(allocation_id),
 deadline timestamptz not null,
 actor_id uuid not null,
 opened_at timestamptz not null,
 check(isfinite(deadline) and deadline>opened_at)
);
create table msrc_research_event.presenter_responses (
 allocation_id uuid primary key references msrc_research_event.presenter_response_windows(allocation_id),
 response text not null check(response in('confirmed','declined')),
 actor_id uuid not null,
 responded_at timestamptz not null
);
do $$declare t text;begin
 foreach t in array array['presenter_response_windows','presenter_responses'] loop
  execute format('alter table msrc_research_event.%I enable row level security',t);
  execute format('alter table msrc_research_event.%I force row level security',t);
  execute format('create trigger research_event_append_only before insert or update or delete on msrc_research_event.%I for each row execute function msrc_staff.audit_immutable()',t);
  execute format('create trigger research_event_no_truncate before truncate on msrc_research_event.%I for each statement execute function msrc_staff.audit_immutable()',t);
 end loop;
end$$;
revoke all on msrc_research_event.presenter_response_windows,msrc_research_event.presenter_responses from public,anon,authenticated,service_role;

create function msrc_research_event.published_allocation(submission uuid,version integer) returns msrc_research_event.allocations
 language sql stable security invoker set search_path='' as $$
 select a.* from msrc_research_event.allocations a join msrc_research_event.allocation_publications p on p.allocation_id=a.id
 where a.submission_id=submission and a.submission_version=version
 order by p.published_at desc,a.id desc limit 1;
$$;

create function msrc_research_event.presenter_projection(submission uuid,version integer) returns jsonb
 -- Use the reader's statement snapshot so format and RSVP refer to the same allocation.
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('allocationId',a.id,'deadline',w.deadline,'respondedAt',r.responded_at,
  'state',coalesce(r.response,case when w.deadline is null then 'not_open'
   when clock_timestamp()>=w.deadline then 'expired' else 'pending' end))
 from msrc_research_event.published_allocation(submission,version) a
 left join msrc_research_event.presenter_response_windows w on w.allocation_id=a.id
 left join msrc_research_event.presenter_responses r on r.allocation_id=a.id
 where a.id is not null;
$$;

create function public.msrc_staff_research_event_presenter_window(edition_key text,submission_id uuid,expected_version integer,
 allocation_id uuid,response_deadline timestamptz,operation_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 cfg msrc_research_event.settings%rowtype;
 s msrc_abstracts.submissions%rowtype;
 old msrc_research_event.operations%rowtype;
 input bytea;
 result jsonb;
 opened timestamptz;
begin
 perform msrc_abstracts.guard();
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 if submission_id is null or expected_version is null or expected_version<1 or allocation_id is null
 or response_deadline is null or not isfinite(response_deadline) or operation_id is null then
  return jsonb_build_object('state','invalid');
 end if;

 -- Keep staff allocation, publication and RSVP on the same edition lock.
 perform pg_advisory_xact_lock(hashtextextended('research-event:'||edition_key,0));
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 input:=sha256(convert_to(jsonb_build_array('open_presenter_rsvp',submission_id,expected_version,allocation_id,response_deadline at time zone 'UTC')::text,'UTF8'));
 select * into old from msrc_research_event.operations o where o.edition_key=edition_key and o.actor_id=auth.uid() and o.operation_id=operation_id;
 if found then
  if old.input_hash<>input then return jsonb_build_object('state','conflict');end if;
  return old.result;
 end if;
 select * into cfg from msrc_research_event.settings q where q.edition_key=edition_key for update;
 if cfg.edition_key is null or not cfg.enabled or not cfg.evidence_ready then return jsonb_build_object('state','closed');end if;
 select * into s from msrc_abstracts.submissions q where q.edition_key=edition_key and q.id=submission_id for update;
 if not found or not msrc_research_event.accepted(s) then return jsonb_build_object('state','denied');end if;
 if s.version is distinct from expected_version or (msrc_research_event.published_allocation(s.id,s.version)).id is distinct from allocation_id then
  return jsonb_build_object('state','conflict');
 end if;
 if exists(select 1 from msrc_research_event.presenter_response_windows w where w.allocation_id=allocation_id) then
  return jsonb_build_object('state','locked');
 end if;
 opened:=clock_timestamp();
 if response_deadline<=opened then return jsonb_build_object('state','invalid');end if;
 insert into msrc_research_event.presenter_response_windows(allocation_id,deadline,actor_id,opened_at)
  values(allocation_id,response_deadline,auth.uid(),opened);
 perform msrc_research_event.record(edition_key,'staff.open_presenter_rsvp',allocation_id,jsonb_build_object('deadline',response_deadline,'operationId',operation_id));
 result:=jsonb_build_object('state','updated','presenterResponse',msrc_research_event.presenter_projection(s.id,s.version));
 insert into msrc_research_event.operations values(edition_key,auth.uid(),operation_id,input,result);
 return result;
end$$;

create function public.msrc_research_event_presenter_response(edition_key text,session_claims jsonb,allocation_id uuid,response text,operation_id uuid)
 returns jsonb language sql security definer set search_path='' as $$
 select msrc_research_event.forward(edition_key,session_claims,'presenter_rsvp',allocation_id,jsonb_build_object('response',response),operation_id);
$$;

revoke all on function msrc_research_event.published_allocation(uuid,integer),msrc_research_event.presenter_projection(uuid,integer) from public,anon,authenticated,service_role;
revoke all on function public.msrc_staff_research_event_presenter_window(text,uuid,integer,uuid,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.msrc_staff_research_event_presenter_window(text,uuid,integer,uuid,timestamptz,uuid) to authenticated;
revoke all on function public.msrc_research_event_presenter_response(text,jsonb,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.msrc_research_event_presenter_response(text,jsonb,uuid,text,uuid) to service_role;

create or replace function msrc_research_event.participant(edition text,action text,award uuid,details jsonb,operation uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg msrc_research_event.settings%rowtype;w msrc_research_event.awards%rowtype;s msrc_abstracts.submissions%rowtype;old msrc_research_event.operations%rowtype;input bytea;result jsonb;
 response_cutoff timestamptz;responded timestamptz;answer text;begin
 perform 1 from msrc_authorization.account_access a where a.actor_id=auth.uid() for share;
 perform 1 from auth.users u where u.id=auth.uid() for share;
 if not msrc_participant.ready() then return jsonb_build_object('state','closed');end if;
 if msrc_participant.observe_profile(edition) is null or not msrc_participant.age_proven(auth.uid()) then return jsonb_build_object('state','denied');end if;
 select * into cfg from msrc_research_event.settings q where q.edition_key=edition;
 if cfg.edition_key is null or not cfg.enabled or not cfg.evidence_ready then return jsonb_build_object('state','closed');end if;
 if action='me' then
 return jsonb_build_object('state','ready','entries',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.document->>'title','reference',q.reference,
 'presentationFormat',(msrc_research_event.published_allocation(q.id,q.version)).format,
 'presenterResponse',msrc_research_event.presenter_projection(q.id,q.version),
 'award',(select jsonb_build_object('label',a.label,'categoryId',a.category_id) from msrc_research_event.awards a join msrc_research_event.award_publications p on p.award_id=a.id where a.submission_id=q.id and a.submission_version=q.version
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=a.id)),
 'supervisorRequest',(select jsonb_build_object('awardId',a.id,'deadline',a.configuration->>'supervisorDeadline','evidence',a.configuration->>'supervisorEvidence',
 'details',(select jsonb_build_object('name',z.name,'affiliation',z.affiliation,'email',z.email,'confirmed',z.confirmed) from msrc_research_event.supervisors z where z.award_id=a.id order by z.created_at desc,z.id desc limit 1))
 from msrc_research_event.awards a where a.submission_id=q.id and a.submission_version=q.version and a.configuration->>'supervisorDeadline' is not null and a.configuration->>'supervisorEvidence' is not null
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=a.id)
 and not exists(select 1 from msrc_research_event.confirmations c where c.award_id=a.id))) order by q.reference,q.id),'[]'::jsonb)
 from msrc_abstracts.submissions q where q.edition_key=edition and q.actor_id=auth.uid() and msrc_research_event.accepted(q)));
 end if;
 if action not in('supervisor','presenter_rsvp') or operation is null or award is null then return jsonb_build_object('state','invalid');end if;
 if action='presenter_rsvp' and coalesce(details->>'response','') not in('confirm','decline') then return jsonb_build_object('state','invalid');end if;
 perform pg_advisory_xact_lock(hashtextextended('research-event:'||edition,0));
 if not msrc_participant.ready() or msrc_participant.observe_profile(edition) is null or not msrc_participant.age_proven(auth.uid()) then return jsonb_build_object('state','denied');end if;
 select * into cfg from msrc_research_event.settings q where q.edition_key=edition for share;
 if cfg.edition_key is null or not cfg.enabled or not cfg.evidence_ready then return jsonb_build_object('state','closed');end if;
 input:=sha256(convert_to(jsonb_build_array(action,award,details)::text,'UTF8'));
 select * into old from msrc_research_event.operations o where o.edition_key=edition and o.actor_id=auth.uid() and o.operation_id=operation;
 if found then if old.input_hash<>input then return jsonb_build_object('state','conflict');end if;return old.result;end if;
 if action='presenter_rsvp' then
  -- Bind the submitted allocation to this verified owner. A prepared allocation
  -- is private, and a newer published allocation invalidates a stale response.
  select q.* into s from msrc_abstracts.submissions q
   join msrc_research_event.allocations a on a.submission_id=q.id
   join msrc_research_event.allocation_publications p on p.allocation_id=a.id
   where a.id=award and q.edition_key=edition and q.actor_id=auth.uid() for update of q;
  if not found or not msrc_research_event.accepted(s) then return jsonb_build_object('state','denied');end if;
  if (msrc_research_event.published_allocation(s.id,s.version)).id is distinct from award then
   return jsonb_build_object('state','conflict');
  end if;
  select f.deadline into response_cutoff from msrc_research_event.presenter_response_windows f where f.allocation_id=award;
  if response_cutoff is null or exists(select 1 from msrc_research_event.presenter_responses r where r.allocation_id=award) then
   return jsonb_build_object('state','locked');
  end if;
  responded:=clock_timestamp();
  if responded>=response_cutoff then return jsonb_build_object('state','expired');end if;
  answer:=case details->>'response' when 'confirm' then 'confirmed' else 'declined' end;
  insert into msrc_research_event.presenter_responses(allocation_id,response,actor_id,responded_at)
   values(award,answer,auth.uid(),responded);
  perform msrc_research_event.record(edition,'participant.presenter_rsvp',award,jsonb_build_object('response',answer,'operationId',operation));
  result:=jsonb_build_object('state','saved','presenterResponse',msrc_research_event.presenter_projection(s.id,s.version));
  insert into msrc_research_event.operations values(edition,auth.uid(),operation,input,result);
  return result;
 end if;
 select * into w from msrc_research_event.awards q where q.id=award;
 select * into s from msrc_abstracts.submissions q where q.id=w.submission_id and q.edition_key=edition and q.actor_id=auth.uid() for update;
 if not found or not msrc_research_event.accepted(s) or s.version<>w.submission_version then return jsonb_build_object('state','denied');end if;
 if exists(select 1 from msrc_research_event.award_changes q where q.award_id=w.id) then return jsonb_build_object('state','conflict');end if;
 if exists(select 1 from msrc_research_event.confirmations q where q.award_id=w.id) then return jsonb_build_object('state','locked');end if;
 if w.configuration->>'supervisorDeadline' is null or w.configuration->>'supervisorEvidence' is null then return jsonb_build_object('state','settings_incomplete');end if;
 if clock_timestamp()>=(w.configuration->>'supervisorDeadline')::timestamptz then return jsonb_build_object('state','locked');end if;
 if jsonb_typeof(details) is distinct from 'object' or details<>jsonb_build_object('name',details->'name','affiliation',details->'affiliation','email',details->'email','confirmed',details->'confirmed')
 or jsonb_typeof(details->'name') is distinct from 'string' or length(btrim(details->>'name')) not between 1 and 500
 or jsonb_typeof(details->'affiliation') is distinct from 'string' or length(btrim(details->>'affiliation')) not between 1 and 500
 or jsonb_typeof(details->'email') is distinct from 'string' or length(details->>'email')>254 or details->>'email'!~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 or details->'confirmed' is distinct from 'true'::jsonb then return jsonb_build_object('state','invalid');end if;
 insert into msrc_research_event.supervisors(award_id,actor_id,name,affiliation,email,confirmed) values(w.id,auth.uid(),btrim(details->>'name'),btrim(details->>'affiliation'),lower(btrim(details->>'email')),true);
 perform msrc_research_event.record(edition,'participant.supervisor',w.id,jsonb_build_object('operationId',operation));
 result:=jsonb_build_object('state','saved');insert into msrc_research_event.operations values(edition,auth.uid(),operation,input,result);return result;
end$$;

create or replace function public.msrc_staff_research_event_read(edition_key text,view text) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare cfg msrc_research_event.settings%rowtype;result jsonb;begin
 perform msrc_abstracts.guard();
 select * into cfg from msrc_research_event.settings q where q.edition_key=edition_key;
 if view='settings' then
 if not msrc_research_event.committee(edition_key) then return jsonb_build_object('state','denied');end if;
 return jsonb_build_object('state','ready','version',coalesce(cfg.version,0),'settings',coalesce(cfg.configuration,msrc_research_event.defaults()),'enabled',coalesce(cfg.enabled,false),
 'ready',coalesce(cfg.enabled,false) and coalesce(cfg.evidence_ready,false) and msrc_research_event.settings_valid(coalesce(cfg.configuration,msrc_research_event.defaults()),true));
 elsif view='list' then
 if not msrc_research_event.committee(edition_key) then return jsonb_build_object('state','denied');end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'version',s.version,'reference',s.reference,'title',s.document->>'title',
 'allocation',(select jsonb_build_object('id',a.id,'format',a.format,'published',exists(select 1 from msrc_research_event.allocation_publications p where p.allocation_id=a.id))
 from msrc_research_event.allocations a where a.submission_id=s.id and a.submission_version=s.version order by a.created_at desc,a.id desc limit 1),
 'presenterResponse',msrc_research_event.presenter_projection(s.id,s.version),
 'categoryId',cat.category_id,'judgingBasis',(select coalesce(jsonb_agg(jsonb_build_object('assignmentId',a.id,'judgeId',a.judge_id,'scorecard',a.scorecard,'rubric',v.configuration->'rubric') order by a.id),'[]'::jsonb)
 from msrc_research_event.assignments a join msrc_research_event.settings_versions v on v.edition_key=a.edition_key and v.version=a.settings_version
 where a.submission_id=s.id and a.submission_version=s.version and a.status='completed' and msrc_competitions.eligible_staff(edition_key,a.judge_id,array['facultyJudge']) and not msrc_research_event.conflicted(edition_key,s.id,a.judge_id)),
 'assignments',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'judgeId',a.judge_id,'version',a.version,'status',a.status) order by a.id),'[]'::jsonb)
 from msrc_research_event.assignments a where a.submission_id=s.id and a.submission_version=s.version),
 'award',(select jsonb_build_object('id',w.id,'categoryId',w.category_id,'label',w.label,'reason',w.reason,'tieResolution',w.tie_resolution,
 'status',case when exists(select 1 from msrc_research_event.award_publications p where p.award_id=w.id) then 'published'
 when exists(select 1 from msrc_research_event.confirmations f where f.award_id=w.id) then 'confirmed' else 'winner_pending_supervisor' end,
 'supervisorReady',exists(select 1 from msrc_research_event.supervisors z where z.award_id=w.id and z.confirmed),
 'supervisor',case when msrc_research_event.admin(edition_key) then (select jsonb_build_object('name',z.name,'affiliation',z.affiliation,'email',z.email,'confirmed',z.confirmed)
 from msrc_research_event.supervisors z where z.award_id=w.id order by z.created_at desc,z.id desc limit 1) else null end)
 from msrc_research_event.awards w where w.submission_id=s.id and w.submission_version=s.version
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=w.id))) order by s.reference,s.id),'[]'::jsonb) into result
 from msrc_abstracts.submissions s left join msrc_research_event.categories cat on cat.submission_id=s.id and cat.submission_version=s.version
 where s.edition_key=edition_key and msrc_research_event.accepted(s) and (msrc_research_event.admin(edition_key) or msrc_staff.authorize(edition_key,array['judgingCommittee'],false) is not null
 or cat.category_id is not null and msrc_research_event.committee(edition_key,cat.category_id));
 return jsonb_build_object('state','ready','entries',result);
 elsif view='judge_queue' then
 if msrc_staff.authorize(edition_key,array['facultyJudge'],false) is null then return jsonb_build_object('state','denied');end if;
 if cfg.edition_key is null or not cfg.enabled or not cfg.evidence_ready or not msrc_research_event.settings_valid(cfg.configuration,true) then return jsonb_build_object('state','closed');end if;
 -- Independent event packet: no pre-event cards, reviewer assignments, evidence or author details are returned.
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'submissionId',s.id,'title',snap.document->>'title','version',a.version,'status',a.status,'categoryId',a.category_id,
 'lockAt',v.configuration->>'lockAt','rubric',v.configuration->'rubric','packet',jsonb_build_object('title',snap.document->>'title','body',
 concat_ws(E'\n\n','Background: '||(snap.document->'body'->>'background'),'Aim: '||(snap.document->'body'->>'aim'),'Methods: '||(snap.document->'body'->>'methods'),
 'Results: '||(snap.document->'body'->>'results'),'Conclusion: '||(snap.document->'body'->>'conclusion'))),'scorecard',a.scorecard) order by a.id),'[]'::jsonb) into result
 from msrc_research_event.assignments a join msrc_abstracts.submissions s on s.id=a.submission_id and s.version=a.submission_version
 join msrc_abstracts.snapshots snap on snap.submission_id=s.id and snap.version=s.version
 join msrc_research_event.settings_versions v on v.edition_key=a.edition_key and v.version=a.settings_version
 where a.edition_key=edition_key and a.judge_id=auth.uid() and a.status in('assigned','draft','completed') and s.status='accepted'
 and not msrc_research_event.conflicted(edition_key,s.id,auth.uid());
 return jsonb_build_object('state','ready','assignments',result);
 end if;return jsonb_build_object('state','invalid');
end$$;


create or replace function msrc_abstracts.retention_preview(edition text, observed_at timestamptz) returns jsonb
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
     'presenterResponseWindows',(select count(*) from msrc_research_event.presenter_response_windows x join allocations a on a.id=x.allocation_id),
     'presenterResponses',(select count(*) from msrc_research_event.presenter_responses x join allocations a on a.id=x.allocation_id),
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


notify pgrst,'reload schema';
commit;
