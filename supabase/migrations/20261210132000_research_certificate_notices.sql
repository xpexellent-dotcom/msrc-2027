-- CRT-04, EML-01 and ORG-059. Research certificate notices are held drafts.
begin;

alter table msrc_outbox.messages drop constraint messages_template_version_check,
 add constraint messages_template_version_check check(template_version=1 or (template_key='certificate_notice' and template_version=2));

create or replace function msrc_certificates.message_valid(template text,version integer,locale text,recipient text,payload jsonb) returns boolean
 language sql immutable security invoker set search_path='' as $$
 select coalesce(template='certificate_notice' and locale='en' and char_length(recipient)<=254
 and recipient ~ '^[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?([.][A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'
 and jsonb_typeof(payload)='object' and payload->>'certificate_id'~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 and ((version=1
  and payload=jsonb_build_object('certificate_id',payload->'certificate_id','certificate_type',payload->'certificate_type',
   'edition',payload->'edition','activity',payload->'activity')
  and jsonb_typeof(payload->'certificate_type')='string' and char_length(payload->>'certificate_type') between 1 and 200
  and jsonb_typeof(payload->'edition')='string' and char_length(payload->>'edition') between 1 and 200
  and jsonb_typeof(payload->'activity')='string' and char_length(payload->>'activity') between 1 and 200)
 or (version=2 and payload=jsonb_build_object('certificate_id',payload->'certificate_id','research_role',payload->'research_role')
  and payload->>'research_role' in('research_presenter','research_reviewer'))),false);
$$;

create or replace function msrc_certificates.enqueue(c msrc_certificates.certificates) returns void
 language plpgsql security definer set search_path='' as $$
declare recipient text;payload jsonb;outbox_id uuid:=gen_random_uuid();version integer;
begin
 select u.email into recipient from auth.users u where u.id=c.actor_id and u.email_confirmed_at is not null and u.deleted_at is null;
 if c.kind in('research_presenter','research_reviewer') then
  version:=2;
  payload:=jsonb_build_object('certificate_id',c.id,'research_role',c.kind);
 else
  version:=1;
  payload:=jsonb_build_object('certificate_id',c.id,'certificate_type',c.certificate_type,'edition',c.edition,'activity',c.activity);
 end if;
 if not msrc_certificates.message_valid('certificate_notice',version,'en',recipient,payload) then
  raise exception using errcode='22023',message='Certificate delivery address unavailable.';
 end if;
 insert into msrc_outbox.identities(id,key_hash,input_hash) values(outbox_id,sha256(convert_to('certificate/'||c.id::text,'UTF8')),
  sha256(convert_to(jsonb_build_array('certificate_notice',version,'en',recipient,payload)::text,'UTF8')));
 insert into msrc_outbox.messages(id,template_key,template_version,locale,recipient_email,payload,provider_idempotency_key,delivery_hold)
 values(outbox_id,'certificate_notice',version,'en',recipient,payload,'msrc-outbox/'||outbox_id::text,true);
end$$;

commit;
