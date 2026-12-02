-- ORG-099; ABS-09/11/12/15, REV-05/07/08, CFG-03, REL-03.
-- Separate internal similarity screening from human decision publication.
-- No policy defaults, operational window changes, or activation.
begin;

create function msrc_abstracts.similarity_policy_valid(policy jsonb) returns boolean
 language sql immutable security invoker set search_path='' as $$
 select case when jsonb_typeof(policy)='object' then coalesce(
  policy ?& array['at50','at75','sameEditionCorpus','includeEarlierAccepted','comparisonPrecision']
  and (policy-array['at50','at75','sameEditionCorpus','includeEarlierAccepted','comparisonPrecision'])='{}'::jsonb
  and policy->>'at50' in ('pass','manual')
  and policy->>'at75' in ('manual','reject')
  and policy->>'sameEditionCorpus' in ('all','finalized')
  and jsonb_typeof(policy->'includeEarlierAccepted')='boolean'
  and (policy->'comparisonPrecision'='"raw"'::jsonb
       or (jsonb_typeof(policy->'comparisonPrecision')='number' and policy->>'comparisonPrecision' ~ '^[0-6]$')),
  false) else false end;
$$;

alter table msrc_abstracts.screening_settings add column similarity_policy jsonb
 check (similarity_policy is null or msrc_abstracts.similarity_policy_valid(similarity_policy));
alter table msrc_abstracts.screenings
 add column similarity_policy jsonb check (similarity_policy is null or msrc_abstracts.similarity_policy_valid(similarity_policy)),
 add column similarity_score numeric check (similarity_score between 0 and 100),
 add column similarity_band text check (similarity_band in ('pending','pass','manual','reject'));
comment on column msrc_abstracts.screening_settings.similarity_threshold is
 'Historical single-cutoff evidence. Only the current edition similarity_policy controls ORG-099 intake and screening.';
comment on column msrc_abstracts.screenings.external_checked is
 'Historical report attestation. New ORG-099 screening records use internal comparison and leave this field false.';
comment on column msrc_abstracts.screenings.external_reference is
 'Historical report reference. New ORG-099 screening records leave this field empty.';

create function msrc_abstracts.current_similarity_policy(edition text) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select q.similarity_policy from msrc_abstracts.screening_settings q
 where q.edition_key=edition order by q.version desc limit 1;
$$;

create function msrc_abstracts.similarity_band(score numeric,policy jsonb) returns text
 language sql immutable security invoker set search_path='' as $$
 select case
  when score is null or score not between 0 and 100 or not msrc_abstracts.similarity_policy_valid(policy) then 'pending'
  when score<50 then 'pass'
  when score=50 then policy->>'at50'
  when score<75 then 'manual'
  when score=75 then policy->>'at75'
  else 'reject'
 end;
$$;

create or replace function msrc_abstracts.similarity_matches(submission uuid) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',m.id,'reference',m.reference,'title',m.title,'edition',m.edition_key,'version',m.version,'score',m.score
 ) order by m.score desc,m.id),'[]'::jsonb)
 from (
  select other.id,other.reference,coalesce(ox.document,other.document)->>'title' title,other.edition_key,coalesce(ox.version,other.version) version,
   msrc_abstracts.similarity_score(msrc_abstracts.similarity_text(x.document),
    msrc_abstracts.similarity_text(coalesce(ox.document,other.document))) score
  from msrc_abstracts.submissions s
  join msrc_abstracts.snapshots x on x.submission_id=s.id and x.version=s.version
  join msrc_abstracts.submissions other on other.id<>s.id
  cross join lateral (select msrc_abstracts.current_similarity_policy(s.edition_key) policy) cfg
  left join lateral (
   select snap.version,snap.document from msrc_abstracts.snapshots snap
   where snap.submission_id=other.id and (other.edition_key=s.edition_key or exists(
    select 1 from msrc_abstracts.decisions d join msrc_abstracts.publications p on p.decision_id=d.id
    where d.submission_id=snap.submission_id and d.submission_version=snap.version and d.outcome='accept'))
   order by snap.version desc limit 1
  ) ox on true
  where s.id=submission and cfg.policy is not null and (
   (other.edition_key=s.edition_key and (cfg.policy->>'sameEditionCorpus'='all' or ox.version is not null))
   or (other.edition_key<>s.edition_key and cfg.policy->'includeEarlierAccepted'='true'::jsonb and ox.version is not null)
  )
  order by score desc,other.id limit 5
 ) m;
$$;

create function msrc_abstracts.similarity_evidence(submission uuid,edition text) returns jsonb
 language sql stable security invoker set search_path='' as $$
 with compared as materialized (
  select msrc_abstracts.current_similarity_policy(edition) policy,msrc_abstracts.similarity_matches(submission) matches
 ), measured as (
  select policy,matches,case
   when policy is null then null
   when policy->>'comparisonPrecision'='raw' then coalesce((matches->0->>'score')::numeric,0)
   else round(coalesce((matches->0->>'score')::numeric,0),(policy->>'comparisonPrecision')::integer)
  end score
  from compared
 ), classified as (
  select policy,matches,score,msrc_abstracts.similarity_band(score,policy) band
  from measured
 )
 select jsonb_build_object('policy',policy,'matches',matches,'score',score,'band',band,
  'reviewKey',case when band='manual' then encode(sha256(convert_to(jsonb_build_array(policy,matches)::text,'UTF8')),'hex') end)
 from classified;
$$;

create function msrc_abstracts.screening_similarity_result(evidence jsonb,screening jsonb) returns boolean
 language sql immutable security invoker set search_path='' as $$
 select case evidence->>'band'
  when 'pass' then true
  when 'reject' then false
  when 'manual' then case
   when (evidence->>'reviewKey')=(screening->>'similarityReviewKey') then (screening->>'similarityDecision')::boolean
  end
 end;
$$;

create function msrc_abstracts.screening_pass_matches(evidence jsonb,screening_round msrc_abstracts.screenings) returns boolean
 language sql immutable security invoker set search_path='' as $$
 select coalesce(screening_round.status='passed' and not screening_round.investigation
  and screening_round.similarity_policy=evidence->'policy'
  and screening_round.similarity_band=evidence->>'band'
  and msrc_abstracts.screening_similarity_result(evidence,screening_round.input) is true,false);
$$;

create or replace function msrc_abstracts.screening_current(submission uuid) returns boolean
 language sql stable security invoker set search_path='' as $$
 select coalesce(case when r.status='passed' and not r.investigation and r.similarity_policy is not null then
  msrc_abstracts.screening_pass_matches(msrc_abstracts.similarity_evidence(s.id,s.edition_key),r)
 end,false)
 from msrc_abstracts.submissions s
 left join lateral (
  select q.* from msrc_abstracts.screenings q where q.submission_id=s.id and q.submission_version=s.version
  order by q.sequence desc limit 1
 ) r on true
 where s.id=submission;
$$;

create or replace function msrc_abstracts.screening_projection(submission uuid) returns jsonb
 language sql stable security invoker set search_path='' as $$
 with current_evidence as materialized (
  select msrc_abstracts.similarity_evidence(s.id,s.edition_key) evidence
  from msrc_abstracts.submissions s where s.id=submission
 )
 select jsonb_build_object('sequence',coalesce(r.sequence,0),'status',coalesce(r.status,'pending'),
  'investigation',coalesce(r.investigation,false),'investigationNote',coalesce(r.investigation_note,''),'actorId',r.actor_id,'at',r.created_at,
  'gates',msrc_abstracts.screening_gates_json(r.id),'automatic',msrc_abstracts.screening_automatic(x.document),
  'ethicsNote',coalesce(r.input->'ethics'->>'note',''),
  'externalChecked',false,'externalReference','','similarityThreshold',null,
  'similarityPolicy',ev.evidence->'policy','similarityScore',ev.evidence->'score','similarityBand',ev.evidence->'band',
  'similarityDecision',case when r.input->>'similarityReviewKey'=ev.evidence->>'reviewKey' then r.input->'similarityDecision' end,
  'similarityReviewKey',ev.evidence->'reviewKey',
  'matches',ev.evidence->'matches','current',msrc_abstracts.screening_pass_matches(ev.evidence,r),
  'specialty',x.document->>'specialtyId','history',coalesce((select jsonb_agg(jsonb_build_object('sequence',h.sequence,'status',h.status,'investigation',h.investigation,
   'actorId',h.actor_id,'at',h.created_at,'note',h.note,'gates',msrc_abstracts.screening_gates_json(h.id)) order by h.sequence desc)
   from msrc_abstracts.screenings h where h.submission_id=s.id and h.submission_version=s.version),'[]'::jsonb))
 from msrc_abstracts.submissions s join msrc_abstracts.snapshots x on x.submission_id=s.id and x.version=s.version
 left join lateral(select q.* from msrc_abstracts.screenings q where q.submission_id=s.id and q.submission_version=s.version order by q.sequence desc limit 1) r on true
 cross join current_evidence ev
 where s.id=submission;
$$;


create or replace function public.msrc_staff_research_screening_settings(edition_key text) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare cfg msrc_abstracts.screening_settings%rowtype;begin
 perform msrc_abstracts.guard();if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin'],false) is null then return jsonb_build_object('state','denied');end if;
 select * into cfg from msrc_abstracts.screening_settings q where q.edition_key=edition_key order by q.version desc limit 1;
 return jsonb_build_object('state','ready','screeningSettings',jsonb_build_object('version',coalesce(cfg.version,0),'bands',cfg.bands,'similarityThreshold',null,'similarityPolicy',cfg.similarity_policy,'oralCapacity',cfg.oral_capacity));
end$$;

create function public.msrc_staff_research_save_screening_policy(edition_key text,expected_version integer,bands jsonb,similarity_policy jsonb,oral_capacity integer) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare cfg msrc_abstracts.screening_settings%rowtype;begin
 perform msrc_abstracts.guard();if msrc_staff.authorize(edition_key,array['superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if expected_version is null or expected_version<0 or not msrc_abstracts.bands_valid(bands) or (similarity_policy is not null and similarity_policy<>'null'::jsonb and not msrc_abstracts.similarity_policy_valid(similarity_policy)) or oral_capacity<0 then return jsonb_build_object('state','invalid');end if;
 perform 1 from msrc_abstracts.settings s where s.edition_key=edition_key for update;
 if not found then return jsonb_build_object('state','area_not_ready');end if;
 if msrc_staff.authorize(edition_key,array['superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 select * into cfg from msrc_abstracts.screening_settings q where q.edition_key=edition_key order by q.version desc limit 1;
 if coalesce(cfg.version,0)<>expected_version then return jsonb_build_object('state','conflict');end if;
 insert into msrc_abstracts.screening_settings(edition_key,version,bands,similarity_policy,oral_capacity,actor_id,session_id)
 values(edition_key,expected_version+1,nullif(bands,'null'::jsonb),nullif(similarity_policy,'null'::jsonb),oral_capacity,auth.uid(),(auth.jwt()->>'session_id')::uuid);
 perform msrc_abstracts.record(edition_key,'screening.settings_saved',null,jsonb_build_object('version',expected_version+1,'provisional',true));
 return public.msrc_staff_research_screening_settings(edition_key);
end$$;

create or replace function public.msrc_staff_research_confirm_screening(edition_key text,submission_id uuid,expected_version integer,expected_sequence integer,operation_id uuid,screening jsonb) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare s msrc_abstracts.submissions%rowtype;x msrc_abstracts.snapshots%rowtype;previous msrc_abstracts.screenings%rowtype;old msrc_abstracts.screenings%rowtype;
 evidence jsonb;gates jsonb;g jsonb;j jsonb;k text;passed boolean;failed boolean;pending boolean;
 id uuid;status text;digest bytea;begin
 perform msrc_abstracts.guard();if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if expected_version is null or expected_sequence is null or expected_sequence<0 or operation_id is null or jsonb_typeof(screening) is distinct from 'object' or octet_length(screening::text)>24576 then return jsonb_build_object('state','invalid');end if;
 if not (screening ?& array['ethics','relevance','similarityDecision','similarityNote','note','investigation','investigationNote'])
  or (screening-array['ethics','relevance','similarityDecision','similarityReviewKey','similarityNote','note','investigation','investigationNote'])<>'{}'::jsonb
  then return jsonb_build_object('state','invalid');end if;
 foreach k in array array['similarityNote','note','investigationNote'] loop
  if jsonb_typeof(screening->k) is distinct from 'string' or length(screening->>k)>3000 then
   return jsonb_build_object('state','invalid');end if;
 end loop;
 if jsonb_typeof(screening->'investigation') is distinct from 'boolean'
  or (screening->>'investigation'='true' and btrim(screening->>'investigationNote')='')
  or (screening->'similarityDecision'<>'null'::jsonb and (
    jsonb_typeof(screening->'similarityDecision') is distinct from 'boolean'
    or btrim(screening->>'similarityNote')=''
    or not coalesce((screening->>'similarityReviewKey') ~ '^[a-f0-9]{64}$',false)))
  or (screening->'similarityDecision'='null'::jsonb and screening->>'similarityReviewKey' is not null)
  then return jsonb_build_object('state','invalid');end if;
 foreach k in array array['ethics','relevance'] loop
  j:=screening->k;
  if jsonb_typeof(j) is distinct from 'object' or j<>jsonb_build_object('passed',j->'passed','note',j->'note')
   or not(j->'passed'='null'::jsonb or jsonb_typeof(j->'passed')='boolean') or jsonb_typeof(j->'note') is distinct from 'string' or length(j->>'note')>3000
   or j->'passed'<>'null'::jsonb and btrim(j->>'note')='' then return jsonb_build_object('state','invalid');end if;
 end loop;
 -- All research mutations take the existing edition lock before the target lock.
 perform pg_advisory_xact_lock(hashtextextended('abstract-screening:'||operation_id::text,0));
 perform 1 from msrc_abstracts.settings q where q.edition_key=edition_key for update;
 select * into s from msrc_abstracts.submissions q where q.id=submission_id and q.edition_key=edition_key for update;
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if s.id is null or s.finalized_at is null then return jsonb_build_object('state','unavailable');end if;
 digest:=sha256(convert_to(jsonb_build_array(edition_key,submission_id,expected_version,expected_sequence,screening)::text,'UTF8'));
 select * into old from msrc_abstracts.screenings q where q.operation_id=operation_id;
 if found then
  if old.actor_id<>auth.uid() or old.input_hash<>digest then return jsonb_build_object('state','conflict');end if;
  return jsonb_build_object('state','updated');
 end if;
 if s.version<>expected_version then return jsonb_build_object('state','conflict');end if;
 if s.status not in('submitted','scientific_review') then return jsonb_build_object('state','locked');end if;
 select * into x from msrc_abstracts.snapshots q where q.submission_id=s.id and q.version=s.version;
 if x.submission_id is null then return jsonb_build_object('state','unavailable');end if;
 select * into previous from msrc_abstracts.screenings q where q.submission_id=s.id and q.submission_version=s.version order by q.sequence desc limit 1;
 if coalesce(previous.sequence,0)<>expected_sequence then return jsonb_build_object('state','conflict');end if;
 if previous.investigation and screening->>'investigation'='false' and btrim(screening->>'investigationNote')='' then return jsonb_build_object('state','invalid');end if;
 evidence:=msrc_abstracts.similarity_evidence(s.id,edition_key);
 if screening->'similarityDecision'<>'null'::jsonb and (
  evidence->>'band'<>'manual' or (screening->>'similarityReviewKey') is distinct from (evidence->>'reviewKey')
 ) then return jsonb_build_object('state','conflict');end if;
 gates:=msrc_abstracts.screening_automatic(x.document);
 -- G5 requires both automatic completeness and explicit human confirmation.
 passed:=(gates->4->>'passed')::boolean;
 gates:=jsonb_set(gates,'{4}',jsonb_build_object('gate',5,'passed',case when not passed then false else (screening->'ethics'->>'passed')::boolean end,
  'note',(gates->4->>'note')||' '||(screening->'ethics'->>'note')));
 gates:=gates||jsonb_build_array(jsonb_build_object('gate',6,'passed',screening->'relevance'->'passed','note',screening->'relevance'->>'note'));
 passed:=msrc_abstracts.screening_similarity_result(evidence,screening);
 gates:=gates||jsonb_build_array(jsonb_build_object('gate',7,'passed',passed,'note',case evidence->>'band'
  when 'pending' then 'Internal similarity policy is not set.'
  when 'pass' then 'Internal similarity is in the pass band.'
  when 'reject' then 'Internal similarity is in the automatic screening rejection band.'
  else 'Internal similarity is in the manual-screening band.'
 end||' '||(screening->>'similarityNote')));
 select bool_or((v->>'passed')::boolean=false),bool_or(v->'passed'='null'::jsonb) into failed,pending
 from jsonb_array_elements(gates) v;
 status:=case when failed then 'failed_final'
  when pending or screening->>'investigation'='true' then 'pending' else 'passed' end;
 insert into msrc_abstracts.screenings(submission_id,submission_version,sequence,status,actor_id,session_id,operation_id,input_hash,input,note,
  investigation,investigation_note,similarity_matches,external_checked,external_reference,similarity_policy,similarity_score,similarity_band)
 values(s.id,s.version,expected_sequence+1,status,auth.uid(),(auth.jwt()->>'session_id')::uuid,operation_id,digest,screening,screening->>'note',
  (screening->>'investigation')::boolean,screening->>'investigationNote',evidence->'matches',false,'',nullif(evidence->'policy','null'::jsonb),
  (evidence->>'score')::numeric,evidence->>'band') returning screenings.id into id;
 for g in select value from jsonb_array_elements(gates) loop
  insert into msrc_abstracts.screening_gates(screening_id,gate,passed,note,actor_id,correctable)
  values(id,(g->>'gate')::integer,(g->>'passed')::boolean,g->>'note',auth.uid(),case when g->>'passed'='false' then false end);
 end loop;
 -- Existing eligible supervisor notifications remain held under their separate delivery gate.
 perform msrc_abstracts.record(edition_key,case when status='passed' then 'screening.passed' else 'screening.recorded' end,s.id,
  jsonb_build_object('screeningId',id,'submissionVersion',s.version,'sequence',expected_sequence+1,'status',status,'investigation',(screening->>'investigation')::boolean));
 return jsonb_build_object('state','updated');
end$$;

-- A Gate 7 rejection remains actionable only if its saved policy and comparison still fail.
create function msrc_abstracts.screening_rejection_current(screening_round msrc_abstracts.screenings,edition text) returns boolean
 language sql stable security invoker set search_path='' as $$
 select case
  when screening_round.status is distinct from 'failed_final' or screening_round.investigation then false
  when exists(select 1 from msrc_abstracts.screening_gates g where g.screening_id=screening_round.id and g.gate<7 and g.passed=false) then true
  when screening_round.similarity_policy is not null then (
   with current_evidence as materialized (
    select msrc_abstracts.similarity_evidence(screening_round.submission_id,edition) evidence
   )
   select coalesce(screening_round.similarity_policy=evidence->'policy'
    and screening_round.similarity_band=evidence->>'band'
    and msrc_abstracts.screening_similarity_result(evidence,screening_round.input) is false,false)
   from current_evidence
  )
  else false
 end;
$$;

-- Keep the latest failed mandatory gate tied to its immutable screening round.
-- A G7-only rejection also needs proof that the current comparison still fails.
create function msrc_abstracts.screening_decision_block(submission uuid,version integer,outcome text) returns text
 language plpgsql stable security invoker set search_path='' as $$
 declare r msrc_abstracts.screenings%rowtype;edition text;
 begin
  select q.* into r from msrc_abstracts.screenings q where q.submission_id=submission and q.submission_version=version
  order by q.sequence desc limit 1;
  if outcome='revise' then return 'locked';end if;
  if r.investigation then return 'investigation_open';end if;
  if outcome='reject' and r.status='failed_final' then
   select s.edition_key into edition from msrc_abstracts.submissions s where s.id=submission;
   if msrc_abstracts.screening_rejection_current(r,edition) then return null;end if;
  end if;
  if not coalesce(msrc_abstracts.screening_current(submission),false) then return 'screening_required';end if;
  if not coalesce(msrc_abstracts.reviews_complete(submission,version),false) then return 'reviews_incomplete';end if;
  return null;
 end;
$$;


create or replace function public.msrc_staff_research_decision(edition_key text,submission_id uuid,expected_version integer,outcome text,reason text,instructions text,revision_deadline timestamptz) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare s msrc_abstracts.submissions%rowtype;id uuid;blocked text;begin
 perform msrc_abstracts.guard();if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if outcome is null or outcome not in('accept','reject','revise') or reason is null or char_length(btrim(reason)) not between 1 and 3000
 or instructions is null or char_length(btrim(instructions)) not between 1 and 4000
 or (outcome='revise' and (revision_deadline is null or not isfinite(revision_deadline) or revision_deadline<=clock_timestamp()))
 or (outcome<>'revise' and revision_deadline is not null) then return jsonb_build_object('state','invalid');end if;
 -- Freeze the scientific basis against scorecard/response/profile mutations, using their common settings-first lock order.
 perform 1 from msrc_abstracts.settings q where q.edition_key=edition_key for update;
 select * into s from msrc_abstracts.submissions q where q.id=submission_id and q.edition_key=edition_key for update;
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if not found or s.finalized_at is null then return jsonb_build_object('state','unavailable');end if;
 if s.version is distinct from expected_version then return jsonb_build_object('state','conflict');end if;
 if s.status not in('submitted','scientific_review') or not exists(select 1 from msrc_abstracts.snapshots q where q.submission_id=s.id and q.version=s.version) then return jsonb_build_object('state','locked');end if;
 blocked:=msrc_abstracts.screening_decision_block(s.id,s.version,outcome);
 if blocked is not null then return jsonb_build_object('state',blocked);end if;
 insert into msrc_abstracts.decisions(submission_id,submission_version,outcome,reason,instructions,revision_deadline,actor_id,review_basis)
 values(s.id,s.version,outcome,reason,instructions,revision_deadline,auth.uid(),msrc_abstracts.review_basis(s.id,s.version)) returning decisions.id into id;
 perform msrc_abstracts.record(edition_key,'decision.prepared',id,jsonb_build_object('submissionId',s.id,'version',s.version));
 return jsonb_build_object('state','prepared','decisionId',id);
end$$;

create or replace function public.msrc_staff_research_batch(edition_key text,decision_ids uuid[],operation_id uuid,action text) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare b msrc_abstracts.batches%rowtype;d msrc_abstracts.decisions%rowtype;s msrc_abstracts.submissions%rowtype;
 ids uuid[];preview jsonb:='[]'::jsonb;recipient text;blocked text;total integer:=0;begin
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
 if action='publish' and (select count(*) from msrc_abstracts.publications p where p.batch_id=b.id)=cardinality(ids) then return jsonb_build_object('state','published','batchId',b.id,'count',cardinality(ids),'emailState','draft_held');end if;
 -- Lock every target in a stable order and validate the whole batch before any write.
 perform 1 from msrc_abstracts.submissions q join msrc_abstracts.decisions x on x.submission_id=q.id where x.id=any(ids) order by q.id for update of q;
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if (select count(*) from msrc_abstracts.decisions x join msrc_abstracts.submissions q on q.id=x.submission_id where x.id=any(ids) and q.edition_key=edition_key)<>cardinality(ids)
 or (select count(*)<>count(distinct submission_id) from msrc_abstracts.decisions where id=any(ids)) then return jsonb_build_object('state','invalid');end if;
 for d in select * from msrc_abstracts.decisions q where q.id=any(ids) order by q.id loop
 select * into strict s from msrc_abstracts.submissions where id=d.submission_id;
 if s.version<>d.submission_version or s.status not in('submitted','scientific_review') or exists(select 1 from msrc_abstracts.publications p where p.decision_id=d.id)
 or exists(select 1 from msrc_abstracts.decisions newer where newer.submission_id=s.id and newer.submission_version=s.version and (newer.created_at,newer.id)>(d.created_at,d.id))
 then return jsonb_build_object('state','conflict');end if;
 blocked:=msrc_abstracts.screening_decision_block(s.id,s.version,d.outcome);
 if blocked is not null then return jsonb_build_object('state',blocked);end if;
 if d.review_basis is distinct from msrc_abstracts.review_basis(s.id,s.version) then return jsonb_build_object('state','conflict');end if;
 preview:=preview||jsonb_build_array(jsonb_build_object('id',d.id,'reference',s.reference,'outcome',d.outcome,'instructions',d.instructions,'revisionDeadline',d.revision_deadline));
 end loop;
 if b.id is null then insert into msrc_abstracts.batches values(operation_id,edition_key,ids,auth.uid(),clock_timestamp()) returning * into b;
 perform msrc_abstracts.record(edition_key,'batch.prepared',b.id,jsonb_build_object('count',cardinality(ids)));end if;
 if action='prepare' then return jsonb_build_object('state','prepared','batchId',b.id,'count',cardinality(ids),'decisions',preview);end if;
 for d in select * from msrc_abstracts.decisions q where q.id=any(ids) order by q.id loop
 select * into strict s from msrc_abstracts.submissions where id=d.submission_id;
 select email into strict recipient from auth.users where id=s.actor_id and email_confirmed_at is not null and deleted_at is null;
 perform msrc_abstracts.enqueue(d.id,recipient,jsonb_build_object('reference',s.reference,'outcome',d.outcome,'instructions',d.instructions,
 'revision_deadline',case when d.revision_deadline is not null then to_char(d.revision_deadline at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end));
 insert into msrc_abstracts.publications values(d.id,b.id,clock_timestamp());
 update msrc_abstracts.submissions set status=case d.outcome when 'accept' then 'accepted' else 'rejected' end,
 revision_deadline=null,revision_instructions=null where id=s.id;
 update msrc_abstracts.assignments q set status='withdrawn',version=q.version+1 where q.submission_id=s.id and q.status in('assigned','draft');
 perform msrc_abstracts.record(edition_key,'decision.published',d.id,jsonb_build_object('batchId',b.id));total:=total+1;
 end loop;
 return jsonb_build_object('state','published','batchId',b.id,'count',total,'emailState','draft_held');
end$$;

create or replace function msrc_abstracts.recommendation_cohort(edition text) returns jsonb
 language sql stable security invoker set search_path='' as $$
 with cfg as (select q.* from msrc_abstracts.screening_settings q where q.edition_key=edition order by q.version desc limit 1),
 cohort as materialized (
  select q.id,q.status,coalesce(msrc_abstracts.screening_current(q.id),false) screened,
   msrc_abstracts.screening_rejection_current(r,q.edition_key) rejection_current,
   coalesce(r.investigation,false) investigation,
   msrc_abstracts.review_summary(q.id) summary
  from msrc_abstracts.submissions q
  left join lateral(select latest.* from msrc_abstracts.screenings latest where latest.submission_id=q.id and latest.submission_version=q.version
   order by latest.sequence desc limit 1) r on true
  where q.edition_key=edition and q.finalized_at is not null),
 classified as materialized (
  select c.*,case when c.investigation then 'investigation' when c.rejection_current then 'reject' when not c.screened then 'screening_required'
   else msrc_abstracts.provisional_band((c.summary->>'meanScore')::numeric,
    (select coalesce(jsonb_agg(r->'scorecard'),'[]'::jsonb) from jsonb_array_elements(c.summary->'reviews') r),cfg.bands,null) end band
  from cohort c left join cfg on true),
 oral_ranks as (
  select c.id,rank() over(order by (c.summary->>'meanScore')::numeric desc)-1 higher,
   count(*) over(partition by (c.summary->>'meanScore')::numeric) tied
  from classified c where c.band='oral_candidate' and c.status not in('rejected','withdrawn'))
 select coalesce(jsonb_object_agg(c.id::text,case
  when c.band='oral_candidate' and cfg.oral_capacity is not null and r.higher>=cfg.oral_capacity then 'poster'
  when c.band='oral_candidate' and cfg.oral_capacity is not null and r.higher+r.tied>cfg.oral_capacity then 'additional_review'
  else c.band end),'{}'::jsonb)
 from classified c left join oral_ranks r on r.id=c.id left join cfg on true;
$$;

create or replace function msrc_abstracts.window_status(edition text) returns jsonb
 language sql volatile security invoker set search_path='' as $$
 select jsonb_build_object('version',coalesce(s.version,0),'enabled',coalesce(s.enabled,false),
 'opensAt',to_char((s.configuration->>'opensAt')::timestamptz at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'closesAt',to_char((s.configuration->>'closesAt')::timestamptz at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'observedAt',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'similarityPolicyVersion',1,'similarityReady',(msrc_abstracts.current_similarity_policy(edition) is not null),
 'participantEnabled',coalesce(p.enabled,false),'privacyReady',p.privacy_version is not null,
 'privacyVersion',p.privacy_version,'emailDailyLimit',p.email_daily_limit,
 'emailReady',p.email_daily_limit is not null,'retentionReady',coalesce(r.enabled,false))
 from (values(1)) seed(n) left join msrc_abstracts.settings s on s.edition_key=edition
 left join msrc_participant.policy p on p.singleton left join msrc_participant.retention_policy r on r.singleton;
$$;

create or replace function msrc_abstracts.participant_settings(edition text) returns jsonb language sql volatile security invoker set search_path='' as $$
 select jsonb_build_object('specialties',c->'specialties','studyTypes',c->'studyTypes','keywordCount',c->'keywordCount','opensAt',c->'opensAt','closesAt',c->'closesAt',
 'correspondingAuthorPolicy',c->'correspondingAuthorPolicy','windowState',case when not msrc_abstracts.submission_settings_ready(c) or not msrc_participant.ready() or msrc_abstracts.current_similarity_policy(edition) is null then 'not_ready'
 when coalesce(s.enabled,false) and clock_timestamp()>=(c->>'opensAt')::timestamptz and clock_timestamp()<(c->>'closesAt')::timestamptz then 'open' else 'closed' end)
 from (select coalesce((select configuration from msrc_abstracts.settings where edition_key=edition),msrc_abstracts.settings_defaults()) c) x
 left join msrc_abstracts.settings s on s.edition_key=edition;
$$;

create or replace function msrc_abstracts.participant(edition text,action text,submission_id uuid,expected_version integer,d jsonb,operation_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare cfg msrc_abstracts.settings%rowtype;s msrc_abstracts.submissions%rowtype;result jsonb;previous msrc_abstracts.operations%rowtype;budget msrc_abstracts.mutation_limits%rowtype;
 input bytea;reference_number bigint;window_open boolean;begin
 perform 1 from msrc_authorization.account_access a where a.actor_id=auth.uid() for share;
 perform 1 from auth.users u where u.id=auth.uid() for share;
 if not msrc_participant.ready() then return jsonb_build_object('state','closed');end if;
 if msrc_participant.observe_profile(edition) is null or not msrc_participant.age_proven(auth.uid()) then return jsonb_build_object('state','denied');end if;
 if action='me' then
 select coalesce(jsonb_agg(msrc_abstracts.projection(q) order by q.created_at desc,q.id),'[]'::jsonb) into result from msrc_abstracts.submissions q where q.edition_key=edition and q.actor_id=auth.uid();
 return jsonb_build_object('state','ready','settings',msrc_abstracts.participant_settings(edition),'submissions',result,'presenter',msrc_abstracts.presenter(auth.uid(),edition));end if;
 if operation_id is null or expected_version is null or expected_version<0 then return jsonb_build_object('state','invalid');end if;
 perform pg_advisory_xact_lock(hashtextextended('abstract-operation:'||edition||':'||auth.uid()::text||':'||operation_id::text,0));
 if msrc_participant.observe_profile(edition) is null or not msrc_participant.age_proven(auth.uid()) then return jsonb_build_object('state','denied');end if;
 input:=sha256(convert_to(jsonb_build_array(action,submission_id,expected_version,d)::text,'UTF8'));
 select * into previous from msrc_abstracts.operations o where o.edition_key=edition and o.actor_id=auth.uid() and o.operation_id=operation_id;
 if found then if previous.input_hash<>input then return jsonb_build_object('state','conflict');end if;return previous.result;end if;
 insert into msrc_abstracts.mutation_limits values(auth.uid(),clock_timestamp(),1)
 on conflict on constraint mutation_limits_pkey do update set
 window_started_at=case when msrc_abstracts.mutation_limits.window_started_at<=clock_timestamp()-interval '1 minute' then clock_timestamp() else msrc_abstracts.mutation_limits.window_started_at end,
 used=case when msrc_abstracts.mutation_limits.window_started_at<=clock_timestamp()-interval '1 minute' then 1 else least(61,msrc_abstracts.mutation_limits.used+1) end returning * into budget;
 if budget.used>60 then
 if not exists(select 1 from msrc_abstracts.audit a where a.actor_id=auth.uid() and a.event='mutation.limited' and a.created_at>=budget.window_started_at) then
 perform msrc_abstracts.record(edition,'mutation.limited',null);end if;return jsonb_build_object('state','limited');end if;
 -- Settings and window are re-read after lock acquisition. This serializes settings, finalization and edition references.
 select * into cfg from msrc_abstracts.settings q where q.edition_key=edition for update;
 if msrc_participant.observe_profile(edition) is null or not msrc_participant.age_proven(auth.uid()) then return jsonb_build_object('state','denied');end if;
 if cfg.edition_key is null or not cfg.enabled or not msrc_abstracts.submission_settings_ready(cfg.configuration) or msrc_participant.profile_expired(edition) then return jsonb_build_object('state','closed');end if;
 window_open:=clock_timestamp()>=(cfg.configuration->>'opensAt')::timestamptz and clock_timestamp()<(cfg.configuration->>'closesAt')::timestamptz;
 if submission_id is not null then
 select * into s from msrc_abstracts.submissions q where q.id=submission_id and q.edition_key=edition and q.actor_id=auth.uid() for update;
 if not found then return jsonb_build_object('state','denied');end if;
 if s.version<>expected_version then return jsonb_build_object('state','conflict');end if;

 if s.status<>'draft' and s.finalized_at is null then return jsonb_build_object('state','locked');end if;

 elsif expected_version<>0 or action<>'save' then return jsonb_build_object('state','invalid');end if;
 if msrc_participant.observe_profile(edition) is null or not msrc_participant.age_proven(auth.uid()) then return jsonb_build_object('state','denied');end if;
 window_open:=clock_timestamp()>=(cfg.configuration->>'opensAt')::timestamptz and clock_timestamp()<(cfg.configuration->>'closesAt')::timestamptz;
 if not window_open then return jsonb_build_object('state','closed');end if;
 -- Actor/edition locking serializes independent operation ids, single-draft creation
 -- and chance consumption. The settings-row lock is acquired first throughout.
 perform pg_advisory_xact_lock(hashtextextended('abstract-participant:'||edition||':'||auth.uid()::text,0));
 if action='finalize' then
 if not msrc_participant.profile_submission_gate(auth.uid(),edition) then return jsonb_build_object('state','profile_incomplete');end if;
 if not msrc_abstracts.presenter_eligible(auth.uid(),edition) then return jsonb_build_object('state','presenter_ineligible');end if;
 end if;
 if exists(select 1 from msrc_abstracts.submissions q where q.edition_key=edition and q.actor_id=auth.uid() and q.finalized_at is not null) then return jsonb_build_object('state','submission_used');end if;
 if action='save' then
 if not msrc_abstracts.document_valid(d,cfg.configuration,false) then return jsonb_build_object('state','invalid');end if;
 d:=msrc_abstracts.bind_presenter(d,auth.uid(),edition);
 if not msrc_abstracts.document_valid(d,cfg.configuration,false) then return jsonb_build_object('state','invalid');end if;
 if s.id is null and exists(select 1 from msrc_abstracts.submissions q where q.edition_key=edition and q.actor_id=auth.uid() and q.status='draft') then return jsonb_build_object('state','conflict');end if;
 if s.id is null then
 insert into msrc_abstracts.submissions(edition_key,actor_id,version,document,word_count) values(edition,auth.uid(),1,d,msrc_abstracts.word_count(d->'body')) returning * into s;
 else update msrc_abstracts.submissions q set document=d,word_count=msrc_abstracts.word_count(d->'body'),version=q.version+1 where q.id=s.id returning * into s;end if;
 perform msrc_abstracts.record(edition,'draft.saved',s.id,jsonb_build_object('version',s.version));
 result:=jsonb_build_object('state','saved','submission',msrc_abstracts.projection(s));
 elsif action='finalize' then
 s.document:=msrc_abstracts.bind_presenter(s.document,auth.uid(),edition);
 if not msrc_abstracts.document_valid(s.document,cfg.configuration,true) then return jsonb_build_object('state','invalid');end if;
 -- ORG-070/099: keep stage-one file-free and require an approved internal comparison policy.
 if msrc_abstracts.current_similarity_policy(edition) is null then return jsonb_build_object('state','closed');end if;
 if s.reference is null then update msrc_abstracts.settings q set next_reference=q.next_reference+1 where q.edition_key=edition returning next_reference-1 into reference_number;end if;
 update msrc_abstracts.submissions q set status='submitted',finalized_at=coalesce(q.finalized_at,clock_timestamp()),pi_key=null,document=s.document,word_count=msrc_abstracts.word_count(s.document->'body'),
 reference=coalesce(q.reference,edition||'-ABS-'||lpad(reference_number::text,6,'0')),revision_deadline=null,revision_instructions=null where q.id=s.id returning * into s;
 insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version) values(s.id,s.version,s.document,s.word_count,cfg.version);
 insert into msrc_abstracts.authors(submission_id,submission_version,position,author_id,name,email,affiliations)
 select s.id,s.version,ordinality::integer,(a->>'id')::uuid,a->>'name',a->>'email',array(select jsonb_array_elements_text(a->'affiliations')) from jsonb_array_elements(s.document->'authors') with ordinality x(a,ordinality);
 update msrc_abstracts.assignments q set status='withdrawn',version=q.version+1 where q.submission_id=s.id and q.submission_version<>s.version and q.status in('assigned','draft');
 perform msrc_abstracts.record(edition,'submission.finalized',s.id,jsonb_build_object('version',s.version,'wordCount',s.word_count));
 result:=jsonb_build_object('state','finalized','submission',msrc_abstracts.projection(s));
 else return jsonb_build_object('state','invalid');end if;
 insert into msrc_abstracts.operations values(edition,auth.uid(),operation_id,input,result);return result;
end$$;

-- The legacy write path cannot accidentally restore the retired policy.
revoke all on function public.msrc_staff_research_save_screening_settings(text,integer,jsonb,numeric,integer)
 from public,anon,authenticated,service_role;
revoke all on function public.msrc_staff_research_save_screening_policy(text,integer,jsonb,jsonb,integer)
 from public,anon,authenticated,service_role;
grant execute on function public.msrc_staff_research_save_screening_policy(text,integer,jsonb,jsonb,integer) to authenticated;

revoke all on function msrc_abstracts.similarity_policy_valid(jsonb),msrc_abstracts.current_similarity_policy(text),
 msrc_abstracts.similarity_band(numeric,jsonb),msrc_abstracts.similarity_evidence(uuid,text),
 msrc_abstracts.screening_similarity_result(jsonb,jsonb),msrc_abstracts.screening_pass_matches(jsonb,msrc_abstracts.screenings),
 msrc_abstracts.screening_decision_block(uuid,integer,text),
 msrc_abstracts.screening_rejection_current(msrc_abstracts.screenings,text)
 from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
