-- ENG-090 / ORG-069: rollback-only gate, authorization, scoring and audit proofs.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/profile-complete-fixtures.psql
\ir ../support/abstract-fixtures.psql
\ir ../support/abstract-screening-fixtures.psql
\ir ../support/abstract-scoring-vectors.psql

select is((select count(*) from msrc_abstracts.screening_settings),0::bigint,'No active bands, similarity policy or oral capacity seeded');
select ok(not exists(select 1 from pg_class c where c.relnamespace='msrc_abstracts'::regnamespace and c.relkind='r' and not(c.relrowsecurity and c.relforcerowsecurity)),'Every private table forces RLS');
select ok(not exists(select 1 from pg_policies where schemaname='msrc_abstracts'),'No client table policy');
select ok(not has_schema_privilege('authenticated','msrc_abstracts','USAGE'),'Participants have no private schema access');
select ok(not has_function_privilege('anon','public.msrc_staff_research_confirm_screening(text,uuid,integer,integer,uuid,jsonb)','EXECUTE'),'Anonymous cannot call screening RPC');
select ok(not has_function_privilege('service_role','public.msrc_staff_research_confirm_screening(text,uuid,integer,integer,uuid,jsonb)','EXECUTE'),'No service-role staff bypass');
select ok(msrc_abstracts.review_settings_ready_2027(pg_temp.screening_configuration()||'{"acceptanceThreshold":null,"keywordCount":null,"correspondingAuthorPolicy":null,"ongoingPolicy":null}'::jsonb),'Human scoring readiness does not activate or depend on legacy acceptance/keyword/ongoing settings');
select is((msrc_abstracts.screening_automatic(jsonb_set(pg_temp.abstract_document(),'{body}',jsonb_build_object('background',repeat('word ',339),'objectives','a','methods','b','results','c','limitations','d','conclusion','e')))->0->>'passed'),'true','350 including six headings passes G1');
select is((msrc_abstracts.screening_automatic(jsonb_set(pg_temp.abstract_document(),'{body}',jsonb_build_object('background',repeat('word ',340),'objectives','a','methods','b','results','c','limitations','d','conclusion','e')))->0->>'passed'),'false','351 including headings fails G1');
select is((msrc_abstracts.screening_automatic(pg_temp.abstract_document()||jsonb_build_object('title',repeat('word ',20)))->3->>'passed'),'true','20 title words passes G4');
select is((msrc_abstracts.screening_automatic(pg_temp.abstract_document()||jsonb_build_object('title',repeat('word ',21)))->3->>'passed'),'false','21 title words fails G4');
select is((msrc_abstracts.screening_automatic(jsonb_set(pg_temp.abstract_document(),'{body,limitations}','"..."'::jsonb))->1->>'passed'),'false','Punctuation-only section fails G2');
select is((msrc_abstracts.screening_automatic(jsonb_set(pg_temp.abstract_document(),'{body,results}','""'::jsonb))->2->>'passed'),'false','Missing result fails G3');
select is((msrc_abstracts.screening_automatic(jsonb_set(pg_temp.abstract_document(),'{supervisor,email}','""'::jsonb))->3->>'passed'),'false','Missing supervisor email fails G4');
select is((msrc_abstracts.screening_automatic(jsonb_set(pg_temp.abstract_document(),'{ethics}',jsonb_build_object('status','approved','committee','','reference','','explanation','')))->4->>'passed'),'false','Approved ethics needs committee and reference');
select is((msrc_abstracts.screening_automatic(jsonb_set(pg_temp.abstract_document(),'{registration}',jsonb_build_object('status','registered','registry','','number','')))->4->>'passed'),'false','Registration completeness is independent of ethics');
select is((select sum((r->>'weight')::numeric) from jsonb_array_elements(msrc_abstracts.rubric_2027()) r),100::numeric,'Owner weights sum to 100');
select is(msrc_abstracts.weighted_total_2027(scores),total,'SQL/TS shared parity vector '||name) from pg_temp.abstract_scoring_vectors();
select is(msrc_abstracts.weighted_total_2027(jsonb_set(pg_temp.owner_scorecard(3)->'scores','{0,value}','2.5'::jsonb)),null::numeric,'Noninteger criterion scores rejected');
select is(msrc_abstracts.weighted_total_2027('[]'::jsonb),null::numeric,'Missing criteria never count as zero');
select is(msrc_abstracts.provisional_band(100,jsonb_build_array(pg_temp.owner_scorecard(4),pg_temp.owner_scorecard(4)),null), 'settings_unset','Suggested bands inactive without saved settings');
create function pg_temp.bands() returns jsonb language sql immutable as $$select '{"oralMin":85,"posterMin":60,"borderlineMin":55,"acceptanceMin":55}'::jsonb$$;
select is(msrc_abstracts.provisional_band(score,jsonb_build_array(pg_temp.owner_scorecard(4),pg_temp.owner_scorecard(4)),pg_temp.bands()),band,'Band boundary '||score) from (values(84.99::numeric,'poster'),(85,'oral_candidate'),(59.99,'borderline'),(60,'poster'),(54.99,'reject'),(55,'borderline')) v(score,band);
select is(msrc_abstracts.provisional_band(99,jsonb_build_array(pg_temp.owner_scorecard(4),jsonb_set(pg_temp.owner_scorecard(4),'{scores,2,value}','2'::jsonb)),pg_temp.bands()),'poster','Every reviewer Methodology must be at least 3 for oral');
select is(msrc_abstracts.provisional_band(99,jsonb_build_array(pg_temp.owner_scorecard(4),jsonb_set(pg_temp.owner_scorecard(4),'{scores,3,value}','2'::jsonb)),pg_temp.bands()),'poster','Every reviewer Results must be at least 3 for oral');
select is(msrc_abstracts.provisional_band(99,jsonb_build_array(pg_temp.owner_scorecard(4),pg_temp.owner_scorecard(4)),pg_temp.bands(),false),'poster','Oral-quality beyond capacity recommends poster');
select is(msrc_abstracts.similarity_score('unique scientific sample','unique scientific sample'),100::numeric,'Identical text is 100% internally similar');
select is(msrc_abstracts.shingle_similarity('A, b; C!','a b c'),100::numeric,'Fallback normalization ignores case and punctuation');
select is(round(msrc_abstracts.shingle_similarity('a b c d','a b c e'),2),33.33::numeric,'Fallback uses intersection over union of normalized three-token shingles');
select is(msrc_abstracts.shingle_similarity('...',''),0::numeric,'Empty normalized fallback text never invents similarity');

select is(msrc_abstracts.similarity_band(score,pg_temp.internal_similarity_policy()),band,'Gate 7 raw score at '||score)
 from (values (0::numeric,'pass'),(49.999999,'pass'),(50,'manual'),(50.000001,'manual'),(74.999999,'manual'),(75,'reject'),(75.000001,'reject'),(100,'reject')) cases(score,band);
select is(msrc_abstracts.similarity_band(20,null),'pending','No policy means no automatic pass');
select ok(not msrc_abstracts.similarity_policy_valid('1'::jsonb),'Malformed policy is refused without a cast error');
select ok(msrc_abstracts.similarity_policy_valid(pg_temp.internal_similarity_policy()),'Exact approved policy validates');
select ok(not has_function_privilege('authenticated','public.msrc_staff_research_save_screening_settings(text,integer,jsonb,numeric,integer)','EXECUTE'),'Old single-cutoff writer cannot re-enable the retired policy');

update msrc_staff.policy set enabled=true,email_daily_limit=1000;
update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
insert into msrc_authorization.edition_config(edition_key) values('synthetic-screening');
select pg_temp.registration_staff_fixture(9500,'synthetic-screening');
select pg_temp.registration_staff_fixture(9501,'synthetic-screening','scientificAdministrator');
select pg_temp.registration_staff_fixture(9502,'synthetic-screening','abstractReviewer');
select pg_temp.registration_staff_fixture(9503,'synthetic-screening','abstractReviewer');
select pg_temp.registration_fixture(9504,'synthetic-screening');
select pg_temp.complete_profile(9504,'synthetic-screening');
update msrc_participant.profile_details set student_status='year_6' where edition_key='synthetic-screening';
select pg_temp.abstract_claims(9500);
select is(public.msrc_staff_research_save_settings('synthetic-screening',0,pg_temp.screening_configuration()||'{"reviewDeadline":null,"acceptanceThreshold":null}'::jsonb)->>'state','ready','Approved rubric configured through incumbent settings without activating bands or supplying an old threshold');
select is(public.msrc_staff_research_save_settings('synthetic-screening',1,pg_temp.abstract_settings())->>'state','invalid','Staff cannot replace fixed owner rubric');
update msrc_abstracts.settings set enabled=true,evidence_ready=true where edition_key='synthetic-screening';
-- ENG-092: explicit synthetic similarity readiness, never a production default.
insert into msrc_abstracts.screening_settings(edition_key,version,similarity_policy,actor_id,session_id) values('synthetic-screening',1,pg_temp.internal_similarity_policy(),pg_temp.registration_actor(9500),pg_temp.registration_session(9500));
update msrc_participant.profile_details set specialty_interests=array['synthetic-specialty'] where edition_key='synthetic-screening';
create temporary table screening_result(key text primary key,value jsonb);
insert into screening_result values('draft',public.msrc_abstracts_save_draft('synthetic-screening',pg_temp.registration_claims(9504),null,0,pg_temp.abstract_document(),gen_random_uuid()));
create function pg_temp.screening_id() returns uuid language sql stable as $$select (value->'submission'->>'id')::uuid from screening_result where key='draft'$$;
select is(public.msrc_abstracts_finalize('synthetic-screening',pg_temp.registration_claims(9504),pg_temp.screening_id(),1,gen_random_uuid())->>'state','finalized','Real finalized snapshot created for gates');
insert into msrc_abstracts.screening_settings(edition_key,version,similarity_policy,actor_id,session_id) values('synthetic-screening',2,null,pg_temp.registration_actor(9500),pg_temp.registration_session(9500));
select pg_temp.abstract_claims(9501);
select is(public.msrc_staff_research_save_settings('synthetic-screening',1,pg_temp.screening_configuration()||'{"acceptanceThreshold":null}'::jsonb||(select jsonb_build_object('opensAt',configuration->'opensAt','closesAt',configuration->'closesAt') from msrc_abstracts.settings where edition_key='synthetic-screening'))->>'state','ready','Staff explicitly finish review configuration after finalization without rewriting the snapshot');
select is(public.msrc_staff_research_prepare_packet('synthetic-screening',pg_temp.screening_id(),1,pg_temp.abstract_packet(),true)->>'state','prepared','Incumbent sanitation required');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,0,'e7900000-0000-4000-8000-000000009501',pg_temp.screening_input())->>'state','updated','Staff can record a pending screening');
select is((select status from msrc_abstracts.screenings limit 1),'pending','Policy unset prevents pass');
select ok(not msrc_abstracts.screening_current(pg_temp.screening_id()),'Unconfigured similarity closes scoring');
select is(public.msrc_staff_research_assign('synthetic-screening',pg_temp.screening_id(),pg_temp.registration_actor(9502))->>'state','screening_required','Unscreened abstract cannot be assigned for scoring');
select is(public.msrc_staff_research_save_screening_policy('synthetic-screening',2,pg_temp.bands(),pg_temp.internal_similarity_policy(),null)->>'state','denied','Scientific Administrator cannot save policy/bands');
select pg_temp.abstract_claims(9502);
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,1,gen_random_uuid(),pg_temp.screening_input())->>'state','denied','Reviewer cannot confirm screening');
select pg_temp.abstract_claims(9504);
select is(public.msrc_staff_research_submission('synthetic-screening',pg_temp.screening_id())->>'state','denied','Participant cannot read screening details');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,1,gen_random_uuid(),pg_temp.screening_input())->>'state','denied','Participant cannot confirm screening');
select pg_temp.abstract_claims(9500);
select is(public.msrc_staff_research_save_screening_policy('synthetic-screening',2,pg_temp.bands(),pg_temp.internal_similarity_policy()||change,null)->>'state',
 'invalid','Super Admin cannot save unapproved Gate 7 setting: '||label)
 from (values ('50 pass','{"at50":"pass"}'::jsonb),('75 manual','{"at75":"manual"}'),
  ('drafts','{"sameEditionCorpus":"all"}'),('earlier accepted abstracts','{"includeEarlierAccepted":true}'),
  ('rounded precision','{"comparisonPrecision":2}'),('unknown field','{"vendor":"synthetic"}')) choices(label,change);
select throws_ok($$insert into msrc_abstracts.screening_settings(edition_key,version,similarity_policy,actor_id,session_id)
 values('synthetic-screening',3,pg_temp.internal_similarity_policy()||'{"at50":"pass"}'::jsonb,gen_random_uuid(),gen_random_uuid())$$,
 '23514',null,'Table constraint also rejects alternate policy');
select is(public.msrc_staff_research_save_screening_policy('synthetic-screening',2,pg_temp.bands(),pg_temp.internal_similarity_policy(),null)->>'state','ready','Super Admin explicitly saves provisional bands and internal policy after the two readiness fixtures');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,1,'e7900000-0000-4000-8000-000000009502',pg_temp.screening_input())->>'state','updated','Super Admin may confirm all seven gates');
select is((select count(*) from msrc_abstracts.screening_gates),14::bigint,'Both rounds retain seven immutable gate rows');
select ok(msrc_abstracts.screening_current(pg_temp.screening_id()),'All seven gates confirmed and current');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,1,'e7900000-0000-4000-8000-000000009502',pg_temp.screening_input())->>'state','updated','Lost-success retry is idempotent');
select is((select count(*) from msrc_abstracts.screenings),2::bigint,'Idempotency creates no second screening event');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,1,gen_random_uuid(),pg_temp.screening_input())->>'state','conflict','Concurrent stale confirmation loses CAS without extra rows');
select ok(exists(select 1 from msrc_abstracts.audit where event='screening.passed'),'Passed event available to future notification PR without sending');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,2,gen_random_uuid(),pg_temp.screening_input()||'{"externalChecked":true}'::jsonb)->>'state','invalid','External report fields are no longer accepted');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,2,gen_random_uuid(),pg_temp.screening_input()||'{"ethics":{"passed":null,"note":""}}'::jsonb)->>'state','updated','Human ethics confirmation is still required before a full pass');
select ok(not msrc_abstracts.screening_current(pg_temp.screening_id()),'The G7 low band alone cannot pass all seven gates');
select is(pg_temp.confirm_screening(pg_temp.screening_id()),'updated','The new internal low band needs no external attestation once all gates pass');
select is((select count(*) from msrc_outbox.messages where template_key='abstract_decision'),0::bigint,'Screening queues no participant communication');
select throws_ok($$update msrc_abstracts.screening_gates set passed=false$$,'55000',null,'Gate outcomes immutable');
select throws_ok($$delete from msrc_abstracts.screenings$$,'55000',null,'Screening events immutable');
select throws_ok($$truncate msrc_abstracts.screening_settings$$,'55000',null,'Settings history cannot be truncated');
select pg_temp.abstract_claims(9502);
select public.msrc_staff_research_declare_affiliations('synthetic-screening',array['Independent one']);
select pg_temp.abstract_claims(9503);
select public.msrc_staff_research_declare_affiliations('synthetic-screening',array['Independent two']);
select pg_temp.abstract_claims(9501);
select is(public.msrc_staff_research_auto_assign('synthetic-screening',pg_temp.screening_id())->>'count','2','Existing model assigns two independent reviewers');
select ok((select bool_and(rubric_version=2) from msrc_abstracts.assignments where submission_id=pg_temp.screening_id()),'Assignments freeze their explicitly approved review configuration version');
select is((select settings_version from msrc_abstracts.snapshots where submission_id=pg_temp.screening_id()),1,'Finalized snapshot retains its original submission-settings version');
select pg_temp.abstract_claims(9502);
select ok(public.msrc_staff_research_packet('synthetic-screening',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9502)))::text !~ 'Canary|Supervisor|example.invalid|authors|affiliations|screening|externalReference','Blinded packet excludes identity, supervisor and private screening');
select is(public.msrc_staff_research_scorecard('synthetic-screening',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9502)),1,jsonb_set(pg_temp.owner_scorecard(3),'{scores,0,value}','2.5'::jsonb),true)->>'state','invalid','Reviewer RPC refuses fractional scores before recording a card');
select is(public.msrc_staff_research_scorecard('synthetic-screening',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9502)),1,pg_temp.owner_scorecard(4),true)->>'state','updated','First independent owner rubric scorecard');
select pg_temp.abstract_claims(9503);
select is(public.msrc_staff_research_scorecard('synthetic-screening',(select id from msrc_abstracts.assignments where reviewer_id=pg_temp.registration_actor(9503)),1,pg_temp.owner_scorecard(3),true)->>'state','updated','Second independent owner rubric scorecard');
select is((msrc_abstracts.review_summary(pg_temp.screening_id())->>'meanScore')::numeric,83.335::numeric,'Mean uses complete reviewer totals, never missing as zero');
select ok((select bool_and(scoring_rule='msrc2027_org069') from msrc_abstracts.scorecard_versions),'Every new immutable human card retains its approved scoring-rule version');
select throws_ok($$update msrc_abstracts.scorecard_versions set scoring_rule=null$$,'55000',null,'Human scorecard rule provenance cannot be rewritten');
select pg_temp.abstract_claims(9501);
insert into screening_result values('decision',public.msrc_staff_research_decision('synthetic-screening',pg_temp.screening_id(),1,'accept','Synthetic committee decision','Synthetic instructions',null));
select is((select value->>'state' from screening_result where key='decision'),'prepared','Human records actual decision separately');
select is(public.msrc_staff_research_request_review('synthetic-screening',pg_temp.screening_id(),2,3,'Synthetic oral-capacity tie needs another review',gen_random_uuid())->>'state','updated','Authorized staff route additional review through existing assignments');
select is((msrc_abstracts.review_summary(pg_temp.screening_id())->>'requiredReviews')::integer,3,'Explicit additional-review request raises current quorum');
select ok(not msrc_abstracts.reviews_complete(pg_temp.screening_id(),1),'Two cards no longer complete explicitly requested additional review');
select throws_ok($$update msrc_abstracts.additional_reviews set note='tampered'$$,'55000',null,'Additional review rationale is immutable');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,4,gen_random_uuid(),pg_temp.screening_input()||'{"investigation":true,"investigationNote":"Synthetic integrity concern"}'::jsonb)->>'state','updated','Investigation recorded independently of gates');
select is(public.msrc_staff_research_decision('synthetic-screening',pg_temp.screening_id(),1,'accept','Synthetic rationale','Instructions',null)->>'state','investigation_open','Open investigation blocks final human decision');
select is(public.msrc_staff_research_batch('synthetic-screening',array[(select (value->>'decisionId')::uuid from screening_result where key='decision')],gen_random_uuid(),'prepare')->>'state','investigation_open','Existing prepared decision cannot bypass investigation at batch preview');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,5,gen_random_uuid(),pg_temp.screening_input())->>'state','invalid','Investigation resolution needs a note');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,5,gen_random_uuid(),pg_temp.screening_input()||'{"investigationNote":"Synthetic concern resolved"}'::jsonb)->>'state','updated','Resolution appends history');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,6,gen_random_uuid(),pg_temp.screening_input()||'{"relevance":{"passed":false,"note":"Synthetic non-relevant work"},"note":"Mandatory non-correctable failure"}'::jsonb)->>'state','updated','Human classifies non-correctable mandatory failure');
select is((msrc_abstracts.screening_projection(pg_temp.screening_id())->>'status'),'failed_final','Non-correctable failure is rejection eligible');
select is(public.msrc_staff_research_decision('synthetic-screening',pg_temp.screening_id(),1,'reject','Mandatory eligibility failure','Synthetic instructions',null)->>'state','prepared','Human may reject mandatory failed screening without scientific scores');
select is(public.msrc_staff_research_decision('synthetic-screening',pg_temp.screening_id(),1,'accept','Cannot bypass gate','Synthetic instructions',null)->>'state','screening_required','Mandatory failure cannot be accepted');
select is(public.msrc_staff_research_decision('synthetic-screening',pg_temp.screening_id(),1,'revise','No screening correction','Synthetic instructions',clock_timestamp()+interval '1 day')->>'state','locked','Mandatory failure cannot receive a correction window');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,7,gen_random_uuid(),pg_temp.screening_input()||'{"relevance":{"passed":false,"note":"Synthetic concern needs investigation before classification"},"investigation":true,"investigationNote":"Independent investigation flag","note":""}'::jsonb)->>'state','updated','Investigation remains independent of failed disposition');
select is(msrc_abstracts.screening_projection(pg_temp.screening_id())->>'status','failed_final','Failed gate is recorded final with independent investigation still open');
select is(public.msrc_staff_research_decision('synthetic-screening',pg_temp.screening_id(),1,'reject','Cannot shortcut investigation','Synthetic instructions',null)->>'state','investigation_open','Independent investigation prevents a premature rejection');
-- Drafts and earlier editions do not contribute. Build a same-edition peer
-- whose finalized snapshot has a raw manual-band score with either scorer.
select pg_temp.registration_fixture(9505,'synthetic-screening');
select pg_temp.registration_fixture(9506,'synthetic-screening');
select pg_temp.abstract_claims(9501);
create function pg_temp.screening_peer() returns uuid language sql immutable as $$select 'e7900000-0000-4000-8000-000000009507'::uuid$$;
create function pg_temp.similarity_peer_document(target jsonb) returns jsonb language sql stable as $$
 select candidate
 from generate_series(1,40) n
 cross join lateral (select jsonb_set(target,'{body,conclusion}',to_jsonb(
  (target#>>'{body,conclusion}')||' '||(select string_agg(substr(md5(v::text),1,8),' ' order by v) from generate_series(1,n) v))) candidate) q
 where msrc_abstracts.similarity_score(msrc_abstracts.similarity_text(target),msrc_abstracts.similarity_text(candidate))>50
   and msrc_abstracts.similarity_score(msrc_abstracts.similarity_text(target),msrc_abstracts.similarity_text(candidate))<75
 order by n limit 1;
$$;
insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,word_count)
 select pg_temp.screening_peer(),edition_key,pg_temp.registration_actor(9505),1,pg_temp.similarity_peer_document(document),24
 from msrc_abstracts.submissions where id=pg_temp.screening_id();
select is(msrc_abstracts.similarity_matches(pg_temp.screening_id()),'[]'::jsonb,'Finalized-corpus policy excludes same-edition drafts');
insert into msrc_authorization.edition_config(edition_key) values('synthetic-earlier-screening');
insert into msrc_abstracts.settings(edition_key,version,configuration) values('synthetic-earlier-screening',1,pg_temp.screening_configuration());
insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,word_count,status,finalized_at,reference)
 select 'e7900000-0000-4000-8000-000000009509'::uuid,'synthetic-earlier-screening',pg_temp.registration_actor(9505),1,
  document,word_count,'accepted',clock_timestamp()-interval '1 year','SYNTHETIC-EARLIER-EXACT'
 from msrc_abstracts.submissions where id=pg_temp.screening_id();
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,1 from msrc_abstracts.submissions where reference='SYNTHETIC-EARLIER-EXACT';
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,actor_id,review_basis)
 select 'e7900000-0000-4000-8000-000000009510',id,version,'accept','Synthetic reason','Synthetic instructions',pg_temp.registration_actor(9501),'{}'::jsonb
 from msrc_abstracts.submissions where reference='SYNTHETIC-EARLIER-EXACT';
insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id)
 values('e7900000-0000-4000-8000-000000009511','synthetic-earlier-screening',array['e7900000-0000-4000-8000-000000009510'::uuid],pg_temp.registration_actor(9501));
insert into msrc_abstracts.publications(decision_id,batch_id)
 values('e7900000-0000-4000-8000-000000009510','e7900000-0000-4000-8000-000000009511');
select is(msrc_abstracts.similarity_matches(pg_temp.screening_id()),'[]'::jsonb,'An identical previously accepted abstract from another edition is excluded');

update msrc_abstracts.submissions set status='submitted',finalized_at=clock_timestamp(),reference='SYNTHETIC-SIMILAR-PEER'
 where id=pg_temp.screening_peer();
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,2 from msrc_abstracts.submissions where id=pg_temp.screening_peer();
select is(msrc_abstracts.screening_projection(pg_temp.screening_id())->>'similarityBand','manual','Middle score is held for human screening');
select is(msrc_abstracts.screening_projection(pg_temp.screening_id())->'similarityScore',
 msrc_abstracts.similarity_matches(pg_temp.screening_id())->0->'score','Gate 7 projects the classifier input without rounding');

select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,8,gen_random_uuid(),
 pg_temp.screening_input()||'{"investigationNote":"Resolved synthetic investigation"}')->>'state','updated','Resolve investigation while the middle-band vote is pending');
select is(msrc_abstracts.screening_projection(pg_temp.screening_id())->>'status','pending','Middle band without staff judgment cannot pass');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,9,gen_random_uuid(),
 pg_temp.screening_input()||jsonb_build_object('similarityDecision',true,'similarityReviewKey',repeat('f',64)))->>'state','conflict','A stale evidence key cannot confirm a manual decision');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,9,gen_random_uuid(),
 pg_temp.screening_input()||jsonb_build_object('similarityDecision',true,'similarityReviewKey',msrc_abstracts.screening_projection(pg_temp.screening_id())->>'similarityReviewKey'))->>'state','updated','A manual judgment binds to reviewed comparison evidence');
select ok(msrc_abstracts.screening_current(pg_temp.screening_id()),'All gates pass with a recorded middle-band judgment');
select is((select to_jsonb(similarity_score) from msrc_abstracts.screenings where submission_id=pg_temp.screening_id() and sequence=10),
 msrc_abstracts.similarity_matches(pg_temp.screening_id())->0->'score','The immutable round also stores the raw score');


-- A later exact match makes the manual pass stale and the automatic rejection
-- remains an internal screening outcome until the authorized publish step.
insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,word_count,status,finalized_at,reference)
 select 'e7900000-0000-4000-8000-000000009508'::uuid,edition_key,pg_temp.registration_actor(9506),1,document,word_count,'submitted',clock_timestamp(),'SYNTHETIC-EXACT-PEER'
 from msrc_abstracts.submissions where id=pg_temp.screening_id();
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,2 from msrc_abstracts.submissions where reference='SYNTHETIC-EXACT-PEER';
select is(msrc_abstracts.screening_projection(pg_temp.screening_id())->>'similarityBand','reject','Exact match automatically classifies as a screening rejection');
update msrc_abstracts.submissions set status='withdrawn' where reference='SYNTHETIC-EXACT-PEER';
select is(msrc_abstracts.screening_projection(pg_temp.screening_id())->>'similarityBand','reject','Withdrawal does not remove an already finalized same-edition snapshot from the corpus');

select ok(not msrc_abstracts.screening_current(pg_temp.screening_id()),'A later high-band result invalidates a prior manual pass');
select is(public.msrc_staff_research_confirm_screening('synthetic-screening',pg_temp.screening_id(),1,10,gen_random_uuid(),pg_temp.screening_input())->>'state','updated','Recording high similarity needs no external report, vote or failure selector');
select is(msrc_abstracts.screening_projection(pg_temp.screening_id())->>'status','failed_final','High band records a final mandatory gate failure');
select is((select status from msrc_abstracts.submissions where id=pg_temp.screening_id()),'scientific_review','Recording a failed gate leaves the applicant-facing state unchanged');
select is((select count(*) from msrc_outbox.messages where template_key='abstract_decision'),0::bigint,'Automatic screening creates no participant decision email');
select is(public.msrc_staff_research_decision('synthetic-screening',pg_temp.screening_id(),1,'reject','Internal screening failure','Synthetic instructions',null)->>'state','prepared','Human may prepare a decision for the recorded high-band failure');

select * from finish();
rollback;
