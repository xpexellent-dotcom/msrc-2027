-- REV-05, REV-07, EML-03/04, AT-10, ORG-059/099. Freeze the approved language
-- pair and validated destinations while preserving the draft delivery hold.
begin;

create function msrc_abstracts.instructions_ar_valid(english text,arabic text) returns boolean
 language sql immutable security invoker set search_path='' as $$
 select coalesce(char_length(arabic) between 1 and 4000
  and arabic collate "C" ~ '[ء-غف-يٮ-ٯٱ-ۓ]'
  and translate(arabic,chr(9)||chr(10)||chr(13),'') collate "C" !~ '[[:cntrl:]]'
  and translate(english,chr(9)||chr(10)||chr(13),'') collate "C" !~ '[[:cntrl:]]'
  and btrim(arabic)<>btrim(english),false);
$$;

alter table msrc_abstracts.decisions add column instructions_ar text
 check(instructions_ar is null or msrc_abstracts.instructions_ar_valid(instructions,instructions_ar));
alter table msrc_abstracts.batches add column recipient_digest bytea
 check(recipient_digest is null or octet_length(recipient_digest)=32);

create or replace function msrc_abstracts.projection(s msrc_abstracts.submissions) returns jsonb
 language sql volatile security invoker set search_path='' as $$
 select jsonb_build_object('id',s.id,'reference',s.reference,'status',case when s.status='revision_requested' and s.revision_deadline<=clock_timestamp() then 'revision_expired' else s.status end,
  'version',s.version,'document',msrc_abstracts.document_projection(s.document),'wordCount',msrc_abstracts.word_count(s.document->'body'),'finalizedAt',s.finalized_at,'decision',
  (select jsonb_build_object('outcome',d.outcome,'instructions',d.instructions,'revisionDeadline',d.revision_deadline,'permittedFields','[]'::jsonb)
    ||case when d.instructions_ar is not null then jsonb_build_object('instructionsArabic',d.instructions_ar) else '{}'::jsonb end
   from msrc_abstracts.decisions d join msrc_abstracts.publications p on p.decision_id=d.id
   where d.submission_id=s.id order by p.published_at desc,d.id desc limit 1));
$$;

create function msrc_abstracts.decision_recipient_valid(recipient text) returns boolean
 language sql immutable security invoker set search_path='' as $$
 select coalesce(char_length(recipient)<=254 and recipient ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$',false);
$$;

create or replace function msrc_abstracts.message_valid(template text,version integer,locale text,recipient text,payload jsonb) returns boolean
 language plpgsql stable security invoker set search_path='' as $$
declare deadline timestamptz;begin
 if template is distinct from 'abstract_decision' or version is distinct from 1 or locale is distinct from 'en'
 or not msrc_abstracts.decision_recipient_valid(recipient)
 or jsonb_typeof(payload) is distinct from 'object'
 or payload-'instructions_ar'<>jsonb_build_object('reference',payload->'reference','outcome',payload->'outcome','instructions',payload->'instructions','revision_deadline',payload->'revision_deadline')
 or jsonb_typeof(payload->'reference') is distinct from 'string' or coalesce(payload->>'reference','')!~'^[A-Za-z0-9_-]{1,160}$'
 or coalesce(payload->>'outcome','') not in('accept','reject','revise') or jsonb_typeof(payload->'instructions') is distinct from 'string'
 or char_length(payload->>'instructions') not between 1 and 4000
 or (payload ? 'instructions_ar' and (jsonb_typeof(payload->'instructions_ar') is distinct from 'string'
  or not msrc_abstracts.instructions_ar_valid(payload->>'instructions',payload->>'instructions_ar'))) then return false;end if;
 if payload->>'outcome'='revise' then
  if jsonb_typeof(payload->'revision_deadline') is distinct from 'string' then return false;end if;
  begin deadline:=(payload->>'revision_deadline')::timestamptz;exception when others then return false;end;
  return isfinite(deadline);
 end if;
 return payload->'revision_deadline'='null'::jsonb;
end$$;

create function public.msrc_staff_research_decision(edition_key text,submission_id uuid,expected_version integer,outcome text,reason text,
 instructions text,revision_deadline timestamptz,instructions_ar text) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare s msrc_abstracts.submissions%rowtype;id uuid;blocked text;begin
 perform msrc_abstracts.guard();if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if outcome is null or outcome not in('accept','reject','revise') or reason is null or char_length(btrim(reason)) not between 1 and 3000
 or instructions is null or char_length(btrim(instructions)) not between 1 and 4000
 or (instructions_ar is not null and not msrc_abstracts.instructions_ar_valid(btrim(instructions),btrim(instructions_ar)))
 or (outcome='revise' and (revision_deadline is null or not isfinite(revision_deadline) or revision_deadline<=clock_timestamp()))
 or (outcome<>'revise' and revision_deadline is not null) then return jsonb_build_object('state','invalid');end if;
 -- Freeze the scientific basis against scorecard and reviewer mutations.
 perform 1 from msrc_abstracts.settings q where q.edition_key=edition_key for update;
 select * into s from msrc_abstracts.submissions q where q.id=submission_id and q.edition_key=edition_key for update;
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if s.id is null or s.finalized_at is null then return jsonb_build_object('state','unavailable');end if;
 if s.version is distinct from expected_version then return jsonb_build_object('state','conflict');end if;
 if s.status not in('submitted','scientific_review') or not exists(select 1 from msrc_abstracts.snapshots q where q.submission_id=s.id and q.version=s.version) then return jsonb_build_object('state','locked');end if;
 blocked:=msrc_abstracts.screening_decision_block(s.id,s.version,outcome);
 if blocked is not null then return jsonb_build_object('state',blocked);end if;
 insert into msrc_abstracts.decisions(submission_id,submission_version,outcome,reason,instructions,revision_deadline,actor_id,review_basis,instructions_ar)
 values(s.id,s.version,outcome,reason,case when instructions_ar is null then instructions else btrim(instructions) end,revision_deadline,
  auth.uid(),msrc_abstracts.review_basis(s.id,s.version),btrim(instructions_ar)) returning decisions.id into id;
 perform msrc_abstracts.record(edition_key,'decision.prepared',id,jsonb_build_object('submissionId',s.id,'version',s.version));
 return jsonb_build_object('state','prepared','decisionId',id);
end$$;

create or replace function public.msrc_staff_research_decision(edition_key text,submission_id uuid,expected_version integer,outcome text,reason text,
 instructions text,revision_deadline timestamptz) returns jsonb
 language sql security invoker set search_path='' as $$
 select public.msrc_staff_research_decision(edition_key,submission_id,expected_version,outcome,reason,instructions,revision_deadline,null::text);
$$;

create or replace function public.msrc_staff_research_batch(edition_key text,decision_ids uuid[],operation_id uuid,action text) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 b msrc_abstracts.batches%rowtype;
 d msrc_abstracts.decisions%rowtype;
 s msrc_abstracts.submissions%rowtype;
 ids uuid[];
 preview jsonb:='[]'::jsonb;
 held_messages jsonb:='{}'::jsonb;
 message jsonb;
 recipient text;
 digest bytea;
 blocked text;
begin
 perform msrc_abstracts.guard();if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if operation_id is null or action is null or action not in('prepare','publish') or decision_ids is null or cardinality(decision_ids) not between 1 and 200
 or exists(select 1 from unnest(decision_ids) x where x is null) or (select count(*)<>count(distinct x) from unnest(decision_ids) x) then return jsonb_build_object('state','invalid');end if;
 select array_agg(x order by x) into ids from unnest(decision_ids) x;
 perform pg_advisory_xact_lock(hashtextextended('abstract-batch:'||operation_id::text,0));
 perform 1 from msrc_abstracts.settings q where q.edition_key=edition_key for update;
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 select * into b from msrc_abstracts.batches q where q.id=operation_id;
 if found and (b.edition_key<>edition_key or b.decision_ids<>ids) then return jsonb_build_object('state','conflict');end if;
 if action='publish' and b.id is null then return jsonb_build_object('state','preview_required');end if;
 if action='publish' and (select count(*) from msrc_abstracts.publications p where p.batch_id=b.id)=cardinality(ids) then
  return jsonb_build_object('state','published','batchId',b.id,'count',cardinality(ids),'emailState','draft_held');
 end if;
 -- Validate scope before taking case locks. Every mutation uses the edition's settings lock.
 if (select count(distinct q.id) from msrc_abstracts.decisions x join msrc_abstracts.submissions q on q.id=x.submission_id
   where x.id=any(ids) and q.edition_key=edition_key)<>cardinality(ids) then return jsonb_build_object('state','invalid');end if;
 perform 1 from msrc_abstracts.submissions q join msrc_abstracts.decisions x on x.submission_id=q.id
  where q.edition_key=edition_key and x.id=any(ids) order by q.id for update of q;
 -- Serialize recipient changes against this transaction without persisting addresses on batches.
 perform 1 from auth.users u where u.id in (
  select q.actor_id from msrc_abstracts.submissions q join msrc_abstracts.decisions x on x.submission_id=q.id
  where q.edition_key=edition_key and x.id=any(ids)) order by u.id for share of u;
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 for d in select * from msrc_abstracts.decisions q where q.id=any(ids) order by q.id loop
  select * into strict s from msrc_abstracts.submissions where id=d.submission_id;
  if s.version<>d.submission_version or s.status not in('submitted','scientific_review') or exists(select 1 from msrc_abstracts.publications p where p.decision_id=d.id)
  or exists(select 1 from msrc_abstracts.decisions newer where newer.submission_id=s.id and newer.submission_version=s.version and (newer.created_at,newer.id)>(d.created_at,d.id))
  then return jsonb_build_object('state','conflict');end if;
  blocked:=msrc_abstracts.screening_decision_block(s.id,s.version,d.outcome);
  if blocked is not null then return jsonb_build_object('state',blocked);end if;
  if d.review_basis is distinct from msrc_abstracts.review_basis(s.id,s.version) then return jsonb_build_object('state','conflict');end if;

  select u.email into recipient from auth.users u where u.id=s.actor_id and u.email_confirmed_at is not null and u.deleted_at is null;
  if not msrc_abstracts.decision_recipient_valid(recipient) then return jsonb_build_object('state','recipient_unavailable');end if;
  message:=jsonb_build_object('reference',s.reference,'outcome',d.outcome,'instructions',d.instructions,
   'revision_deadline',case when d.revision_deadline is not null then to_char(d.revision_deadline at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end)
   ||case when d.instructions_ar is not null then jsonb_build_object('instructions_ar',d.instructions_ar) else '{}'::jsonb end;
  if not msrc_abstracts.message_valid('abstract_decision',1,'en',recipient,message) then return jsonb_build_object('state','invalid');end if;
  held_messages:=held_messages||jsonb_build_object(d.id::text,jsonb_build_object('recipient',recipient,'payload',message));
  preview:=preview||jsonb_build_array(jsonb_build_object('id',d.id,'reference',s.reference,'outcome',d.outcome,
   'instructions',d.instructions,'instructionsArabic',d.instructions_ar,'revisionDeadline',d.revision_deadline));
 end loop;
 digest:=sha256(convert_to(held_messages::text,'UTF8'));
 if b.id is not null and b.recipient_digest is distinct from digest then return jsonb_build_object('state','conflict');end if;
 if b.id is null then
  insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id,recipient_digest)
  values(operation_id,edition_key,ids,auth.uid(),digest) returning * into b;
  perform msrc_abstracts.record(edition_key,'batch.prepared',b.id,jsonb_build_object('count',cardinality(ids)));
 end if;
 if action='prepare' then return jsonb_build_object('state','prepared','batchId',b.id,'count',cardinality(ids),'decisions',preview,'emailState','draft_held');end if;

 for d in select * from msrc_abstracts.decisions q where q.id=any(ids) order by q.id loop
  message:=held_messages->(d.id::text);
  perform msrc_abstracts.enqueue(d.id,message->>'recipient',message->'payload');
  insert into msrc_abstracts.publications values(d.id,b.id,clock_timestamp());
  update msrc_abstracts.submissions set status=case d.outcome when 'accept' then 'accepted' else 'rejected' end,
   revision_deadline=null,revision_instructions=null where id=d.submission_id;
  update msrc_abstracts.assignments q set status='withdrawn',version=q.version+1 where q.submission_id=d.submission_id and q.status in('assigned','draft');
  perform msrc_abstracts.record(edition_key,'decision.published',d.id,jsonb_build_object('batchId',b.id));
 end loop;
 return jsonb_build_object('state','published','batchId',b.id,'count',cardinality(ids),'emailState','draft_held');
end$$;

revoke all on function msrc_abstracts.instructions_ar_valid(text,text),msrc_abstracts.decision_recipient_valid(text) from public,anon,authenticated,service_role;
revoke all on function public.msrc_staff_research_decision(text,uuid,integer,text,text,text,timestamptz,text) from public,anon,authenticated,service_role;
grant execute on function public.msrc_staff_research_decision(text,uuid,integer,text,text,text,timestamptz,text) to authenticated;
notify pgrst,'reload schema';
commit;
