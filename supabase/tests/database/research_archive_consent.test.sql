-- ARC-01/02. Synthetic temporary edition, rolled back as a unit.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql

create temporary table archive_ids(key text primary key,id uuid not null);
create function pg_temp.archive_id(k text) returns uuid language sql stable as $$select id from archive_ids where key=k$$;
create function pg_temp.archive_staff(n integer,action text,payload jsonb default '{}'::jsonb,operation uuid default gen_random_uuid()) returns jsonb language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_archive('synthetic-archive',action,payload,operation);
end $$;
create function pg_temp.archive_owner(n integer,action text,payload jsonb default '{}'::jsonb,operation uuid default gen_random_uuid()) returns jsonb language sql as $$
 select public.msrc_research_archive_owner('synthetic-archive',pg_temp.registration_claims(n),action,payload,operation);
$$;

select ok(not exists(select 1 from msrc_research_archive.settings),'No archive opening configuration is seeded');
select ok(not exists(select 1 from pg_class c where c.relnamespace='msrc_research_archive'::regnamespace and c.relkind='r' and not(c.relrowsecurity and c.relforcerowsecurity)),
 'All archive tables force RLS');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(name) where has_schema_privilege(name,'msrc_research_archive','USAGE')),
 'Direct archive schema grants stay closed');
select ok(not has_function_privilege('anon','public.msrc_research_archive_public(text)','EXECUTE')
 and not has_function_privilege('authenticated','public.msrc_research_archive_owner(text,jsonb,text,jsonb,uuid)','EXECUTE'),
 'Public projection and custom owner claims cannot be read directly from API clients');

update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
update msrc_staff.policy set enabled=true,email_daily_limit=1000;
insert into msrc_authorization.edition_config(edition_key) values('synthetic-archive');
select pg_temp.registration_fixture(7701,'synthetic-archive');
select pg_temp.registration_fixture(7702,'synthetic-archive');
select pg_temp.registration_staff_fixture(7710,'synthetic-archive','scientificAdministrator');
select pg_temp.registration_staff_fixture(7711,'synthetic-archive','judgingCommittee');
select pg_temp.registration_staff_fixture(7712,'synthetic-archive','facultyJudge');

select is(pg_temp.archive_staff(7710,'list')->>'state','closed','Staff archive starts closed');
select is(pg_temp.archive_owner(7701,'list')->>'state','closed','Owner archive starts closed');
select is(public.msrc_research_archive_public('synthetic-archive')->>'state','closed','Public archive starts closed');
insert into msrc_research_archive.settings(edition_key,enabled) values('synthetic-archive',true);

insert into msrc_abstracts.settings(edition_key,version,configuration) values('synthetic-archive',1,pg_temp.abstract_settings());
insert into msrc_abstracts.settings_versions values('synthetic-archive',1,pg_temp.abstract_settings());
insert into archive_ids values('one',gen_random_uuid()),('two',gen_random_uuid()),('award-one',gen_random_uuid()),('award-two',gen_random_uuid()),('batch',gen_random_uuid());
insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select id,'synthetic-archive',pg_temp.registration_actor(case when key='one' then 7701 else 7702 end),1,
 pg_temp.abstract_document(key||'@private-abstract.invalid'),'accepted','PRIVATE-ABSTRACT-'||key,7,clock_timestamp()
 from archive_ids where key in('one','two');
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,1,document,7,1 from msrc_abstracts.submissions where edition_key='synthetic-archive';
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,actor_id,review_basis)
 select gen_random_uuid(),id,1,'accept','PRIVATE-DECISION-REASON','Private instructions',pg_temp.registration_actor(7710),'{}'::jsonb
 from msrc_abstracts.submissions where edition_key='synthetic-archive';
insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id)
 select pg_temp.archive_id('batch'),'synthetic-archive',array_agg(id),pg_temp.registration_actor(7710)
 from msrc_abstracts.decisions where submission_id in (pg_temp.archive_id('one'),pg_temp.archive_id('two'));
insert into msrc_abstracts.publications(decision_id,batch_id)
 select id,pg_temp.archive_id('batch') from msrc_abstracts.decisions where submission_id in (pg_temp.archive_id('one'),pg_temp.archive_id('two'));
insert into msrc_research_event.awards(id,submission_id,submission_version,category_id,label,reason,tie_resolution,judging_basis,configuration,actor_id)
 values(pg_temp.archive_id('award-one'),pg_temp.archive_id('one'),1,'synthetic','Synthetic research award','PRIVATE-AWARD-REASON','','[]','{}',pg_temp.registration_actor(7710)),
 (pg_temp.archive_id('award-two'),pg_temp.archive_id('two'),1,'synthetic','UNPUBLISHED-PRIVATE-AWARD','Private selection','','[]','{}',pg_temp.registration_actor(7710));
insert into msrc_research_event.supervisors(award_id,actor_id,name,affiliation,email,confirmed)
 values(pg_temp.archive_id('award-one'),pg_temp.registration_actor(7701),'PRIVATE-SUPERVISOR','Private institution','supervisor@private.invalid',true);
insert into msrc_research_event.confirmations(award_id,supervisor_id,actor_id,validation_reason)
 select award_id,id,pg_temp.registration_actor(7710),'Private validation' from msrc_research_event.supervisors where award_id=pg_temp.archive_id('award-one');
insert into msrc_research_event.award_publications(award_id,actor_id) values(pg_temp.archive_id('award-one'),pg_temp.registration_actor(7710));

select is(pg_temp.archive_staff(7711,'list')->>'state','denied','Judging committee has no archive approval privileges');
select is(pg_temp.archive_staff(7712,'list')->>'state','denied','Faculty judges have no archive approval privileges');
select is(jsonb_array_length(pg_temp.archive_staff(7710,'list')->'candidates'),1,'Only a published research award is a candidate');
select is(pg_temp.archive_staff(7710,'prepare',jsonb_build_object('awardId',pg_temp.archive_id('award-two')))->>'state','denied','An unpublished award cannot be proposed even by authorized staff');
select is(pg_temp.archive_staff(7710,'prepare',jsonb_build_object('awardId',pg_temp.archive_id('award-one')))->>'state','prepared','Authorize a specific winner snapshot for owner review');
insert into archive_ids values('record',(select id from msrc_research_archive.records));
select is(pg_temp.archive_owner(7702,'list')->'records','[]'::jsonb,'Another participant gets no winner consent records');
select is(pg_temp.archive_owner(7701,'list')->'records'->0->>'state','pending','Owner sees the specific proposed name and award before release');
select is(pg_temp.archive_owner(7702,'consent',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',0,'granted',true))->>'state','denied','Another participant cannot grant consent');
select is(pg_temp.archive_owner(7701,'consent',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',0,'granted',true),pg_temp.archive_id('batch'))->>'state','saved','Owner opts in explicitly');
select is(pg_temp.archive_owner(7701,'consent',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',0,'granted',true),pg_temp.archive_id('batch'))->>'state','saved','An identical consent request is idempotent');
select is((select count(*) from msrc_research_archive.consent_events),1::bigint,'Only one consent event was recorded');
select is(pg_temp.archive_staff(7710,'publish',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',1))->>'state','closed','Private consent does not enable public archive release');

update msrc_research_archive.settings set public_enabled=true where edition_key='synthetic-archive';
select is(public.msrc_research_archive_public('synthetic-archive')->'winners','[]'::jsonb,'Consent alone does not publish the winner');
select is(pg_temp.archive_staff(7710,'publish',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',0))->>'state','conflict','Stale preview cannot publish');
select is(pg_temp.archive_staff(7710,'publish',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',1))->>'state','published','Explicit staff publication uses the exact consent version');
select is(public.msrc_research_archive_public('synthetic-archive'),(select jsonb_build_object('state','ready','winners',
 jsonb_build_array(jsonb_build_object('displayName',display_name,'awardLabel',award_label))) from msrc_research_archive.records),'Public output contains just the exact disclosed name and award label');
select is(public.msrc_research_archive_public('another-edition')->>'state','closed','Other editions do not inherit this archive');
select is(pg_temp.archive_owner(7702,'consent',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',1,'granted',false))->>'state','denied','Unrelated owner cannot revoke consent');
select is(pg_temp.archive_owner(7701,'consent',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',1,'granted',false))->>'state','saved','Owner withdraws public permission');
select is(public.msrc_research_archive_public('synthetic-archive')->'winners','[]'::jsonb,'Withdrawal removes the listing immediately');
select is(pg_temp.archive_owner(7701,'consent',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',2,'granted',true))->>'state','saved','Owner can give fresh consent');
select is(public.msrc_research_archive_public('synthetic-archive')->'winners','[]'::jsonb,'New consent does not inherit a prior publication');
select is(pg_temp.archive_staff(7710,'publish',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',3))->>'state','published','New consent requires separate new publication');
update msrc_research_archive.settings set enabled=false,public_enabled=false where edition_key='synthetic-archive';
select is(pg_temp.archive_owner(7701,'consent',jsonb_build_object('recordId',pg_temp.archive_id('record'),'expectedVersion',3,'granted',false))->>'state','saved','Existing owner can withdraw even while the DB publication gate is closed');
select * from finish();
rollback;
