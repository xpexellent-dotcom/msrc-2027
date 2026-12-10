-- REV-05/06/07, API-02, PRG-01, ORG-099. Private program sessions and
-- explicitly published presentation places under the existing edition lock.
begin;

create table msrc_research_event.presentation_sessions (
 id uuid primary key default gen_random_uuid(),
 edition_key text not null references msrc_research_event.settings(edition_key)
);
create index research_presentation_sessions_edition on msrc_research_event.presentation_sessions(edition_key);
create table msrc_research_event.presentation_session_versions (
 session_id uuid not null references msrc_research_event.presentation_sessions(id),
 version integer not null check(version>0),
 format text not null check(format in('oral','poster')),
 title_en text not null check(length(btrim(title_en)) between 1 and 160),
 title_ar text not null check(length(btrim(title_ar)) between 1 and 160),
 room_en text not null check(length(btrim(room_en)) between 1 and 160),
 room_ar text not null check(length(btrim(room_ar)) between 1 and 160),
 starts_at timestamptz not null,
 ends_at timestamptz not null,
 capacity integer not null check(capacity between 1 and 10000),
 actor_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(session_id,version),
 check(isfinite(starts_at) and isfinite(ends_at) and starts_at<ends_at)
);
create table msrc_research_event.presentation_placements (
 id uuid primary key default gen_random_uuid(),
 allocation_id uuid not null references msrc_research_event.allocations(id),
 session_id uuid not null,
 session_version integer not null,
 actor_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 foreign key(session_id,session_version) references msrc_research_event.presentation_session_versions(session_id,version)
);
create index research_presentation_placements_allocation on msrc_research_event.presentation_placements(allocation_id,created_at desc,id desc);
create index research_presentation_placements_session on msrc_research_event.presentation_placements(session_id,session_version);
create table msrc_research_event.presentation_slot_publications (
 placement_id uuid primary key references msrc_research_event.presentation_placements(id),
 actor_id uuid not null,
 published_at timestamptz not null default clock_timestamp()
);
do $$declare t text;begin
 foreach t in array array['presentation_sessions','presentation_session_versions','presentation_placements','presentation_slot_publications'] loop
  execute format('alter table msrc_research_event.%I enable row level security',t);
  execute format('alter table msrc_research_event.%I force row level security',t);
  execute format('create trigger research_event_append_only before insert or update or delete on msrc_research_event.%I for each row execute function msrc_staff.audit_immutable()',t);
  execute format('create trigger research_event_no_truncate before truncate on msrc_research_event.%I for each statement execute function msrc_staff.audit_immutable()',t);
 end loop;
end$$;
revoke all on msrc_research_event.presentation_sessions,msrc_research_event.presentation_session_versions,
 msrc_research_event.presentation_placements,msrc_research_event.presentation_slot_publications from public,anon,authenticated,service_role;

create function msrc_research_event.presentation_session_label(value text) returns text
 language sql immutable security invoker set search_path='' as $$
 select case when value !~ U&'[\0001-\001f\007f-\009f\2028\2029]'
  then btrim(value,U&'\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\202f\205f\3000\feff') end;
$$;

create function msrc_research_event.normalized_room(value text) returns text
 language sql immutable security invoker set search_path='' as $$
 select lower(regexp_replace(msrc_research_event.presentation_session_label(value),
  U&'[\0020\00a0\1680\2000-\200a\202f\205f\3000\feff]+',' ','g'));
$$;

create function msrc_research_event.presentation_session_current(session uuid) returns msrc_research_event.presentation_session_versions
 language sql stable security invoker set search_path='' as $$
 select v.* from msrc_research_event.presentation_session_versions v where v.session_id=session order by v.version desc limit 1;
$$;

create function msrc_research_event.schedule_allocation_current(submission uuid,version integer,allocation uuid) returns boolean
 language sql stable security invoker set search_path='' as $$
 select coalesce(allocation=(msrc_research_event.published_allocation(submission,version)).id,false)
   or coalesce(allocation=(select a.id from msrc_research_event.allocations a where a.submission_id=submission and a.submission_version=version
    order by a.created_at desc,a.id desc limit 1),false);
$$;

create function msrc_research_event.schedule_candidate(submission uuid,version integer) returns msrc_research_event.presentation_placements
 language sql stable security invoker set search_path='' as $$
 select x.* from msrc_research_event.presentation_placements x join msrc_research_event.allocations a on a.id=x.allocation_id
 where a.submission_id=submission and a.submission_version=version
 and msrc_research_event.schedule_allocation_current(submission,version,a.id)
 order by x.created_at desc,x.id desc limit 1;
$$;

create function msrc_research_event.published_placement(allocation uuid) returns msrc_research_event.presentation_placements
 language sql stable security invoker set search_path='' as $$
 select x.* from msrc_research_event.presentation_placements x join msrc_research_event.presentation_slot_publications p on p.placement_id=x.id
 where x.allocation_id=allocation order by p.published_at desc,x.id desc limit 1;
$$;

create function msrc_research_event.session_published_count(edition text,session uuid) returns integer
 language sql stable security invoker set search_path='' as $$
 select count(*)::integer from msrc_research_event.presentation_placements x
 join msrc_research_event.allocations a on a.id=x.allocation_id
 join msrc_abstracts.submissions s on s.id=a.submission_id and s.version=a.submission_version
 where x.session_id=session and s.edition_key=edition and msrc_research_event.accepted(s)
  and a.id=(msrc_research_event.published_allocation(s.id,s.version)).id
  and x.id=(msrc_research_event.published_placement(a.id)).id;
$$;

create function msrc_research_event.schedule_projection(submission uuid,version integer) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',x.id,'sessionId',v.session_id,'titleEn',v.title_en,'titleAr',v.title_ar,'roomEn',v.room_en,'roomAr',v.room_ar,
  'startsAt',to_char(v.starts_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'endsAt',to_char(v.ends_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
 from msrc_research_event.published_placement((msrc_research_event.published_allocation(submission,version)).id) x
 join msrc_research_event.presentation_session_versions v on v.session_id=x.session_id and v.version=x.session_version;
$$;

create function msrc_research_event.schedule_staff_projection(submission uuid,version integer) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
  'draft',case when x.id is not null and not exists(select 1 from msrc_research_event.presentation_slot_publications p where p.placement_id=x.id)
   then jsonb_build_object('id',x.id,'allocationId',x.allocation_id,'sessionId',x.session_id,'sessionVersion',x.session_version) end,
  'published',msrc_research_event.schedule_projection(submission,version))
 from msrc_research_event.schedule_candidate(submission,version) x;
$$;

create function msrc_research_event.presentation_session_list(edition text) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'version',v.version,'format',v.format,'titleEn',v.title_en,'titleAr',v.title_ar,
  'roomEn',v.room_en,'roomAr',v.room_ar,'capacity',v.capacity,'publishedCount',msrc_research_event.session_published_count(edition,s.id),
  'startsAt',to_char(v.starts_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'endsAt',to_char(v.ends_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by v.starts_at,v.format,s.id),'[]'::jsonb)
 from msrc_research_event.presentation_sessions s
 cross join lateral msrc_research_event.presentation_session_current(s.id) v where s.edition_key=edition;
$$;

create function public.msrc_staff_research_event_schedule_write(edition_key text,action text,payload jsonb,operation_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 cfg msrc_research_event.settings%rowtype;
 s msrc_abstracts.submissions%rowtype;
 a msrc_research_event.allocations%rowtype;
 v msrc_research_event.presentation_session_versions%rowtype;
 x msrc_research_event.presentation_placements%rowtype;
 old msrc_research_event.operations%rowtype;
 input bytea;
 result jsonb;
 target uuid;
 session_id uuid;
 starts timestamptz;
 ends timestamptz;
 seats integer;
 editing boolean;
 use_count integer;
 checked_at timestamptz;
 instant_pattern constant text:='^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,3})?Z$';
begin
 perform msrc_abstracts.guard();
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 if coalesce(action,'') not in('save_presentation_session','prepare_presentation_slot','publish_presentation_slot')
  or operation_id is null or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>16384 then
  return jsonb_build_object('state','invalid');
 end if;
 -- All changes to format, allocation, RSVP and schedule share this edition lock.
 perform pg_advisory_xact_lock(hashtextextended('research-event:'||edition_key,0));
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 input:=sha256(convert_to(jsonb_build_array(action,payload)::text,'UTF8'));
 select * into old from msrc_research_event.operations o where o.edition_key=edition_key and o.actor_id=auth.uid() and o.operation_id=operation_id;
 if found then
  if old.input_hash<>input then return jsonb_build_object('state','conflict');end if;
  return old.result;
 end if;
 select * into cfg from msrc_research_event.settings q where q.edition_key=edition_key for update;
 if cfg.edition_key is null or not cfg.enabled or not cfg.evidence_ready then return jsonb_build_object('state','closed');end if;

 if action='save_presentation_session' then
  editing:=payload ? 'sessionId';
  if payload-array['sessionId','expectedVersion','format','titleEn','titleAr','roomEn','roomAr','startsAt','endsAt','capacity']<>'{}'::jsonb
   or (payload ? 'expectedVersion')<>editing or (editing and (jsonb_typeof(payload->'sessionId') is distinct from 'string'
    or jsonb_typeof(payload->'expectedVersion') is distinct from 'number'))
   or coalesce(payload->>'format','') not in('oral','poster') or jsonb_typeof(payload->'capacity') is distinct from 'number'
   or coalesce(payload->>'startsAt','') !~ instant_pattern or coalesce(payload->>'endsAt','') !~ instant_pattern
   or exists(select 1 from unnest(array['titleEn','titleAr','roomEn','roomAr']) k where jsonb_typeof(payload->k) is distinct from 'string'
    or coalesce(length(msrc_research_event.presentation_session_label(payload->>k)),0) not between 1 and 160)
   then return jsonb_build_object('state','invalid');end if;
  starts:=(payload->>'startsAt')::timestamptz;
  ends:=(payload->>'endsAt')::timestamptz;
  seats:=(payload->>'capacity')::integer;
  if starts>=ends or seats not between 1 and 10000 then return jsonb_build_object('state','invalid');end if;
  if editing then
   session_id:=(payload->>'sessionId')::uuid;
   select current_version.* into v from msrc_research_event.presentation_sessions q
    cross join lateral msrc_research_event.presentation_session_current(q.id) current_version
    where q.id=session_id and q.edition_key=edition_key;
   if v.session_id is null or v.version is distinct from (payload->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
   if msrc_research_event.session_published_count(edition_key,session_id)>0 then return jsonb_build_object('state','locked');end if;
  end if;
  if exists(select 1 from msrc_research_event.presentation_sessions q
   cross join lateral msrc_research_event.presentation_session_current(q.id) other
   where q.edition_key=edition_key and q.id is distinct from session_id and starts<other.ends_at and other.starts_at<ends
    and (msrc_research_event.normalized_room(other.room_en)=msrc_research_event.normalized_room(payload->>'roomEn')
     or msrc_research_event.normalized_room(other.room_ar)=msrc_research_event.normalized_room(payload->>'roomAr'))) then
   return jsonb_build_object('state','overlap');
  end if;
  if not editing then
   insert into msrc_research_event.presentation_sessions(edition_key) values(edition_key) returning id into session_id;
  end if;
  insert into msrc_research_event.presentation_session_versions(session_id,version,format,title_en,title_ar,room_en,room_ar,starts_at,ends_at,capacity,actor_id)
  values(session_id,coalesce(v.version,0)+1,payload->>'format',
   msrc_research_event.presentation_session_label(payload->>'titleEn'),msrc_research_event.presentation_session_label(payload->>'titleAr'),
   msrc_research_event.presentation_session_label(payload->>'roomEn'),msrc_research_event.presentation_session_label(payload->>'roomAr'),starts,ends,seats,auth.uid());
  result:=jsonb_build_object('state','updated');
  target:=session_id;
 else
  if payload-(case action when 'prepare_presentation_slot' then array['submissionId','expectedVersion','allocationId','sessionId','sessionVersion']
    else array['submissionId','expectedVersion','allocationId','scheduleId'] end)<>'{}'::jsonb
   or jsonb_typeof(payload->'allocationId') is distinct from 'string' or jsonb_typeof(payload->'submissionId') is distinct from 'string'
   or jsonb_typeof(payload->'expectedVersion') is distinct from 'number' then return jsonb_build_object('state','invalid');end if;
  select * into s from msrc_abstracts.submissions q where q.edition_key=edition_key and q.id=(payload->>'submissionId')::uuid for update;
  if not found or not msrc_research_event.accepted(s) then return jsonb_build_object('state','denied');end if;
  if s.version is distinct from (payload->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
  select * into a from msrc_research_event.allocations q where q.id=(payload->>'allocationId')::uuid and q.submission_id=s.id and q.submission_version=s.version;
  if a.id is null or not msrc_research_event.schedule_allocation_current(s.id,s.version,a.id) then return jsonb_build_object('state','conflict');end if;

  if action='prepare_presentation_slot' then
   if jsonb_typeof(payload->'sessionId') is distinct from 'string' or jsonb_typeof(payload->'sessionVersion') is distinct from 'number' then
    return jsonb_build_object('state','invalid');
   end if;
   session_id:=(payload->>'sessionId')::uuid;
  else
   if jsonb_typeof(payload->'scheduleId') is distinct from 'string' then return jsonb_build_object('state','invalid');end if;
   x:=msrc_research_event.schedule_candidate(s.id,s.version);
   if x.id is distinct from (payload->>'scheduleId')::uuid or x.allocation_id is distinct from a.id then return jsonb_build_object('state','conflict');end if;
   if exists(select 1 from msrc_research_event.presentation_slot_publications p where p.placement_id=x.id) then return jsonb_build_object('state','locked');end if;
   session_id:=x.session_id;
  end if;
  select current_version.* into v from msrc_research_event.presentation_sessions q
   cross join lateral msrc_research_event.presentation_session_current(q.id) current_version
   where q.id=session_id and q.edition_key=edition_key;
  if not found or v.format<>a.format or v.version is distinct from(case action when 'prepare_presentation_slot' then (payload->>'sessionVersion')::integer else x.session_version end) then
   return jsonb_build_object('state','conflict');
  end if;

  if action='prepare_presentation_slot' then
   insert into msrc_research_event.presentation_placements(allocation_id,session_id,session_version,actor_id)
   values(a.id,v.session_id,v.version,auth.uid()) returning * into x;
   result:=jsonb_build_object('state','prepared');
  else
   use_count:=msrc_research_event.session_published_count(edition_key,session_id);
   if (msrc_research_event.published_placement((msrc_research_event.published_allocation(s.id,s.version)).id)).session_id=session_id then
    use_count:=use_count-1;
   end if;
   if use_count>=v.capacity then return jsonb_build_object('state','full');end if;
   checked_at:=clock_timestamp();
   if not exists(select 1 from msrc_research_event.allocation_publications p where p.allocation_id=a.id) then
    insert into msrc_research_event.allocation_publications values(a.id,auth.uid(),checked_at);
    perform msrc_research_event.record(edition_key,'staff.publish_allocation',s.id,jsonb_build_object('allocationId',a.id,'operationId',operation_id));
   end if;
   insert into msrc_research_event.presentation_slot_publications(placement_id,actor_id,published_at) values(x.id,auth.uid(),checked_at);
   result:=jsonb_build_object('state','published');
  end if;
  target:=x.id;
 end if;
 perform msrc_research_event.record(edition_key,'staff.'||action,target,jsonb_build_object('operationId',operation_id));
 insert into msrc_research_event.operations values(edition_key,auth.uid(),operation_id,input,result);
 return result;
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format or check_violation or not_null_violation then
 return jsonb_build_object('state','invalid');
end$$;

revoke all on function msrc_research_event.presentation_session_label(text),msrc_research_event.normalized_room(text),msrc_research_event.presentation_session_current(uuid),
 msrc_research_event.schedule_allocation_current(uuid,integer,uuid),msrc_research_event.schedule_candidate(uuid,integer),msrc_research_event.published_placement(uuid),
 msrc_research_event.session_published_count(text,uuid),msrc_research_event.schedule_projection(uuid,integer),
 msrc_research_event.schedule_staff_projection(uuid,integer),msrc_research_event.presentation_session_list(text) from public,anon,authenticated,service_role;
revoke all on function public.msrc_staff_research_event_schedule_write(text,text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.msrc_staff_research_event_schedule_write(text,text,jsonb,uuid) to authenticated;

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
 'presentationSchedule',msrc_research_event.schedule_projection(q.id,q.version),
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
declare cfg msrc_research_event.settings%rowtype;result jsonb;sessions jsonb;begin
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
 'publishedAllocation',case when live_alloc.id is not null then jsonb_build_object('id',live_alloc.id,'format',live_alloc.format) end,
 'presenterResponse',msrc_research_event.presenter_projection(s.id,s.version),
 'presentationSchedule',msrc_research_event.schedule_staff_projection(s.id,s.version),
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
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=w.id))) order by s.reference,s.id),'[]'::jsonb),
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

create or replace function public.msrc_staff_research_event_write(edition_key text,action text,payload jsonb,operation_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare cfg msrc_research_event.settings%rowtype;s msrc_abstracts.submissions%rowtype;a msrc_research_event.assignments%rowtype;
 old msrc_research_event.operations%rowtype;w msrc_research_event.awards%rowtype;sup msrc_research_event.supervisors%rowtype;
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
 if not found or a.status not in('conflict','withdrawn') then return jsonb_build_object('state','invalid');end if;category:=a.category_id;end if;
 if not msrc_research_event.committee(edition_key,category) then return jsonb_build_object('state','denied');end if;
 if not exists(select 1 from jsonb_array_elements(cfg.configuration->'categories') c where c->>'id'=category) then return jsonb_build_object('state','invalid');end if;
 if exists(select 1 from msrc_research_event.awards q join msrc_research_event.confirmations f on f.award_id=q.id
 join msrc_abstracts.submissions z on z.id=q.submission_id where z.edition_key=edition_key and q.category_id=category) then return jsonb_build_object('state','locked');end if;
 if exists(select 1 from msrc_research_event.categories q where q.submission_id=s.id and (q.category_id<>category or q.submission_version<>s.version)) then return jsonb_build_object('state','conflict');end if;
 if not msrc_competitions.eligible_staff(edition_key,(payload->>'judgeId')::uuid,array['facultyJudge']) then return jsonb_build_object('state','denied');end if;
 if msrc_research_event.conflicted(edition_key,s.id,(payload->>'judgeId')::uuid) then return jsonb_build_object('state','coi');end if;
 if exists(select 1 from msrc_research_event.assignments q where q.submission_id=s.id and q.judge_id=(payload->>'judgeId')::uuid and q.status<>'withdrawn') then return jsonb_build_object('state','duplicate');end if;
 if (select count(*) from msrc_research_event.assignments q where q.submission_id=s.id and q.status in('assigned','draft','completed')) >= (cfg.configuration->>'judgeCount')::integer then return jsonb_build_object('state','full');end if;
 insert into msrc_research_event.categories values(s.id,s.version,category) on conflict on constraint categories_pkey do nothing;
 insert into msrc_research_event.assignments(edition_key,submission_id,submission_version,category_id,judge_id,settings_version)
 values(edition_key,s.id,s.version,category,(payload->>'judgeId')::uuid,cfg.version);
 result:=jsonb_build_object('state','assigned');
 elsif action in('judge','conflict') then
 if a.version is distinct from (payload->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
 if a.submission_version<>s.version or a.status in('conflict','withdrawn') then return jsonb_build_object('state','denied');end if;
 if action='conflict' then
 if jsonb_typeof(payload->'reason') is distinct from 'string' or length(btrim(payload->>'reason')) not between 1 and 3000 then return jsonb_build_object('state','invalid');end if;
 insert into msrc_research_event.conflicts(submission_id,judge_id,reason) values(s.id,auth.uid(),payload->>'reason');
 update msrc_research_event.assignments q set status='conflict',version=q.version+1 where q.id=a.id returning * into a;
 else
 if msrc_research_event.conflicted(edition_key,s.id,auth.uid()) then return jsonb_build_object('state','coi');end if;
 if not msrc_research_event.settings_valid(cfg.configuration,true) or clock_timestamp()>=(cfg.configuration->>'lockAt')::timestamptz
 or exists(select 1 from msrc_research_event.awards q join msrc_research_event.confirmations f on f.award_id=q.id
 join msrc_abstracts.submissions z on z.id=q.submission_id where z.edition_key=edition_key and q.category_id=a.category_id) then return jsonb_build_object('state','locked');end if;
 if jsonb_typeof(payload->'submit') is distinct from 'boolean' or not msrc_competitions.scorecard_valid(payload->'scorecard',cfg.configuration->'rubric',(payload->>'submit')::boolean) then return jsonb_build_object('state','invalid');end if;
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
