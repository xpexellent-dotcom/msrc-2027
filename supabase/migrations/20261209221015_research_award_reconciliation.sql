-- ABS-08, REV-07/10 and PRV-05/06. Pin the exact category score basis
-- and the supervisor receipt staff actually reviewed before release.
begin;

create table msrc_research_event.award_reconciliations (
 award_id uuid primary key references msrc_research_event.awards(id),
 basis_digest text not null check(basis_digest ~ '^[a-f0-9]{64}$'),
 reconciliation jsonb not null check(jsonb_typeof(reconciliation)='object')
);
alter table msrc_research_event.award_reconciliations enable row level security;
alter table msrc_research_event.award_reconciliations force row level security;
revoke all on msrc_research_event.award_reconciliations from public,anon,authenticated,service_role;
create trigger research_award_reconciliation_append_only
 before insert or update or delete on msrc_research_event.award_reconciliations
 for each row execute function msrc_staff.audit_immutable();
create trigger research_award_reconciliation_no_truncate
 before truncate on msrc_research_event.award_reconciliations
 for each statement execute function msrc_staff.audit_immutable();

create function msrc_research_event.award_scorecard_points(card jsonb,rubric jsonb) returns numeric
 language sql stable security invoker set search_path='' as $$
 select case when msrc_competitions.scorecard_valid(card,rubric,true)
  then (select sum((score->>'value')::numeric) from jsonb_array_elements(card->'scores') score) end;
$$;

create function msrc_research_event.award_has_text(value text) returns boolean
 language sql immutable security invoker set search_path='' as $$
 select value ~ U&'[^\0009-\000d\0020\00a0\1680\2000-\200a\2028\2029\202f\205f\3000\feff]';
$$;

create function msrc_research_event.award_reconciliation(edition text,category text,configuration jsonb) returns jsonb
 language sql stable security invoker set search_path='' as $$
 with policy as (
  select case when msrc_research_event.settings_valid($3,true) then ($3->>'judgeCount')::integer else 0 end required,
   (select x from jsonb_array_elements($3->'categories') x where x->>'id'=$2) label
 ), score_basis as materialized (
  select msrc_research_event.basis($1,$2) cards
 ), candidates as (
  select s.id,s.version,(msrc_research_event.published_allocation(s.id,s.version)).id allocation_id
   from msrc_research_event.categories cat
   join msrc_abstracts.submissions s on s.id=cat.submission_id and s.version=cat.submission_version
   where s.edition_key=$1 and cat.category_id=$2 and msrc_research_event.accepted(s)
 ), totals as (
  select x.submission_id,count(*)::integer completed,count(x.points)::integer comparable,sum(x.points) total
   from (
    select (card->>'submissionId')::uuid submission_id,case when card->'rubric'=$3->'rubric'
     then msrc_research_event.award_scorecard_points(card->'scorecard',$3->'rubric') end points
     from score_basis b cross join lateral jsonb_array_elements(b.cards) card
   ) x group by x.submission_id
 ), candidate_scores as (
  select c.*,coalesce(t.completed,0) completed,coalesce(t.comparable,0) comparable,t.total
   from candidates c left join totals t on t.submission_id=c.id
 ), readiness as (
  select p.required,p.label,case
   when p.required=0 or p.label is null or not exists(select 1 from candidate_scores)
    or exists(select 1 from candidate_scores where completed<>p.required) then 'incomplete'
   when exists(select 1 from candidate_scores where comparable<>p.required) then 'incomparable'
   else 'ready' end state
  from policy p
 ), ranked as (
  select c.*,rank() over(order by c.total desc nulls last) rank,
   count(*) over(partition by c.total)>1 tied from candidate_scores c
 )
 select jsonb_build_object('categoryId',$2,'state',r.state,'basisDigest',
  case when r.state='ready' then encode(sha256(convert_to(jsonb_build_object(
   'category',r.label,'judgeCount',r.required,'rubric',$3->'rubric','tieRule',$3->'tieRule',
   'supervisorDeadline',$3->'supervisorDeadline','supervisorEvidence',$3->'supervisorEvidence',
   'entries',(select jsonb_agg(jsonb_build_array(x.id,x.version,x.allocation_id) order by x.id) from candidates x),
   'basis',b.cards)::text,'UTF8')),'hex') end,
  'entries',(select coalesce(jsonb_agg(jsonb_build_object('submissionId',x.id,'completed',x.completed,'required',r.required,
    'total',case when r.state='ready' then trim_scale(x.total)::text end,
    'rank',case when r.state='ready' then x.rank end,'tied',r.state='ready' and x.tied)
   order by case when r.state='ready' then x.rank end nulls last,x.id),'[]'::jsonb) from ranked x))
 from readiness r cross join score_basis b;
$$;

create function msrc_research_event.award_basis_current(edition text,award msrc_research_event.awards) returns boolean
 language sql stable security invoker set search_path='' as $$
 select exists(select 1 from msrc_research_event.award_reconciliations seal where seal.award_id=award.id
  and seal.basis_digest=(msrc_research_event.award_reconciliation(edition,award.category_id,award.configuration)->>'basisDigest'));
$$;

create function msrc_research_event.award_current_supervisor(award msrc_research_event.awards) returns msrc_research_event.supervisors
 language sql stable security invoker set search_path='' as $$
 select q.* from msrc_research_event.supervisors q
 join msrc_abstracts.submissions s on s.id=award.submission_id and s.version=award.submission_version and s.actor_id=q.actor_id
 where q.award_id=award.id and q.confirmed and
  q.created_at < (award.configuration->>'supervisorDeadline')::timestamptz
 order by q.created_at desc,q.id desc limit 1;
$$;

create function msrc_research_event.award_category_locked(edition text,category text) returns boolean
 language sql stable security invoker set search_path='' as $$
 select exists(select 1 from msrc_research_event.awards w join msrc_research_event.confirmations c on c.award_id=w.id
  join msrc_abstracts.submissions s on s.id=w.submission_id
  where s.edition_key=$1 and w.category_id=$2
   and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=w.id));
$$;

create function msrc_research_event.award_applicant_supervisor(edition text,award msrc_research_event.awards) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('awardId',award.id,'deadline',award.configuration->>'supervisorDeadline','evidence',award.configuration->>'supervisorEvidence',
  'editable',not exists(select 1 from msrc_research_event.confirmations q where q.award_id=award.id)
   and clock_timestamp() < (award.configuration->>'supervisorDeadline')::timestamptz and msrc_research_event.award_basis_current(edition,award),
  'details',case when sup.id is not null then jsonb_build_object('name',sup.name,'affiliation',sup.affiliation,'email',sup.email,'confirmed',sup.confirmed) end)
 from msrc_research_event.award_current_supervisor(award) sup;
$$;

revoke all on function msrc_research_event.award_scorecard_points(jsonb,jsonb),msrc_research_event.award_has_text(text),
 msrc_research_event.award_reconciliation(text,text,jsonb),
 msrc_research_event.award_basis_current(text,msrc_research_event.awards),
 msrc_research_event.award_current_supervisor(msrc_research_event.awards),msrc_research_event.award_category_locked(text,text),
 msrc_research_event.award_applicant_supervisor(text,msrc_research_event.awards) from public,anon,authenticated,service_role;

create or replace function msrc_research_event.participant(edition text,action text,award uuid,details jsonb,operation uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg msrc_research_event.settings%rowtype;w msrc_research_event.awards%rowtype;s msrc_abstracts.submissions%rowtype;old msrc_research_event.operations%rowtype;input bytea;result jsonb;
 response_cutoff timestamptz;responded timestamptz;supervisor_submitted_at timestamptz;answer text;begin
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
 'presentationSchedule',msrc_research_event.schedule_projection(q.id,q.version),
 'award',(select jsonb_build_object('label',a.label,'categoryId',a.category_id,
 'publishedAt',to_char(p.published_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) from msrc_research_event.awards a join msrc_research_event.award_publications p on p.award_id=a.id where a.submission_id=q.id and a.submission_version=q.version
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=a.id)),
 'supervisorRequest',(select msrc_research_event.award_applicant_supervisor(edition,a)
 from msrc_research_event.awards a where a.submission_id=q.id and a.submission_version=q.version and a.configuration->>'supervisorDeadline' is not null and a.configuration->>'supervisorEvidence' is not null
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=a.id)
 order by a.created_at desc,a.id desc limit 1)) order by q.reference,q.id),'[]'::jsonb)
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
 if not msrc_research_event.award_basis_current(edition,w) then return jsonb_build_object('state','conflict');end if;
 if jsonb_typeof(details) is distinct from 'object' or details<>jsonb_build_object('name',details->'name','affiliation',details->'affiliation','email',details->'email','confirmed',details->'confirmed')
 or jsonb_typeof(details->'name') is distinct from 'string' or length(btrim(details->>'name')) not between 1 and 500
 or jsonb_typeof(details->'affiliation') is distinct from 'string' or length(btrim(details->>'affiliation')) not between 1 and 500
 or jsonb_typeof(details->'email') is distinct from 'string' or length(details->>'email')>254 or details->>'email'!~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 or details->'confirmed' is distinct from 'true'::jsonb then return jsonb_build_object('state','invalid');end if;
 supervisor_submitted_at:=clock_timestamp();
 if supervisor_submitted_at>=(w.configuration->>'supervisorDeadline')::timestamptz then return jsonb_build_object('state','locked');end if;
 insert into msrc_research_event.supervisors(award_id,actor_id,name,affiliation,email,confirmed,created_at)
 values(w.id,auth.uid(),btrim(details->>'name'),btrim(details->>'affiliation'),lower(btrim(details->>'email')),true,supervisor_submitted_at);
 perform msrc_research_event.record(edition,'participant.supervisor',w.id,jsonb_build_object('operationId',operation));
 result:=jsonb_build_object('state','saved');insert into msrc_research_event.operations values(edition,auth.uid(),operation,input,result);return result;
end$$;

create or replace function public.msrc_staff_research_event_read(edition_key text,view text) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare cfg msrc_research_event.settings%rowtype;result jsonb;sessions jsonb;reconciliations jsonb;can_admin boolean;begin
 perform msrc_abstracts.guard();
 select * into cfg from msrc_research_event.settings q where q.edition_key=edition_key;
 if view='settings' then
 if not msrc_research_event.committee(edition_key) then return jsonb_build_object('state','denied');end if;
 return jsonb_build_object('state','ready','version',coalesce(cfg.version,0),'settings',coalesce(cfg.configuration,msrc_research_event.defaults()),'enabled',coalesce(cfg.enabled,false),
 'ready',coalesce(cfg.enabled,false) and coalesce(cfg.evidence_ready,false) and msrc_research_event.settings_valid(coalesce(cfg.configuration,msrc_research_event.defaults()),true));
 elsif view='list' then
 if not msrc_research_event.committee(edition_key) then return jsonb_build_object('state','denied');end if;
 can_admin:=msrc_research_event.admin(edition_key);
 with scoped_reconciliations as materialized (
  select c.item->>'id' category_id,c.sequence,msrc_research_event.award_reconciliation(edition_key,c.item->>'id',cfg.configuration) value
   from jsonb_array_elements(coalesce(cfg.configuration->'categories','[]'::jsonb)) with ordinality c(item,sequence)
   where msrc_research_event.committee(edition_key,c.item->>'id')
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'version',s.version,'reference',s.reference,'title',s.document->>'title',
 'allocation',(select jsonb_build_object('id',a.id,'format',a.format,'published',exists(select 1 from msrc_research_event.allocation_publications p where p.allocation_id=a.id))
 from msrc_research_event.allocations a where a.submission_id=s.id and a.submission_version=s.version order by a.created_at desc,a.id desc limit 1),
 'publishedAllocation',case when live_alloc.id is not null then jsonb_build_object('id',live_alloc.id,'format',live_alloc.format) end,
 'presenterResponse',msrc_research_event.presenter_projection(s.id,s.version),
 'presentationSchedule',msrc_research_event.schedule_staff_projection(s.id,s.version),
 'categoryId',cat.category_id,'judgingBasis',(select coalesce(jsonb_agg(jsonb_build_object('assignmentId',a.id,'judgeId',a.judge_id,'scorecard',a.scorecard,'rubric',v.configuration->'rubric') order by a.id),'[]'::jsonb)
 from msrc_research_event.assignments a join msrc_research_event.settings_versions v on v.edition_key=a.edition_key and v.version=a.settings_version
 where a.submission_id=s.id and a.submission_version=s.version and a.status='completed' and msrc_research_event.onsite_assignment_current(a,s)),
 'assignments',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'judgeId',a.judge_id,'version',a.version,'status',a.status,
  'requiresReassignment',not exists(select 1 from msrc_research_event.assignments newer where newer.replaces_assignment_id=a.id)
   and (a.status in('conflict','withdrawn') or a.status in('assigned','draft','completed') and not msrc_research_event.onsite_assignment_current(a,s)))
  order by a.id),'[]'::jsonb)
 from msrc_research_event.assignments a where a.submission_id=s.id and a.submission_version=s.version),
 'award',(select jsonb_build_object('id',w.id,'categoryId',w.category_id,'label',w.label,'reason',w.reason,'tieResolution',w.tie_resolution,
 'status',case when exists(select 1 from msrc_research_event.award_publications p where p.award_id=w.id) then 'published'
 when exists(select 1 from msrc_research_event.confirmations f where f.award_id=w.id) then 'confirmed' else 'winner_pending_supervisor' end,
 'basisCurrent',case when w.configuration=cfg.configuration then exists(
  select 1 from msrc_research_event.award_reconciliations seal join scoped_reconciliations r on r.category_id=w.category_id
  where seal.award_id=w.id and seal.basis_digest=r.value->>'basisDigest') else msrc_research_event.award_basis_current(edition_key,w) end,
 'supervisorReady',(msrc_research_event.award_current_supervisor(w)).id is not null,
 'supervisor',case when can_admin then (select jsonb_build_object('id',z.id,'name',z.name,'affiliation',z.affiliation,'email',z.email,'confirmed',z.confirmed)
 from msrc_research_event.award_current_supervisor(w) z where z.id is not null) end)
 from msrc_research_event.awards w where w.submission_id=s.id and w.submission_version=s.version
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=w.id)))
  ||case when can_admin and live_alloc.id is not null then jsonb_build_object('onsite',msrc_research_event.onsite_staff_projection(s,live_alloc)) else '{}'::jsonb end
  order by s.reference,s.id),'[]'::jsonb),
 case when msrc_research_event.admin(edition_key) or msrc_staff.authorize(edition_key,array['judgingCommittee'],false) is not null
   then msrc_research_event.presentation_session_list(edition_key) else '[]'::jsonb end
 ,(select coalesce(jsonb_agg(r.value order by r.sequence),'[]'::jsonb) from scoped_reconciliations r)
 into result,sessions,reconciliations
 from msrc_abstracts.submissions s left join msrc_research_event.categories cat on cat.submission_id=s.id and cat.submission_version=s.version
 left join lateral msrc_research_event.published_allocation(s.id,s.version) live_alloc on true
 where s.edition_key=edition_key and msrc_research_event.accepted(s) and (msrc_research_event.admin(edition_key) or msrc_staff.authorize(edition_key,array['judgingCommittee'],false) is not null
 or cat.category_id is not null and msrc_research_event.committee(edition_key,cat.category_id));
 return jsonb_build_object('state','ready','entries',result,'presentationSessions',sessions,'awardReconciliation',reconciliations);
 elsif view='judge_queue' then
 if msrc_staff.authorize(edition_key,array['facultyJudge'],false) is null then return jsonb_build_object('state','denied');end if;
 if cfg.edition_key is null or not cfg.enabled or not cfg.evidence_ready or not msrc_research_event.settings_valid(cfg.configuration,true) then return jsonb_build_object('state','closed');end if;
 -- Independent event packet: no pre-event cards, reviewer assignments, evidence or author details are returned.
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'submissionId',s.id,'title',snap.document->>'title','version',a.version,'status',a.status,'categoryId',a.category_id,
 'lockAt',v.configuration->>'lockAt','rubric',v.configuration->'rubric',
 'approvedFiles',msrc_research_event.onsite_judge_files(a.allocation_id),
 'scoreLocked',not msrc_research_event.settings_valid(v.configuration,true) or clock_timestamp()>=(v.configuration->>'lockAt')::timestamptz
  or msrc_research_event.award_category_locked(edition_key,a.category_id),
 'packet',jsonb_build_object('title',snap.document->>'title','body',
 concat_ws(E'\n\n','Background: '||(snap.document->'body'->>'background'),'Aim: '||(snap.document->'body'->>'aim'),'Methods: '||(snap.document->'body'->>'methods'),
 'Results: '||(snap.document->'body'->>'results'),'Conclusion: '||(snap.document->'body'->>'conclusion'))),'scorecard',a.scorecard) order by a.id),'[]'::jsonb) into result
 from msrc_research_event.assignments a join msrc_abstracts.submissions s on s.id=a.submission_id and s.version=a.submission_version
 join msrc_abstracts.snapshots snap on snap.submission_id=s.id and snap.version=s.version
 join msrc_research_event.settings_versions v on v.edition_key=a.edition_key and v.version=a.settings_version
 where a.edition_key=edition_key and a.judge_id=auth.uid() and a.status in('assigned','draft','completed') and msrc_research_event.accepted(s)
 and msrc_research_event.onsite_assignment_current(a,s);
 return jsonb_build_object('state','ready','assignments',result);
 end if;return jsonb_build_object('state','invalid');
end$$;

create or replace function public.msrc_staff_research_event_write(edition_key text,action text,payload jsonb,operation_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare cfg msrc_research_event.settings%rowtype;s msrc_abstracts.submissions%rowtype;a msrc_research_event.assignments%rowtype;
 old msrc_research_event.operations%rowtype;w msrc_research_event.awards%rowtype;sup msrc_research_event.supervisors%rowtype;
 live msrc_research_event.allocations%rowtype;
 frozen_settings jsonb;eligibility text;prior_assignment uuid;
 reconciliation jsonb;current_digest text;sealed boolean;confirmed_supervisor uuid;
 input bytea;result jsonb;category text;target uuid;label text;basis jsonb;replacement uuid;begin
 perform msrc_abstracts.guard();
 if action is null or operation_id is null or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>131072 then return jsonb_build_object('state','invalid');end if;
 if action in('judge','conflict') then
 if msrc_staff.authorize(edition_key,array['facultyJudge'],false) is null then return jsonb_build_object('state','denied');end if;
 elsif action in('settings','allocate','publish_allocation','confirm_award','publish_award') then
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 elsif action not in('assign','reassign','prepare_award','withdraw_award') or not msrc_research_event.committee(edition_key) then return jsonb_build_object('state','denied');end if;
 perform pg_advisory_xact_lock(hashtextextended('research-event:'||edition_key,0));
 -- This edition lock serializes settings, category cohorts, scorecards, publications and winner supervision.
 if msrc_staff.authorize(edition_key,null,false) is null then return jsonb_build_object('state','denied');end if;
 if action in('judge','conflict') then
 if msrc_staff.authorize(edition_key,array['facultyJudge'],false) is null then return jsonb_build_object('state','denied');end if;
 elsif action in('settings','allocate','publish_allocation','confirm_award','publish_award') then
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 elsif not msrc_research_event.committee(edition_key) then return jsonb_build_object('state','denied');end if;
 input:=sha256(convert_to(jsonb_build_array(action,payload)::text,'UTF8'));
 select * into old from msrc_research_event.operations o where o.edition_key=edition_key and o.actor_id=auth.uid() and o.operation_id=operation_id;
 if found then if old.input_hash<>input then return jsonb_build_object('state','conflict');end if;return old.result;end if;
 select * into cfg from msrc_research_event.settings q where q.edition_key=edition_key for update;
 if action='settings' then
 if coalesce(cfg.version,0) is distinct from (payload->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
 if not msrc_research_event.settings_valid(payload->'settings',false) then return jsonb_build_object('state','invalid');end if;
 if exists(select 1 from msrc_research_event.assignments q where q.edition_key=edition_key)
 and (cfg.configuration-array['supervisorDeadline','supervisorEvidence']) is distinct from ((payload->'settings')-array['supervisorDeadline','supervisorEvidence']) then return jsonb_build_object('state','locked');end if;
 if cfg.edition_key is null then insert into msrc_research_event.settings(edition_key,version,configuration) values(edition_key,1,payload->'settings') returning * into cfg;
 else update msrc_research_event.settings q set version=q.version+1,configuration=payload->'settings' where q.edition_key=edition_key returning * into cfg;end if;
 insert into msrc_research_event.settings_versions values(edition_key,cfg.version,cfg.configuration);
 result:=jsonb_build_object('state','updated');
 else
 if cfg.edition_key is null or not cfg.enabled or not cfg.evidence_ready then return jsonb_build_object('state','closed');end if;
 if action in('judge','conflict') then
 select * into a from msrc_research_event.assignments q where q.id=(payload->>'assignmentId')::uuid and q.edition_key=edition_key and q.judge_id=auth.uid() for update;
 if not found then return jsonb_build_object('state','denied');end if;target:=a.submission_id;
 else target:=(payload->>'submissionId')::uuid;end if;
 select * into s from msrc_abstracts.submissions q where q.id=target and q.edition_key=edition_key for update;
 if not found or not msrc_research_event.accepted(s) then return jsonb_build_object('state','denied');end if;
 if action not in('judge','conflict') and s.version is distinct from (payload->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
 if action='allocate' then
 if coalesce(payload->>'format','') not in('oral','poster') then return jsonb_build_object('state','invalid');end if;
 insert into msrc_research_event.allocations(submission_id,submission_version,format,actor_id) values(s.id,s.version,payload->>'format',auth.uid());
 result:=jsonb_build_object('state','prepared');
 elsif action='publish_allocation' then
 if not exists(select 1 from msrc_research_event.allocations q where q.id=(payload->>'allocationId')::uuid and q.submission_id=s.id and q.submission_version=s.version
 and q.id=(select z.id from msrc_research_event.allocations z where z.submission_id=s.id and z.submission_version=s.version order by z.created_at desc,z.id desc limit 1)) then return jsonb_build_object('state','conflict');end if;
 if exists(select 1 from msrc_research_event.allocation_publications p where p.allocation_id=(payload->>'allocationId')::uuid) then return jsonb_build_object('state','locked');end if;
 if exists(select 1 from msrc_research_event.presentation_sessions q where q.edition_key=edition_key) then return jsonb_build_object('state','schedule_required');end if;
 insert into msrc_research_event.allocation_publications values((payload->>'allocationId')::uuid,auth.uid(),clock_timestamp());result:=jsonb_build_object('state','published');
 elsif action in('assign','reassign') then
 if not msrc_research_event.settings_valid(cfg.configuration,true) or clock_timestamp()>=(cfg.configuration->>'lockAt')::timestamptz then return jsonb_build_object('state','closed');end if;
 category:=payload->>'categoryId';
 if action='reassign' then
 select * into a from msrc_research_event.assignments q where q.id=(payload->>'assignmentId')::uuid and q.submission_id=s.id for update;
 if not found or (a.status not in('conflict','withdrawn') and msrc_research_event.onsite_assignment_current(a,s)) then return jsonb_build_object('state','invalid');end if;
 if exists(select 1 from msrc_research_event.assignments q where q.replaces_assignment_id=a.id) then return jsonb_build_object('state','locked');end if;
 prior_assignment:=a.id;category:=a.category_id;end if;
 if not msrc_research_event.committee(edition_key,category) then return jsonb_build_object('state','denied');end if;
 if not exists(select 1 from jsonb_array_elements(cfg.configuration->'categories') c where c->>'id'=category) then return jsonb_build_object('state','invalid');end if;
 if msrc_research_event.award_category_locked(edition_key,category) then return jsonb_build_object('state','locked');end if;
 if exists(select 1 from msrc_research_event.categories q where q.submission_id=s.id and (q.category_id<>category or q.submission_version<>s.version)) then return jsonb_build_object('state','conflict');end if;
 live:=msrc_research_event.published_allocation(s.id,s.version);
 eligibility:=msrc_research_event.onsite_eligibility(edition_key,s,live,(payload->>'judgeId')::uuid);
 if eligibility<>'eligible' then return jsonb_build_object('state',eligibility);end if;
 if exists(select 1 from msrc_research_event.assignments q where q.submission_id=s.id and q.judge_id=(payload->>'judgeId')::uuid
  and q.status<>'withdrawn' and q.id is distinct from prior_assignment) then return jsonb_build_object('state','duplicate');end if;
 if (select count(*) from msrc_research_event.assignments q where q.submission_id=s.id and q.status in('assigned','draft','completed')
  and q.id is distinct from prior_assignment) >= (cfg.configuration->>'judgeCount')::integer then return jsonb_build_object('state','full');end if;
 if prior_assignment is not null and a.status in('assigned','draft','completed') then
  update msrc_research_event.assignments q set status='withdrawn',version=q.version+1 where q.id=prior_assignment returning * into a;
  insert into msrc_research_event.scorecard_versions values(a.id,a.version,a.scorecard,a.status);
 end if;
 insert into msrc_research_event.categories values(s.id,s.version,category) on conflict on constraint categories_pkey do nothing;
 insert into msrc_research_event.assignments(edition_key,submission_id,submission_version,category_id,judge_id,settings_version,allocation_id,replaces_assignment_id)
 values(edition_key,s.id,s.version,category,(payload->>'judgeId')::uuid,cfg.version,live.id,prior_assignment);
 result:=jsonb_build_object('state','assigned');
 elsif action in('judge','conflict') then
 if a.version is distinct from (payload->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
 if a.submission_version<>s.version or a.status in('conflict','withdrawn') then return jsonb_build_object('state','denied');end if;
 if action='conflict' then
 if jsonb_typeof(payload->'reason') is distinct from 'string' or length(btrim(payload->>'reason')) not between 1 and 3000 then return jsonb_build_object('state','invalid');end if;
 insert into msrc_research_event.conflicts(submission_id,judge_id,reason) values(s.id,auth.uid(),payload->>'reason');
 update msrc_research_event.assignments q set status='conflict',version=q.version+1 where q.id=a.id returning * into a;
 else
 live:=msrc_research_event.published_allocation(s.id,s.version);
 eligibility:=msrc_research_event.onsite_eligibility(edition_key,s,live,auth.uid());
 if eligibility<>'eligible' then return jsonb_build_object('state',eligibility);end if;
 if a.allocation_id is distinct from live.id then return jsonb_build_object('state','conflict');end if;
 select v.configuration into frozen_settings from msrc_research_event.settings_versions v where v.edition_key=a.edition_key and v.version=a.settings_version;
 if not msrc_research_event.settings_valid(frozen_settings,true) or clock_timestamp()>=(frozen_settings->>'lockAt')::timestamptz
 or msrc_research_event.award_category_locked(edition_key,a.category_id) then return jsonb_build_object('state','locked');end if;
 if jsonb_typeof(payload->'submit') is distinct from 'boolean' or not msrc_competitions.scorecard_valid(payload->'scorecard',frozen_settings->'rubric',(payload->>'submit')::boolean) then return jsonb_build_object('state','invalid');end if;
 update msrc_research_event.assignments q set version=q.version+1,scorecard=payload->'scorecard',status=case when payload->>'submit'='true' then 'completed' else 'draft' end where q.id=a.id returning * into a;
 end if;
 insert into msrc_research_event.scorecard_versions values(a.id,a.version,a.scorecard,a.status);result:=jsonb_build_object('state','updated');
 elsif action='prepare_award' then
 category:=payload->>'categoryId';
 if not msrc_research_event.committee(edition_key,category) then return jsonb_build_object('state','denied');end if;
 if not msrc_research_event.settings_valid(cfg.configuration,true) then return jsonb_build_object('state','closed');end if;
 if cfg.configuration->>'supervisorDeadline' is null or cfg.configuration->>'supervisorEvidence' is null then return jsonb_build_object('state','settings_incomplete');end if;
 if clock_timestamp()>=(cfg.configuration->>'supervisorDeadline')::timestamptz then return jsonb_build_object('state','locked');end if;
 if jsonb_typeof(payload->'reason') is distinct from 'string' or length(payload->>'reason') not between 1 and 6000
 or not msrc_research_event.award_has_text(payload->>'reason')
 or jsonb_typeof(payload->'tieResolution') is distinct from 'string' or length(payload->>'tieResolution')>6000
 or jsonb_typeof(payload->'basisDigest') is distinct from 'string' or payload->>'basisDigest' !~ '^[a-f0-9]{64}$' then return jsonb_build_object('state','invalid');end if;
 if not exists(select 1 from msrc_research_event.categories q where q.submission_id=s.id and q.submission_version=s.version and q.category_id=category) then return jsonb_build_object('state','invalid');end if;
 reconciliation:=msrc_research_event.award_reconciliation(edition_key,category,cfg.configuration);
 if reconciliation->>'state'<>'ready' then return jsonb_build_object('state','reviews_incomplete');end if;
 current_digest:=reconciliation->>'basisDigest';
 if current_digest is distinct from payload->>'basisDigest' then return jsonb_build_object('state','conflict');end if;
 if not msrc_research_event.award_has_text(payload->>'tieResolution') and exists(
  select 1 from jsonb_array_elements(reconciliation->'entries') entry
  where (entry->>'tied')::boolean and ((entry->>'rank')::integer=1 or entry->>'submissionId'=s.id::text)) then
   return jsonb_build_object('state','tie_resolution_required');
 end if;
 select * into w from msrc_research_event.awards q where q.submission_id=s.id
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=q.id);
 if exists(select 1 from msrc_research_event.confirmations f where f.award_id=w.id) then return jsonb_build_object('state','locked');end if;
 select c->>'label' into label from jsonb_array_elements(cfg.configuration->'categories') c where c->>'id'=category;
 basis:=msrc_research_event.basis(edition_key,category);
 insert into msrc_research_event.awards(submission_id,submission_version,category_id,label,reason,tie_resolution,judging_basis,configuration,actor_id)
 values(s.id,s.version,category,label,payload->>'reason',payload->>'tieResolution',basis,cfg.configuration,auth.uid()) returning id into replacement;
 insert into msrc_research_event.award_reconciliations values(replacement,current_digest,reconciliation);
 if w.id is not null then insert into msrc_research_event.award_changes(award_id,replacement_id,actor_id,reason) values(w.id,replacement,auth.uid(),payload->>'reason');end if;
 result:=jsonb_build_object('state','prepared');
 elsif action='withdraw_award' then
 select * into w from msrc_research_event.awards q where q.id=(payload->>'awardId')::uuid and q.submission_id=s.id and q.submission_version=s.version;
 if not found then return jsonb_build_object('state','denied');end if;
 if not msrc_research_event.committee(edition_key,w.category_id) then return jsonb_build_object('state','denied');end if;
 if exists(select 1 from msrc_research_event.award_changes x where x.award_id=w.id) then return jsonb_build_object('state','conflict');end if;
 if exists(select 1 from msrc_research_event.confirmations f where f.award_id=w.id)
  and (not msrc_research_event.admin(edition_key)
   or msrc_research_event.award_basis_current(edition_key,w)
   or exists(select 1 from msrc_research_event.award_publications q where q.award_id=w.id)) then
   return jsonb_build_object('state','locked');
 end if;
 if jsonb_typeof(payload->'reason') is distinct from 'string' or length(payload->>'reason') not between 1 and 3000
  or not msrc_research_event.award_has_text(payload->>'reason') then return jsonb_build_object('state','invalid');end if;
 insert into msrc_research_event.award_changes(award_id,actor_id,reason) values(w.id,auth.uid(),payload->>'reason');result:=jsonb_build_object('state','withdrawn');
 elsif action in('confirm_award','publish_award') then
 select * into w from msrc_research_event.awards q where q.id=(payload->>'awardId')::uuid and q.submission_id=s.id and q.submission_version=s.version;
 if not found then return jsonb_build_object('state','denied');end if;
 if exists(select 1 from msrc_research_event.award_changes x where x.award_id=w.id) then return jsonb_build_object('state','conflict');end if;
 sealed:=exists(select 1 from msrc_research_event.award_reconciliations q where q.award_id=w.id);
 if not sealed then return jsonb_build_object('state','reconciliation_required');end if;
 if not msrc_research_event.award_basis_current(edition_key,w) then return jsonb_build_object('state','reviews_incomplete');end if;
 if w.configuration->>'supervisorDeadline' is null or w.configuration->>'supervisorEvidence' is null then return jsonb_build_object('state','settings_incomplete');end if;
 if action='confirm_award' then
 if jsonb_typeof(payload->'validationReason') is distinct from 'string' or length(payload->>'validationReason') not between 1 and 3000
  or not msrc_research_event.award_has_text(payload->>'validationReason')
  or jsonb_typeof(payload->'supervisorId') is distinct from 'string' then return jsonb_build_object('state','invalid');end if;
 if exists(select 1 from msrc_research_event.confirmations q where q.award_id=w.id) then return jsonb_build_object('state','locked');end if;
 sup:=msrc_research_event.award_current_supervisor(w);
 if sup.id is null then return jsonb_build_object('state','supervisor_required');end if;
 if sup.id is distinct from (payload->>'supervisorId')::uuid then return jsonb_build_object('state','conflict');end if;
 -- Bind confirmation to the exact timely receipt the administrator reviewed.
 insert into msrc_research_event.confirmations values(w.id,sup.id,auth.uid(),payload->>'validationReason',clock_timestamp());result:=jsonb_build_object('state','confirmed');
 else
 select q.supervisor_id into confirmed_supervisor from msrc_research_event.confirmations q where q.award_id=w.id;
 if confirmed_supervisor is null then return jsonb_build_object('state','confirmation_required');end if;
 if exists(select 1 from msrc_research_event.award_publications q where q.award_id=w.id) then return jsonb_build_object('state','locked');end if;
 sup:=msrc_research_event.award_current_supervisor(w);
 if sup.id is distinct from confirmed_supervisor then return jsonb_build_object('state','conflict');end if;
 insert into msrc_research_event.award_publications values(w.id,auth.uid(),clock_timestamp());result:=jsonb_build_object('state','published');end if;
 else return jsonb_build_object('state','invalid');end if;
 end if;
 perform msrc_research_event.record(edition_key,'staff.'||action,target,jsonb_build_object('operationId',operation_id));
 insert into msrc_research_event.operations values(edition_key,auth.uid(),operation_id,input,result);return result;
exception when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then return jsonb_build_object('state','invalid');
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
  ),
  material_requests as (
   select r.id from msrc_research_event.material_requests r join allocations a on a.id=r.allocation_id
  ),
  material_files as (
   select f.id from msrc_research_event.material_files f join material_requests r on r.id=f.request_id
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
     'oralPiVerifications',(select count(*) from msrc_research_event.oral_pi_verifications x join submissions s on s.id=x.submission_id),
     'judgeMaterialGrants',(select count(*) from msrc_research_event.judge_material_grants x join material_files f on f.id=x.file_id),
     'judgeAssignmentReplacements',(select count(*) from msrc_research_event.assignments replacement
       join event_assignments a on a.id=replacement.id where replacement.replaces_assignment_id is not null),
     'materialSettings',(select count(*) from msrc_research_event.material_settings x where x.edition_key=edition),
     'materialRequests',(select count(*) from material_requests),
     'materialPublications',(select count(*) from msrc_research_event.material_publications x join material_requests r on r.id=x.request_id),
     'materialFiles',(select count(*) from material_files),
     'materialReceipts',(select count(*) from msrc_research_event.material_receipts x join material_files f on f.id=x.file_id),
     'materialScanJobs',(select count(*) from msrc_research_event.material_scan_jobs x join material_files f on f.id=x.file_id),
     'materialScanResults',(select count(*) from msrc_research_event.material_scan_results x join material_files f on f.id=x.file_id),
     'allocations',(select count(*) from allocations),
     'allocationPublications',(select count(*) from msrc_research_event.allocation_publications x join allocations a on a.id=x.allocation_id),
     'presenterResponseWindows',(select count(*) from msrc_research_event.presenter_response_windows x join allocations a on a.id=x.allocation_id),
     'presenterResponses',(select count(*) from msrc_research_event.presenter_responses x join allocations a on a.id=x.allocation_id),
     'presentationSessions',(select count(*) from msrc_research_event.presentation_sessions x where x.edition_key=edition),
     'presentationSessionVersions',(select count(*) from msrc_research_event.presentation_session_versions x
       join msrc_research_event.presentation_sessions s on s.id=x.session_id where s.edition_key=edition),
     'presentationPlacements',(select count(*) from msrc_research_event.presentation_placements x join allocations a on a.id=x.allocation_id),
     'presentationSlotPublications',(select count(*) from msrc_research_event.presentation_slot_publications x
       join msrc_research_event.presentation_placements z on z.id=x.placement_id join allocations a on a.id=z.allocation_id),
     'categories',(select count(*) from msrc_research_event.categories x join submissions s on s.id=x.submission_id),
     'assignments',(select count(*) from event_assignments),
     'scorecardVersions',(select count(*) from msrc_research_event.scorecard_versions x join event_assignments a on a.id=x.assignment_id),
     'conflicts',(select count(*) from msrc_research_event.conflicts x join submissions s on s.id=x.submission_id),
     'awards',(select count(*) from awards),
     'awardReconciliations',(select count(*) from msrc_research_event.award_reconciliations x join awards a on a.id=x.award_id),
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
