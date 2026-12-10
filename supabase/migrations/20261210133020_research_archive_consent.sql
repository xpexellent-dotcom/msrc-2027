-- ARC-01/02, PRV-05/06. Publish only consented, individually approved award snapshots.
begin;

create schema msrc_research_archive;
revoke all on schema msrc_research_archive from public, anon, authenticated, service_role;

create table msrc_research_archive.settings (
 edition_key text primary key,
 enabled boolean not null default false,
 public_enabled boolean not null default false,
 check (not public_enabled or enabled)
);

-- The archive snapshot is deliberately independent of the files, award, and account
-- rows. Removing operational research records must not be blocked by archive FKs.
create table msrc_research_archive.records (
 id uuid primary key default gen_random_uuid(),
 edition_key text not null,
 award_id uuid not null,
 owner_id uuid not null,
 display_name text not null check (length(btrim(display_name)) between 1 and 200),
 award_label text not null check (length(btrim(award_label)) between 1 and 500),
 prepared_by uuid not null,
 prepared_at timestamptz not null default clock_timestamp(),
 unique (edition_key, award_id)
);
create index research_archive_owner on msrc_research_archive.records(edition_key, owner_id, id);

create table msrc_research_archive.consent_events (
 record_id uuid not null references msrc_research_archive.records(id),
 version integer not null check (version > 0),
 granted boolean not null,
 owner_id uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key (record_id, version)
);

create table msrc_research_archive.publications (
 record_id uuid not null,
 consent_version integer not null,
 approved_by uuid not null,
 published_at timestamptz not null default clock_timestamp(),
 primary key (record_id, consent_version),
 foreign key (record_id, consent_version) references msrc_research_archive.consent_events(record_id, version)
);

create table msrc_research_archive.operations (
 edition_key text not null,
 actor_id uuid not null,
 operation_id uuid not null,
 input_hash bytea not null,
 result jsonb not null,
 primary key (edition_key, actor_id, operation_id)
);

do $$ declare relation regclass; begin
 foreach relation in array array['msrc_research_archive.settings'::regclass,'msrc_research_archive.records'::regclass,
  'msrc_research_archive.consent_events'::regclass,'msrc_research_archive.publications'::regclass,'msrc_research_archive.operations'::regclass]
 loop
  execute format('alter table %s enable row level security',relation);
  execute format('alter table %s force row level security',relation);
  execute format('revoke all on %s from public, anon, authenticated, service_role',relation);
 end loop;
 foreach relation in array array['msrc_research_archive.records'::regclass,'msrc_research_archive.consent_events'::regclass,
  'msrc_research_archive.publications'::regclass,'msrc_research_archive.operations'::regclass]
 loop
  execute format('create trigger archive_append_only before insert or update or delete on %s for each row execute function msrc_staff.audit_immutable()',relation);
  execute format('create trigger archive_no_truncate before truncate on %s for each statement execute function msrc_staff.audit_immutable()',relation);
 end loop;
end $$;

create function msrc_research_archive.candidates(edition text) returns table (award_id uuid, owner_id uuid, display_name text, award_label text)
 language sql stable security invoker set search_path='' as $$
 select w.id,s.actor_id,btrim(p.name),btrim(w.label)
 from msrc_research_event.award_publications pub
 join msrc_research_event.awards w on w.id=pub.award_id
 join msrc_abstracts.submissions s on s.id=w.submission_id and s.version=w.submission_version
 join msrc_participant.profiles p on p.actor_id=s.actor_id and p.state='verified'
 where s.edition_key=edition and msrc_research_event.accepted(s)
 and not exists(select 1 from msrc_research_event.award_changes c where c.award_id=w.id)
 and length(btrim(p.name)) between 1 and 200 and length(btrim(w.label)) between 1 and 500
 and p.name !~ '[[:cntrl:]]' and w.label !~ '[[:cntrl:]]';
$$;

create function msrc_research_archive.latest_consent(record uuid) returns msrc_research_archive.consent_events
 language sql stable security invoker set search_path='' as $$
 select c.* from msrc_research_archive.consent_events c where c.record_id=record order by c.version desc limit 1;
$$;

create function msrc_research_archive.snapshot(item msrc_research_archive.records) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',item.id,'displayName',item.display_name,'awardLabel',item.award_label,'version',coalesce(c.version,0),
  'state',case when c.version is null then 'pending' when not c.granted then 'revoked' when p.record_id is null then 'consented' else 'published' end)
 from msrc_research_archive.latest_consent(item.id) c
 left join msrc_research_archive.publications p on p.record_id=item.id and p.consent_version=c.version;
$$;

create function public.msrc_staff_research_archive(edition_key text, action text, payload jsonb, operation_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare cfg msrc_research_archive.settings%rowtype; item msrc_research_archive.records%rowtype;
 consent msrc_research_archive.consent_events%rowtype; previous msrc_research_archive.operations%rowtype;
 candidate record; input bytea; result jsonb; target uuid;
begin
 perform msrc_abstracts.guard();
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 select * into cfg from msrc_research_archive.settings s where s.edition_key=edition_key;
 if not coalesce(cfg.enabled,false) then return jsonb_build_object('state','closed');end if;
 if action='list' then
  return jsonb_build_object('state','ready','publicEnabled',cfg.public_enabled,
   'candidates',(select coalesce(jsonb_agg(jsonb_build_object('awardId',c.award_id,'displayName',c.display_name,'awardLabel',c.award_label)
      order by c.award_label,c.display_name,c.award_id),'[]'::jsonb) from msrc_research_archive.candidates(edition_key) c
    where not exists(select 1 from msrc_research_archive.records r where r.edition_key=edition_key and r.award_id=c.award_id)),
   'records',(select coalesce(jsonb_agg(msrc_research_archive.snapshot(r) order by r.prepared_at desc,r.id),'[]'::jsonb)
     from msrc_research_archive.records r where r.edition_key=edition_key));
 end if;
 if coalesce(action,'') not in ('prepare','publish') or operation_id is null or jsonb_typeof(payload) is distinct from 'object' then
  return jsonb_build_object('state','invalid');end if;
 -- Award publications, archive approval, and consent changes share the edition writer lock.
 perform pg_advisory_xact_lock(hashtextextended('research-event:'||edition_key,0));
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 select * into cfg from msrc_research_archive.settings s where s.edition_key=edition_key for share;
 if not coalesce(cfg.enabled,false) then return jsonb_build_object('state','closed');end if;
 input:=sha256(convert_to(jsonb_build_array(action,payload)::text,'UTF8'));
 select * into previous from msrc_research_archive.operations o where o.edition_key=edition_key and o.actor_id=auth.uid() and o.operation_id=operation_id;
 if found then return case when previous.input_hash=input then previous.result else jsonb_build_object('state','conflict') end;end if;
 if action='prepare' then
  if payload-array['awardId']<>'{}'::jsonb or jsonb_typeof(payload->'awardId') is distinct from 'string' then return jsonb_build_object('state','invalid');end if;
  select c.* into candidate from msrc_research_archive.candidates(edition_key) c where c.award_id=(payload->>'awardId')::uuid;
  if not found then return jsonb_build_object('state','denied');end if;
  insert into msrc_research_archive.records(edition_key,award_id,owner_id,display_name,award_label,prepared_by)
  values(edition_key,candidate.award_id,candidate.owner_id,candidate.display_name,candidate.award_label,auth.uid())
  on conflict on constraint records_edition_key_award_id_key do nothing returning id into target;
  if target is null then return jsonb_build_object('state','conflict');end if;
  result:=jsonb_build_object('state','prepared');
 else
  if payload-array['recordId','expectedVersion']<>'{}'::jsonb or jsonb_typeof(payload->'recordId') is distinct from 'string'
   or jsonb_typeof(payload->'expectedVersion') is distinct from 'number' then return jsonb_build_object('state','invalid');end if;
  if not cfg.public_enabled then return jsonb_build_object('state','closed');end if;
  select * into item from msrc_research_archive.records r where r.edition_key=edition_key and r.id=(payload->>'recordId')::uuid;
  if not found then return jsonb_build_object('state','denied');end if;
  consent:=msrc_research_archive.latest_consent(item.id);
  if consent.version is distinct from (payload->>'expectedVersion')::integer or consent.granted is distinct from true then return jsonb_build_object('state','conflict');end if;
  if exists(select 1 from msrc_research_archive.publications p where p.record_id=item.id and p.consent_version=consent.version) then return jsonb_build_object('state','locked');end if;
  if not exists(select 1 from msrc_research_archive.candidates(edition_key) c where c.award_id=item.award_id and c.owner_id=item.owner_id) then
   return jsonb_build_object('state','conflict');end if;
  insert into msrc_research_archive.publications(record_id,consent_version,approved_by) values(item.id,consent.version,auth.uid());
  target:=item.id;
  result:=jsonb_build_object('state','published');
 end if;
 perform msrc_research_event.record(edition_key,'archive.staff.'||action,target,'{}'::jsonb);
 insert into msrc_research_archive.operations values(edition_key,auth.uid(),operation_id,input,result);
 return result;
exception when invalid_text_representation or numeric_value_out_of_range then return jsonb_build_object('state','invalid');
end $$;

create function msrc_research_archive.owner(edition text, action text, payload jsonb, operation uuid) returns jsonb
 language plpgsql security invoker set search_path='' as $$
declare cfg msrc_research_archive.settings%rowtype;item msrc_research_archive.records%rowtype;consent msrc_research_archive.consent_events%rowtype;
 previous msrc_research_archive.operations%rowtype;input bytea;result jsonb;permission boolean;
begin
 if not msrc_participant.ready() then return jsonb_build_object('state','closed');end if;
 if msrc_participant.observe_profile(edition) is null or not msrc_participant.age_proven(auth.uid()) then return jsonb_build_object('state','denied');end if;
 select * into cfg from msrc_research_archive.settings s where s.edition_key=edition;
 if action='list' then
  if not coalesce(cfg.enabled,false) and not exists(select 1 from msrc_research_archive.records r where r.edition_key=edition and r.owner_id=auth.uid()) then
   return jsonb_build_object('state','closed');end if;
  return jsonb_build_object('state','ready','enabled',coalesce(cfg.enabled,false),
   'records',(select coalesce(jsonb_agg(msrc_research_archive.snapshot(r) order by r.prepared_at desc,r.id),'[]'::jsonb)
    from msrc_research_archive.records r where r.edition_key=edition and r.owner_id=auth.uid()));
 end if;
 if action is distinct from 'consent' or operation is null or jsonb_typeof(payload) is distinct from 'object'
 or payload-array['recordId','expectedVersion','granted']<>'{}'::jsonb or jsonb_typeof(payload->'recordId') is distinct from 'string'
 or jsonb_typeof(payload->'expectedVersion') is distinct from 'number' or jsonb_typeof(payload->'granted') is distinct from 'boolean' then
  return jsonb_build_object('state','invalid');end if;
 perform pg_advisory_xact_lock(hashtextextended('research-event:'||edition,0));
 if not msrc_participant.ready() or msrc_participant.observe_profile(edition) is null or not msrc_participant.age_proven(auth.uid()) then
  return jsonb_build_object('state','denied');end if;
 input:=sha256(convert_to(jsonb_build_array(action,payload)::text,'UTF8'));
 select * into previous from msrc_research_archive.operations o where o.edition_key=edition and o.actor_id=auth.uid() and o.operation_id=operation;
 if found then return case when previous.input_hash=input then previous.result else jsonb_build_object('state','conflict') end;end if;
 select * into item from msrc_research_archive.records r where r.edition_key=edition and r.owner_id=auth.uid() and r.id=(payload->>'recordId')::uuid;
 if not found then return jsonb_build_object('state','denied');end if;
 consent:=msrc_research_archive.latest_consent(item.id);
 if coalesce(consent.version,0) is distinct from (payload->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
 permission:=(payload->>'granted')::boolean;
 if permission then
  if not exists(select 1 from msrc_research_archive.settings s where s.edition_key=edition and s.enabled) then return jsonb_build_object('state','closed');end if;
  if not exists(select 1 from msrc_research_archive.candidates(edition) c where c.award_id=item.award_id and c.owner_id=item.owner_id) then return jsonb_build_object('state','conflict');end if;
 end if;
 if coalesce(consent.granted,false)=permission then return jsonb_build_object('state','locked');end if;
 insert into msrc_research_archive.consent_events(record_id,version,granted,owner_id) values(item.id,coalesce(consent.version,0)+1,permission,auth.uid());
 perform msrc_research_event.record(edition,'archive.owner.consent',item.id,jsonb_build_object('granted',permission));
 result:=jsonb_build_object('state','saved');
 insert into msrc_research_archive.operations values(edition,auth.uid(),operation,input,result);
 return result;
exception when invalid_text_representation or numeric_value_out_of_range then return jsonb_build_object('state','invalid');
end $$;

create function public.msrc_research_archive_owner(edition_key text, session_claims jsonb, action text, payload jsonb, operation_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare saved text:=current_setting('request.jwt.claims',true);result jsonb;
begin
 perform msrc_abstracts.guard();perform msrc_registration.server_only();
 if not msrc_registration.bind_claims(session_claims) then return jsonb_build_object('state','denied');end if;
 begin result:=msrc_research_archive.owner(edition_key,action,payload,operation_id);
 exception when others then perform set_config('request.jwt.claims',coalesce(saved,''),true);raise;end;
 perform set_config('request.jwt.claims',coalesce(saved,''),true);
 return result;
end $$;

create function public.msrc_research_archive_public(edition_key text) returns jsonb
 language plpgsql volatile security definer set search_path='' as $$
#variable_conflict use_variable
begin
 perform msrc_registration.server_only();
 if not exists(select 1 from msrc_research_archive.settings s where s.edition_key=edition_key and s.enabled and s.public_enabled) then
  return jsonb_build_object('state','closed');end if;
 return jsonb_build_object('state','ready','winners',(
  select coalesce(jsonb_agg(jsonb_build_object('displayName',r.display_name,'awardLabel',r.award_label)
    order by r.award_label,r.display_name,r.id),'[]'::jsonb)
  from msrc_research_archive.records r
  cross join lateral msrc_research_archive.latest_consent(r.id) c
  join msrc_research_archive.publications p on p.record_id=r.id and p.consent_version=c.version
  where r.edition_key=edition_key and c.granted));
end $$;

revoke all on all functions in schema msrc_research_archive from public, anon, authenticated, service_role;
revoke all on function public.msrc_staff_research_archive(text,text,jsonb,uuid),public.msrc_research_archive_owner(text,jsonb,text,jsonb,uuid),
 public.msrc_research_archive_public(text) from public, anon, authenticated, service_role;
grant execute on function public.msrc_staff_research_archive(text,text,jsonb,uuid) to authenticated;
grant execute on function public.msrc_research_archive_owner(text,jsonb,text,jsonb,uuid),public.msrc_research_archive_public(text) to service_role;

commit;
