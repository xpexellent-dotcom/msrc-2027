-- ADM-01/02 and ORG-099. Disposable synthetic scope and keyset regression tests.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql
\ir ../support/abstract-screening-fixtures.psql

select ok(has_function_privilege('authenticated','public.msrc_staff_research_list_page(text,text,text,integer,timestamptz,uuid)','EXECUTE'),
 'Staff uses the authenticated RPC');
select ok(not has_function_privilege(role_name,'public.msrc_staff_research_list_page(text,text,text,integer,timestamptz,uuid)','EXECUTE'),
 role_name||' cannot execute the RPC') from unnest(array['anon','service_role']) role_name;
select set_config('request.jwt.claims','{}',true);
set local role authenticated;
select is(public.msrc_staff_research_list_page('synthetic-desk','','all',12,null,null),
 '{"state":"denied"}'::jsonb,'Execution privilege alone returns no queue data');
reset role;

update msrc_staff.policy set enabled=true,email_daily_limit=1000;
insert into msrc_authorization.edition_config(edition_key) values('synthetic-desk'),('synthetic-desk-other');
select pg_temp.registration_staff_fixture(9821,'synthetic-desk','scientificAdministrator');
select pg_temp.registration_staff_fixture(9822,'synthetic-desk','abstractReviewer');
select pg_temp.registration_staff_fixture(9823,'synthetic-desk','abstractReviewer');
select pg_temp.registration_staff_fixture(9824,'synthetic-desk');
insert into msrc_authorization.role_grants(actor_id,edition_key,role_name,scope_kind,scope_target,grant_reason)
 values(pg_temp.registration_actor(9822),'synthetic-desk','scientificAdministrator','resource','test-only','Synthetic narrower grant');
insert into msrc_abstracts.settings(edition_key,version,configuration)
 select c.edition_key,1,pg_temp.screening_configuration() from msrc_authorization.edition_config c;
insert into msrc_abstracts.settings_versions(edition_key,version,configuration)
 select s.edition_key,1,s.configuration from msrc_abstracts.settings s;
create function pg_temp.desk_page(q text default '',stage text default 'all',size integer default 12,cursor jsonb default null)
 returns jsonb language sql as $$
 select public.msrc_staff_research_list_page('synthetic-desk',q,stage,size,
  (cursor->>'finalizedAt')::timestamptz,(cursor->>'submissionId')::uuid);
$$;
create function pg_temp.desk_submission(n integer) returns uuid language sql immutable as $$
 select ('e7dd0000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;

-- A busy review cycle with ties at the cutoff and a draft that has no receipt.
insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.desk_submission(n),'synthetic-desk',gen_random_uuid(),1,
  jsonb_build_object('title','Synthetic group '||n),'submitted','SYNTHETIC-'||lpad(n::text,4,'0'),6,
  '2027-02-01 15:00:00.123456Z'::timestamptz
 from generate_series(1,390) n;
insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 values(pg_temp.desk_submission(1001),'synthetic-desk-other',gen_random_uuid(),1,'{"title":"Synthetic group other"}','submitted','OTHER-EDITION-CANARY',6,now()),
 (pg_temp.desk_submission(1002),'synthetic-desk',gen_random_uuid(),1,'{"title":"Synthetic draft canary"}','draft',null,6,null);

select pg_temp.abstract_claims(9822);
select is(pg_temp.desk_page(),'{"state":"denied"}'::jsonb,'Reviewer plus resource-scoped science grant cannot read counts or rows');
select pg_temp.abstract_claims(9824);
select is(pg_temp.desk_page()->>'state','ready','Edition Super Admin can oversee the same queue');
select pg_temp.abstract_claims(9821);
select is(public.msrc_staff_research_list_page('synthetic-desk-other','','all',12,null,null),
 '{"state":"denied"}'::jsonb,'Ordinary science admin cannot read another edition');
select is(pg_temp.desk_page('','unknown')->>'state','invalid','Unrecognized stage is invalid');
select is(pg_temp.desk_page(repeat('x',161))->>'state','invalid','Search has a finite length bound');
select is(pg_temp.desk_page('', 'all',51)->>'state','invalid','Page size ceiling is enforced in SQL');
select is(pg_temp.desk_page('', 'all',0)->>'state','invalid','Page size floor is enforced in SQL');
select is(pg_temp.desk_page('', 'all',12,'{"finalizedAt":"2027-02-01T15:00:00Z"}')->>'state','invalid','Partial cursor is invalid');
select is(pg_temp.desk_page('', 'all',12,'{"finalizedAt":"infinity","submissionId":"e7dd0000-0000-4000-8000-000000000001"}')->>'state',
 'invalid','Infinite cursor is invalid');
select is(pg_temp.desk_page('synthetic draft canary')->>'total','0','A draft search returns zero rather than edition totals');
select is(pg_temp.desk_page('synthetic group')->>'total','390','Only finalized edition rows enter the search and total');
select is(pg_temp.desk_page('other-edition-canary')->>'total','0','Search does not leak another edition');
select is(pg_temp.desk_page('synthetic-0042')->'submissions'->0->>'reference','SYNTHETIC-0042','Search matches references case-insensitively');

create temporary table desk_first as select pg_temp.desk_page() result;
select is((select jsonb_array_length(result->'submissions') from desk_first),12,'Default result contains only 12 rows');
select is((select result->'submissions'->0->>'id' from desk_first),pg_temp.desk_submission(390)::text,'UUID is the deterministic descending tiebreaker');
select is((select result#>>'{nextCursor,finalizedAt}' from desk_first),'2027-02-01T15:00:00.123456Z',
 'Cursor preserves the PostgreSQL timestamp microseconds');
select is((select result#>>'{nextCursor,submissionId}' from desk_first),pg_temp.desk_submission(379)::text,
 'Cursor identifies the last returned row');
select is((select result->'stageCounts' from desk_first),
 '{"all":390,"screening":390,"packet":0,"reviews":0,"decision":0,"publication":0,"closed":0}'::jsonb,
 'Counts are complete and zero-filled even though the page is bounded');
select is(pg_temp.desk_page('', 'closed')->>'total','0','Total is scoped to the selected stage');
select is(pg_temp.desk_page('', 'closed')#>>'{stageCounts,all}','390','Stage counts describe the same search before stage filtering');

insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 values(pg_temp.desk_submission(1003),'synthetic-desk',gen_random_uuid(),1,'{"title":"Synthetic group late"}','submitted',
 'SYNTHETIC-LATE',6,'2027-02-01 15:00:00.123457Z');
select is((select pg_temp.desk_page('','all',12,result->'nextCursor')->'submissions'->0->>'id' from desk_first),
 pg_temp.desk_submission(378)::text,'New finalization ahead of the cursor cannot duplicate a prior row on the next page');
select is(pg_temp.desk_page()->'submissions'->0->>'id',pg_temp.desk_submission(1003)::text,'Fresh page shows the newer finalization');
with recursive pages as (
 select 1 n,pg_temp.desk_page('','all',50) result
 union all
 select n+1,pg_temp.desk_page('','all',50,result->'nextCursor') from pages where result->'nextCursor'<>'null'::jsonb and n<10
)
select is((select count(distinct row->>'id') from pages cross join lateral jsonb_array_elements(result->'submissions') row),
 391::bigint,'Every finalized row remains reachable within bounded pages');

-- Persist selected evidence types without invoking participant-facing writes.
create temporary table desk_cases(id,tag,title,token,screening,packet) as
 values
 (pg_temp.desk_submission(1101),'investigation','Integrity example','quince','pending',false),
 (pg_temp.desk_submission(1102),'packet','100%_packet example','hummingbird','passed',false),
 (pg_temp.desk_submission(1103),'reviews','ＡＢＣ reviewing example','saffron','passed',true),
 (pg_temp.desk_submission(1104),'decision','Mandatory failure example','pumpernickel','failed_final',false),
 (pg_temp.desk_submission(1105),'publication','Prepared failure example','wolverine','failed_final',false),
 (pg_temp.desk_submission(1106),'closed','Existing accepted example','gazelle','passed',true),
 (pg_temp.desk_submission(1107),'oralA','Ranked cedar example','cedar','passed',true),
 (pg_temp.desk_submission(1108),'oralB','Ranked mineral example','obsidian','passed',true),
 (pg_temp.desk_submission(1109),'historical','Historic revision example','frangipani','failed_final',true);
insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select id,'synthetic-desk',gen_random_uuid(),1,pg_temp.abstract_document()||jsonb_build_object('title',title,
  'body',jsonb_build_object('background',token,'objectives',token,'methods',token,'results',token,'limitations',token,'conclusion',token)),
  case when tag='closed' then 'accepted' else 'submitted' end,'DESK-'||tag,12,'2027-02-03 15:00:00Z'::timestamptz from desk_cases;
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select s.id,s.version,s.document,s.word_count,1 from msrc_abstracts.submissions s join desk_cases c on c.id=s.id;
insert into msrc_abstracts.packets(submission_id,submission_version,packet,prepared_by)
 select id,1,pg_temp.abstract_packet(),pg_temp.registration_actor(9821) from desk_cases where packet;
insert into msrc_abstracts.screening_settings(edition_key,version,bands,oral_capacity,actor_id,session_id,similarity_policy)
 values('synthetic-desk',1,'{"oralMin":85,"posterMin":60,"borderlineMin":55,"acceptanceMin":55}',1,
 pg_temp.registration_actor(9824),pg_temp.registration_session(9824),pg_temp.internal_similarity_policy());
insert into msrc_abstracts.screenings(submission_id,submission_version,sequence,status,actor_id,session_id,
 operation_id,input_hash,input,note,investigation,investigation_note,similarity_matches,external_checked,external_reference,
 similarity_policy,similarity_score,similarity_band)
 select id,1,1,screening,pg_temp.registration_actor(9821),pg_temp.registration_session(9821),gen_random_uuid(),
  sha256('synthetic'),'{}','Synthetic',tag='investigation','Synthetic integrity queue case','[]',false,'',
  pg_temp.internal_similarity_policy(),0,'pass' from desk_cases;
insert into msrc_abstracts.screening_gates(screening_id,gate,passed,note,actor_id,correctable)
 select r.id,1,false,'Synthetic mandatory failure',r.actor_id,false
 from msrc_abstracts.screenings r where r.status='failed_final';
insert into msrc_abstracts.reviewer_profiles(edition_key,actor_id,affiliations)
 select 'synthetic-desk',pg_temp.registration_actor(n),array['Unrelated peer clinic '||n] from (values(9822),(9823)) actor(n);
insert into msrc_abstracts.assignments(edition_key,submission_id,submission_version,rubric_version,reviewer_id,status,scorecard,score_total,scoring_rule)
 select 'synthetic-desk',id,1,1,pg_temp.registration_actor(n),'completed',pg_temp.owner_scorecard(4),100,'msrc2027_org069'
 from desk_cases cross join (values(9822),(9823)) actor(n) where tag in('oralA','oralB');
insert into msrc_abstracts.decisions(submission_id,submission_version,outcome,reason,instructions,revision_deadline,actor_id,review_basis)
 select id,1,'reject','Synthetic','Synthetic',null,pg_temp.registration_actor(9821),'{}'::jsonb
 from desk_cases where tag='publication'
 union all
 select id,1,'revise','Historical','Historical',now()+interval '1 day',pg_temp.registration_actor(9821),'{}'::jsonb
 from desk_cases where tag='historical';

select is(pg_temp.desk_page('%')->>'total','1','Percent matches literally rather than expanding every search');
select is(pg_temp.desk_page('_')->>'total','1','Underscore matches literally rather than expanding every search');
select is(pg_temp.desk_page('abc reviewing')->'submissions'->0->>'workStage','reviews','NFKC search finds a fullwidth scientific title');
select is(pg_temp.desk_page('integrity example')->'submissions'->0->>'nextAction','investigation','An open investigation stays in screening');
select is(pg_temp.desk_page('', 'packet')->'submissions'->0->>'workStage','packet','Passed screening without a packet enters packet stage');
select is(pg_temp.desk_page('mandatory failure')->'submissions'->0->>'workStage','decision','Recorded mandatory failure enters decision before packet or reviews');
select is(pg_temp.desk_page('prepared failure')->'submissions'->0->>'workStage','publication','A current eligible draft precedes its decision stage');
select is(pg_temp.desk_page('historic revision')->'submissions'->0->>'workStage','decision','Historical revise draft never enters publication');
select is(pg_temp.desk_page('existing accepted')->'submissions'->0->>'workStage','closed','Published accepted status enters closed stage');
select is(pg_temp.desk_page('ranked cedar')->'submissions'->0->>'recommendedBand','additional_review',
 'Search must include the unmatched peer when recommending action for an edition-wide oral-capacity tie');
select is(pg_temp.desk_page('ranked cedar')->'submissions'->0->>'nextAction','additional','Oral cutoff tie remains distinct from the decision stage');
select is(pg_temp.desk_page('ranked cedar')->'submissions'->0->>'completedCount','2','Visible review counts count current eligible cards only');
select is((pg_temp.desk_page('ranked cedar')->'submissions'->0) - array['workStage','nextAction','requiredReviews'],
 (select row from jsonb_array_elements(public.msrc_staff_research_list('synthetic-desk')->'submissions') row
  where row->>'reference'='DESK-oralA'),
 'Paged recommendation, screening status and review counts match the legacy list');
select is(pg_temp.desk_page('', 'decision')->'stageCounts',
 '{"all":400,"screening":392,"packet":1,"reviews":3,"decision":2,"publication":1,"closed":1}'::jsonb,
 'Stage counts partition the full authorized edition');
select is(pg_temp.desk_page('', 'decision')->>'total','2','Stage and total use the same classification');
select ok(pg_temp.desk_page()::text !~ 'Canary Physician|example[.]invalid|Confidential ethics canary',
 'Summary projection never serializes the protected document or reviewer packets');

select * from finish();
rollback;
