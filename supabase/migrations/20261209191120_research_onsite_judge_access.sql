-- ABS-15, REV-06/07/10 and ROL-06. Faculty packets bind the current
-- presentation allocation, verified oral PI and explicitly approved files.
begin;

alter table msrc_research_event.assignments add column allocation_id uuid
 references msrc_research_event.allocation_publications(allocation_id),
 add column replaces_assignment_id uuid unique references msrc_research_event.assignments(id);
create index research_event_assignments_allocation on msrc_research_event.assignments(allocation_id) where allocation_id is not null;

create table msrc_research_event.oral_pi_verifications (
 submission_id uuid not null,
 submission_version integer not null,
 version integer not null check(version>0),
 -- Like other historical research actor IDs, this immutable verification
 -- does not add a foreign key to native account erasure dependencies.
 pi_actor_id uuid,
 roster_fingerprint bytea,
 evidence text not null check(length(btrim(evidence)) between 1 and 1000),
 actor_id uuid not null,
 verified_at timestamptz not null default clock_timestamp(),
 primary key(submission_id,submission_version,version),
 foreign key(submission_id,submission_version) references msrc_abstracts.snapshots(submission_id,version),
 check((pi_actor_id is null)=(roster_fingerprint is not null))
);
create table msrc_research_event.judge_material_grants (
 file_id uuid not null references msrc_research_event.material_scan_results(file_id),
 allocation_id uuid not null references msrc_research_event.allocation_publications(allocation_id),
 version integer not null check(version>0),
 shared boolean not null,
 actor_id uuid not null,
 changed_at timestamptz not null default clock_timestamp(),
 primary key(file_id,allocation_id,version)
);
create index research_judge_material_grants_allocation on msrc_research_event.judge_material_grants(allocation_id);
do $$declare t text;begin
 foreach t in array array['oral_pi_verifications','judge_material_grants'] loop
  execute format('alter table msrc_research_event.%I enable row level security',t);
  execute format('alter table msrc_research_event.%I force row level security',t);
  execute format('revoke all on msrc_research_event.%I from public,anon,authenticated,service_role',t);
  execute format('create trigger research_onsite_append_only before insert or update or delete on msrc_research_event.%I for each row execute function msrc_staff.audit_immutable()',t);
  execute format('create trigger research_onsite_no_truncate before truncate on msrc_research_event.%I for each statement execute function msrc_staff.audit_immutable()',t);
 end loop;
end$$;

create function msrc_research_event.oral_pi(submission uuid,version integer) returns msrc_research_event.oral_pi_verifications
 language sql stable security invoker set search_path='' as $$
 select q.* from msrc_research_event.oral_pi_verifications q where q.submission_id=$1 and q.submission_version=$2
 order by q.version desc limit 1;
$$;

create function msrc_research_event.onsite_roster_fingerprint(edition text) returns bytea
 language sql stable security invoker set search_path='' as $$
 select sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(q.actor_id,q.grant_id,q.email,q.email_confirmed_at,q.deleted_at)
  order by q.actor_id,q.grant_id),'[]'::jsonb)::text,'UTF8'))
 from (select g.actor_id,g.id grant_id,lower(btrim(u.email)) email,u.email_confirmed_at at time zone 'UTC' email_confirmed_at,
   (u.deleted_at is not null) deleted_at
  from msrc_authorization.role_grants g join auth.users u on u.id=g.actor_id
  where g.edition_key=edition and g.role_name='facultyJudge' and g.scope_kind='edition' and g.state='active'
  and msrc_competitions.eligible_staff(edition,g.actor_id,array['facultyJudge'])) q;
$$;

create function msrc_research_event.onsite_pi_status(edition text,format text,verification msrc_research_event.oral_pi_verifications) returns text
 language sql stable security invoker set search_path='' as $$
 select case when format<>'oral' then 'not_required'
  when verification.version is null then 'required' when verification.pi_actor_id is not null then 'matched'
  when verification.roster_fingerprint=msrc_research_event.onsite_roster_fingerprint(edition) then 'no_match' else 'stale' end;
$$;

create function msrc_research_event.onsite_eligibility(edition text,s msrc_abstracts.submissions,a msrc_research_event.allocations,judge uuid) returns text
 language plpgsql stable security invoker set search_path='' as $$
declare pi msrc_research_event.oral_pi_verifications%rowtype;
begin
 if not msrc_competitions.eligible_staff(edition,judge,array['facultyJudge']) then return 'denied';end if;
 if msrc_research_event.conflicted(edition,s.id,judge) then return 'coi';end if;
 if a.id is null then return 'allocation_required';end if;
 if a.format='oral' then
  pi:=msrc_research_event.oral_pi(s.id,s.version);
  if msrc_research_event.onsite_pi_status(edition,a.format,pi) in('required','stale') then return 'pi_required';end if;
  if pi.pi_actor_id=judge then return 'coi';end if;
 end if;
 return 'eligible';
end$$;

create function msrc_research_event.onsite_assignment_current(a msrc_research_event.assignments,s msrc_abstracts.submissions) returns boolean
 language sql stable security invoker set search_path='' as $$
 select coalesce(a.allocation_id=live.id and msrc_research_event.onsite_eligibility(a.edition_key,s,live,a.judge_id)='eligible',false)
 from msrc_research_event.published_allocation(s.id,s.version) live;
$$;

create function msrc_research_event.onsite_current_files(allocation uuid) returns setof msrc_research_event.material_files
 language sql stable security invoker set search_path='' as $$
 select f.* from (
  select distinct on (x.deliverable_key) x.* from msrc_research_event.material_files x
  join msrc_research_event.material_scan_results scan on scan.file_id=x.id and scan.verdict='clean'
  where x.request_id=msrc_research_event.material_current_request(allocation)
  order by x.deliverable_key,x.version desc
 ) f join msrc_research_event.material_receipts r on r.file_id=f.id
 where msrc_research_event.material_object_matches(f,r);
$$;
create function msrc_research_event.onsite_file_grant(allocation uuid,file uuid) returns msrc_research_event.judge_material_grants
 language sql stable security invoker set search_path='' as $$
 select g.* from msrc_research_event.judge_material_grants g where g.allocation_id=allocation and g.file_id=file order by g.version desc limit 1;
$$;

create function msrc_research_event.onsite_staff_projection(s msrc_abstracts.submissions,live msrc_research_event.allocations) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('allocationId',live.id,'format',live.format,
  'piVerificationVersion',case when live.format='oral' then coalesce(pi.version,0) else 0 end,
  'piStatus',msrc_research_event.onsite_pi_status(s.edition_key,live.format,pi),
  'files',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'size',f.byte_size,'mime',f.mime,
    'shared',coalesce((msrc_research_event.onsite_file_grant(live.id,f.id)).shared,false)) order by f.deliverable_key),'[]'::jsonb)
   from msrc_research_event.onsite_current_files(live.id) f))
 from msrc_research_event.oral_pi(s.id,s.version) pi where live.id is not null;
$$;

create function msrc_research_event.onsite_judge_files(allocation uuid) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'size',f.byte_size,'mime',f.mime) order by f.deliverable_key),'[]'::jsonb)
 from msrc_research_event.onsite_current_files(allocation) f
 where (msrc_research_event.onsite_file_grant(allocation,f.id)).shared;
$$;

create function public.msrc_staff_research_onsite(edition_key text,action text,payload jsonb,operation_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 settings msrc_research_event.settings%rowtype;
 s msrc_abstracts.submissions%rowtype;
 live msrc_research_event.allocations%rowtype;
 prior_pi msrc_research_event.oral_pi_verifications%rowtype;
 prior_grant msrc_research_event.judge_material_grants%rowtype;
 old msrc_research_event.operations%rowtype;
 input bytea;
 result jsonb;
 target uuid;
 evidence text;
 roster_fingerprint bytea;
 share_file boolean;
begin
 perform msrc_abstracts.guard();
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 if coalesce(action,'') not in('verify_oral_pi','share_judge_material','unshare_judge_material') or operation_id is null
  or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>16000
  or jsonb_typeof(payload->'submissionId') is distinct from 'string' or jsonb_typeof(payload->'allocationId') is distinct from 'string'
  or jsonb_typeof(payload->'expectedVersion') is distinct from 'number' then return jsonb_build_object('state','invalid');end if;
 perform pg_advisory_xact_lock(hashtextextended('research-event:'||edition_key,0));
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 input:=sha256(convert_to(jsonb_build_array('staff.onsite.'||action,payload)::text,'UTF8'));
 select * into old from msrc_research_event.operations o where o.edition_key=edition_key and o.actor_id=auth.uid() and o.operation_id=operation_id;
 if found then
  if old.input_hash<>input then return jsonb_build_object('state','conflict');end if;
  return old.result;
 end if;
 select * into settings from msrc_research_event.settings q where q.edition_key=edition_key for share;
 if settings.edition_key is null or not settings.enabled or not settings.evidence_ready then return jsonb_build_object('state','closed');end if;
 select * into s from msrc_abstracts.submissions q where q.edition_key=edition_key and q.id=(payload->>'submissionId')::uuid for update;
 if not found or not msrc_research_event.accepted(s) then return jsonb_build_object('state','denied');end if;
 live:=msrc_research_event.published_allocation(s.id,s.version);
 if live.id is null or live.id is distinct from (payload->>'allocationId')::uuid or s.version is distinct from (payload->>'expectedVersion')::integer then
  return jsonb_build_object('state','conflict');
 end if;
 if action='verify_oral_pi' then
  if payload-array['submissionId','expectedVersion','allocationId','expectedPiVersion','piActorId','evidence']<>'{}'::jsonb
   or jsonb_typeof(payload->'expectedPiVersion') is distinct from 'number'
   or coalesce(jsonb_typeof(payload->'piActorId'),'') not in('null','string')
   or jsonb_typeof(payload->'evidence') is distinct from 'string' or live.format<>'oral' then return jsonb_build_object('state','invalid');end if;
  evidence:=btrim(payload->>'evidence');
  if length(evidence) not between 1 and 1000 or evidence ~ U&'[\0001-\0008\000b\000c\000e-\001f\007f-\009f\2028\2029]' then
   return jsonb_build_object('state','invalid');
  end if;
  target:=(payload->>'piActorId')::uuid;
  if target is null then
   roster_fingerprint:=msrc_research_event.onsite_roster_fingerprint(edition_key);
  elsif not msrc_competitions.eligible_staff(edition_key,target,array['facultyJudge']) or not exists(
   select 1 from auth.users u where u.id=target and u.email_confirmed_at is not null and u.deleted_at is null and not u.is_anonymous) then
   return jsonb_build_object('state','invalid');
  end if;
  prior_pi:=msrc_research_event.oral_pi(s.id,s.version);
  if coalesce(prior_pi.version,0) is distinct from (payload->>'expectedPiVersion')::integer then return jsonb_build_object('state','conflict');end if;
  insert into msrc_research_event.oral_pi_verifications(submission_id,submission_version,version,pi_actor_id,roster_fingerprint,evidence,actor_id)
  values(s.id,s.version,coalesce(prior_pi.version,0)+1,target,roster_fingerprint,evidence,auth.uid());
  target:=s.id;
 else
  if payload-array['submissionId','expectedVersion','allocationId','fileId']<>'{}'::jsonb
   or jsonb_typeof(payload->'fileId') is distinct from 'string' then return jsonb_build_object('state','invalid');end if;
  target:=(payload->>'fileId')::uuid;
  prior_grant:=msrc_research_event.onsite_file_grant(live.id,target);
  share_file:=action='share_judge_material';
  if share_file then
   if not exists(select 1 from msrc_research_event.onsite_current_files(live.id) f where f.id=target) then return jsonb_build_object('state','not_found');end if;
  elsif prior_grant.file_id is null then return jsonb_build_object('state','not_found');end if;
  if coalesce(prior_grant.shared,false)=share_file then return jsonb_build_object('state','locked');end if;
  insert into msrc_research_event.judge_material_grants(file_id,allocation_id,version,shared,actor_id)
  values(target,live.id,coalesce(prior_grant.version,0)+1,share_file,auth.uid());
 end if;
 result:=jsonb_build_object('state','updated');
 perform msrc_research_event.record(edition_key,'staff.onsite.'||action,target,jsonb_build_object('operationId',operation_id));
 insert into msrc_research_event.operations values(edition_key,auth.uid(),operation_id,input,result);
 return result;
exception when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
 return jsonb_build_object('state','invalid');
end$$;

create function public.msrc_research_judge_material_read(edition_key text,session_claims jsonb,assignment_id uuid,file_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare saved text:=current_setting('request.jwt.claims',true);result jsonb;
begin
 perform msrc_abstracts.guard();perform msrc_registration.server_only();
 if assignment_id is null or file_id is null or not msrc_registration.bind_claims(session_claims) then return jsonb_build_object('state','not_found');end if;
 begin
  if msrc_staff.authorize(edition_key,array['facultyJudge'],false) is not null then
   select jsonb_build_object('state','available','fileId',f.id,'bucket','msrc-research-final-materials','path',f.object_path,
    'name',f.name,'size',f.byte_size,'mime',f.mime) into result
   from msrc_research_event.assignments a
   join msrc_abstracts.submissions s on s.id=a.submission_id and s.version=a.submission_version and s.edition_key=a.edition_key
   join msrc_research_event.settings cfg on cfg.edition_key=a.edition_key
   join lateral msrc_research_event.onsite_current_files(a.allocation_id) f on f.id=file_id
   where a.id=assignment_id and a.edition_key=edition_key and a.judge_id=auth.uid()
    and a.status in('assigned','draft','completed') and cfg.enabled and cfg.evidence_ready
    and msrc_research_event.settings_valid(cfg.configuration,true) and msrc_research_event.accepted(s)
    and msrc_research_event.onsite_assignment_current(a,s)
    and (msrc_research_event.onsite_file_grant(a.allocation_id,f.id)).shared;
  end if;
 exception when others then perform set_config('request.jwt.claims',coalesce(saved,''),true);raise;end;
 perform set_config('request.jwt.claims',coalesce(saved,''),true);
 return coalesce(result,jsonb_build_object('state','not_found'));
end$$;

revoke all on function msrc_research_event.oral_pi(uuid,integer),msrc_research_event.onsite_roster_fingerprint(text),
 msrc_research_event.onsite_pi_status(text,text,msrc_research_event.oral_pi_verifications),
 msrc_research_event.onsite_eligibility(text,msrc_abstracts.submissions,msrc_research_event.allocations,uuid),
 msrc_research_event.onsite_assignment_current(msrc_research_event.assignments,msrc_abstracts.submissions),
 msrc_research_event.onsite_current_files(uuid),msrc_research_event.onsite_file_grant(uuid,uuid),
 msrc_research_event.onsite_staff_projection(msrc_abstracts.submissions,msrc_research_event.allocations),
 msrc_research_event.onsite_judge_files(uuid) from public,anon,authenticated,service_role;
revoke all on function public.msrc_staff_research_onsite(text,text,jsonb,uuid),
 public.msrc_research_judge_material_read(text,jsonb,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.msrc_staff_research_onsite(text,text,jsonb,uuid) to authenticated;
grant execute on function public.msrc_research_judge_material_read(text,jsonb,uuid,uuid) to service_role;

create or replace function msrc_research_event.basis(edition text,category text) returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('assignmentId',a.id,'submissionId',a.submission_id,'version',a.version,'settingsVersion',a.settings_version,
 'rubric',v.configuration->'rubric','scorecard',a.scorecard) order by a.id),'[]'::jsonb)
 from msrc_research_event.assignments a join msrc_abstracts.submissions s on s.id=a.submission_id and s.version=a.submission_version
 join msrc_research_event.settings_versions v on v.edition_key=a.edition_key and v.version=a.settings_version
 where a.edition_key=edition and a.category_id=category and a.status='completed' and msrc_research_event.accepted(s)
 and msrc_research_event.onsite_assignment_current(a,s);
$$;
create or replace function msrc_research_event.category_complete(edition text,category text,c jsonb) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from msrc_research_event.categories cat join msrc_abstracts.submissions s on s.id=cat.submission_id and s.version=cat.submission_version
 where s.edition_key=edition and cat.category_id=category and msrc_research_event.accepted(s)) and not exists(
 select 1 from msrc_research_event.categories cat join msrc_abstracts.submissions s on s.id=cat.submission_id and s.version=cat.submission_version
 where s.edition_key=edition and cat.category_id=category and msrc_research_event.accepted(s) and
 (select count(*) from msrc_research_event.assignments a where a.submission_id=s.id and a.submission_version=s.version and a.status='completed'
 and msrc_research_event.onsite_assignment_current(a,s))<>(c->>'judgeCount')::integer);
$$;

create or replace function public.msrc_staff_research_event_read(edition_key text,view text) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare cfg msrc_research_event.settings%rowtype;result jsonb;sessions jsonb;can_admin boolean;begin
 perform msrc_abstracts.guard();
 select * into cfg from msrc_research_event.settings q where q.edition_key=edition_key;
 if view='settings' then
 if not msrc_research_event.committee(edition_key) then return jsonb_build_object('state','denied');end if;
 return jsonb_build_object('state','ready','version',coalesce(cfg.version,0),'settings',coalesce(cfg.configuration,msrc_research_event.defaults()),'enabled',coalesce(cfg.enabled,false),
 'ready',coalesce(cfg.enabled,false) and coalesce(cfg.evidence_ready,false) and msrc_research_event.settings_valid(coalesce(cfg.configuration,msrc_research_event.defaults()),true));
 elsif view='list' then
 if not msrc_research_event.committee(edition_key) then return jsonb_build_object('state','denied');end if;
 can_admin:=msrc_research_event.admin(edition_key);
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
 'supervisorReady',exists(select 1 from msrc_research_event.supervisors z where z.award_id=w.id and z.confirmed),
 'supervisor',case when msrc_research_event.admin(edition_key) then (select jsonb_build_object('name',z.name,'affiliation',z.affiliation,'email',z.email,'confirmed',z.confirmed)
 from msrc_research_event.supervisors z where z.award_id=w.id order by z.created_at desc,z.id desc limit 1) else null end)
 from msrc_research_event.awards w where w.submission_id=s.id and w.submission_version=s.version
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=w.id)))
  ||case when can_admin and live_alloc.id is not null then jsonb_build_object('onsite',msrc_research_event.onsite_staff_projection(s,live_alloc)) else '{}'::jsonb end
  order by s.reference,s.id),'[]'::jsonb),
 case when msrc_research_event.admin(edition_key) or msrc_staff.authorize(edition_key,array['judgingCommittee'],false) is not null
   then msrc_research_event.presentation_session_list(edition_key) else '[]'::jsonb end
 into result,sessions
 from msrc_abstracts.submissions s left join msrc_research_event.categories cat on cat.submission_id=s.id and cat.submission_version=s.version
 left join lateral msrc_research_event.published_allocation(s.id,s.version) live_alloc on true
 where s.edition_key=edition_key and msrc_research_event.accepted(s) and (msrc_research_event.admin(edition_key) or msrc_staff.authorize(edition_key,array['judgingCommittee'],false) is not null
 or cat.category_id is not null and msrc_research_event.committee(edition_key,cat.category_id));
 return jsonb_build_object('state','ready','entries',result,'presentationSessions',sessions);
 elsif view='judge_queue' then
 if msrc_staff.authorize(edition_key,array['facultyJudge'],false) is null then return jsonb_build_object('state','denied');end if;
 if cfg.edition_key is null or not cfg.enabled or not cfg.evidence_ready or not msrc_research_event.settings_valid(cfg.configuration,true) then return jsonb_build_object('state','closed');end if;
 -- Independent event packet: no pre-event cards, reviewer assignments, evidence or author details are returned.
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'submissionId',s.id,'title',snap.document->>'title','version',a.version,'status',a.status,'categoryId',a.category_id,
 'lockAt',v.configuration->>'lockAt','rubric',v.configuration->'rubric',
 'approvedFiles',msrc_research_event.onsite_judge_files(a.allocation_id),
 'scoreLocked',not msrc_research_event.settings_valid(v.configuration,true) or clock_timestamp()>=(v.configuration->>'lockAt')::timestamptz
  or exists(select 1 from msrc_research_event.awards w join msrc_research_event.confirmations c on c.award_id=w.id
   join msrc_abstracts.submissions candidate on candidate.id=w.submission_id where candidate.edition_key=edition_key and w.category_id=a.category_id),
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
 if exists(select 1 from msrc_research_event.awards q join msrc_research_event.confirmations f on f.award_id=q.id
 join msrc_abstracts.submissions z on z.id=q.submission_id where z.edition_key=edition_key and q.category_id=category) then return jsonb_build_object('state','locked');end if;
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
 or exists(select 1 from msrc_research_event.awards q join msrc_research_event.confirmations f on f.award_id=q.id
 join msrc_abstracts.submissions z on z.id=q.submission_id where z.edition_key=edition_key and q.category_id=a.category_id) then return jsonb_build_object('state','locked');end if;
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
 if jsonb_typeof(payload->'reason') is distinct from 'string' or length(btrim(payload->>'reason')) not between 1 and 6000
 or jsonb_typeof(payload->'tieResolution') is distinct from 'string' or length(btrim(payload->>'tieResolution')) not between 1 and 6000 then return jsonb_build_object('state','invalid');end if;
 if not exists(select 1 from msrc_research_event.categories q where q.submission_id=s.id and q.submission_version=s.version and q.category_id=category) then return jsonb_build_object('state','invalid');end if;
 if not msrc_research_event.category_complete(edition_key,category,cfg.configuration) then return jsonb_build_object('state','reviews_incomplete');end if;
 select * into w from msrc_research_event.awards q where q.submission_id=s.id
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=q.id);
 if exists(select 1 from msrc_research_event.confirmations f where f.award_id=w.id) then return jsonb_build_object('state','locked');end if;
 select c->>'label' into label from jsonb_array_elements(cfg.configuration->'categories') c where c->>'id'=category;
 basis:=msrc_research_event.basis(edition_key,category);
 insert into msrc_research_event.awards(submission_id,submission_version,category_id,label,reason,tie_resolution,judging_basis,configuration,actor_id)
 values(s.id,s.version,category,label,payload->>'reason',payload->>'tieResolution',basis,cfg.configuration,auth.uid()) returning id into replacement;
 if w.id is not null then insert into msrc_research_event.award_changes(award_id,replacement_id,actor_id,reason) values(w.id,replacement,auth.uid(),payload->>'reason');end if;
 result:=jsonb_build_object('state','prepared');
 elsif action='withdraw_award' then
 select * into w from msrc_research_event.awards q where q.id=(payload->>'awardId')::uuid and q.submission_id=s.id and q.submission_version=s.version;
 if not found then return jsonb_build_object('state','denied');end if;
 if not msrc_research_event.committee(edition_key,w.category_id) then return jsonb_build_object('state','denied');end if;
 if exists(select 1 from msrc_research_event.award_changes x where x.award_id=w.id) then return jsonb_build_object('state','conflict');end if;
 if exists(select 1 from msrc_research_event.confirmations f where f.award_id=w.id) then return jsonb_build_object('state','locked');end if;
 if jsonb_typeof(payload->'reason') is distinct from 'string' or length(btrim(payload->>'reason')) not between 1 and 6000 then return jsonb_build_object('state','invalid');end if;
 insert into msrc_research_event.award_changes(award_id,actor_id,reason) values(w.id,auth.uid(),payload->>'reason');result:=jsonb_build_object('state','withdrawn');
 elsif action in('confirm_award','publish_award') then
 select * into w from msrc_research_event.awards q where q.id=(payload->>'awardId')::uuid and q.submission_id=s.id and q.submission_version=s.version;
 if not found then return jsonb_build_object('state','denied');end if;
 if exists(select 1 from msrc_research_event.award_changes x where x.award_id=w.id) then return jsonb_build_object('state','conflict');end if;
 if not msrc_research_event.category_complete(edition_key,w.category_id,w.configuration) or w.judging_basis<>msrc_research_event.basis(edition_key,w.category_id) then return jsonb_build_object('state','reviews_incomplete');end if;
 if w.configuration->>'supervisorDeadline' is null or w.configuration->>'supervisorEvidence' is null then return jsonb_build_object('state','settings_incomplete');end if;
 if action='confirm_award' then
 if jsonb_typeof(payload->'validationReason') is distinct from 'string' or length(btrim(payload->>'validationReason')) not between 1 and 3000 then return jsonb_build_object('state','invalid');end if;
 if exists(select 1 from msrc_research_event.confirmations q where q.award_id=w.id) then return jsonb_build_object('state','locked');end if;
 select * into sup from msrc_research_event.supervisors q where q.award_id=w.id and q.actor_id=s.actor_id and q.confirmed order by q.created_at desc,q.id desc limit 1;
 if not found then return jsonb_build_object('state','supervisor_required');end if;
 -- Authorized confirmation also records administrator validation of the private participant-confirmed details.
 insert into msrc_research_event.confirmations values(w.id,sup.id,auth.uid(),payload->>'validationReason',clock_timestamp());result:=jsonb_build_object('state','confirmed');
 else
 if not exists(select 1 from msrc_research_event.confirmations q where q.award_id=w.id) then return jsonb_build_object('state','confirmation_required');end if;
 if exists(select 1 from msrc_research_event.award_publications q where q.award_id=w.id) then return jsonb_build_object('state','locked');end if;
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
