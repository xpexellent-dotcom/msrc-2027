-- ORG-099, ABS-11. Compare the index proof against exact current evidence.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql
\ir ../support/abstract-screening-fixtures.psql

select ok(not has_function_privilege(role_name,'msrc_abstracts.screening_below_similarity_review(uuid,text,text)','EXECUTE'),
 role_name||' cannot execute the private similarity proof') from unnest(array['anon','authenticated','service_role']) role_name;
select is(to_regclass('msrc_abstracts.snapshots_similarity_text_trgm_idx') is not null,
 exists(select 1 from pg_extension where extname='pg_trgm' and extnamespace='extensions'::regnamespace),
 'The expression index is conditional on pg_trgm in the standard schema');

insert into msrc_authorization.edition_config(edition_key) values('synthetic-index'),('synthetic-index-other');
insert into msrc_abstracts.settings(edition_key,version,configuration)
 select edition_key,1,pg_temp.screening_configuration() from msrc_authorization.edition_config where edition_key in ('synthetic-index','synthetic-index-other');
insert into msrc_abstracts.settings_versions(edition_key,version,configuration)
 select edition_key,version,configuration from msrc_abstracts.settings where edition_key in ('synthetic-index','synthetic-index-other');
insert into msrc_abstracts.screening_settings(edition_key,version,similarity_policy,actor_id,session_id)
 values('synthetic-index',1,pg_temp.internal_similarity_policy(),pg_temp.registration_actor(9828),pg_temp.registration_session(9828));

create function pg_temp.index_id(n integer) returns uuid language sql immutable as $$
 select ('e7d10000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.index_has_trgm() returns boolean language sql stable as $$
 select exists(select 1 from pg_extension where extname='pg_trgm');
$$;
create function pg_temp.index_body(manual_peer boolean default false) returns text language sql stable as $$
 select case when pg_temp.index_has_trgm() then case when manual_peer then 'abc def' else 'abc' end
  else case when manual_peer then 'a b c d e' else 'a b c d' end end;
$$;
create function pg_temp.index_submission(n integer,body text,edition text default 'synthetic-index',submission_status text default 'submitted')
 returns void language sql as $$
 with inserted as (
  insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
  values(pg_temp.index_id(n),edition,gen_random_uuid(),1,jsonb_build_object('body',jsonb_build_object('background',body)),submission_status,
   case when submission_status<>'draft' then 'SYNTHETIC-INDEX-'||n end,6,case when submission_status<>'draft' then now() end)
  returning id,document
 )
 insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,1,document,6,1 from inserted;
$$;
create function pg_temp.index_exact_current(submission uuid) returns boolean language sql stable as $$
 select msrc_abstracts.screening_pass_matches(msrc_abstracts.similarity_evidence(s.id,s.edition_key),r)
 from msrc_abstracts.submissions s
 join lateral(select v.* from msrc_abstracts.screenings v where v.submission_id=s.id and v.submission_version=s.version
  order by v.sequence desc limit 1) r on true
 where s.id=submission;
$$;
create function pg_temp.index_round(sequence integer) returns void language sql as $$
 with evidence as materialized (select msrc_abstracts.similarity_evidence(pg_temp.index_id(1),'synthetic-index') data)
 insert into msrc_abstracts.screenings(submission_id,submission_version,sequence,status,actor_id,session_id,operation_id,input_hash,input,note,
  investigation,investigation_note,similarity_matches,external_checked,external_reference,similarity_policy,similarity_score,similarity_band)
 select pg_temp.index_id(1),1,sequence,'passed',pg_temp.registration_actor(9828),pg_temp.registration_session(9828),gen_random_uuid(),sha256('synthetic'),
  jsonb_build_object('similarityDecision',true,'similarityReviewKey',data->>'reviewKey'),'synthetic',false,'',data->'matches',false,'',
  data->'policy',(data->>'score')::numeric,data->>'band' from evidence;
$$;

select pg_temp.index_submission(1,pg_temp.index_body());
select pg_temp.index_submission(2,'nop qrs tuv');
select pg_temp.index_submission(3,pg_temp.index_body(),'synthetic-index-other');
select pg_temp.index_submission(4,pg_temp.index_body(),'synthetic-index','draft');
select pg_temp.index_round(1);
select is(msrc_abstracts.screening_below_similarity_review(pg_temp.index_id(1),'synthetic-index',pg_temp.index_body()),
 case when to_regclass('msrc_abstracts.snapshots_similarity_text_trgm_idx') is not null then true end,
 'The private proof excludes this version, other editions, and drafts, or requests fallback when the index is unavailable');
select ok(msrc_abstracts.screening_current(pg_temp.index_id(1)),'The saved pass is current with no finalized peer at or above 50');
select is(msrc_abstracts.screening_current(pg_temp.index_id(1)),pg_temp.index_exact_current(pg_temp.index_id(1)),
 'The pass proof agrees with the exact saved evidence check');

select pg_temp.index_submission(5,pg_temp.index_body(true));
select is(msrc_abstracts.similarity_band(msrc_abstracts.similarity_score(pg_temp.index_body(),pg_temp.index_body(true)),pg_temp.internal_similarity_policy()),
 'manual','The new finalized peer is in the manual band');
select is(msrc_abstracts.similarity_score('abc','abc def'),case when pg_temp.index_has_trgm() then 50::numeric else 0::numeric end,
 'The trigram fixture lands exactly on the unrounded 50 boundary');
select set_config('pg_trgm.similarity_threshold','0.99',true);
select set_config('gin_fuzzy_search_limit','1',true);
select ok(not msrc_abstracts.screening_current(pg_temp.index_id(1)),
 'A new peer beginning at the inclusive manual boundary invalidates the stored pass even with a different session threshold');
select is(msrc_abstracts.screening_current(pg_temp.index_id(1)),pg_temp.index_exact_current(pg_temp.index_id(1)),
 'The boundary result agrees with the exact saved evidence check');
select is(current_setting('pg_trgm.similarity_threshold'),'0.99','The caller threshold is restored after the proof');
select is(current_setting('gin_fuzzy_search_limit'),'1','The caller GIN search setting is restored after the proof');

insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 values(pg_temp.index_id(5),2,'{"body":{"background":"xyz"}}',6,1);
select ok(msrc_abstracts.screening_current(pg_temp.index_id(1)),'The saved pass is current when a high match exists only in a superseded peer version');
select is(msrc_abstracts.screening_current(pg_temp.index_id(1)),pg_temp.index_exact_current(pg_temp.index_id(1)),
 'The superseded version result agrees with the exact latest peer evidence check');

select pg_temp.index_submission(6,pg_temp.index_body(true));
select pg_temp.index_round(2);
select ok(msrc_abstracts.screening_current(pg_temp.index_id(1)),'A saved manual pass with current match evidence stays valid');
select pg_temp.index_submission(7,pg_temp.index_body(true));
select is(msrc_abstracts.similarity_evidence(pg_temp.index_id(1),'synthetic-index')->>'band','manual',
 'The newly finalized peer leaves the highest comparison in the manual band');
select ok(not msrc_abstracts.screening_current(pg_temp.index_id(1)),'The new match makes the saved manual digest stale');
select is(msrc_abstracts.screening_current(pg_temp.index_id(1)),pg_temp.index_exact_current(pg_temp.index_id(1)),
 'The stale manual result agrees with the exact saved evidence check');

insert into msrc_abstracts.screening_settings(edition_key,version,similarity_policy,actor_id,session_id)
 values('synthetic-index',2,null,pg_temp.registration_actor(9828),pg_temp.registration_session(9828));
select ok(not msrc_abstracts.screening_current(pg_temp.index_id(1)),'The approval check stays closed when the edition policy is missing');

select * from finish();
rollback;
