begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/profile-complete-fixtures.psql
\ir ../support/abstract-fixtures.psql
\ir ../support/abstract-screening-fixtures.psql

update msrc_staff.policy set enabled=true,email_daily_limit=1000;
update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
insert into msrc_authorization.edition_config(edition_key) values('synthetic-progress'),('synthetic-other-progress');
select pg_temp.registration_staff_fixture(9710,'synthetic-progress');
select pg_temp.registration_staff_fixture(9711,'synthetic-progress','abstractReviewer');
select pg_temp.registration_fixture(9712,'synthetic-progress');
select pg_temp.registration_fixture(9713,'synthetic-progress');
select pg_temp.complete_profile(9712,'synthetic-progress');
update msrc_participant.profile_details set student_status='year_6',specialty_interests=array['synthetic-specialty']
 where edition_key='synthetic-progress';
select pg_temp.abstract_claims(9710);
select is(public.msrc_staff_research_save_settings('synthetic-progress',0,pg_temp.screening_configuration())->>'state','ready','Synthetic settings saved');
update msrc_abstracts.settings set enabled=true,evidence_ready=true where edition_key='synthetic-progress';
insert into msrc_abstracts.screening_settings(edition_key,version,similarity_policy,actor_id,session_id)
 values('synthetic-progress',1,pg_temp.internal_similarity_policy(),pg_temp.registration_actor(9710),pg_temp.registration_session(9710));

select ok(has_function_privilege('service_role','public.msrc_abstracts_me_with_progress(text,jsonb)','EXECUTE'),'Trusted server can request owner progress');
select ok(not has_function_privilege(r,'public.msrc_abstracts_me_with_progress(text,jsonb)','EXECUTE'),'No direct progress execute for '||r)
 from (values ('anon'),('authenticated')) roles(r);
select ok(not has_function_privilege('service_role','msrc_abstracts.participant_progress(text,jsonb)','EXECUTE'),'Unscoped helper cannot be invoked directly');
select is(public.msrc_abstracts_me_with_progress('synthetic-progress','{}'::jsonb)->>'state','denied','Claims must bind before projecting progress');

create temporary table progress_fixture(key text primary key,value jsonb);
insert into progress_fixture values('draft',public.msrc_abstracts_save_draft('synthetic-progress',pg_temp.registration_claims(9712),null,0,pg_temp.abstract_document(),gen_random_uuid()));
create function pg_temp.progress_submission_id() returns uuid language sql stable as $$
 select (value#>>'{submission,id}')::uuid from progress_fixture where key='draft';
$$;
create function pg_temp.current_progress() returns jsonb language sql volatile as $$
 select public.msrc_abstracts_me_with_progress('synthetic-progress',pg_temp.registration_claims(9712))#>'{submissions,0}';
$$;
create function pg_temp.progress_utc(value timestamptz) returns text language sql stable as $$
 select to_char(value at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;

select is(pg_temp.current_progress()->>'status','draft','Draft keeps existing receipt status');
select ok(not (pg_temp.current_progress()?'stageUpdatedAt'),'A draft has no applicant stage time');
select is(public.msrc_abstracts_finalize('synthetic-progress',pg_temp.registration_claims(9712),pg_temp.progress_submission_id(),1,gen_random_uuid())->>'state','finalized','Real submission finalized for the receipt');
select is(pg_temp.current_progress()->>'status','submitted','Finalization marks receipt before any screening is saved');
select is(pg_temp.current_progress()->>'stageUpdatedAt',(select pg_temp.progress_utc(finalized_at) from msrc_abstracts.submissions where id=pg_temp.progress_submission_id()),'Received time is the actual finalization');
select is(public.msrc_abstracts_me_with_progress('synthetic-progress',pg_temp.registration_claims(9713))->'submissions','[]'::jsonb,'Other authenticated participant cannot see this receipt');
select is(public.msrc_abstracts_me_with_progress('synthetic-other-progress',pg_temp.registration_claims(9712))->'submissions','[]'::jsonb,'An authorized different edition still cannot see this receipt');

select pg_temp.abstract_claims(9710);
select is(pg_temp.confirm_screening(pg_temp.progress_submission_id()),'updated','First real screening is saved');
insert into progress_fixture values('screening',pg_temp.current_progress());
select is((select value->>'status' from progress_fixture where key='screening'),'administrative_review','Only progress stage is visible from the round');
select is((select value->>'stageUpdatedAt' from progress_fixture where key='screening'),
 (select pg_temp.progress_utc(min(created_at)) from msrc_abstracts.screenings where submission_id=pg_temp.progress_submission_id()),'Screening began at the first saved round');
select ok(not (pg_temp.current_progress() ?| array['screening','similarityMatches','similarityScore','investigation','note','assignees','advisory']),'Staff evidence stays outside the receipt');
select is(public.msrc_abstracts_me('synthetic-progress',pg_temp.registration_claims(9712))#>>'{submissions,0,status}','submitted','Legacy reader keeps exact status after migration');
select ok(not ((public.msrc_abstracts_me('synthetic-progress',pg_temp.registration_claims(9712))#>'{submissions,0}')?'stageUpdatedAt'),'Legacy app never sees an unfamiliar receipt field');

select pg_temp.abstract_claims(9711);
select public.msrc_staff_research_declare_affiliations('synthetic-progress',array['Synthetic independent institution']);
select pg_temp.abstract_claims(9710);
select is(public.msrc_staff_research_prepare_packet('synthetic-progress',pg_temp.progress_submission_id(),1,pg_temp.abstract_packet(),true)->>'state','prepared','A blinded packet is prepared but has no distinct applicant stage');
select is(pg_temp.current_progress()->>'status','administrative_review','Packet preparation is still screening progress');
select is(public.msrc_staff_research_assign('synthetic-progress',pg_temp.progress_submission_id(),pg_temp.registration_actor(9711))->>'state','assigned','First actual eligible assignment enters scientific review');
select is(pg_temp.current_progress()->>'status','scientific_review','Assignment advances the safe stage');
select is(pg_temp.current_progress()->>'stageUpdatedAt',(select pg_temp.progress_utc(e.created_at) from msrc_abstracts.audit e where event='review.assigned' and edition_key='synthetic-progress'),'Review timestamp uses the committed assignment event');

select is(public.msrc_staff_research_confirm_screening('synthetic-progress',pg_temp.progress_submission_id(),1,1,gen_random_uuid(),
 pg_temp.screening_input()||'{"relevance":{"passed":false,"note":"Private scientific reason"}}'::jsonb)->>'state','updated','A later failing round is recorded internally');
insert into progress_fixture values('decision',public.msrc_staff_research_decision('synthetic-progress',pg_temp.progress_submission_id(),1,'reject','Private decision reason','Published applicant instructions',null));
select is((select value->>'state' from progress_fixture where key='decision'),'prepared','Staff can prepare a rejection');
select is(pg_temp.current_progress()->>'status','scientific_review','An internal failure and draft decision do not reveal rejection');
select is(pg_temp.current_progress()->'decision','null'::jsonb,'Draft instructions remain private');
select is(public.msrc_staff_research_batch('synthetic-progress',array[(select (value->>'decisionId')::uuid from progress_fixture where key='decision')],
 'aa000000-0000-4000-8000-000000009713','prepare')->>'state','prepared','Batch preview is a separately saved step');
select is(pg_temp.current_progress()->'decision','null'::jsonb,'Batch preview still exposes no outcome');
select is(public.msrc_staff_research_batch('synthetic-progress',array[(select (value->>'decisionId')::uuid from progress_fixture where key='decision')],
 'aa000000-0000-4000-8000-000000009713','publish')->>'state','published','Only an explicit staff batch publishes the outcome');
select is(pg_temp.current_progress()->>'status','rejected','Published decision becomes visible to its owner');
select is(pg_temp.current_progress()->>'stageUpdatedAt',(select pg_temp.progress_utc(published_at) from msrc_abstracts.publications),'Decision time comes from explicit publication');
select is(pg_temp.current_progress()#>>'{decision,instructions}','Published applicant instructions','The owner receives only the published instructions');
select ok(not (pg_temp.current_progress()::text like '%Private decision reason%' or pg_temp.current_progress()::text like '%Private scientific reason%'),'No internal reasons escape through the receipt');

select * from finish();
rollback;
