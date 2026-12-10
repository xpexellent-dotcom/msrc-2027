-- ABS-01--13 / REV-01--09. Synthetic rollback only. No hosted activity.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/profile-complete-fixtures.psql
\ir ../support/abstract-fixtures.psql
\ir ../support/abstract-screening-fixtures.psql
select is((select count(*) from msrc_abstracts.settings),0::bigint,'No scientific settings seeded');
select ok(not exists(select 1 from pg_class c where c.relnamespace='msrc_abstracts'::regnamespace and c.relkind='r' and not(c.relrowsecurity and c.relforcerowsecurity)),'All abstract tables force RLS without fixed object count');
select ok(not exists(select 1 from pg_policies where schemaname='msrc_abstracts'),'Private tables have no permissive client policies');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(name) where has_schema_privilege(name,'msrc_abstracts','USAGE')),'No API schema access');
select ok(not exists(select 1 from pg_class c cross join(values('anon'),('authenticated'),('service_role')) r(name) where c.relnamespace='msrc_abstracts'::regnamespace and c.relkind='r' and has_table_privilege(name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'No direct API table access');
select ok(not exists(select 1 from pg_proc p where p.pronamespace='msrc_abstracts'::regnamespace and p.prosecdef and not('search_path=""'=any(p.proconfig))),'Private definers pin search_path');
select ok(not exists(select 1 from pg_proc p cross join lateral aclexplode(p.proacl) a where p.pronamespace='msrc_abstracts'::regnamespace and a.grantee in(0,'anon'::regrole,'authenticated'::regrole,'service_role'::regrole)),'No private helper execute ACL');
select ok(not exists(select 1 from pg_proc p cross join lateral aclexplode(p.proacl) a where p.pronamespace='public'::regnamespace and p.proname like 'msrc_abstracts_%' and a.grantee in(0,'anon'::regrole,'authenticated'::regrole)),'Participant RPCs remain server only');
select is(public.msrc_abstracts_status('synthetic-abstracts')->>'enabled','false','Absent settings close abstracts');
set local role anon;
select throws_ok($$select public.msrc_staff_research_list('synthetic-abstracts')$$,'42501',null,'Anonymous staff RPC denied');
reset role;
set local role authenticated;
select throws_ok($$select public.msrc_abstracts_me('synthetic-abstracts','{}'::jsonb)$$,'42501',null,'Clients cannot forge forwarded participant claims');
reset role;
select is(msrc_abstracts.word_count('{"background":"one two-three ... 123"}'::jsonb),9,'Word rule excludes punctuation and preserves hyphenated token');
select is(msrc_abstracts.word_count(jsonb_build_object('background',U&'one\00a0two\2003three\FEFFfour')),10,'ECMAScript Unicode whitespace separators match');
select is(msrc_abstracts.word_count('{"background":"مرحبا étude 研究 १२३"}'::jsonb),10,'Unicode letters and digits count');
select is(msrc_abstracts.word_count(jsonb_build_object('background',U&'\00BD \00B2 \2163 \+01E4D0')),10,'Unicode numeric categories and recent letters match JavaScript L/N');
select is(msrc_abstracts.word_count(jsonb_build_object('background',U&'one\0085two\200Bthree')),7,'Non-ECMAScript separators cannot inflate server word count');
select ok(not msrc_abstracts.settings_valid(msrc_abstracts.settings_defaults(),true),'Empty settings cannot open');
select ok(msrc_abstracts.settings_valid(pg_temp.abstract_settings(),true),'Explicit synthetic settings complete');
select ok(not msrc_abstracts.settings_valid(pg_temp.abstract_settings()||'{"reviewersPerAbstract":null}'::jsonb,true),'Missing reviewer count closes');
select ok(not msrc_abstracts.settings_valid(pg_temp.abstract_settings()||'{"blindingPolicy":null}'::jsonb,true),'Missing blinding policy closes');
select ok(not msrc_abstracts.settings_valid(pg_temp.abstract_settings()||'{"aggregationPolicy":"arbitrary prose"}'::jsonb,true),'Unsupported aggregation does not silently run a different algorithm');
select ok(msrc_abstracts.document_valid(pg_temp.abstract_document(),pg_temp.abstract_settings(),true),'Completed six-section document includes supervisor and declarations');
select ok(not msrc_abstracts.document_valid(jsonb_set(pg_temp.abstract_document(),'{body,background}',to_jsonb(repeat('word ',345))),pg_temp.abstract_settings(),true),'Server rejects total above 350 including headings');
select ok(not msrc_abstracts.document_valid(pg_temp.abstract_document()||'{"supervisor":"Invented"}'::jsonb,pg_temp.abstract_settings(),true),'Unknown scientific fields rejected');
update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
update msrc_staff.policy set enabled=true,email_daily_limit=1000;
insert into msrc_authorization.edition_config(edition_key) values('synthetic-abstracts');
select pg_temp.registration_fixture(9001,'synthetic-abstracts');
select pg_temp.registration_fixture(9002,'synthetic-abstracts');
select pg_temp.registration_fixture(9003,'synthetic-abstracts');
select pg_temp.complete_profile(n,'synthetic-abstracts') from generate_series(9001,9003) n;
update msrc_participant.profile_details set student_status='year_6' where edition_key='synthetic-abstracts';
select pg_temp.registration_staff_fixture(9100,'synthetic-abstracts');
select pg_temp.registration_staff_fixture(9101,'synthetic-abstracts','scientificAdministrator');
select pg_temp.registration_staff_fixture(9102,'synthetic-abstracts','abstractReviewer');
select pg_temp.registration_staff_fixture(9103,'synthetic-abstracts','abstractReviewer');
select pg_temp.registration_staff_fixture(9104,'synthetic-abstracts','finance');
select pg_temp.registration_staff_fixture(9105,'synthetic-abstracts','abstractReviewer');
select pg_temp.abstract_claims(9104);
select is(public.msrc_staff_research_settings('synthetic-abstracts')->>'state','denied','Finance cannot inspect science');
select pg_temp.abstract_claims(9100);
select is(public.msrc_staff_research_save_settings('synthetic-abstracts',0,pg_temp.screening_configuration())->>'state','ready','Assured Super Admin may manage explicit settings');
select is((select enabled from msrc_abstracts.settings where edition_key='synthetic-abstracts'),false,'Saving complete settings never enables workflow');
select is((select evidence_ready from msrc_abstracts.settings where edition_key='synthetic-abstracts'),false,'Saving settings never bypasses evidence gate');
select is(public.msrc_staff_research_save_settings('synthetic-abstracts',0,pg_temp.screening_configuration())->>'state','conflict','Settings CAS rejects stale writes');
select is(public.msrc_staff_research_auto_assign('synthetic-abstracts',gen_random_uuid())->>'count','0','Super Admin may use scientific assignment workflow; no target is assigned');
select is(public.msrc_abstracts_save_draft('synthetic-abstracts',pg_temp.registration_claims(9001),null,0,pg_temp.abstract_document(),gen_random_uuid())->>'state','closed','Disabled workflow refuses drafts');
update msrc_abstracts.settings set enabled=true where edition_key='synthetic-abstracts';
update msrc_participant.profile_details set specialty_interests=array['synthetic-specialty'] where edition_key='synthetic-abstracts';
create temporary table abstract_result(key text primary key,value jsonb);
insert into abstract_result values('one',public.msrc_abstracts_save_draft('synthetic-abstracts',pg_temp.registration_claims(9001),null,0,pg_temp.abstract_document(),'e7900000-0000-4000-8000-000000000001'));
select is((select value->>'state' from abstract_result where key='one'),'saved','Owner can save draft');
select is(public.msrc_abstracts_save_draft('synthetic-abstracts',pg_temp.registration_claims(9001),null,0,pg_temp.abstract_document(),'e7900000-0000-4000-8000-000000000001')->'submission',(select value->'submission' from abstract_result where key='one'),'Operation retry returns same draft');
select is((select count(*) from msrc_abstracts.submissions),1::bigint,'Idempotency creates one draft');
select is(public.msrc_abstracts_finalize('synthetic-abstracts',pg_temp.registration_claims(9002),(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,gen_random_uuid())->>'state','denied','Foreign participant cannot finalize draft');
select is(public.msrc_abstracts_finalize('synthetic-abstracts',pg_temp.registration_claims(9001),(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,gen_random_uuid())->>'state','closed','The unsaved G7 policy remains enforced by database with no participant file requirement (ORG-070)');
insert into msrc_abstracts.screening_settings(edition_key,version,bands,similarity_policy,oral_capacity,actor_id,session_id)
 values('synthetic-abstracts',1,null,pg_temp.internal_similarity_policy(),null,pg_temp.registration_actor(9100),pg_temp.registration_session(9100));
-- Explicitly distinguish the test corpus before finalization; screening must not waive identical text.
update msrc_abstracts.submissions set document=jsonb_set(document,'{body}',jsonb_build_object('background','Cyanobacteria','objectives','Geothermal','methods','Cryogenic','results','Basaltic','limitations','Zeolites','conclusion','Bauxite')) where actor_id=pg_temp.registration_actor(9001);
insert into abstract_result values('finalized-one',public.msrc_abstracts_finalize('synthetic-abstracts',pg_temp.registration_claims(9001),(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,gen_random_uuid()));
select is((select value->>'state' from abstract_result where key='finalized-one'),'finalized','Policy-ready participant finalizes without evidence upload (ORG-070)');
select ok((select value->'submission' from abstract_result where key='finalized-one') @>
 jsonb_build_object('id',(select value#>>'{submission,id}' from abstract_result where key='one'),'version',1,'status','submitted','decision',null)
 and (select value#>>'{submission,reference}' from abstract_result where key='finalized-one') like 'synthetic-abstracts-ABS-%'
 and (select jsonb_typeof(value#>'{submission,finalizedAt}') from abstract_result where key='finalized-one')='string',
 'Finalization issues a reference and timestamp on the same draft');
select is(public.msrc_abstracts_me('synthetic-abstracts',pg_temp.registration_claims(9001))->'submissions',
 jsonb_build_array((select value->'submission' from abstract_result where key='finalized-one')),
 'Owner reads the issued receipt from the participant RPC');
select is((select count(*) from msrc_abstracts.snapshots),1::bigint,'Finalization creates one immutable snapshot');
select is((select count(*) from msrc_abstracts.authors),2::bigint,'Ordered authors retained with snapshot');
select throws_ok($$update msrc_abstracts.snapshots set document='{}'::jsonb$$,'55000',null,'Finalized snapshot cannot mutate');
select throws_ok($$delete from msrc_abstracts.authors$$,'55000',null,'Snapshot author records cannot disappear');
select is(public.msrc_abstracts_save_draft('synthetic-abstracts',pg_temp.registration_claims(9001),(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,pg_temp.abstract_document(),gen_random_uuid())->>'state','submission_used','Finalized text cannot be edited');
insert into abstract_result values('two',public.msrc_abstracts_save_draft('synthetic-abstracts',pg_temp.registration_claims(9002),null,0,pg_temp.abstract_document('SYNTHETIC-PI@example.invalid'),gen_random_uuid()));
insert into abstract_result values('finalized-two',public.msrc_abstracts_finalize('synthetic-abstracts',pg_temp.registration_claims(9002),(select (value->'submission'->>'id')::uuid from abstract_result where key='two'),1,gen_random_uuid()));
select is((select value->>'state' from abstract_result where key='finalized-two'),'finalized','A separate eligible participant has an independent submission chance');
insert into abstract_result values('three',public.msrc_abstracts_save_draft('synthetic-abstracts',pg_temp.registration_claims(9003),null,0,pg_temp.abstract_document(),gen_random_uuid()));
select is(public.msrc_abstracts_finalize('synthetic-abstracts',pg_temp.registration_claims(9003),(select (value->'submission'->>'id')::uuid from abstract_result where key='three'),1,gen_random_uuid())->>'state','finalized','Co-author identity does not limit a different participant');
select is((select count(*) from msrc_abstracts.submissions where finalized_at is not null),3::bigint,'Each of three distinct participants may finalize once');

select pg_temp.abstract_claims(9101);
select pg_temp.confirm_screening((select (value->'submission'->>'id')::uuid from abstract_result where key='one'));
select ok(public.msrc_staff_research_submission('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one')) @>
 jsonb_build_object('submission',jsonb_build_object('reference',(select value#>>'{submission,reference}' from abstract_result where key='finalized-one')),
 'screening','{"status":"passed","current":true}'::jsonb),
 'Staff sees current screening for the reference issued to the owner');
select is(public.msrc_abstracts_me('synthetic-abstracts',pg_temp.registration_claims(9001))->'submissions',
 jsonb_build_array((select value->'submission' from abstract_result where key='finalized-one')),
 'Owner receipt preserves the reference and omits internal screening evidence');
select ok(public.msrc_staff_research_submission('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'))::text !~ 'Confidential ethics canary|ethicsExplanation|ethicsStatus','Science projection excludes confidential stage-one evidence');
select is(public.msrc_staff_research_prepare_packet('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,pg_temp.abstract_packet()||'{"title":"Identity Canary Person"}'::jsonb,true)->>'state','invalid','Author identity in title blocks packet');
select is(public.msrc_staff_research_prepare_packet('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,jsonb_set(pg_temp.abstract_packet(),'{body,background}','"Identity Canary Institute"'::jsonb),true)->>'state','invalid','Affiliation in body blocks packet');
select is(public.msrc_staff_research_prepare_packet('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,pg_temp.abstract_packet()||'{"keywords":["Identity Canary Person"]}'::jsonb,true)->>'state','invalid','Author identity in keywords blocks packet');
select is(public.msrc_staff_research_prepare_packet('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,pg_temp.abstract_packet()||'{"title":"identity-canary PERSON"}'::jsonb,true)->>'state','invalid','Case and punctuation variants of known identity block packet');
select is(public.msrc_staff_research_prepare_packet('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,pg_temp.abstract_packet(),false)->>'state','invalid','Human sanitation attestation required');
select is(public.msrc_staff_research_prepare_packet('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,pg_temp.abstract_packet(),true)->>'state','prepared','Human-approved blind scientific packet prepared');
select pg_temp.abstract_claims(9102);
select is(public.msrc_staff_research_declare_affiliations('synthetic-abstracts',array['identity-canary INSTITUTE'])->>'state','updated','Reviewer declares affiliations');
select pg_temp.abstract_claims(9103);
select is(public.msrc_staff_research_declare_affiliations('synthetic-abstracts',array['Independent synthetic institute'])->>'state','updated','Independent reviewer declares affiliations');
select pg_temp.abstract_claims(9105);
select public.msrc_staff_research_declare_affiliations('synthetic-abstracts',array['Second independent synthetic institute']);
select pg_temp.abstract_claims(9101);
select is(public.msrc_staff_research_assign('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),pg_temp.registration_actor(9102))->>'state','coi','Normalized case and punctuation affiliation conflict blocks manual assignment');
select is(public.msrc_staff_research_auto_assign('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'))->>'count','2','Balanced auto assignment skips conflict and fills two reviewers');
insert into abstract_result values('receipt-in-review',
 (select value->'submission'||'{"status":"scientific_review"}'::jsonb from abstract_result where key='finalized-one'));
select is(public.msrc_abstracts_me('synthetic-abstracts',pg_temp.registration_claims(9001))->'submissions',
 jsonb_build_array((select value from abstract_result where key='receipt-in-review')),
 'Owner sees the same receipt enter scientific review after assignment');
select is((select reviewer_id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1),pg_temp.registration_actor(9103),'Eligible independent reviewer assigned');
select is(public.msrc_staff_research_save_settings('synthetic-abstracts',1,pg_temp.screening_configuration()||(select jsonb_build_object('opensAt',configuration->'opensAt','closesAt',configuration->'closesAt') from msrc_abstracts.settings where edition_key='synthetic-abstracts'))->>'state','ready','Later settings receive a new immutable version without changing owner weights');
select is(public.msrc_staff_research_assign('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),pg_temp.registration_actor(9103))->>'state','duplicate','Existing assignment cannot duplicate after rubric changes');
select pg_temp.abstract_claims(9102);
select is(public.msrc_staff_research_packet('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1))->>'state','denied','Foreign reviewer cannot read packet');
select pg_temp.abstract_claims(9103);
select is(public.msrc_staff_research_packet('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1))->'assignment'->>'rubricVersion','1','Assignments remain on snapshot rubric version after settings change');
select is(public.msrc_staff_research_packet('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1))->'reviewPolicy'->>'requiredReviews','2','Pilot count is two independent reviewers');
select ok(public.msrc_staff_research_packet('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1))::text !~ 'Canary|example.invalid|actorId|author|affiliations','Reviewer response cannot disclose author identities');
select is(public.msrc_staff_research_scorecard('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1),1,'{"scores":[],"comments":"Draft","recommendation":null}'::jsonb,false)->>'state','updated','Partial scorecard draft may be saved without inventing a recommendation');
select is(public.msrc_staff_research_scorecard('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1),2,'{"scores":[],"comments":"Draft","recommendation":"revise"}'::jsonb,true)->>'state','invalid','Missing score cannot be submitted or counted as zero');
select pg_temp.abstract_claims(9101);
select is(public.msrc_staff_research_decision('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,'accept','Committee rationale','Applicant instruction',null)->>'state','reviews_incomplete','Missing completed reviews block acceptance decision');
select pg_temp.abstract_claims(9103);
select is(public.msrc_staff_research_scorecard('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1),2,pg_temp.owner_scorecard(3),true)->>'state','updated','Exact pinned rubric scorecard completes');
select is((select score_total from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1),66.67::numeric,'Owner formula rounds the complete score once');
select pg_temp.abstract_claims(9105);
select is(public.msrc_staff_research_scorecard('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9105) and submission_version=1),1,pg_temp.owner_scorecard(3)||'{"recommendation":"reject"}'::jsonb,true)->>'state','updated','Second reviewer independently recommends rejection');
select pg_temp.abstract_claims(9101);
select ok(public.msrc_staff_research_submission('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one')) @>
 '{"reviewSummary":{"requiredReviews":2,"completedReviews":2}}'::jsonb,
 'Staff sees two completed eligible reviews for the owner receipt');
insert into abstract_result values('stale-decision',public.msrc_staff_research_decision('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,'accept','Committee reviewed original scorecard','Synthetic acceptance',null));
select is((select value->>'state' from abstract_result where key='stale-decision'),'prepared','Decision preparation freezes the eligible completed scorecard basis');
select is((select (select b->>'scorecardVersion' from jsonb_array_elements(review_basis->'completed') b where b->>'assignmentId'=(select id::text from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1)) from msrc_abstracts.decisions where id=(select (value->>'decisionId')::uuid from abstract_result where key='stale-decision')),'3','Decision stores immutable component version reference');
select is(public.msrc_staff_research_batch('synthetic-abstracts',array[(select (value->>'decisionId')::uuid from abstract_result where key='stale-decision')],'e7900000-0000-4000-8000-000000000020','prepare')->>'state','prepared','Exact review basis reaches explicit batch preview');
select pg_temp.abstract_claims(9103);
select is(public.msrc_staff_research_scorecard('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1),3,pg_temp.owner_scorecard(4),true)->>'state','updated','Reviewer may update completed scorecard before deadline');
select pg_temp.abstract_claims(9101);
select ok(msrc_abstracts.reviews_complete((select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1),'Changed score still satisfies completed review quorum');
select is(public.msrc_staff_research_batch('synthetic-abstracts',array[(select (value->>'decisionId')::uuid from abstract_result where key='stale-decision')],'e7900000-0000-4000-8000-000000000020','publish')->>'state','conflict','Publication rejects changed scorecard basis even when quorum remains satisfied');
select is((select count(*) from msrc_abstracts.publications where decision_id=(select (value->>'decisionId')::uuid from abstract_result where key='stale-decision')),0::bigint,'Stale scientific basis publishes no outcome');
select is((select count(*) from msrc_outbox.messages where template_key='abstract_decision'),0::bigint,'Stale scientific basis queues no decision email');
select pg_temp.abstract_claims(9100);
select is(public.msrc_staff_research_scorecard('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1),3,'{}'::jsonb,true)->>'state','denied','SA-only review oversight cannot score');
select is(public.msrc_staff_research_packet('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1))->'scorecard','null'::jsonb,'SA-only blind oversight omits confidential reviewer scorecard');
select pg_temp.abstract_claims(9101);
select is(public.msrc_staff_research_decision('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,'revise','Legacy revision','Historical instructions',clock_timestamp()+interval '2 days')->>'state','locked','New revision decisions cannot unlock finalized work');
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,revision_deadline,actor_id,review_basis)
 select 'e7900000-0000-4000-8000-000000000099',s.id,1,'revise','Legacy unpublished revision','Historical instructions',clock_timestamp()+interval '2 days',
  pg_temp.registration_actor(9101),msrc_abstracts.review_basis(s.id,1)
 from msrc_abstracts.submissions s where s.actor_id=pg_temp.registration_actor(9001);
insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id)
 values('e7900000-0000-4000-8000-000000000098','synthetic-abstracts',array['e7900000-0000-4000-8000-000000000099'::uuid],pg_temp.registration_actor(9101));
select is(public.msrc_staff_research_batch('synthetic-abstracts',array['e7900000-0000-4000-8000-000000000099'::uuid],'e7900000-0000-4000-8000-000000000098','publish')->>'state','locked','An existing unpublished revision cannot be released');
insert into abstract_result values('decision',public.msrc_staff_research_decision('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,'accept','Committee rationale','Applicant instructions',null));
select is((select value->>'state' from abstract_result where key='decision'),'prepared','Committee records its unpublished decision directly after two split reviews');
select is((select count(*) from msrc_outbox.messages where template_key='abstract_decision'),0::bigint,'Prepared decision sends no message');
select is(public.msrc_staff_research_batch('synthetic-abstracts',array[(select (value->>'decisionId')::uuid from abstract_result where key='decision')],'e7900000-0000-4000-8000-000000000010','publish')->>'state','preview_required','Explicit immutable batch preview required before publish');
select is(public.msrc_staff_research_batch('synthetic-abstracts',array[(select (value->>'decisionId')::uuid from abstract_result where key='decision')],'e7900000-0000-4000-8000-000000000010','prepare')->>'state','prepared','Batch preview prepares affected outcomes');
select is(public.msrc_abstracts_me('synthetic-abstracts',pg_temp.registration_claims(9001))->'submissions',
 jsonb_build_array((select value from abstract_result where key='receipt-in-review')),
 'After both reviews and batch preview the owner still sees no decision or reviewer details');
select is(public.msrc_staff_research_batch('synthetic-abstracts',array[(select (value->>'decisionId')::uuid from abstract_result where key='decision')],'e7900000-0000-4000-8000-000000000010','publish')->>'state','published','Explicit publication after two split reviews changes dashboard and held outbox');
select is(public.msrc_staff_research_batch('synthetic-abstracts',array[(select (value->>'decisionId')::uuid from abstract_result where key='decision')],'e7900000-0000-4000-8000-000000000010','publish')->>'state','published','Published batch retry is idempotent');
select is(public.msrc_abstracts_me('synthetic-abstracts',pg_temp.registration_claims(9001))->'submissions',
 jsonb_build_array((select value||'{"status":"accepted","decision":{"outcome":"accept","instructions":"Applicant instructions","revisionDeadline":null,"permittedFields":[]}}'::jsonb
 from abstract_result where key='receipt-in-review')),
 'Published outcome and applicant instructions appear on the same immutable owner receipt');
select is(public.msrc_abstracts_me('synthetic-abstracts',pg_temp.registration_claims(9002))->'submissions',
 jsonb_build_array((select value->'submission' from abstract_result where key='finalized-two')),
 'Another participant sees only their own receipt and cannot see the published outcome');
select pg_temp.abstract_claims(9103);
select is(public.msrc_staff_research_review_response('synthetic-abstracts',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=1),'decline','Synthetic late response')->>'state','locked','Published outcome prevents a late review decline from changing its valid quorum');
select pg_temp.abstract_claims(9101);
select is((select count(*) from msrc_outbox.messages where template_key='abstract_decision'),1::bigint,'One decision message only');
select ok((select bool_and(delivery_hold and status='queued' and locale='en') from msrc_outbox.messages where template_key='abstract_decision'),'New English DRAFT message stays held');
update msrc_outbox.settings set delivery_enabled=true,daily_cap=100;
select is(public.msrc_outbox_claim(gen_random_uuid(),10,100),'[]'::jsonb,'Even enabled worker cannot claim DRAFT abstract template');
select is((select version from msrc_abstracts.submissions where actor_id=pg_temp.registration_actor(9001)),1,'Decision publication preserves the finalized version');
select is(public.msrc_abstracts_save_draft('synthetic-abstracts',pg_temp.registration_claims(9001),(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,pg_temp.abstract_document('changed-pi@example.invalid'),gen_random_uuid())->>'state','submission_used','Finalized work cannot be edited after a decision');
select is(public.msrc_abstracts_finalize('synthetic-abstracts',pg_temp.registration_claims(9001),(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),1,gen_random_uuid())->>'state','submission_used','A published decision cannot grant another submission chance');
select is((select count(*) from msrc_abstracts.snapshots where submission_id=(select (value->'submission'->>'id')::uuid from abstract_result where key='one')),1::bigint,'Blocked re-finalize preserves the sole immutable snapshot');
-- Restore an explicit historical staff-review version solely to retain downstream
-- legacy assignment/rubric regression coverage; participants cannot create it.
update msrc_abstracts.submissions set status='submitted',version=2 where id=(select (value->'submission'->>'id')::uuid from abstract_result where key='one');
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version) select id,version,document,word_count,2 from msrc_abstracts.submissions where id=(select (value->'submission'->>'id')::uuid from abstract_result where key='one');
insert into msrc_abstracts.authors select submission_id,2,position,author_id,name,email,affiliations from msrc_abstracts.authors where submission_id=(select (value->'submission'->>'id')::uuid from abstract_result where key='one') and submission_version=1;
select is((select count(*) from msrc_abstracts.assignments a join msrc_abstracts.submissions s on s.id=a.submission_id and s.version=a.submission_version where s.actor_id=pg_temp.registration_actor(9001)),0::bigint,'Old review never becomes new-version score');
select pg_temp.abstract_claims(9101);
select is(public.msrc_staff_research_prepare_packet('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),2,pg_temp.abstract_packet(),true)->>'state','prepared','Revision needs a separately attested packet');
select pg_temp.confirm_screening((select (value->'submission'->>'id')::uuid from abstract_result where key='one'));
select is(public.msrc_staff_research_assign('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),pg_temp.registration_actor(9103))->>'state','assigned','Current revision receives an explicit new review');
update msrc_authorization.role_grants set state='revoked',revocation_reason='Synthetic revocation',revoked_at=clock_timestamp() where actor_id=pg_temp.registration_actor(9103) and role_name='abstractReviewer';
select pg_temp.abstract_claims(9105);
select is(public.msrc_staff_research_declare_affiliations('synthetic-abstracts',array['Replacement independent institute'])->>'state','updated','Replacement reviewer declares affiliation');
select pg_temp.abstract_claims(9101);
select is(public.msrc_staff_research_assign('synthetic-abstracts',(select (value->'submission'->>'id')::uuid from abstract_result where key='one'),pg_temp.registration_actor(9105))->>'state','assigned','Revoked reviewer can be replaced without consuming a slot');
select is((select status from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9103) and submission_version=2),'withdrawn','Revoked assignment is permanently withdrawn and cannot revive');
select ok(exists(select 1 from msrc_abstracts.audit where event='review.withdrawn'),'Eligibility withdrawal is audited');
-- Restored historical fixture: immutable rubric deadline has already elapsed.
insert into msrc_abstracts.settings_versions values('synthetic-abstracts',3,pg_temp.abstract_settings()||jsonb_build_object('opensAt',clock_timestamp()-interval '3 days','closesAt',clock_timestamp()-interval '2 days','reviewDeadline',clock_timestamp()-interval '1 day'));
insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,word_count,finalized_at,pi_key,reference)
values('e7a00000-0000-4000-8000-000000000001','synthetic-abstracts',pg_temp.registration_actor(9003),1,jsonb_set(pg_temp.abstract_document('historical-pi@example.invalid'),'{body}',jsonb_build_object('background','Dragonfly','objectives','Hawthorn','methods','Jute','results','Amaryllis','limitations','Fern','conclusion','Rye')),'scientific_review',8,clock_timestamp()-interval '2 days','historical-pi@example.invalid','synthetic-historical');
insert into msrc_abstracts.snapshots values('e7a00000-0000-4000-8000-000000000001',1,jsonb_set(pg_temp.abstract_document('historical-pi@example.invalid'),'{body}',jsonb_build_object('background','Dragonfly','objectives','Hawthorn','methods','Jute','results','Amaryllis','limitations','Fern','conclusion','Rye')),8,3,clock_timestamp()-interval '2 days');
insert into msrc_abstracts.packets values('e7a00000-0000-4000-8000-000000000001',1,pg_temp.abstract_packet(),pg_temp.registration_actor(9101),clock_timestamp()-interval '2 days');
insert into msrc_abstracts.assignments(id,edition_key,submission_id,submission_version,rubric_version,reviewer_id)
values('e7a00000-0000-4000-8000-000000000002','synthetic-abstracts','e7a00000-0000-4000-8000-000000000001',1,3,pg_temp.registration_actor(9105));
select pg_temp.abstract_claims(9101);
select pg_temp.confirm_screening('e7a00000-0000-4000-8000-000000000001');
select pg_temp.abstract_claims(9105);
select is(public.msrc_staff_research_scorecard('synthetic-abstracts','e7a00000-0000-4000-8000-000000000002',1,'{"scores":[{"criterionId":"synthetic-criterion","value":7}],"comments":"Late score","recommendation":"accept"}'::jsonb,true)->>'state','locked','Pinned immutable review deadline rejects late scorecard writes');
update msrc_abstracts.mutation_limits set used=60,window_started_at=clock_timestamp() where actor_id=pg_temp.registration_actor(9001);
select is(public.msrc_abstracts_save_draft('synthetic-abstracts',pg_temp.registration_claims(9001),null,0,pg_temp.abstract_document(),gen_random_uuid())->>'state','limited','Independent abstract budget throttles only new mutations');
select is(public.msrc_abstracts_save_draft('synthetic-abstracts',pg_temp.registration_claims(9001),null,0,pg_temp.abstract_document(),'e7900000-0000-4000-8000-000000000001')->>'state','saved','Cached idempotent draft retry does not consume another mutation budget');
select is(public.msrc_abstracts_me('synthetic-abstracts',pg_temp.registration_claims(9001))->>'state','ready','Abstract reads remain available after mutation limit');
select is((select count(*) from msrc_abstracts.audit where event='mutation.limited' and actor_id=pg_temp.registration_actor(9001)),1::bigint,'Mutation budget denial is audited without an unbounded per-attempt log');
update msrc_abstracts.mutation_limits set window_started_at=clock_timestamp()-interval '2 minutes' where actor_id=pg_temp.registration_actor(9001);
select is(public.msrc_abstracts_save_draft('synthetic-abstracts',pg_temp.registration_claims(9001),null,0,pg_temp.abstract_document(),gen_random_uuid())->>'state','submission_used','Expired mutation budget does not restore a used submission chance');
select throws_ok($$update msrc_abstracts.audit set event='tampered'$$,'55000',null,'Audit immutable');
select throws_ok($$update msrc_abstracts.decisions set instructions='tampered'$$,'55000',null,'Decisions immutable');
select throws_ok($$update msrc_abstracts.decisions set review_basis='{}'::jsonb$$,'55000',null,'Scientific decision basis cannot be overwritten');
select throws_ok($$delete from msrc_abstracts.publications$$,'55000',null,'Publication history immutable');
select * from finish();
rollback;
