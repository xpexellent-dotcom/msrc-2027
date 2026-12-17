-- ABS-14/15, SEC-03/04, REV-06, PRV-05/06. Private stage-two material requests,
-- server-timed receipts and bounded, independently leased verification.
begin;

create table msrc_research_event.material_settings (
 edition_key text primary key references msrc_research_event.settings(edition_key),
 files_ready boolean not null default false
);
create table msrc_research_event.material_requests (
 id uuid primary key default gen_random_uuid(),
 allocation_id uuid not null references msrc_research_event.allocation_publications(allocation_id),
 deadline timestamptz not null check(isfinite(deadline)),
 instructions_en text not null,
 instructions_ar text not null,
 deliverables jsonb not null,
 actor_id uuid not null,
 created_at timestamptz not null default clock_timestamp()
);
create index research_material_requests_allocation on msrc_research_event.material_requests(allocation_id,created_at desc,id desc);
create table msrc_research_event.material_publications (
 request_id uuid primary key references msrc_research_event.material_requests(id),
 actor_id uuid not null,
 published_at timestamptz not null check(isfinite(published_at))
);
create table msrc_research_event.material_files (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references msrc_research_event.material_publications(request_id),
 deliverable_key text not null check(deliverable_key ~ '^[a-z][a-z0-9_-]{0,39}$'),
 version integer not null check(version>0),
 format text not null check(format in('pdf','pptx','docx')),
 name text not null,
 object_path text not null unique,
 mime text not null,
 byte_size bigint not null check(byte_size between 1 and 50000000),
 actor_id uuid not null,
 reserved_at timestamptz not null default clock_timestamp(),
 unique(request_id,deliverable_key,version)
);
create table msrc_research_event.material_receipts (
 file_id uuid primary key references msrc_research_event.material_files(id),
 object_id uuid not null,
 object_version text not null check(length(object_version)>0),
 finalized_at timestamptz not null check(isfinite(finalized_at))
);
create table msrc_research_event.material_scan_jobs (
 file_id uuid primary key references msrc_research_event.material_receipts(file_id),
 edition_key text not null references msrc_research_event.material_settings(edition_key),
 attempts smallint not null default 0 check(attempts between 0 and 3),
 eligible_at timestamptz not null default clock_timestamp(),
 lease_token uuid,
 lease_until timestamptz,
 check((lease_token is null)=(lease_until is null))
);
create index research_material_scan_due on msrc_research_event.material_scan_jobs(edition_key,eligible_at,file_id);
create table msrc_research_event.material_scan_results (
 file_id uuid primary key references msrc_research_event.material_receipts(file_id),
 verdict text not null check(verdict in('clean','rejected','failed')),
 content_hash text check(content_hash ~ '^[a-f0-9]{64}$'),
 finished_at timestamptz not null default clock_timestamp(),
 check((verdict='failed')=(content_hash is null))
);
do $$declare t text;begin
 foreach t in array array['material_settings','material_requests','material_publications','material_files','material_receipts','material_scan_jobs','material_scan_results'] loop
  execute format('alter table msrc_research_event.%I enable row level security',t);
  execute format('alter table msrc_research_event.%I force row level security',t);
  execute format('revoke all on msrc_research_event.%I from public,anon,authenticated,service_role',t);
  if t not in('material_settings','material_scan_jobs') then
   execute format('create trigger research_material_append_only before insert or update or delete on msrc_research_event.%I for each row execute function msrc_staff.audit_immutable()',t);
   execute format('create trigger research_material_no_truncate before truncate on msrc_research_event.%I for each statement execute function msrc_staff.audit_immutable()',t);
  end if;
 end loop;
end$$;

do $storage$
begin
 if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
  raise notice 'Storage unavailable; research stage-two bucket remains unprovisioned.';
  return;
 end if;
 execute $bucket$insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values('msrc-research-final-materials','msrc-research-final-materials',false,50000000,
  array['application/pdf','application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])$bucket$;
 execute $policy$create policy research_material_no_client_objects on storage.objects as restrictive for all to anon,authenticated
  using(bucket_id<>'msrc-research-final-materials') with check(bucket_id<>'msrc-research-final-materials')$policy$;
end$storage$;

create function msrc_research_event.material_mime(format text) returns text
 language sql immutable security invoker set search_path='' as $$
 select case format when 'pdf' then 'application/pdf'
  when 'pptx' then 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  when 'docx' then 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' end;
$$;
create function msrc_research_event.material_ready(edition text) returns boolean
 language plpgsql stable security invoker set search_path='' as $$
declare
 storage_buckets regclass:=to_regclass('storage.buckets');
 bucket_ready boolean;
begin
 if storage_buckets is null or to_regclass('storage.objects') is null or not exists(
  select 1 from msrc_research_event.material_settings m join msrc_research_event.settings s on s.edition_key=m.edition_key
  where m.edition_key=edition and m.files_ready and s.enabled and s.evidence_ready) then return false;end if;
 -- Some local stacks omit Storage. Resolve its relation before planning the query.
 execute format($query$select exists(select 1 from %s
  where id='msrc-research-final-materials' and not public)$query$,storage_buckets) into bucket_ready;
 return bucket_ready;
end;
$$;
create function msrc_research_event.material_object(f msrc_research_event.material_files) returns jsonb
 language plpgsql stable security invoker set search_path='' as $$
declare
 storage_objects regclass:=to_regclass('storage.objects');
 storage_buckets regclass:=to_regclass('storage.buckets');
 result jsonb;
begin
 if f.id is null or storage_objects is null or storage_buckets is null then return null;end if;
 -- Storage metadata is read-only here. A reservation binds a generated object
 -- name, exact MIME and size, and a receipt additionally binds its ID/version.
 execute format($query$select jsonb_build_object('id',o.id,'version',o.version::text)
  from %s o join %s b on b.id=o.bucket_id
  where o.bucket_id='msrc-research-final-materials' and not b.public and o.name=$1
  and o.id is not null and nullif(o.version::text,'') is not null
  and o.metadata->>'size'=$2 and o.metadata->>'mimetype'=$3$query$,storage_objects,storage_buckets)
 into result using f.object_path,f.byte_size::text,f.mime;
 return result;
end$$;
create function msrc_research_event.material_object_matches(f msrc_research_event.material_files,r msrc_research_event.material_receipts) returns boolean
 language sql stable security invoker set search_path='' as $$
 select coalesce(msrc_research_event.material_object(f)=jsonb_build_object('id',r.object_id,'version',r.object_version),false);
$$;
create function msrc_research_event.material_configuration_valid(items jsonb) returns boolean
 language plpgsql immutable security invoker set search_path='' as $$
begin
 if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 5 then return false;end if;
 if exists(select 1 from jsonb_array_elements(items) d where jsonb_typeof(d) is distinct from 'object') then return false;end if;
 if exists(select 1 from jsonb_array_elements(items) d where d-array['key','labelEn','labelAr','formats','maxBytes']<>'{}'::jsonb
  or jsonb_typeof(d->'key') is distinct from 'string' or d->>'key' !~ '^[a-z][a-z0-9_-]{0,39}$'
  or exists(select 1 from unnest(array['labelEn','labelAr']) k where jsonb_typeof(d->k) is distinct from 'string'
   or coalesce(length(msrc_research_event.presentation_session_label(d->>k)),0) not between 1 and 160)
  or jsonb_typeof(d->'maxBytes') is distinct from 'number' or d->>'maxBytes' !~ '^[1-9][0-9]{0,7}$'
  or jsonb_typeof(d->'formats') is distinct from 'array') then return false;end if;
 if exists(select 1 from jsonb_array_elements(items) d where (d->>'maxBytes')::integer>50000000
  or jsonb_array_length(d->'formats') not between 1 and 3
  or (select count(distinct v) from jsonb_array_elements(d->'formats') v)<>jsonb_array_length(d->'formats')
  or exists(select 1 from jsonb_array_elements_text(d->'formats') v where msrc_research_event.material_mime(v) is null))
  or (select count(distinct d->>'key') from jsonb_array_elements(items) d)<>jsonb_array_length(items) then return false;end if;
 return true;
end$$;
create function msrc_research_event.material_file_projection(f msrc_research_event.material_files) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',f.id,'version',f.version,'name',f.name,'size',f.byte_size,'mime',f.mime,
  'state',coalesce(c.verdict,case when r.file_id is null then 'reserved' else 'pending' end),
  'finalizedAt',to_char(r.finalized_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
 from msrc_research_event.material_files data
 left join msrc_research_event.material_receipts r on r.file_id=data.id
 left join msrc_research_event.material_scan_results c on c.file_id=data.id where data.id=f.id;
$$;
create function msrc_research_event.material_request_projection(req uuid,uploads_enabled boolean) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',r.id,'deadline',to_char(r.deadline at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'instructionsEn',r.instructions_en,'instructionsAr',r.instructions_ar,'open',uploads_enabled and p.request_id is not null and clock_timestamp()<r.deadline,
  'deliverables',(select coalesce(jsonb_agg(d.item||jsonb_build_object(
    'version',coalesce(f.version,0),'latest',msrc_research_event.material_file_projection(f),
    'clean',msrc_research_event.material_file_projection(c)) order by d.sequence),'[]'::jsonb)
   from jsonb_array_elements(r.deliverables) with ordinality d(item,sequence)
   left join lateral (select x.* from msrc_research_event.material_files x
    where x.request_id=r.id and x.deliverable_key=d.item->>'key' order by x.version desc limit 1) f on true
   left join lateral (select x.* from msrc_research_event.material_files x
    join msrc_research_event.material_scan_results scan on scan.file_id=x.id and scan.verdict='clean'
    where x.request_id=r.id and x.deliverable_key=d.item->>'key' order by x.version desc limit 1) c on true))
 from msrc_research_event.material_requests r left join msrc_research_event.material_publications p on p.request_id=r.id where r.id=req;
$$;
create function msrc_research_event.material_list(edition text,owner uuid) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('state','ready','uploadsEnabled',flags.ready,'entries',(
  select coalesce(jsonb_agg((jsonb_build_object('submissionId',s.id,'expectedVersion',s.version,'allocationId',a.id,'format',a.format,
   'request',msrc_research_event.material_request_projection(opened.id,flags.ready))
   ||case when owner is null then jsonb_build_object('draft',msrc_research_event.material_request_projection(draft.id,false)) else '{}'::jsonb end)
   order by s.reference,s.id),'[]'::jsonb)
  from msrc_abstracts.submissions s
  join lateral msrc_research_event.published_allocation(s.id,s.version) a on a.id is not null
  left join lateral (select r.id from msrc_research_event.material_requests r
    join msrc_research_event.material_publications p on p.request_id=r.id
    where r.allocation_id=a.id order by p.published_at desc,r.id desc limit 1) opened on true
  left join lateral (select r.id from msrc_research_event.material_requests r
    where owner is null and r.allocation_id=a.id order by r.created_at desc,r.id desc limit 1) draft on draft.id is distinct from opened.id
  where s.edition_key=edition and msrc_research_event.accepted(s)
  and (owner is null or (s.actor_id=owner and opened.id is not null))))
 from (select msrc_research_event.material_ready(edition) ready) flags;
$$;

create function msrc_research_event.material_read(edition text,owner uuid,file uuid) returns jsonb
 language plpgsql stable security invoker set search_path='' as $$
declare f msrc_research_event.material_files%rowtype; r msrc_research_event.material_receipts%rowtype;
begin
 select x.* into f from msrc_research_event.material_files x
 join msrc_research_event.material_requests q on q.id=x.request_id
 join msrc_research_event.material_publications p on p.request_id=q.id
 join msrc_research_event.allocations a on a.id=q.allocation_id
 join msrc_abstracts.submissions s on s.id=a.submission_id and s.version=a.submission_version
 join msrc_research_event.material_scan_results c on c.file_id=x.id and c.verdict='clean'
 where x.id=file and s.edition_key=edition and (owner is null or owner=s.actor_id)
 and msrc_research_event.accepted(s) and a.id=(msrc_research_event.published_allocation(s.id,s.version)).id
 and q.id=(select latest.id from msrc_research_event.material_requests latest join msrc_research_event.material_publications v on v.request_id=latest.id
  where latest.allocation_id=a.id order by v.published_at desc,latest.id desc limit 1)
 and not exists(select 1 from msrc_research_event.material_files newer
  join msrc_research_event.material_scan_results verdict on verdict.file_id=newer.id and verdict.verdict='clean'
  where newer.request_id=x.request_id and newer.deliverable_key=x.deliverable_key and newer.version>x.version);
 if f.id is null then return jsonb_build_object('state','not_found');end if;
 select * into r from msrc_research_event.material_receipts x where x.file_id=f.id;
 if not msrc_research_event.material_object_matches(f,r) then return jsonb_build_object('state','not_found');end if;
 return jsonb_build_object('state','available','fileId',f.id,'bucket','msrc-research-final-materials','path',f.object_path,'name',f.name);
end$$;

create function msrc_research_event.material_current_request(allocation uuid) returns uuid
 language sql stable security invoker set search_path='' as $$
 select q.id from msrc_research_event.material_requests q join msrc_research_event.material_publications p on p.request_id=q.id
 where q.allocation_id=allocation order by p.published_at desc,q.id desc limit 1;
$$;

create function public.msrc_staff_research_materials(edition_key text,action text,payload jsonb,operation_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 s msrc_abstracts.submissions%rowtype;
 request msrc_research_event.material_requests%rowtype;
 old msrc_research_event.operations%rowtype;
 input bytea;
 result jsonb;
 attachment uuid;
 due timestamptz;
 checked_at timestamptz;
 approved_items jsonb;
 instruction_en text;
 instruction_ar text;
begin
 perform msrc_abstracts.guard();
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 if action='list' then return msrc_research_event.material_list(edition_key,null);end if;
 if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>32000 then return jsonb_build_object('state','invalid');end if;
 if action='file_read' then
  if payload-array['fileId']<>'{}'::jsonb or jsonb_typeof(payload->'fileId') is distinct from 'string' then
   return jsonb_build_object('state','invalid');
  end if;
  return msrc_research_event.material_read(edition_key,null,(payload->>'fileId')::uuid);
 end if;
 if coalesce(action,'') not in('prepare_request','publish_request') or operation_id is null
  or jsonb_typeof(payload->'submissionId') is distinct from 'string' or jsonb_typeof(payload->'allocationId') is distinct from 'string'
  or jsonb_typeof(payload->'expectedVersion') is distinct from 'number' then return jsonb_build_object('state','invalid');end if;

 perform pg_advisory_xact_lock(hashtextextended('research-event:'||edition_key,0));
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 input:=sha256(convert_to(jsonb_build_array('staff.material.'||action,payload)::text,'UTF8'));
 select * into old from msrc_research_event.operations o where o.edition_key=edition_key and o.actor_id=auth.uid() and o.operation_id=operation_id;
 if found then
  if old.input_hash<>input then return jsonb_build_object('state','conflict');end if;
  return old.result;
 end if;
 perform 1 from msrc_research_event.material_settings m where m.edition_key=edition_key for share;
 if not msrc_research_event.material_ready(edition_key) then return jsonb_build_object('state','closed');end if;
 select * into s from msrc_abstracts.submissions q where q.id=(payload->>'submissionId')::uuid and q.edition_key=edition_key for update;
 if not found or not msrc_research_event.accepted(s) then return jsonb_build_object('state','denied');end if;
 attachment:=(payload->>'allocationId')::uuid;
 if s.version is distinct from (payload->>'expectedVersion')::integer or attachment is distinct from (msrc_research_event.published_allocation(s.id,s.version)).id then
  return jsonb_build_object('state','conflict');
 end if;
 checked_at:=clock_timestamp();
 if action='prepare_request' then
  if payload-array['submissionId','expectedVersion','allocationId','deadline','deliverables','instructionsEn','instructionsAr']<>'{}'::jsonb
   or coalesce(payload->>'deadline','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,3})?Z$'
   or jsonb_typeof(payload->'instructionsEn') is distinct from 'string' or jsonb_typeof(payload->'instructionsAr') is distinct from 'string'
   or not msrc_research_event.material_configuration_valid(payload->'deliverables') then return jsonb_build_object('state','invalid');end if;
  due:=(payload->>'deadline')::timestamptz;
  instruction_en:=btrim(payload->>'instructionsEn',U&'\0009\000a\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\202f\205f\3000\feff');
  instruction_ar:=btrim(payload->>'instructionsAr',U&'\0009\000a\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\202f\205f\3000\feff');
  if due<=checked_at or length(instruction_en) not between 1 and 2000 or length(instruction_ar) not between 1 and 2000
   or instruction_en ~ U&'[\0001-\0008\000b\000c\000e-\001f\007f-\009f\2028\2029]'
   or instruction_ar ~ U&'[\0001-\0008\000b\000c\000e-\001f\007f-\009f\2028\2029]' then
   return jsonb_build_object('state','invalid');
  end if;
  select jsonb_agg(item||jsonb_build_object('labelEn',msrc_research_event.presentation_session_label(item->>'labelEn'),
   'labelAr',msrc_research_event.presentation_session_label(item->>'labelAr')) order by seq) into approved_items
   from jsonb_array_elements(payload->'deliverables') with ordinality d(item,seq);
  insert into msrc_research_event.material_requests(allocation_id,deadline,instructions_en,instructions_ar,deliverables,actor_id)
  values(attachment,due,instruction_en,instruction_ar,approved_items,auth.uid()) returning * into request;
  result:=jsonb_build_object('state','prepared');
 else
  if payload-array['submissionId','expectedVersion','allocationId','requestId']<>'{}'::jsonb
   or jsonb_typeof(payload->'requestId') is distinct from 'string' then return jsonb_build_object('state','invalid');end if;
  select * into request from msrc_research_event.material_requests q where q.allocation_id=attachment order by q.created_at desc,q.id desc limit 1;
  if request.id is distinct from (payload->>'requestId')::uuid then return jsonb_build_object('state','conflict');end if;
  if checked_at>=request.deadline then return jsonb_build_object('state','closed');end if;
  if msrc_research_event.material_current_request(attachment)=request.id then return jsonb_build_object('state','locked');end if;
  insert into msrc_research_event.material_publications values(request.id,auth.uid(),checked_at);
  result:=jsonb_build_object('state','published');
 end if;
 perform msrc_research_event.record(edition_key,'staff.material.'||action,request.id,jsonb_build_object('operationId',operation_id));
 insert into msrc_research_event.operations values(edition_key,auth.uid(),operation_id,input,result);
 return result;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range or check_violation or not_null_violation then
 return jsonb_build_object('state','invalid');
end$$;

create function msrc_research_event.material_owner(edition text,action text,payload jsonb,operation uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare
 s msrc_abstracts.submissions%rowtype;
 request msrc_research_event.material_requests%rowtype;
 f msrc_research_event.material_files%rowtype;
 old msrc_research_event.operations%rowtype;
 input bytea;
 result jsonb;
 pinned jsonb;
 deliverable jsonb;
 requested_file uuid;
 requested_request uuid;
 slot text;
 version integer;
 current_version integer;
 filename text;
 file_format text;
 byte_size bigint;
 finalized timestamptz;
begin
 perform 1 from msrc_authorization.account_access a where a.actor_id=auth.uid() for share;
 perform 1 from auth.users u where u.id=auth.uid() for share;
 if not msrc_participant.ready() then return jsonb_build_object('state','closed');end if;
 if msrc_participant.observe_profile(edition) is null or not msrc_participant.age_proven(auth.uid()) then return jsonb_build_object('state','denied');end if;
 if action='list' then return msrc_research_event.material_list(edition,auth.uid());end if;
 if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>4096 then return jsonb_build_object('state','invalid');end if;
 if action='file_read' then
  if payload-array['fileId']<>'{}'::jsonb or jsonb_typeof(payload->'fileId') is distinct from 'string' then return jsonb_build_object('state','invalid');end if;
  return msrc_research_event.material_read(edition,auth.uid(),(payload->>'fileId')::uuid);
 end if;
 if coalesce(action,'') not in('reserve','finalize') or operation is null or jsonb_typeof(payload->'expectedVersion') is distinct from 'number'
  or (payload->>'expectedVersion') !~ '^(0|[1-9][0-9]{0,9})$' then return jsonb_build_object('state','invalid');end if;
 version:=(payload->>'expectedVersion')::integer;
 if action='reserve' then
  if payload-array['requestId','deliverableKey','expectedVersion','name','size','mime']<>'{}'::jsonb
   or jsonb_typeof(payload->'requestId') is distinct from 'string' or jsonb_typeof(payload->'deliverableKey') is distinct from 'string'
   or jsonb_typeof(payload->'name') is distinct from 'string' or jsonb_typeof(payload->'mime') is distinct from 'string'
   or jsonb_typeof(payload->'size') is distinct from 'number' or (payload->>'size') !~ '^[1-9][0-9]{0,7}$' then return jsonb_build_object('state','invalid');end if;
  requested_request:=(payload->>'requestId')::uuid;
  slot:=payload->>'deliverableKey';
  filename:=payload->>'name';
  file_format:=lower(substring(filename from '[.]([a-zA-Z0-9]+)$'));
  byte_size:=(payload->>'size')::bigint;
  if slot !~ '^[a-z][a-z0-9_-]{0,39}$' or length(filename) not between 5 and 180 or filename !~ '^.+[.][a-zA-Z]+$'
   or filename is distinct from msrc_research_event.presentation_session_label(filename)
   or position('/' in filename)>0 or position(chr(92) in filename)>0
   or payload->>'mime' is distinct from msrc_research_event.material_mime(file_format) then return jsonb_build_object('state','invalid');end if;
 else
  if payload-array['fileId','expectedVersion']<>'{}'::jsonb or jsonb_typeof(payload->'fileId') is distinct from 'string'
   or version<1 then return jsonb_build_object('state','invalid');end if;
  requested_file:=(payload->>'fileId')::uuid;
 end if;

 perform pg_advisory_xact_lock(hashtextextended('research-event:'||edition,0));
 if not msrc_participant.ready() or msrc_participant.observe_profile(edition) is null or not msrc_participant.age_proven(auth.uid()) then
  return jsonb_build_object('state','denied');
 end if;
 if action='finalize' then
  select * into f from msrc_research_event.material_files x where x.id=requested_file and x.actor_id=auth.uid();
  if f.id is null then return jsonb_build_object('state','denied');end if;
  requested_request:=f.request_id;
  slot:=f.deliverable_key;
 end if;
 select q.* into request from msrc_research_event.material_requests q
  join msrc_research_event.material_publications p on p.request_id=q.id
  join msrc_research_event.allocations a on a.id=q.allocation_id
  join msrc_abstracts.submissions entry on entry.id=a.submission_id and entry.version=a.submission_version
  where q.id=requested_request and entry.edition_key=edition and entry.actor_id=auth.uid();
 if request.id is null then return jsonb_build_object('state','denied');end if;
 select entry.* into s from msrc_abstracts.submissions entry join msrc_research_event.allocations a on a.submission_id=entry.id
  where a.id=request.allocation_id for update of entry;
 if not found or not msrc_research_event.accepted(s) then return jsonb_build_object('state','denied');end if;
 if request.allocation_id is distinct from (msrc_research_event.published_allocation(s.id,s.version)).id
  or request.id is distinct from msrc_research_event.material_current_request(request.allocation_id) then return jsonb_build_object('state','conflict');end if;
 input:=sha256(convert_to(jsonb_build_array('participant.material.'||action,payload)::text,'UTF8'));
 select * into old from msrc_research_event.operations o where o.edition_key=edition and o.actor_id=auth.uid() and o.operation_id=operation;
 if found then
  if old.input_hash<>input then return jsonb_build_object('state','conflict');end if;
  if action='finalize' then return old.result;end if;
 end if;
 perform 1 from msrc_research_event.material_settings m where m.edition_key=edition for share;
 if not msrc_research_event.material_ready(edition) then return jsonb_build_object('state','closed');end if;
 if clock_timestamp()>=request.deadline then return jsonb_build_object('state','expired');end if;
 select coalesce(max(x.version),0) into current_version from msrc_research_event.material_files x
  where x.request_id=request.id and x.deliverable_key=slot;
 if action='reserve' then
  if old.operation_id is not null then
   select * into f from msrc_research_event.material_files x where x.id=(old.result->>'fileId')::uuid;
   if f.version is distinct from current_version then return jsonb_build_object('state','conflict');end if;
   if exists(select 1 from msrc_research_event.material_receipts r where r.file_id=f.id) then return jsonb_build_object('state','locked');end if;
   return old.result;
  end if;
  if version<>current_version then return jsonb_build_object('state','conflict');end if;
  select item into deliverable from jsonb_array_elements(request.deliverables) item where item->>'key'=slot;
  if deliverable is null or not coalesce((deliverable->'formats') ? file_format,false)
   or byte_size>(deliverable->>'maxBytes')::bigint then return jsonb_build_object('state','invalid');end if;
  requested_file:=gen_random_uuid();
  insert into msrc_research_event.material_files(id,request_id,deliverable_key,version,format,name,object_path,mime,byte_size,actor_id)
   values(requested_file,request.id,slot,current_version+1,file_format,filename,request.id::text||'/'||requested_file::text||'.'||file_format,
    payload->>'mime',byte_size,auth.uid()) returning * into f;
  result:=jsonb_build_object('state','reserved','fileId',f.id,'version',f.version,'bucket','msrc-research-final-materials','path',f.object_path);
 else
  if f.version<>current_version or version<>current_version then return jsonb_build_object('state','conflict');end if;
  if exists(select 1 from msrc_research_event.material_receipts r where r.file_id=f.id) then return jsonb_build_object('state','locked');end if;
  pinned:=msrc_research_event.material_object(f);
  finalized:=clock_timestamp();
  if finalized>=request.deadline then return jsonb_build_object('state','expired');end if;
  if pinned is null then return jsonb_build_object('state','unavailable');end if;
  insert into msrc_research_event.material_receipts values(f.id,(pinned->>'id')::uuid,pinned->>'version',finalized);
  insert into msrc_research_event.material_scan_jobs(file_id,edition_key) values(f.id,edition);
  result:=jsonb_build_object('state','submitted','fileId',f.id,'version',f.version,
   'finalizedAt',to_char(finalized at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 end if;
 perform msrc_research_event.record(edition,'participant.material.'||action,f.id,jsonb_build_object('operationId',operation));
 insert into msrc_research_event.operations values(edition,auth.uid(),operation,input,result);
 return result;
exception when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
 return jsonb_build_object('state','invalid');
end$$;

create function public.msrc_research_materials(edition_key text,session_claims jsonb,action text,payload jsonb,operation_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare saved text:=current_setting('request.jwt.claims',true);result jsonb;
begin
 perform msrc_abstracts.guard();perform msrc_registration.server_only();
 if not msrc_registration.bind_claims(session_claims) then return jsonb_build_object('state','denied');end if;
 begin result:=msrc_research_event.material_owner(edition_key,action,payload,operation_id);
 exception when others then perform set_config('request.jwt.claims',coalesce(saved,''),true);raise;end;
 perform set_config('request.jwt.claims',coalesce(saved,''),true);
 return result;
end$$;

create function msrc_research_event.material_scan_audit(edition text,event_name text,file uuid,details jsonb) returns void
 language sql security invoker set search_path='' as $$
 insert into msrc_research_event.audit(edition_key,event,target_id,details) values(edition,event_name,file,details);
$$;

create function public.msrc_research_material_scan_claim(edition_key text) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 job msrc_research_event.material_scan_jobs%rowtype;
 f msrc_research_event.material_files%rowtype;
 receipt msrc_research_event.material_receipts%rowtype;
 checked_at timestamptz;
 lease uuid;
begin
 perform msrc_abstracts.guard();perform msrc_registration.server_only();
 perform 1 from msrc_research_event.material_settings s where s.edition_key=edition_key for share;
 if not msrc_research_event.material_ready(edition_key) then return jsonb_build_object('state','closed');end if;
 -- Claims are serialized per job. An abandoned or timed-out lease will become
 -- eligible again. Limit cleanup in one invocation to keep workers bounded.
 for skipped in 1..10 loop
  checked_at:=clock_timestamp();
  select q.* into job from msrc_research_event.material_scan_jobs q where q.edition_key=edition_key
   and q.eligible_at<=checked_at and coalesce(q.lease_until,'-infinity'::timestamptz)<=checked_at
   and not exists(select 1 from msrc_research_event.material_scan_results r where r.file_id=q.file_id)
   order by q.eligible_at,q.file_id limit 1 for update of q skip locked;
  if not found then return jsonb_build_object('state','empty');end if;
  if exists(select 1 from msrc_research_event.material_scan_results r where r.file_id=job.file_id) then continue;end if;
  select * into f from msrc_research_event.material_files q where q.id=job.file_id;
  select * into receipt from msrc_research_event.material_receipts q where q.file_id=job.file_id;
  if job.attempts>=3 or not msrc_research_event.material_object_matches(f,receipt) then
   insert into msrc_research_event.material_scan_results(file_id,verdict) values(job.file_id,'failed');
   perform msrc_research_event.material_scan_audit(edition_key,'material.scan_failed',job.file_id,jsonb_build_object('attempts',job.attempts));
   continue;
  end if;
  lease:=gen_random_uuid();
  update msrc_research_event.material_scan_jobs q set attempts=q.attempts+1,lease_token=lease,lease_until=checked_at+interval '2 minutes'
   where q.file_id=job.file_id;
  return jsonb_build_object('state','claimed','fileId',f.id,'leaseToken',lease,'bucket','msrc-research-final-materials',
   'path',f.object_path,'size',f.byte_size,'mime',f.mime,'format',f.format);
 end loop;
 return jsonb_build_object('state','empty');
end$$;

create function public.msrc_research_material_scan_finish(edition_key text,file_id uuid,lease_token uuid,verdict text,sha256 text) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 job msrc_research_event.material_scan_jobs%rowtype;
 previous msrc_research_event.material_scan_results%rowtype;
 f msrc_research_event.material_files%rowtype;
 receipt msrc_research_event.material_receipts%rowtype;
 checked_at timestamptz;
 result_state text;
 stored_hash text;
begin
 perform msrc_abstracts.guard();perform msrc_registration.server_only();
 if file_id is null or lease_token is null or coalesce(verdict,'') not in('clean','rejected','retry')
  or (verdict='retry' and sha256 is not null) or (verdict<>'retry' and coalesce(sha256,'') !~ '^[a-f0-9]{64}$') then
  return jsonb_build_object('state','invalid');
 end if;
 perform 1 from msrc_research_event.material_settings s where s.edition_key=edition_key for share;
 if not msrc_research_event.material_ready(edition_key) then return jsonb_build_object('state','closed');end if;
 select q.* into job from msrc_research_event.material_scan_jobs q where q.edition_key=edition_key and q.file_id=file_id for update;
 if not found or job.lease_token is distinct from lease_token then return jsonb_build_object('state','conflict');end if;
 select * into previous from msrc_research_event.material_scan_results q where q.file_id=file_id;
 if found then
  if previous.verdict='failed' then return jsonb_build_object('state','failed');end if;
  if previous.verdict=verdict and previous.content_hash=sha256 then return jsonb_build_object('state','updated');end if;
  return jsonb_build_object('state','conflict');
 end if;
 checked_at:=clock_timestamp();
 if checked_at>=job.lease_until then return jsonb_build_object('state','conflict');end if;
 select * into f from msrc_research_event.material_files q where q.id=file_id;
 select * into receipt from msrc_research_event.material_receipts q where q.file_id=file_id;
 if not msrc_research_event.material_object_matches(f,receipt) or (verdict='retry' and job.attempts>=3) then
  verdict:='failed';
  result_state:='failed';
 elsif verdict='retry' then
  update msrc_research_event.material_scan_jobs q set eligible_at=checked_at+make_interval(secs=>15*job.attempts),
   lease_token=null,lease_until=null where q.file_id=file_id;
  perform msrc_research_event.material_scan_audit(edition_key,'material.scan_retry',file_id,jsonb_build_object('attempts',job.attempts));
  return jsonb_build_object('state','retry');
 else
  stored_hash:=sha256;
  result_state:='updated';
 end if;
 insert into msrc_research_event.material_scan_results(file_id,verdict,content_hash) values(file_id,verdict,stored_hash);
 perform msrc_research_event.material_scan_audit(edition_key,'material.scan_finished',file_id,jsonb_build_object('state',verdict,'attempts',job.attempts));
 return jsonb_build_object('state',result_state);
end$$;

revoke all on function msrc_research_event.material_mime(text),msrc_research_event.material_ready(text),
 msrc_research_event.material_object(msrc_research_event.material_files),
 msrc_research_event.material_object_matches(msrc_research_event.material_files,msrc_research_event.material_receipts),
 msrc_research_event.material_configuration_valid(jsonb),msrc_research_event.material_file_projection(msrc_research_event.material_files),
 msrc_research_event.material_request_projection(uuid,boolean),msrc_research_event.material_list(text,uuid),
 msrc_research_event.material_read(text,uuid,uuid),msrc_research_event.material_current_request(uuid),
 msrc_research_event.material_owner(text,text,jsonb,uuid),
 msrc_research_event.material_scan_audit(text,text,uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.msrc_staff_research_materials(text,text,jsonb,uuid),
 public.msrc_research_materials(text,jsonb,text,jsonb,uuid),public.msrc_research_material_scan_claim(text),
 public.msrc_research_material_scan_finish(text,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.msrc_staff_research_materials(text,text,jsonb,uuid) to authenticated;
grant execute on function public.msrc_research_materials(text,jsonb,text,jsonb,uuid),public.msrc_research_material_scan_claim(text),
 public.msrc_research_material_scan_finish(text,uuid,uuid,text,text) to service_role;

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
