-- CRT-06 and ADM-04. A research certificate remains active until its explicitly
-- approved and independently generated correction is ready in the same commit.
begin;

drop index msrc_certificates.certificate_current_research_role;
create unique index certificate_current_research_role on msrc_certificates.certificates(edition_key,actor_id,kind)
 where kind in('research_presenter','research_reviewer') and (status='issued' or status='pending' and replaces_id is null);

create function msrc_certificates.research_correction_available(c msrc_certificates.certificates) returns boolean
 language sql stable security invoker set search_path='' as $$
 select coalesce(c.status='issued' and c.pdf is not null and c.download_until>statement_timestamp() and c.verify_until>statement_timestamp()
 and msrc_certificates.is_research_role(c.kind)
 and exists(select 1 from msrc_certificates.settings s where s.edition_key=c.edition_key and s.enabled),false);
$$;

create function msrc_certificates.research_correction_owner(edition text,role text,certificate uuid,requested_name text,operation uuid) returns jsonb
 language plpgsql security invoker set search_path='' as $$
#variable_conflict use_variable
declare
 c msrc_certificates.certificates%rowtype;
 correction uuid;
 old msrc_certificates.operations%rowtype;
 digest bytea;
 result jsonb;
begin
 if certificate is null or operation is null or requested_name is null or length(requested_name) not between 1 and 120
  or not msrc_research_event.award_has_text(requested_name)
  or requested_name ~ U&'[\0001-\001f\007f-\009f\2028\2029\202a-\202e\2066-\2069]' then
  return jsonb_build_object('state','invalid');
 end if;
 -- Acquire this before either session attestation takes account locks to
 -- preserve the certificate writer's lock order.
 perform msrc_certificates.guard(edition);
 if role='research_presenter' then
  if not coalesce(msrc_registration.participant_current(edition),false) then return jsonb_build_object('state','denied');end if;
 elsif role='research_reviewer' then
  if msrc_staff.authorize(edition,array['abstractReviewer'],false) is null then return jsonb_build_object('state','denied');end if;
 else return jsonb_build_object('state','denied');end if;
 digest:=sha256(convert_to(jsonb_build_array('research_certificate.request_correction',role,certificate,btrim(requested_name))::text,'UTF8'));
 select * into old from msrc_certificates.operations q where q.edition_key=edition and q.actor_id=auth.uid() and q.operation_id=operation;
 if found then return case when old.input_hash=digest then old.result else jsonb_build_object('state','conflict') end;end if;
 select * into c from msrc_certificates.certificates q
 where q.id=certificate and q.edition_key=edition and q.kind=role and q.actor_id=auth.uid() for update;
 if not found then return jsonb_build_object('state','not_found');end if;
 if not msrc_certificates.research_correction_available(c) or c.download_until<=clock_timestamp() or c.verify_until<=clock_timestamp()
  or exists(select 1 from msrc_certificates.corrections q where q.certificate_id=c.id and q.status in('pending','approved')) then
  return jsonb_build_object('state','locked');
 end if;
 if btrim(requested_name)=c.recipient_name then return jsonb_build_object('state','invalid');end if;
 insert into msrc_certificates.corrections(certificate_id,requested_name)
 values(c.id,btrim(requested_name)) returning id into correction;
 perform msrc_certificates.record(edition,c.id,'research_certificate.correction_requested',null,jsonb_build_object('correctionId',correction));
 result:=jsonb_build_object('state','saved');
 insert into msrc_certificates.operations values(edition,auth.uid(),operation,digest,result);
 return result;
end$$;

create function public.msrc_research_certificate_request(edition_key text,session_claims jsonb,certificate_id uuid,requested_name text,operation_id uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare saved text:=current_setting('request.jwt.claims',true);result jsonb;
begin
 perform msrc_registration.server_only();
 if not msrc_registration.bind_claims(session_claims) then return jsonb_build_object('state','denied');end if;
 begin
  result:=msrc_certificates.research_correction_owner(edition_key,'research_presenter',certificate_id,requested_name,operation_id);
 exception when others then perform set_config('request.jwt.claims',coalesce(saved,''),true);raise;end;
 perform set_config('request.jwt.claims',coalesce(saved,''),true);
 return result;
end$$;

create function public.msrc_staff_research_certificate_request(edition_key text,certificate_id uuid,requested_name text,operation_id uuid)
 returns jsonb language sql security definer set search_path='' as $$
 select msrc_certificates.research_correction_owner($1,'research_reviewer',$2,$3,$4);
$$;

create function public.msrc_staff_research_certificate_correction(edition_key text,action text,correction_id uuid,reason text,operation_id uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 c msrc_certificates.certificates%rowtype;
 correction msrc_certificates.corrections%rowtype;
 replacement uuid;
 old msrc_certificates.operations%rowtype;
 digest bytea;
 result jsonb;
 approved boolean;
begin
 if msrc_staff.authorize(edition_key,array['superAdmin'],false) is null then return jsonb_build_object('state','denied');end if;
 if coalesce(action,'') not in('approve_correction','reject_correction') or correction_id is null or operation_id is null
  or reason is null or length(reason) not between 1 and 500 or not msrc_research_event.award_has_text(reason)
  or reason ~ U&'[\0001-\0008\000b\000c\000e-\001f\007f-\009f\2028\2029]' then return jsonb_build_object('state','invalid');end if;
 perform msrc_certificates.guard(edition_key);
 if msrc_staff.authorize(edition_key,array['superAdmin'],false) is null then return jsonb_build_object('state','denied');end if;
 digest:=sha256(convert_to(jsonb_build_array('research_certificate.'||action,correction_id,btrim(reason))::text,'UTF8'));
 select * into old from msrc_certificates.operations q where q.edition_key=$1 and q.actor_id=auth.uid() and q.operation_id=$5;
 if found then return case when old.input_hash=digest then old.result else jsonb_build_object('state','conflict') end;end if;
 select q.* into correction from msrc_certificates.corrections q
 join msrc_certificates.certificates original on original.id=q.certificate_id
 where q.id=correction_id and original.edition_key=edition_key and msrc_certificates.is_research_role(original.kind) for update of q;
 if not found then return jsonb_build_object('state','not_found');end if;
 if correction.status<>'pending' then return jsonb_build_object('state','locked');end if;
 select * into c from msrc_certificates.certificates q where q.id=correction.certificate_id for update;
 approved:=action='approve_correction';
 if approved then
  if not msrc_certificates.research_correction_available(c) or c.download_until<=clock_timestamp() or c.verify_until<=clock_timestamp()
   or exists(select 1 from msrc_certificates.certificates q where q.replaces_id=c.id) then return jsonb_build_object('state','locked');end if;
  insert into msrc_certificates.certificates(edition_key,actor_id,batch_id,kind,workshop_id,recipient_name,certificate_type,edition,activity,signature,replaces_id)
  values(c.edition_key,c.actor_id,c.batch_id,c.kind,null,correction.requested_name,c.certificate_type,c.edition,c.activity,c.signature,c.id)
  returning id into replacement;
 end if;
 update msrc_certificates.corrections q set status=case when approved then 'approved' else 'rejected' end,decided_by=auth.uid(),reason=btrim(reason)
 where q.id=correction.id;
 perform msrc_certificates.record(edition_key,c.id,'research_certificate.'||action,btrim(reason),
  jsonb_build_object('correctionId',correction.id,'replacementId',replacement));
 result:=jsonb_build_object('state',case when approved then 'approved' else 'rejected' end);
 insert into msrc_certificates.operations values(edition_key,auth.uid(),operation_id,digest,result);
 return result;
end$$;

create function msrc_certificates.research_correction_projection(certificate uuid) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',q.id,'requestedName',q.requested_name,
  'status',case when q.certificate_id=issued.replaces_id then 'issued' else q.status end)
 from msrc_certificates.certificates issued
 join lateral (select x.* from msrc_certificates.corrections x
  join msrc_certificates.audit request on request.event='research_certificate.correction_requested'
   and request.certificate_id=x.certificate_id and request.snapshot->>'correctionId'=x.id::text
  where x.certificate_id=issued.id or x.certificate_id=issued.replaces_id and x.status='approved' and issued.status='issued'
  order by (x.certificate_id=issued.id) desc,request.occurred_at desc,x.id desc limit 1) q on true
 where issued.id=certificate;
$$;

create function msrc_certificates.research_correction_can_issue(c msrc_certificates.certificates) returns boolean
 language sql stable security invoker set search_path='' as $$
 select exists(select 1 from msrc_certificates.certificates old
  join msrc_certificates.corrections q on q.certificate_id=old.id and q.requested_name=c.recipient_name and q.status='approved'
  join msrc_authorization.account_access account on account.actor_id=old.actor_id and account.state='active'
  join auth.users u on u.id=account.actor_id and u.email_confirmed_at is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false)
  where old.id=c.replaces_id and msrc_certificates.research_correction_available(old) and msrc_participant.ready()
  and old.actor_id=c.actor_id and old.batch_id=c.batch_id and old.edition_key=c.edition_key and old.kind=c.kind
  and old.certificate_type=c.certificate_type and old.edition=c.edition and old.activity=c.activity and old.signature=c.signature
  and (u.banned_until is null or u.banned_until<=statement_timestamp())
  and case c.kind when 'research_presenter' then msrc_participant.age_proven(c.actor_id)
   and msrc_participant.participant_only(c.actor_id) and exists(select 1 from msrc_participant.profiles p where p.actor_id=c.actor_id and p.state='verified')
   when 'research_reviewer' then account.individually_identified and msrc_abstracts.reviewer_eligible(c.edition_key,c.actor_id) else false end);
$$;

revoke all on function public.msrc_research_certificate_request(text,jsonb,uuid,text,uuid),
 public.msrc_staff_research_certificate_request(text,uuid,text,uuid),
 public.msrc_staff_research_certificate_correction(text,text,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.msrc_research_certificate_request(text,jsonb,uuid,text,uuid) to service_role;
grant execute on function public.msrc_staff_research_certificate_request(text,uuid,text,uuid),
 public.msrc_staff_research_certificate_correction(text,text,uuid,text,uuid) to authenticated;

create or replace function msrc_certificates.research_role_candidate(edition text,role text,actor uuid) returns jsonb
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
  'reasons',reasons,'certificate',case when c.id is not null then jsonb_build_object('id',c.id,'status',c.status) end,
   'correction',msrc_certificates.research_correction_projection(c.id));
end$$;

create or replace function msrc_certificates.research_role_owner(edition text,role text,actor uuid) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('state','ready','entries',case when $2='research_reviewer' or entry->>'allocationId' is not null
  or entry->'certificate'<>'null'::jsonb then jsonb_build_array(jsonb_build_object(
   'role',$2,'eligibility',entry->'eligibility','reasons',entry->'reasons','certificate',entry->'certificate','correction',entry->'correction')) else '[]'::jsonb end)
 from msrc_certificates.research_role_candidate(edition,role,actor) entry;
$$;

create or replace function msrc_certificates.research_role_can_issue(c msrc_certificates.certificates) returns boolean
 language plpgsql stable security invoker set search_path='' as $$
declare entry jsonb;release_recipient jsonb;
begin
 if c.replaces_id is not null then return msrc_certificates.research_correction_can_issue(c);end if;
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

create or replace function public.msrc_certificates_generation_finish(certificate_id uuid,worker_id uuid,lease_token uuid,pdf_base64 text) returns jsonb language plpgsql security definer set search_path='' as $$
declare c msrc_certificates.certificates%rowtype;original msrc_certificates.certificates%rowtype;
 settings msrc_certificates.settings%rowtype;data bytea;correction boolean;committed_at timestamptz;begin
 perform msrc_registration.server_only();
 select x.edition_key,x.kind,x.replaces_id into c.edition_key,c.kind,c.replaces_id from msrc_certificates.certificates x where x.id=$1;
 if c.edition_key is null then return jsonb_build_object('state','denied');end if;
 correction:=msrc_certificates.is_research_role(c.kind) and c.replaces_id is not null;
 if msrc_certificates.is_research_role(c.kind) and not correction then perform msrc_certificates.research_role_guard(c.edition_key);
 else perform msrc_certificates.guard(c.edition_key);end if;
 select * into c from msrc_certificates.certificates x where x.id=$1 for update;
 if (case when correction then c.worker_id is null or c.lease_token is null or $2 is null or $3 is null
   when msrc_certificates.is_research_role(c.kind) then not msrc_certificates.research_role_ready(c.edition_key,c.kind)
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
 if correction then
  select * into original from msrc_certificates.certificates q where q.id=c.replaces_id for update;
  committed_at:=clock_timestamp();
  if not msrc_certificates.research_correction_can_issue(c) or original.download_until<=committed_at or original.verify_until<=committed_at then
   return jsonb_build_object('state','ineligible');
  end if;
  update msrc_certificates.certificates q set status='replaced' where q.id=original.id;
  update msrc_certificates.certificates q set pdf=data,status='issued',issued_at=committed_at,
   download_until=original.download_until,verify_until=original.verify_until,worker_id=null,lease_token=null,lease_until=null where q.id=c.id returning * into c;
  perform msrc_certificates.enqueue(c);
  perform msrc_certificates.record(c.edition_key,original.id,'research_certificate.replaced',null,jsonb_build_object('replacementId',c.id));
  perform msrc_certificates.record(c.edition_key,c.id,'certificate.issued',null,jsonb_build_object('replacesId',original.id));
  return jsonb_build_object('state','issued');
 end if;
 select * into settings from msrc_certificates.settings s where s.edition_key=c.edition_key;
 update msrc_certificates.certificates x set pdf=data,status='issued',issued_at=clock_timestamp(),download_until=clock_timestamp()+make_interval(days=>settings.download_retention_days),
 verify_until=clock_timestamp()+make_interval(days=>settings.verification_retention_days),worker_id=null,lease_token=null,lease_until=null where x.id=c.id returning * into c;
 perform msrc_certificates.enqueue(c);perform msrc_certificates.record(c.edition_key,c.id,'certificate.issued');return jsonb_build_object('state','issued');
exception when invalid_parameter_value or check_violation then return jsonb_build_object('state','invalid');end$$;

notify pgrst,'reload schema';
commit;
