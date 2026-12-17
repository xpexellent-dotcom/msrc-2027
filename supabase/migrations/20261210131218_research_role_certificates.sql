-- CRT-03/04, DAT-02 and PRV-05/06. Independent research presenter and reviewer
-- eligibility and sign-off with durable release into existing certificate jobs.
begin;

alter table msrc_certificates.templates drop constraint templates_kind_check,
 add constraint templates_kind_check check(kind in('conference','workshop','research_presenter','research_reviewer'));
alter table msrc_certificates.certificates drop constraint certificates_kind_check, drop constraint certificates_check,
 add constraint certificates_kind_check check(kind in('conference','workshop','research_presenter','research_reviewer')),
 add constraint certificates_workshop_scope_check check((kind='workshop')=(workshop_id is not null));
create unique index certificate_current_research_role on msrc_certificates.certificates(edition_key,actor_id,kind)
 where kind in('research_presenter','research_reviewer') and status in('pending','issued');

create table msrc_certificates.research_role_gates (
 edition_key text not null references msrc_authorization.edition_config(edition_key),
 role text not null check(role in('research_presenter','research_reviewer')),
 enabled boolean not null default false,
 primary key(edition_key,role)
);
create table msrc_certificates.research_role_policies (
 edition_key text not null references msrc_authorization.edition_config(edition_key),
 role text not null check(role in('research_presenter','research_reviewer')),
 version integer not null check(version>0),
 attendance_rule text not null check(attendance_rule in('none_required','one_day','both_days')),
 required_reviews integer,
 actor_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(edition_key,role,version),
 check((role='research_presenter' and required_reviews is null) or
  (role='research_reviewer' and required_reviews is not null and required_reviews between 1 and 1000))
);
create table msrc_certificates.research_role_signoffs (
 edition_key text not null references msrc_authorization.edition_config(edition_key),
 role text not null check(role in('research_presenter','research_reviewer')),
 recipient_id uuid not null,
 version integer not null check(version>0),
 signed boolean not null,
 proof_hash text check(proof_hash ~ '^[a-f0-9]{64}$'),
 evidence text not null check(length(evidence) between 1 and 1000),
 actor_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(edition_key,role,recipient_id,version),
 check(signed=(proof_hash is not null))
);
create table msrc_certificates.research_role_batches (
 id uuid primary key default gen_random_uuid(),
 edition_key text not null references msrc_authorization.edition_config(edition_key),
 role text not null check(role in('research_presenter','research_reviewer')),
 policy_version integer not null,
 template_id uuid not null references msrc_certificates.templates(id),
 template_version integer not null check(template_version>0),
 recipient_ids uuid[] not null check(cardinality(recipient_ids) between 1 and 200),
 preview jsonb not null check(jsonb_typeof(preview)='object'),
 actor_id uuid not null,
 prepared_at timestamptz not null default clock_timestamp(),
 foreign key(edition_key,role,policy_version) references msrc_certificates.research_role_policies(edition_key,role,version)
);
create index research_role_batches_edition on msrc_certificates.research_role_batches(edition_key,prepared_at,id);
create table msrc_certificates.research_role_releases (
 preview_id uuid primary key references msrc_certificates.research_role_batches(id),
 batch_id uuid not null unique references msrc_certificates.batches(id)
);
do $$declare t text;begin
 foreach t in array array['research_role_gates','research_role_policies','research_role_signoffs','research_role_batches','research_role_releases'] loop
  execute format('alter table msrc_certificates.%I enable row level security',t);
  execute format('alter table msrc_certificates.%I force row level security',t);
  execute format('revoke all on msrc_certificates.%I from public,anon,authenticated,service_role',t);
  if t<>'research_role_gates' then
   execute format('create trigger research_certificate_append_only before insert or update or delete on msrc_certificates.%I for each row execute function msrc_staff.audit_immutable()',t);
   execute format('create trigger research_certificate_no_truncate before truncate on msrc_certificates.%I for each statement execute function msrc_staff.audit_immutable()',t);
  end if;
 end loop;
end$$;

create function msrc_certificates.is_research_role(role text) returns boolean
 language sql immutable security invoker set search_path='' as $$
 select coalesce(role in('research_presenter','research_reviewer'),false);
$$;

create function msrc_certificates.research_role_guard(edition text) returns void
 language plpgsql security invoker set search_path='' as $$
begin
 -- Attendance, certificate and research mutations already serialize on these
 -- locks. Take them in this order for release and the generation finish.
 perform msrc_certificates.guard(edition);
 perform pg_advisory_xact_lock(hashtextextended('research-event:'||edition,0));
 perform 1 from msrc_abstracts.settings s where s.edition_key=edition for update;
 perform 1 from msrc_certificates.research_role_gates g where g.edition_key=edition for share;
end$$;

create function msrc_certificates.research_role_policy(edition text,role text) returns msrc_certificates.research_role_policies
 language sql stable security invoker set search_path='' as $$
 select p.* from msrc_certificates.research_role_policies p where p.edition_key=$1 and p.role=$2 order by p.version desc limit 1;
$$;

create function msrc_certificates.research_role_ready(edition text,role text) returns boolean
 language sql stable security invoker set search_path='' as $$
 select msrc_participant.ready() and exists(select 1 from msrc_certificates.research_role_gates g
  join msrc_certificates.settings s on s.edition_key=g.edition_key
  where g.edition_key=$1 and g.role=$2 and g.enabled and s.enabled
  and s.download_retention_days is not null and s.verification_retention_days is not null);
$$;

create function msrc_certificates.research_role_reviewer_proof(edition text,actor uuid) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_array(a.id,a.version,a.submission_id,a.submission_version,a.rubric_version) order by a.id),'[]'::jsonb)
 from msrc_abstracts.assignments a
 join msrc_abstracts.submissions s on s.id=a.submission_id and s.version=a.submission_version and s.edition_key=a.edition_key
 join msrc_abstracts.snapshots snap on snap.submission_id=s.id and snap.version=s.version
 join msrc_abstracts.settings_versions settings on settings.edition_key=a.edition_key and settings.version=a.rubric_version
 join msrc_abstracts.scorecard_versions v on v.assignment_id=a.id and v.version=a.version and v.completed and v.scorecard=a.scorecard
 where a.edition_key=$1 and a.reviewer_id=$2 and a.status='completed' and s.finalized_at is not null
  and s.status not in('draft','withdrawn')
  and msrc_abstracts.reviewer_eligible($1,$2) and not msrc_abstracts.has_conflict($1,s.id,$2);
$$;

create function msrc_certificates.research_role_evidence(edition text,role text,actor uuid) returns jsonb
 language plpgsql stable security invoker set search_path='' as $$
#variable_conflict use_variable
declare
 p msrc_certificates.research_role_policies%rowtype;
 s msrc_abstracts.submissions%rowtype;
 a msrc_research_event.allocations%rowtype;
 placement uuid;
 receipts jsonb;
 review_cards jsonb:='[]'::jsonb;
 attendance_days integer:=0;
 recipient text;
 verified_email text;
 attendance_proof jsonb:='[]'::jsonb;
 proof_hash text;
 reasons text[]:='{}'::text[];
begin
 p:=msrc_certificates.research_role_policy(edition,role);
 if p.version is null then reasons:=array_append(reasons,'policy_required');end if;
 if role='research_presenter' then
  select q.name into recipient from msrc_participant.profiles q where q.actor_id=actor and q.state='verified';
  select q.* into s from msrc_abstracts.submissions q where q.actor_id=actor and q.edition_key=edition and msrc_research_event.accepted(q)
   order by q.finalized_at desc,q.id desc limit 1;
  a:=msrc_research_event.published_allocation(s.id,s.version);
  if a.id is null then reasons:=array_append(reasons,'presentation_required');end if;
  placement:=(msrc_research_event.published_placement(a.id)).id;
 elsif role='research_reviewer' then
  select q.name into recipient from msrc_staff.profiles q where q.actor_id=actor;
  review_cards:=msrc_certificates.research_role_reviewer_proof(edition,actor);
  if jsonb_array_length(review_cards)<coalesce(p.required_reviews,1) then reasons:=array_append(reasons,'review_count_required');end if;
 end if;
 select u.email into verified_email from msrc_authorization.account_access access join auth.users u on u.id=access.actor_id
 where access.actor_id=actor and access.state='active' and u.email_confirmed_at is not null
  and u.deleted_at is null and not coalesce(u.is_anonymous,false) and (u.banned_until is null or u.banned_until<=statement_timestamp())
  and ((role='research_presenter' and msrc_participant.age_proven(actor) and msrc_participant.participant_only(actor))
   or (role='research_reviewer' and access.individually_identified and msrc_abstracts.reviewer_eligible(edition,actor)));
 if verified_email is null or recipient is null or length(recipient) not between 1 and 200
  or not msrc_certificates.message_valid('certificate_notice',1,'en',verified_email,
   jsonb_build_object('certificate_id',actor,'certificate_type','Research role','edition',edition,'activity','Research role')) then
  reasons:=array_append(reasons,'verified_account_required');
 end if;
 select count(distinct attend.conference_day)::integer,
  coalesce(jsonb_agg(jsonb_build_array(attend.id,attend.conference_day,attend.checked_in_at at time zone 'UTC') order by attend.id),'[]'::jsonb)
 into attendance_days,receipts
 from msrc_registration.settings settings
 join msrc_registration.requests registration on registration.edition_key=settings.edition_key and registration.actor_id=actor
 join msrc_registration.tickets ticket on ticket.request_id=registration.id and ticket.status<>'revoked'
 join msrc_registration.attendance attend on attend.ticket_id=ticket.id and attend.undone_at is null
 where settings.edition_key=edition and cardinality(settings.conference_days)=2 and attend.conference_day=any(settings.conference_days)
 and (registration.status='confirmed' or (registration.status='approved' and settings.payment_required=false));
 if p.attendance_rule in('one_day','both_days') then
  attendance_proof:=receipts;
  if attendance_days<(case p.attendance_rule when 'one_day' then 1 else 2 end) then reasons:=array_append(reasons,'attendance_required');end if;
 end if;
 proof_hash:=encode(sha256(convert_to(jsonb_build_array(edition,role,actor,p.version,recipient,verified_email,
  s.id,s.version,a.id,placement,review_cards,attendance_proof)::text,'UTF8')),'hex');
 return jsonb_build_object('recipientName',coalesce(recipient,''),'submissionId',s.id,'expectedVersion',s.version,'allocationId',a.id,
  'completedReviews',jsonb_array_length(review_cards),'attendanceDays',attendance_days,'proofHash',proof_hash,'reasons',to_jsonb(reasons));
end$$;

create function msrc_certificates.research_role_candidate(edition text,role text,actor uuid) returns jsonb
 language plpgsql stable security invoker set search_path='' as $$
declare
 result jsonb:=msrc_certificates.research_role_evidence(edition,role,actor);
 reasons jsonb:=result->'reasons';
 s msrc_certificates.research_role_signoffs%rowtype;
 c msrc_certificates.certificates%rowtype;
 signoff text;
begin
 select * into s from msrc_certificates.research_role_signoffs q where q.edition_key=$1 and q.role=$2 and q.recipient_id=$3
  order by q.version desc limit 1;
 signoff:=case when s.version is null then 'missing' when not s.signed then 'revoked'
  when s.proof_hash is distinct from result->>'proofHash' then 'stale' else 'signed' end;
 if signoff in('missing','revoked') then reasons:=reasons||jsonb_build_array('signoff_required');
 elsif signoff='stale' then reasons:=reasons||jsonb_build_array('signoff_stale');end if;
 if not msrc_certificates.research_role_ready(edition,role) then reasons:=reasons||jsonb_build_array('not_open');end if;
 if not exists(select 1 from msrc_certificates.templates t where t.edition_key=$1 and t.kind=$2 and t.approved) then
  reasons:=reasons||jsonb_build_array('template_required');
 end if;
 select * into c from msrc_certificates.certificates x where x.edition_key=$1 and x.kind=$2 and x.actor_id=$3
  order by (x.status in('pending','issued')) desc,x.issued_at desc nulls last,x.id desc limit 1;
 return result||jsonb_build_object('role',role,'actorId',actor,'signOffVersion',coalesce(s.version,0),'signOff',signoff,
  'eligibility',case when c.status='replaced' then 'revoked' when c.status is not null then c.status
   when jsonb_array_length(reasons)=0 then 'eligible' else 'blocked' end,
  'reasons',reasons,'certificate',case when c.id is not null then jsonb_build_object('id',c.id,'status',c.status) end);
end$$;

create function msrc_certificates.research_role_preview(edition text,role text,actors uuid[],policy_version integer,template_version integer) returns jsonb
 language plpgsql stable security invoker set search_path='' as $$
declare
 t msrc_certificates.templates%rowtype;
 recipients jsonb;
 eligible_count integer;
begin
 if (msrc_certificates.research_role_policy(edition,role)).version is distinct from policy_version then return null;end if;
 select * into t from msrc_certificates.templates q where q.edition_key=$1 and q.kind=$2 and q.version=$5 and q.approved;
 if not found or not msrc_certificates.research_role_ready(edition,role) then return null;end if;
 select jsonb_agg(jsonb_build_object('actorId',a.actor,'name',entry->>'recipientName','proofHash',entry->>'proofHash',
  'signOffVersion',entry->'signOffVersion') order by a.actor),count(*)::integer into recipients,eligible_count
 from unnest(actors) a(actor) cross join lateral msrc_certificates.research_role_candidate(edition,role,a.actor) entry
 where entry->>'eligibility'='eligible';
 if eligible_count<>cardinality(actors) then return null;end if;
 return jsonb_build_object('template',to_jsonb(t),'recipients',recipients);
end$$;

create function msrc_certificates.research_role_list(edition text) returns jsonb
 language sql stable security invoker set search_path='' as $$
 with roles(role) as (values('research_presenter'),('research_reviewer')), candidates as (
  select 'research_presenter' role,s.actor_id from msrc_abstracts.submissions s
   where s.edition_key=$1 and msrc_research_event.accepted(s)
   and (msrc_research_event.published_allocation(s.id,s.version)).id is not null
  union select 'research_reviewer',r.actor_id from msrc_abstracts.reviewer_profiles r where r.edition_key=$1
  union select s.role,s.recipient_id from msrc_certificates.research_role_signoffs s where s.edition_key=$1
  union select c.kind,c.actor_id from msrc_certificates.certificates c where c.edition_key=$1 and msrc_certificates.is_research_role(c.kind)
 )
 select jsonb_build_object('state','ready','ready',exists(select 1 from roles r where msrc_certificates.research_role_ready($1,r.role)),
  'policies',(select jsonb_agg(jsonb_build_object('role',r.role,'version',coalesce(p.version,0),'attendanceRule',p.attendance_rule,
    'requiredReviews',p.required_reviews,'template',case when t.id is not null then jsonb_build_object(
      'id',t.id,'version',t.version,'titleEn',t.title_en,'titleAr',t.title_ar,'signature',t.signature,'approved',t.approved) end) order by r.role)
   from roles r left join lateral msrc_certificates.research_role_policy($1,r.role) p on true
   left join msrc_certificates.templates t on t.edition_key=$1 and t.kind=r.role),
  'entries',(select coalesce(jsonb_agg(msrc_certificates.research_role_candidate($1,c.role,c.actor_id)-'proofHash'
   order by c.role,c.actor_id),'[]'::jsonb) from candidates c),
  'batches',(select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'role',b.role,'recipientIds',b.recipient_ids,
   'policyVersion',b.policy_version,'templateVersion',b.template_version,
   'state',case when r.batch_id is not null then 'released'
    when b.preview is distinct from msrc_certificates.research_role_preview(b.edition_key,b.role,b.recipient_ids,b.policy_version,b.template_version)
    then 'stale' else 'prepared' end) order by b.prepared_at desc,b.id),'[]'::jsonb)
   from msrc_certificates.research_role_batches b left join msrc_certificates.research_role_releases r on r.preview_id=b.id where b.edition_key=$1));
$$;

create function msrc_certificates.research_role_owner(edition text,role text,actor uuid) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('state','ready','entries',case when $2='research_reviewer' or entry->>'allocationId' is not null
  or entry->'certificate'<>'null'::jsonb then jsonb_build_array(jsonb_build_object(
   'role',$2,'eligibility',entry->'eligibility','reasons',entry->'reasons','certificate',entry->'certificate')) else '[]'::jsonb end)
 from msrc_certificates.research_role_candidate(edition,role,actor) entry;
$$;

create function public.msrc_staff_research_certificates(edition_key text,action text,payload jsonb,operation_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 role text:=payload->>'role';
 super_admin boolean;
 old msrc_certificates.operations%rowtype;
 p msrc_certificates.research_role_policies%rowtype;
 t msrc_certificates.templates%rowtype;
 s msrc_certificates.research_role_signoffs%rowtype;
 b msrc_certificates.research_role_batches%rowtype;
 c msrc_certificates.certificates%rowtype;
 digest bytea;
 result jsonb;
 evidence jsonb;
 snapshot jsonb;
 recipient jsonb;
 recipient_id uuid;
 recipients uuid[];
 policy_version integer;
 template_version integer;
 target_batch uuid;
 signed boolean;
 notes text;
begin
 perform msrc_abstracts.guard();
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 if action='list' then return msrc_certificates.research_role_list(edition_key);end if;
 if coalesce(action,'') not in('save_policy','save_template','approve_template','sign_off','revoke_sign_off','prepare_batch','release_batch')
  or operation_id is null or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>50000
  or (action<>'release_batch' and not msrc_certificates.is_research_role(role)) then return jsonb_build_object('state','invalid');end if;
 perform msrc_certificates.research_role_guard(edition_key);
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 super_admin:=msrc_staff.authorize(edition_key,array['superAdmin'],false) is not null;
 if action in('save_policy','save_template','approve_template','release_batch') and not super_admin then return jsonb_build_object('state','denied');end if;
 digest:=sha256(convert_to(jsonb_build_array('research_certificate.'||action,payload)::text,'UTF8'));
 select * into old from msrc_certificates.operations q where q.edition_key=$1 and q.actor_id=auth.uid() and q.operation_id=$4;
 if found then return case when old.input_hash=digest then old.result else jsonb_build_object('state','conflict') end;end if;

 if action='save_policy' then
  if payload-array['role','expectedVersion','attendanceRule','requiredReviews']<>'{}'::jsonb
   or jsonb_typeof(payload->'expectedVersion') is distinct from 'number'
   or coalesce(payload->>'attendanceRule','') not in('none_required','one_day','both_days')
   or (role='research_presenter' and payload->'requiredReviews' is distinct from 'null'::jsonb)
   or (role='research_reviewer' and (jsonb_typeof(payload->'requiredReviews') is distinct from 'number'
    or (payload->>'requiredReviews')::integer not between 1 and 1000)) then return jsonb_build_object('state','invalid');end if;
  p:=msrc_certificates.research_role_policy(edition_key,role);
  if coalesce(p.version,0) is distinct from (payload->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
  insert into msrc_certificates.research_role_policies(edition_key,role,version,attendance_rule,required_reviews,actor_id)
  values(edition_key,role,coalesce(p.version,0)+1,payload->>'attendanceRule',(payload->>'requiredReviews')::integer,auth.uid());
  result:=jsonb_build_object('state','updated');
 elsif action in('save_template','approve_template') then
  if jsonb_typeof(payload->'expectedVersion') is distinct from 'number' then return jsonb_build_object('state','invalid');end if;
  select * into t from msrc_certificates.templates q where q.edition_key=$1 and q.kind=role for update;
  if coalesce(t.version,0) is distinct from (payload->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
  if action='save_template' then
   if payload-array['role','expectedVersion','titleEn','titleAr','signature']<>'{}'::jsonb
    or exists(select 1 from unnest(array['titleEn','titleAr','signature']) k where jsonb_typeof(payload->k) is distinct from 'string'
     or length(payload->>k) not between 1 and 200 or not msrc_research_event.award_has_text(payload->>k)
     or payload->>k ~ U&'[\0001-\001f\007f-\009f\2028\2029]') then return jsonb_build_object('state','invalid');end if;
   insert into msrc_certificates.settings(edition_key) values(edition_key) on conflict on constraint settings_pkey do nothing;
   if t.id is null then
    insert into msrc_certificates.templates(edition_key,kind,title_en,title_ar,signature)
    values(edition_key,role,btrim(payload->>'titleEn'),btrim(payload->>'titleAr'),btrim(payload->>'signature'));
   else
    update msrc_certificates.templates q set title_en=btrim(payload->>'titleEn'),title_ar=btrim(payload->>'titleAr'),
     signature=btrim(payload->>'signature'),version=q.version+1,approved=false,approved_by=null,approved_at=null where q.id=t.id;
   end if;
  else
   if payload-array['role','expectedVersion','templateId']<>'{}'::jsonb or jsonb_typeof(payload->'templateId') is distinct from 'string'
    or t.id is null or t.signature is null then return jsonb_build_object('state','invalid');end if;
   if t.id is distinct from (payload->>'templateId')::uuid then return jsonb_build_object('state','conflict');end if;
   if t.approved then return jsonb_build_object('state','locked');end if;
   update msrc_certificates.templates q set approved=true,approved_by=auth.uid(),approved_at=clock_timestamp() where q.id=t.id;
  end if;
  result:=jsonb_build_object('state','updated');
 elsif action in('sign_off','revoke_sign_off') then
  if payload-array['role','actorId','expectedSignOffVersion','submissionId','expectedVersion','allocationId','evidence']<>'{}'::jsonb
   or jsonb_typeof(payload->'actorId') is distinct from 'string' or jsonb_typeof(payload->'expectedSignOffVersion') is distinct from 'number'
   or jsonb_typeof(payload->'evidence') is distinct from 'string' or length(payload->>'evidence') not between 1 and 1000
   or not msrc_research_event.award_has_text(payload->>'evidence') then return jsonb_build_object('state','invalid');end if;
  recipient_id:=(payload->>'actorId')::uuid;
  if recipient_id=auth.uid() then return jsonb_build_object('state','denied');end if;
  select * into s from msrc_certificates.research_role_signoffs q
   where q.edition_key=$1 and q.role=role and q.recipient_id=recipient_id order by q.version desc limit 1;
  if coalesce(s.version,0) is distinct from (payload->>'expectedSignOffVersion')::integer then return jsonb_build_object('state','conflict');end if;
  evidence:=msrc_certificates.research_role_evidence(edition_key,role,recipient_id);
  if payload->'submissionId' is distinct from evidence->'submissionId' or payload->'expectedVersion' is distinct from evidence->'expectedVersion'
   or payload->'allocationId' is distinct from evidence->'allocationId' then return jsonb_build_object('state','conflict');end if;
  signed:=action='sign_off';
  if signed and jsonb_array_length(evidence->'reasons')>0 then return jsonb_build_object('state','ineligible');end if;
  if (signed and s.signed and s.proof_hash=evidence->>'proofHash') or (not signed and not coalesce(s.signed,false)) then
   return jsonb_build_object('state','locked');
  end if;
  notes:=btrim(payload->>'evidence');
  insert into msrc_certificates.research_role_signoffs(edition_key,role,recipient_id,version,signed,proof_hash,evidence,actor_id)
  values(edition_key,role,recipient_id,coalesce(s.version,0)+1,signed,case when signed then evidence->>'proofHash' end,notes,auth.uid());
  result:=jsonb_build_object('state','updated');
 elsif action='prepare_batch' then
  if payload-array['role','actorIds','policyVersion','templateVersion']<>'{}'::jsonb
   or jsonb_typeof(payload->'policyVersion') is distinct from 'number' or jsonb_typeof(payload->'templateVersion') is distinct from 'number'
   or jsonb_typeof(payload->'actorIds') is distinct from 'array' then return jsonb_build_object('state','invalid');end if;
  if jsonb_array_length(payload->'actorIds') not between 1 and 200
   or exists(select 1 from jsonb_array_elements(payload->'actorIds') x where jsonb_typeof(x) is distinct from 'string')
   then return jsonb_build_object('state','invalid');end if;
  select array_agg(distinct x.actor order by x.actor) into recipients
   from (select value::uuid actor from jsonb_array_elements_text(payload->'actorIds')) x;
  if cardinality(recipients)<>jsonb_array_length(payload->'actorIds') then return jsonb_build_object('state','invalid');end if;
  if not msrc_certificates.research_role_ready(edition_key,role) then return jsonb_build_object('state','closed');end if;
  policy_version:=(payload->>'policyVersion')::integer;
  template_version:=(payload->>'templateVersion')::integer;
  p:=msrc_certificates.research_role_policy(edition_key,role);
  select * into t from msrc_certificates.templates q where q.edition_key=$1 and q.kind=role;
  if policy_version is distinct from p.version or template_version is distinct from t.version then return jsonb_build_object('state','conflict');end if;
  if not t.approved then return jsonb_build_object('state','approval_required');end if;
  snapshot:=msrc_certificates.research_role_preview(edition_key,role,recipients,policy_version,template_version);
  if snapshot is null then return jsonb_build_object('state','ineligible');end if;
  insert into msrc_certificates.research_role_batches(edition_key,role,policy_version,template_id,template_version,recipient_ids,preview,actor_id)
  values(edition_key,role,policy_version,t.id,template_version,recipients,snapshot,auth.uid()) returning * into b;
  result:=jsonb_build_object('state','prepared','batchId',b.id,'count',cardinality(recipients));
 else
  if payload-array['batchId']<>'{}'::jsonb or jsonb_typeof(payload->'batchId') is distinct from 'string' then
   return jsonb_build_object('state','invalid');
  end if;
  select * into b from msrc_certificates.research_role_batches q where q.id=(payload->>'batchId')::uuid and q.edition_key=$1;
  if not found then return jsonb_build_object('state','not_found');end if;
  if exists(select 1 from msrc_certificates.research_role_releases r where r.preview_id=b.id) then return jsonb_build_object('state','locked');end if;
  if not msrc_certificates.research_role_ready(edition_key,b.role) then return jsonb_build_object('state','closed');end if;
  -- Freeze recipient identity fields until the exact preview has been rechecked
  -- and every pending certificate has been written.
  perform 1 from msrc_authorization.account_access ac join auth.users u on u.id=ac.actor_id
   where ac.actor_id=any(b.recipient_ids) order by ac.actor_id for share of ac,u;
  perform 1 from msrc_participant.profiles q where q.actor_id=any(b.recipient_ids) order by q.actor_id for share;
  perform 1 from msrc_staff.profiles q where q.actor_id=any(b.recipient_ids) order by q.actor_id for share;
  if msrc_certificates.research_role_preview(edition_key,b.role,b.recipient_ids,b.policy_version,b.template_version) is distinct from b.preview then
   return jsonb_build_object('state','conflict');
  end if;
  insert into msrc_certificates.batches(edition_key,template_id,workshop_id,released_by,template_snapshot)
  values(edition_key,b.template_id,null,auth.uid(),b.preview->'template') returning id into target_batch;
  insert into msrc_certificates.research_role_releases values(b.id,target_batch);
  for recipient in select value from jsonb_array_elements(b.preview->'recipients') loop
   insert into msrc_certificates.certificates(edition_key,actor_id,batch_id,kind,workshop_id,recipient_name,certificate_type,edition,activity,signature)
   values(edition_key,(recipient->>'actorId')::uuid,target_batch,b.role,null,recipient->>'name',b.preview#>>'{template,title_en}',edition_key,
    case b.role when 'research_presenter' then 'Research presentation' else 'Scientific abstract review' end,b.preview#>>'{template,signature}')
   returning * into c;
   perform msrc_certificates.record(edition_key,c.id,'certificate.prepared',null,jsonb_build_object('batchId',target_batch));
  end loop;
  result:=jsonb_build_object('state','released','batchId',b.id,'count',cardinality(b.recipient_ids));
 end if;
 perform msrc_certificates.record(edition_key,null,'research_certificate.'||action,null,result);
 insert into msrc_certificates.operations values(edition_key,auth.uid(),operation_id,digest,result);
 return result;
exception when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
 return jsonb_build_object('state','invalid');
end$$;

create function public.msrc_staff_research_certificate_me(edition_key text) returns jsonb
 language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['abstractReviewer'],false) is null then return jsonb_build_object('state','denied');end if;
 return msrc_certificates.research_role_owner(edition_key,'research_reviewer',auth.uid());
end$$;

create function public.msrc_research_certificate_me(edition_key text,session_claims jsonb) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare saved text:=current_setting('request.jwt.claims',true);result jsonb;
begin
 perform msrc_abstracts.guard();perform msrc_registration.server_only();
 if not msrc_registration.bind_claims(session_claims) then return jsonb_build_object('state','denied');end if;
 begin
  if coalesce(msrc_registration.participant_current(edition_key),false) then
   result:=msrc_certificates.research_role_owner(edition_key,'research_presenter',auth.uid());
  else result:=jsonb_build_object('state','denied');end if;
 exception when others then perform set_config('request.jwt.claims',coalesce(saved,''),true);raise;end;
 perform set_config('request.jwt.claims',coalesce(saved,''),true);return result;
end$$;

create function public.msrc_research_certificate_download(edition_key text,session_claims jsonb,certificate_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare saved text:=current_setting('request.jwt.claims',true);result jsonb;c msrc_certificates.certificates%rowtype;
begin
 perform msrc_abstracts.guard();perform msrc_registration.server_only();
 if not msrc_registration.bind_claims(session_claims) then return jsonb_build_object('state','denied');end if;
 begin
  select * into c from msrc_certificates.certificates q where q.id=$3 and q.edition_key=$1 and q.actor_id=auth.uid()
   and msrc_certificates.is_research_role(q.kind) and q.status='issued' and q.download_until>clock_timestamp() and q.pdf is not null;
  if c.id is not null and ((c.kind='research_presenter' and coalesce(msrc_registration.participant_current(edition_key),false))
   or (c.kind='research_reviewer' and msrc_staff.authorize(edition_key,array['abstractReviewer'],false) is not null)) then
   result:=jsonb_build_object('state','ready','pdfBase64',replace(encode(c.pdf,'base64'),E'\n',''));
  end if;
 exception when others then perform set_config('request.jwt.claims',coalesce(saved,''),true);raise;end;
 perform set_config('request.jwt.claims',coalesce(saved,''),true);
 return coalesce(result,jsonb_build_object('state','not_found'));
end$$;

create function msrc_certificates.research_role_can_issue(c msrc_certificates.certificates) returns boolean
 language plpgsql stable security invoker set search_path='' as $$
declare entry jsonb;release_recipient jsonb;
begin
 if not msrc_certificates.research_role_ready(c.edition_key,c.kind) then return false;end if;
 select r.value into release_recipient from msrc_certificates.research_role_releases released
 join msrc_certificates.research_role_batches prepared on prepared.id=released.preview_id
 cross join lateral jsonb_array_elements(prepared.preview->'recipients') r
 where released.batch_id=c.batch_id and prepared.edition_key=c.edition_key and prepared.role=c.kind and r.value->>'actorId'=c.actor_id::text;
 if release_recipient is null then return false;end if;
 entry:=msrc_certificates.research_role_candidate(c.edition_key,c.kind,c.actor_id);
 return (entry->'reasons')-'template_required'='[]'::jsonb
  and entry->>'proofHash'=release_recipient->>'proofHash' and entry->'signOffVersion'=release_recipient->'signOffVersion';
end$$;

revoke all on function public.msrc_staff_research_certificates(text,text,jsonb,uuid),
 public.msrc_staff_research_certificate_me(text),public.msrc_research_certificate_me(text,jsonb),
 public.msrc_research_certificate_download(text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.msrc_staff_research_certificates(text,text,jsonb,uuid),public.msrc_staff_research_certificate_me(text) to authenticated;
grant execute on function public.msrc_research_certificate_me(text,jsonb),public.msrc_research_certificate_download(text,jsonb,uuid) to service_role;

create or replace function msrc_certificates.projection(edition_key text,actor_id uuid default null) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('state','ready','settings',coalesce((select jsonb_build_object('enabled',s.enabled,'surveysEnabled',s.surveys_enabled,'unlinkingApproved',s.unlinking_approved,
 'feedbackRetentionDays',s.feedback_retention_days,'downloadRetentionDays',s.download_retention_days,'verificationRetentionDays',s.verification_retention_days)
 from msrc_certificates.settings s where s.edition_key=$1),jsonb_build_object('enabled',false,'surveysEnabled',false,'unlinkingApproved',false,'feedbackRetentionDays',null,'downloadRetentionDays',null,'verificationRetentionDays',null)),
 'surveys',coalesce((select jsonb_agg(case when $2 is null then msrc_certificates.survey_projection(s) else (msrc_certificates.survey_projection(s)-'completionCount')||jsonb_build_object('completed',exists(select 1 from msrc_certificates.completions c where c.survey_id=s.id and c.actor_id=$2)) end order by s.kind,s.id)
 from msrc_certificates.surveys s where s.edition_key=$1 and ($2 is null or s.published)),'[]'::jsonb),
 'templates',case when $2 is null then coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'kind',t.kind,'titleEn',t.title_en,'titleAr',t.title_ar,'signature',coalesce(t.signature,''),'approved',t.approved,'version',t.version) order by t.kind)
 from msrc_certificates.templates t where t.edition_key=$1 and not msrc_certificates.is_research_role(t.kind)),'[]'::jsonb) else '[]'::jsonb end,
 'eligibility',coalesce((select jsonb_agg(case when $2 is null then e.value else e.value-'actorId' end order by p.actor_id,e.value->>'kind',e.value->>'workshopId') from msrc_participant.profiles p
 cross join lateral (select msrc_certificates.eligibility($1,p.actor_id,'conference',null) value
 union all select msrc_certificates.eligibility($1,p.actor_id,'workshop',b.workshop_id) from msrc_workshops.bookings b join msrc_workshops.workshops w on w.id=b.workshop_id where b.actor_id=p.actor_id and w.edition_key=$1) e
 where ($2 is null or p.actor_id=$2) and ($2 is not null or exists(select 1 from msrc_registration.requests r where r.actor_id=p.actor_id and r.edition_key=$1) or exists(select 1 from msrc_workshops.bookings b join msrc_workshops.workshops w on w.id=b.workshop_id where b.actor_id=p.actor_id and w.edition_key=$1))
 and ($2 is not null or not exists(select 1 from msrc_certificates.certificates c where c.edition_key=$1 and c.actor_id=p.actor_id
 and c.kind=e.value->>'kind' and c.workshop_id is not distinct from nullif(e.value->>'workshopId','')::uuid and c.status in('pending','issued')))),'[]'::jsonb),
 'certificates',coalesce((select jsonb_agg(msrc_certificates.certificate_projection(c) order by c.id) from msrc_certificates.certificates c where c.edition_key=$1 and not msrc_certificates.is_research_role(c.kind) and ($2 is null or c.actor_id=$2)),'[]'::jsonb),
 'workshops',case when $2 is null then coalesce((select jsonb_agg(jsonb_build_object('id',w.id,'titleEn',w.title_en,'titleAr',w.title_ar) order by w.id) from msrc_workshops.workshops w where w.edition_key=$1 and not w.removed),'[]'::jsonb) else '[]'::jsonb end);
$$;

create or replace function msrc_certificates.staff_manage(edition_key text,input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare action text:=input->>'action';sa boolean;op uuid;digest bytea;cached msrc_certificates.operations%rowtype;result jsonb;
 fields jsonb;s msrc_certificates.surveys%rowtype;t msrc_certificates.templates%rowtype;c msrc_certificates.certificates%rowtype;
 correction msrc_certificates.corrections%rowtype;batch uuid;workshop uuid;candidate record;e jsonb;count integer:=0;reason text:=nullif(btrim(input->>'reason'),'');begin
 perform msrc_certificates.guard(edition_key);
 if msrc_staff.authorize(edition_key,array['superAdmin','registrationWorkshopAdministrator'],false) is null then return jsonb_build_object('state','denied');end if;
 sa:=msrc_staff.authorize(edition_key,array['superAdmin'],false) is not null;
 if action in('settings','saveTemplate','approveTemplate','release','approveCorrection') and not sa then return jsonb_build_object('state','denied');end if;
 if coalesce(input->>'operationId','') !~ '^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$' then return jsonb_build_object('state','invalid');end if;
 op:=(input->>'operationId')::uuid;digest:=sha256(convert_to(input::text,'UTF8'));
 select * into cached from msrc_certificates.operations o where o.edition_key=$1 and o.actor_id=auth.uid() and o.operation_id=op;
 if cached.operation_id is not null then return case when cached.input_hash=digest then cached.result else jsonb_build_object('state','conflict') end;end if;
 if msrc_staff.authorize(edition_key,array['superAdmin','registrationWorkshopAdministrator']) is null then return jsonb_build_object('state','denied');end if;
 insert into msrc_certificates.settings(edition_key) values(edition_key) on conflict on constraint settings_pkey do nothing;
 if action='settings' then
 fields:=input->'settings';
 -- Staff preparation cannot activate either closed workflow; activation is a separate owner gate.
 if coalesce((fields->>'enabled')::boolean,false) or coalesce((fields->>'surveysEnabled')::boolean,false) then return jsonb_build_object('state','closed');end if;
 update msrc_certificates.settings x set enabled=false,surveys_enabled=false,unlinking_approved=coalesce((fields->>'unlinkingApproved')::boolean,false),
 feedback_retention_days=(fields->>'feedbackRetentionDays')::integer,download_retention_days=(fields->>'downloadRetentionDays')::integer,
 verification_retention_days=(fields->>'verificationRetentionDays')::integer where x.edition_key=$1;
 result:=jsonb_build_object('state','saved');
 elsif action='saveSurvey' then
 fields:=input->'survey';
 if fields->>'kind' not in('conference','workshop') or not msrc_certificates.questions_valid(fields->'questions') then return jsonb_build_object('state','invalid');end if;
 workshop:=nullif(fields->>'workshopId','')::uuid;
 if fields->>'kind'='workshop' and not exists(select 1 from msrc_workshops.workshops w where w.id=workshop and w.edition_key=$1 and not w.removed) then return jsonb_build_object('state','invalid');end if;
 select * into s from msrc_certificates.surveys x where x.id=nullif(fields->>'id','')::uuid and x.edition_key=$1 for update;
 if s.id is null and coalesce((fields->>'version')::integer,0)<>0 then return jsonb_build_object('state','conflict');end if;
 if s.id is not null and (s.version<>(fields->>'version')::integer or exists(select 1 from msrc_certificates.completions x where x.survey_id=s.id)) then return jsonb_build_object('state','conflict');end if;
 if coalesce((fields->>'published')::boolean,false) and (jsonb_array_length(fields->'questions')=0 or fields->>'deadline' is null) then return jsonb_build_object('state','invalid');end if;
 if s.id is null then
 insert into msrc_certificates.surveys(edition_key,kind,workshop_id,title_en,title_ar,questions,published,deadline)
 values(edition_key,fields->>'kind',workshop,fields->>'titleEn',fields->>'titleAr',fields->'questions',coalesce((fields->>'published')::boolean,false),(fields->>'deadline')::timestamptz) returning * into s;
 else
 if s.kind<>fields->>'kind' or s.workshop_id is distinct from workshop then return jsonb_build_object('state','invalid');end if;
 update msrc_certificates.surveys x set title_en=fields->>'titleEn',title_ar=fields->>'titleAr',questions=fields->'questions',published=coalesce((fields->>'published')::boolean,false),deadline=(fields->>'deadline')::timestamptz,version=x.version+1 where x.id=s.id returning * into s;
 end if;result:=jsonb_build_object('state','saved','surveyId',s.id);
 elsif action='saveTemplate' then
 fields:=input->'template';if fields->>'kind' not in('conference','workshop') then return jsonb_build_object('state','invalid');end if;
 select * into t from msrc_certificates.templates x where x.id=nullif(fields->>'id','')::uuid and x.edition_key=$1 for update;
 if msrc_certificates.is_research_role(t.kind) then return jsonb_build_object('state','denied');end if;
 if t.id is null and coalesce((fields->>'version')::integer,0)<>0 then return jsonb_build_object('state','conflict');end if;
 if t.id is not null and (t.version<>(fields->>'version')::integer or t.kind<>fields->>'kind') then return jsonb_build_object('state','conflict');end if;
 if t.id is null then insert into msrc_certificates.templates(edition_key,kind,title_en,title_ar,signature)
 values(edition_key,fields->>'kind',fields->>'titleEn',fields->>'titleAr',nullif(btrim(fields->>'signature'),'')) returning * into t;
 else update msrc_certificates.templates x set title_en=fields->>'titleEn',title_ar=fields->>'titleAr',signature=nullif(btrim(fields->>'signature'),''),version=x.version+1,approved=false,approved_at=null,approved_by=null where x.id=t.id returning * into t;end if;
 result:=jsonb_build_object('state','saved','templateId',t.id);
 elsif action='approveTemplate' then
 select * into t from msrc_certificates.templates x where x.id=(input->>'templateId')::uuid and x.edition_key=$1 for update;
 if msrc_certificates.is_research_role(t.kind) then return jsonb_build_object('state','denied');end if;
 if coalesce(input->>'expectedVersion','') !~ '^[1-9][0-9]{0,8}$' or t.version is distinct from (input->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
 if t.id is null or t.signature is null then return jsonb_build_object('state','invalid');end if;
 update msrc_certificates.templates x set approved=true,approved_by=auth.uid(),approved_at=clock_timestamp() where x.id=t.id;
 result:=jsonb_build_object('state','saved');
 elsif action='release' then
 if not msrc_certificates.ready(edition_key) then return jsonb_build_object('state','closed');end if;
 select * into t from msrc_certificates.templates x where x.id=(input->>'templateId')::uuid and x.edition_key=$1 for update;
 if msrc_certificates.is_research_role(t.kind) then return jsonb_build_object('state','denied');end if;
 if coalesce(input->>'expectedVersion','') !~ '^[1-9][0-9]{0,8}$' or t.version is distinct from (input->>'expectedVersion')::integer then return jsonb_build_object('state','conflict');end if;
 if t.id is null or not t.approved then return jsonb_build_object('state','approval_required');end if;
 workshop:=nullif(input->>'workshopId','')::uuid;
 if (t.kind='conference' and workshop is not null) or (t.kind='workshop' and not exists(select 1 from msrc_workshops.workshops w where w.id=workshop and w.edition_key=$1 and not w.removed)) then return jsonb_build_object('state','invalid');end if;
 insert into msrc_certificates.batches(edition_key,template_id,workshop_id,released_by,template_snapshot) values(edition_key,t.id,workshop,auth.uid(),to_jsonb(t)) returning id into batch;
 for candidate in select p.actor_id,p.name from msrc_participant.profiles p join msrc_authorization.account_access a on a.actor_id=p.actor_id
 join auth.users u on u.id=p.actor_id where a.state='active' and p.state='verified' and u.email_confirmed_at is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false)
 and (u.banned_until is null or u.banned_until<=clock_timestamp()) and msrc_participant.age_proven(p.actor_id) and msrc_participant.participant_only(p.actor_id) order by p.actor_id for share of p,a,u loop
 e:=msrc_certificates.eligibility(edition_key,candidate.actor_id,t.kind,workshop);
 if (e->>'eligible')::boolean and not exists(select 1 from msrc_certificates.certificates x where x.edition_key=$1 and x.actor_id=candidate.actor_id and x.kind=t.kind and x.workshop_id is not distinct from workshop and x.status in('pending','issued')) then
 insert into msrc_certificates.certificates(edition_key,actor_id,batch_id,kind,workshop_id,recipient_name,certificate_type,edition,activity,signature)
 values(edition_key,candidate.actor_id,batch,t.kind,workshop,candidate.name,t.title_en,edition_key,e->>'activity',t.signature) returning * into c;
 perform msrc_certificates.record(edition_key,c.id,'certificate.prepared',null,jsonb_build_object('batchId',batch));count:=count+1;end if;end loop;
 result:=jsonb_build_object('state','released','batchId',batch,'count',count);
 elsif action='revoke' then
 select * into c from msrc_certificates.certificates x where x.id=(input->>'certificateId')::uuid and x.edition_key=$1 for update;
 if msrc_certificates.is_research_role(c.kind) and not sa then return jsonb_build_object('state','denied');end if;
 if c.id is null or c.status not in('issued','pending') or reason is null or char_length(reason)>500 then return jsonb_build_object('state','invalid');end if;
 update msrc_certificates.certificates x set status='revoked',worker_id=null,lease_token=null,lease_until=null where x.id=c.id;
 perform msrc_certificates.record(edition_key,c.id,'certificate.revoked',reason,jsonb_build_object('previousStatus',c.status));result:=jsonb_build_object('state','revoked');
 elsif action in('approveCorrection','rejectCorrection') then
 select r.* into correction from msrc_certificates.corrections r join msrc_certificates.certificates x on x.id=r.certificate_id where r.id=(input->>'correctionId')::uuid and x.edition_key=$1 for update of r;
 select * into c from msrc_certificates.certificates x where x.id=correction.certificate_id for update;
 if msrc_certificates.is_research_role(c.kind) then return jsonb_build_object('state','denied');end if;
 if correction.id is null or correction.status<>'pending' or c.status<>'issued' or reason is null or char_length(reason)>500 then return jsonb_build_object('state','invalid');end if;
 if action='approveCorrection' then
 if not msrc_certificates.ready(edition_key) then return jsonb_build_object('state','closed');end if;
 update msrc_certificates.certificates x set status='replaced' where x.id=c.id;
 insert into msrc_certificates.certificates(edition_key,actor_id,batch_id,kind,workshop_id,recipient_name,certificate_type,edition,activity,signature,replaces_id)
 values(c.edition_key,c.actor_id,c.batch_id,c.kind,c.workshop_id,correction.requested_name,c.certificate_type,c.edition,c.activity,c.signature,c.id);
 result:=jsonb_build_object('state','reissued');
 else result:=jsonb_build_object('state','saved');end if;
 update msrc_certificates.corrections r set status=case when action='approveCorrection' then 'approved' else 'rejected' end,decided_by=auth.uid(),reason=reason where r.id=correction.id;
 perform msrc_certificates.record(edition_key,c.id,'correction.'||action,reason,jsonb_build_object('correctionId',correction.id));
 else return jsonb_build_object('state','invalid');end if;
 perform msrc_certificates.record(edition_key,null,action,reason,result);
 insert into msrc_certificates.operations(edition_key,actor_id,operation_id,input_hash,result) values(edition_key,auth.uid(),op,digest,result);
 return result;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range or check_violation or not_null_violation or unique_violation then return jsonb_build_object('state','invalid');
end$$;

create or replace function msrc_certificates.participant_manage(edition_key text,input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare action text:=input->>'action';s msrc_certificates.surveys%rowtype;q jsonb;v jsonb;answers jsonb:=input->'answers';actor uuid;name text;email text;c msrc_certificates.certificates%rowtype;begin
 perform msrc_certificates.guard(edition_key);
 if not coalesce(msrc_registration.participant_current(edition_key),false) then return jsonb_build_object('state','denied');end if;
 actor:=auth.uid();if not msrc_certificates.ready(edition_key) then return jsonb_build_object('state','closed');end if;
 if action='submitSurvey' then
 select * into s from msrc_certificates.surveys x where x.id=(input->>'surveyId')::uuid and x.edition_key=$1 for update;
 if s.id is null then return jsonb_build_object('state','not_found');end if;
 if exists(select 1 from msrc_certificates.completions x where x.survey_id=s.id and x.actor_id=actor) then return jsonb_build_object('state','completed');end if;
 if not s.published or s.deadline is null or s.deadline<=clock_timestamp() or jsonb_array_length(s.questions)=0
 or not exists(select 1 from msrc_certificates.settings x where x.edition_key=$1 and x.surveys_enabled) then return jsonb_build_object('state','closed');end if;
 if (s.kind='conference' and not exists(select 1 from msrc_registration.requests r where r.edition_key=$1 and r.actor_id=actor and r.status in('approved','confirmed')))
 or (s.kind='workshop' and not exists(select 1 from msrc_workshops.bookings b where b.workshop_id=s.workshop_id and b.actor_id=actor and b.status='confirmed')) then return jsonb_build_object('state','denied');end if;
 if jsonb_typeof(answers) is distinct from 'object' or exists(select 1 from jsonb_object_keys(answers) k where not exists(select 1 from jsonb_array_elements(s.questions) x where x->>'id'=k)) then return jsonb_build_object('state','invalid');end if;
 select p.name,u.email into name,email from msrc_participant.profiles p join auth.users u on u.id=p.actor_id where p.actor_id=actor;
 for q in select value from jsonb_array_elements(s.questions) loop
 v:=answers->(q->>'id');
 if v is null or v='null'::jsonb or v='""'::jsonb then if (q->>'required')::boolean then return jsonb_build_object('state','invalid');end if;continue;end if;
 if q->>'type'='rating_scale' then
 if jsonb_typeof(v)<>'number' or v::text !~ '^-?[0-9]{1,3}$' or (v::text)::integer<(q->>'scaleMin')::integer or (v::text)::integer>(q->>'scaleMax')::integer then return jsonb_build_object('state','invalid');end if;
 elsif q->>'type'='single_choice' then
 if jsonb_typeof(v)<>'string' or not exists(select 1 from jsonb_array_elements(q->'options') o where o->>'value'=v#>>'{}') then return jsonb_build_object('state','invalid');end if;
 else
 if jsonb_typeof(v)<>'string' or char_length(v#>>'{}')>1000 or (v#>>'{}')~'[[:cntrl:]]'
 or (v#>>'{}')~*'([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|[0-9]{1,3}(\.[0-9]{1,3}){3}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})'
 or (v#>>'{}')~*'(^|[^[:alnum:]_])(([a-f0-9]{1,4}:){7}[a-f0-9]{1,4}|([a-f0-9]{1,4}:){1,7}:[a-f0-9:]{0,39}|::[a-f0-9:]{0,39})($|[^[:alnum:]_])'
 or (char_length(name)>=3 and strpos(lower(v#>>'{}'),lower(name))>0) or strpos(lower(v#>>'{}'),lower(email))>0 then return jsonb_build_object('state','identifying_text');end if;
 end if;end loop;
 -- No caller operation ID, input hash, response ID, audit or timestamp survives.
 -- Both inserts commit atomically; the separately keyed completion makes retry a no-op.
 insert into msrc_certificates.completions(survey_id,actor_id) values(s.id,actor);
 for q in select value from jsonb_array_elements(s.questions) loop
 v:=answers->(q->>'id');if v is not null and v<>'null'::jsonb and v<>'""'::jsonb then
 insert into msrc_certificates.answers(survey_id,question_id,value) values(s.id,q->>'id',v);end if;end loop;
 return jsonb_build_object('state','completed');
 elsif action='requestCorrection' then
 select * into c from msrc_certificates.certificates x where x.id=(input->>'certificateId')::uuid and x.actor_id=actor and x.edition_key=$1 and not msrc_certificates.is_research_role(x.kind) for update;
 if c.id is null or c.status<>'issued' then return jsonb_build_object('state','not_found');end if;
 if exists(select 1 from msrc_certificates.corrections r where r.certificate_id=c.id and r.status='pending') then return jsonb_build_object('state','saved');end if;
 insert into msrc_certificates.corrections(certificate_id,requested_name) values(c.id,btrim(input->>'requestedName'));
 perform msrc_certificates.record(edition_key,c.id,'correction.requested');return jsonb_build_object('state','saved');
 end if;return jsonb_build_object('state','invalid');
exception when invalid_text_representation or check_violation or not_null_violation then return jsonb_build_object('state','invalid');
end$$;

create or replace function public.msrc_certificates_generation_claim(worker_id uuid,batch_size integer) returns jsonb language plpgsql security definer set search_path='' as $$
declare c msrc_certificates.certificates%rowtype;result jsonb:='[]'::jsonb;begin
 perform msrc_registration.server_only();if worker_id is null or batch_size is null or batch_size not between 1 and 10 then return result;end if;
 perform msrc_certificates.maintain();
 for c in select x.* from msrc_certificates.certificates x where x.status='pending' and (x.lease_until is null or x.lease_until<=clock_timestamp())
 and (case when msrc_certificates.is_research_role(x.kind)
  then msrc_certificates.research_role_can_issue(x)
  else msrc_certificates.ready(x.edition_key)
   and coalesce((msrc_certificates.eligibility(x.edition_key,x.actor_id,x.kind,x.workshop_id)->>'eligible')::boolean,false) end)
 order by x.id for update skip locked limit batch_size loop
 update msrc_certificates.certificates x set worker_id=$1,lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '5 minutes' where x.id=c.id returning * into c;
 result:=result||jsonb_build_array(jsonb_build_object('id',c.id,'leaseToken',c.lease_token,'recipientName',c.recipient_name,'certificateType',c.certificate_type,'edition',c.edition,'activity',c.activity,'code',c.code,'signature',c.signature));end loop;
 return result;
end$$;

create or replace function public.msrc_certificates_generation_finish(certificate_id uuid,worker_id uuid,lease_token uuid,pdf_base64 text) returns jsonb language plpgsql security definer set search_path='' as $$
declare c msrc_certificates.certificates%rowtype;settings msrc_certificates.settings%rowtype;data bytea;begin
 perform msrc_registration.server_only();
 select x.edition_key,x.kind into c.edition_key,c.kind from msrc_certificates.certificates x where x.id=$1;
 if c.edition_key is null then return jsonb_build_object('state','denied');end if;
 if msrc_certificates.is_research_role(c.kind) then perform msrc_certificates.research_role_guard(c.edition_key);
 else perform msrc_certificates.guard(c.edition_key);end if;
 select * into c from msrc_certificates.certificates x where x.id=$1 for update;
 if (case when msrc_certificates.is_research_role(c.kind) then not msrc_certificates.research_role_ready(c.edition_key,c.kind)
  else not msrc_certificates.ready(c.edition_key) end)
  or c.status<>'pending' or c.worker_id is distinct from $2 or c.lease_token is distinct from $3 or c.lease_until<=clock_timestamp()
  then return jsonb_build_object('state','denied');end if;
 perform 1 from msrc_authorization.account_access a where a.actor_id=c.actor_id for share;
 perform 1 from auth.users u where u.id=c.actor_id for share;
 perform 1 from msrc_participant.profiles p where p.actor_id=c.actor_id for share;
 if msrc_certificates.is_research_role(c.kind) then
  perform 1 from msrc_staff.profiles p where p.actor_id=c.actor_id for share;
  if not msrc_certificates.research_role_can_issue(c) then return jsonb_build_object('state','ineligible');end if;
 elsif not coalesce((msrc_certificates.eligibility(c.edition_key,c.actor_id,c.kind,c.workshop_id)->>'eligible')::boolean,false)
 or not exists(select 1 from msrc_authorization.account_access a join auth.users u on u.id=a.actor_id join msrc_participant.profiles p on p.actor_id=a.actor_id
 where a.actor_id=c.actor_id and a.state='active' and p.state='verified' and u.email_confirmed_at is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false)
 and (u.banned_until is null or u.banned_until<=clock_timestamp()) and msrc_participant.age_proven(c.actor_id) and msrc_participant.participant_only(c.actor_id)) then
 return jsonb_build_object('state','ineligible');end if;
 if pdf_base64 is null or char_length(pdf_base64)>1398104 then return jsonb_build_object('state','invalid');end if;
 data:=decode(pdf_base64,'base64');if octet_length(data) not between 8 and 1048576 or substring(data from 1 for 5)<>convert_to('%PDF-','UTF8') then return jsonb_build_object('state','invalid');end if;
 select * into settings from msrc_certificates.settings s where s.edition_key=c.edition_key;
 update msrc_certificates.certificates x set pdf=data,status='issued',issued_at=clock_timestamp(),download_until=clock_timestamp()+make_interval(days=>settings.download_retention_days),
 verify_until=clock_timestamp()+make_interval(days=>settings.verification_retention_days),worker_id=null,lease_token=null,lease_until=null where x.id=c.id returning * into c;
 perform msrc_certificates.enqueue(c);perform msrc_certificates.record(c.edition_key,c.id,'certificate.issued');return jsonb_build_object('state','issued');
exception when invalid_parameter_value or check_violation then return jsonb_build_object('state','invalid');end$$;

create or replace function public.msrc_certificates_download(edition_key text,session_claims jsonb,certificate_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare previous_claims text:=current_setting('request.jwt.claims',true);result jsonb;begin
 perform msrc_registration.server_only();if not msrc_registration.bind_claims(session_claims) then return jsonb_build_object('state','denied');end if;
 begin
 perform msrc_certificates.guard(edition_key);
 if not coalesce(msrc_registration.participant_current(edition_key),false) or not msrc_certificates.ready(edition_key) then result:=jsonb_build_object('state','denied');
 else select jsonb_build_object('state','ready','pdfBase64',replace(encode(c.pdf,'base64'),E'\n','')) into result from msrc_certificates.certificates c
 where c.id=$3 and c.edition_key=$1 and c.actor_id=auth.uid() and not msrc_certificates.is_research_role(c.kind) and c.status='issued' and c.download_until>clock_timestamp();end if;
 exception when others then perform set_config('request.jwt.claims',coalesce(previous_claims,''),true);raise;end;
 perform set_config('request.jwt.claims',coalesce(previous_claims,''),true);return coalesce(result,jsonb_build_object('state','not_found'));
end$$;

alter function msrc_abstracts.retention_preview(text,timestamptz) rename to retention_preview_before_research_certificates;
create function msrc_abstracts.retention_preview(edition text,observed_at timestamptz) returns jsonb
 language plpgsql stable security invoker set search_path='' as $$
#variable_conflict use_variable
declare result jsonb:=msrc_abstracts.retention_preview_before_research_certificates(edition,observed_at);
begin
 if result#>'{counts,event}' is null then return result;end if;
 return jsonb_set(result,'{counts,event}',(result#>'{counts,event}')||jsonb_build_object(
  'researchCertificateGates',(select count(*) from msrc_certificates.research_role_gates q where q.edition_key=edition),
  'researchCertificatePolicies',(select count(*) from msrc_certificates.research_role_policies q where q.edition_key=edition),
  'researchCertificateSignOffs',(select count(*) from msrc_certificates.research_role_signoffs q where q.edition_key=edition),
  'researchCertificateBatches',(select count(*) from msrc_certificates.research_role_batches q where q.edition_key=edition),
  'researchCertificateReleases',(select count(*) from msrc_certificates.research_role_releases q
    join msrc_certificates.research_role_batches batch on batch.id=q.preview_id where batch.edition_key=edition),
  'researchCertificates',(select count(*) from msrc_certificates.certificates q where q.edition_key=edition and msrc_certificates.is_research_role(q.kind))));
end$$;
revoke all on function msrc_abstracts.retention_preview(text,timestamptz) from public,anon,authenticated,service_role;
comment on schema msrc_certificates is 'CRT-01..06. Ordinary conference and workshop certificates and independently configured research presenter/reviewer certificates. No hours or accreditation claim.';

notify pgrst,'reload schema';
commit;
