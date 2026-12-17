-- ABS-08 and REV-07/10. Synthetic judging and award evidence rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql

update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
update msrc_staff.policy set enabled=true,email_daily_limit=1000;
insert into msrc_authorization.edition_config(edition_key) values('msrc-2027');
select pg_temp.registration_fixture(n,'msrc-2027') from generate_series(9821,9826) n;
select pg_temp.registration_staff_fixture(9830,'msrc-2027','scientificAdministrator');
select pg_temp.registration_staff_fixture(9831,'msrc-2027','judgingCommittee');
select pg_temp.registration_staff_fixture(n,'msrc-2027','facultyJudge') from generate_series(9832,9834) n;
select pg_temp.registration_staff_fixture(9835,'msrc-2027','finance');
select pg_temp.registration_staff_fixture(9836,'msrc-2027');
insert into msrc_abstracts.settings(edition_key,version,configuration) values('msrc-2027',1,pg_temp.abstract_settings());
insert into msrc_abstracts.settings_versions values('msrc-2027',1,pg_temp.abstract_settings());

create temporary table award_configuration as select msrc_research_event.defaults()||jsonb_build_object(
 'rubric','[{"id":"method","label":"Method","min":1,"max":5},{"id":"analysis","label":"Analysis","min":0,"max":3}]'::jsonb,
 'judgeCount',2,'tieRule','Synthetic committee tie discussion with an explicit reason.',
 'categories','[{"id":"main","label":"Research achievement"},{"id":"legacy","label":"Legacy prize"},{"id":"other","label":"Other category"}]'::jsonb,
 'lockAt',clock_timestamp()+interval '3 days','supervisorDeadline',clock_timestamp()+interval '5 days',
 'supervisorEvidence','Synthetic instructions for exact supervisor confirmation.') value;
insert into msrc_research_event.settings(edition_key,version,configuration,enabled,evidence_ready)
 select 'msrc-2027',1,value,true,true from award_configuration;
insert into msrc_research_event.settings_versions select 'msrc-2027',1,value from award_configuration;

create function pg_temp.award_key(n integer) returns uuid language sql immutable as $$
 select ('e7d80000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.award_write(n integer,a text,p jsonb,op uuid default gen_random_uuid()) returns text
 language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_event_write('msrc-2027',a,p,op)->>'state';
end$$;
create function pg_temp.award_list(n integer,v text default 'list') returns jsonb
 language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_event_read('msrc-2027',v);
end$$;
create function pg_temp.award_staff_entry(staff integer,n integer default 1) returns jsonb language sql as $$
 select x from jsonb_array_elements(pg_temp.award_list(staff)->'entries') x where x->>'id'=pg_temp.award_key(n)::text;
$$;
create function pg_temp.award_read(category text default 'main') returns jsonb language sql as $$
 select x from jsonb_array_elements(pg_temp.award_list(9831)->'awardReconciliation') x where x->>'categoryId'=category;
$$;
create function pg_temp.award_candidate(n integer,category text default 'main') returns jsonb language sql as $$
 select x from jsonb_array_elements(pg_temp.award_read(category)->'entries') x where x->>'submissionId'=pg_temp.award_key(n)::text;
$$;
create function pg_temp.award_digest(category text default 'main') returns text language sql as $$
 select coalesce(pg_temp.award_read(category)->>'basisDigest',repeat('0',64));
$$;
create function pg_temp.award_base(n integer default 1) returns jsonb language sql immutable as $$
 select jsonb_build_object('submissionId',pg_temp.award_key(n),'expectedVersion',1);
$$;
create function pg_temp.award_prepare(n integer,tie text default '',category text default 'main') returns jsonb language sql as $$
 select pg_temp.award_base(n)||jsonb_build_object('categoryId',category,'basisDigest',pg_temp.award_digest(category),
 'reason','Private rationale for the synthetic selection.', 'tieResolution',tie);
$$;
create function pg_temp.award_active(n integer default 1) returns uuid language sql stable as $$
 select w.id from msrc_research_event.awards w where w.submission_id=pg_temp.award_key(n)
 and not exists(select 1 from msrc_research_event.award_changes x where x.award_id=w.id);
$$;
create function pg_temp.award_assignment(n integer,judge integer) returns uuid language sql stable as $$
 select a.id from msrc_research_event.assignments a where a.submission_id=pg_temp.award_key(n) and a.judge_id=pg_temp.registration_actor(judge);
$$;
create function pg_temp.award_card(n integer,judge integer,v integer,s1 numeric,s2 numeric) returns jsonb language sql stable as $$
 select jsonb_build_object('assignmentId',pg_temp.award_assignment(n,judge),'expectedVersion',v,'submit',true,
 'scorecard',jsonb_build_object('scores',jsonb_build_array(jsonb_build_object('criterionId','method','value',s1),
 jsonb_build_object('criterionId','analysis','value',s2)),'comments','Synthetic judge note'));
$$;
create function pg_temp.award_me(n integer) returns jsonb language sql as $$
 select public.msrc_research_event_me('msrc-2027',pg_temp.registration_claims(9820+n))#>'{entries,0}';
$$;
create function pg_temp.award_supervisor(n integer,award uuid,supervisor text,op uuid default gen_random_uuid()) returns text language sql as $$
 select public.msrc_research_event_supervisor('msrc-2027',pg_temp.registration_claims(9820+n),award,
 jsonb_build_object('name',supervisor,'affiliation','Synthetic Faculty','email',lower(supervisor)||'@example.invalid','confirmed',true),op)->>'state';
$$;
create function pg_temp.award_confirm(n integer,receipt uuid) returns jsonb language sql stable as $$
 select pg_temp.award_base(n)||jsonb_build_object('awardId',pg_temp.award_active(n),'supervisorId',receipt,'validationReason','Private verification canary');
$$;
create function pg_temp.award_target(n integer default 1) returns jsonb language sql stable as $$
 select pg_temp.award_base(n)||jsonb_build_object('awardId',pg_temp.award_active(n));
$$;
create temporary table award_fixtures(key text primary key,value text not null);
create function pg_temp.award_fixture(k text) returns text language sql stable as $$select value from award_fixtures where key=k;$$;

insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.award_key(n),'msrc-2027',pg_temp.registration_actor(9820+n),1,pg_temp.abstract_document(),
  'accepted','SYNTHETIC-AWARD-'||n,12,clock_timestamp() from generate_series(1,5) n;
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,1 from msrc_abstracts.submissions where edition_key='msrc-2027';
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,actor_id,review_basis)
 select pg_temp.award_key(n+20),pg_temp.award_key(n),1,'accept','Confidential pre-event reason','Synthetic acceptance',pg_temp.registration_actor(9830),'{}'::jsonb
 from generate_series(1,5) n;
insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id)
 select pg_temp.award_key(40),'msrc-2027',array_agg(pg_temp.award_key(n)),pg_temp.registration_actor(9830) from generate_series(21,25) n;
insert into msrc_abstracts.publications(decision_id,batch_id) select pg_temp.award_key(n),pg_temp.award_key(40) from generate_series(21,25) n;
insert into msrc_research_event.allocations(id,submission_id,submission_version,format,actor_id)
 select pg_temp.award_key(30+n),pg_temp.award_key(n),1,'poster',pg_temp.registration_actor(9830) from generate_series(1,5) n;
insert into msrc_research_event.allocation_publications
 select pg_temp.award_key(30+n),pg_temp.registration_actor(9830),clock_timestamp() from generate_series(1,5) n;
insert into msrc_research_event.categories
 select pg_temp.award_key(n),1,case when n<=3 then 'main' when n=4 then 'legacy' else 'other' end from generate_series(1,5) n;
select pg_temp.award_write(9831,'assign',pg_temp.award_base(n)||jsonb_build_object(
 'categoryId',case when n<=3 then 'main' when n=4 then 'legacy' else 'other' end,'judgeId',pg_temp.registration_actor(j)))
 from generate_series(1,5) n cross join generate_series(9832,9833) j;

select is(pg_temp.award_list(9832)->>'state','denied','Faculty assignment grants no oversight award workspace');
select is(pg_temp.award_list(9835)->>'state','denied','Finance cannot access ranking');
select ok(pg_temp.award_candidate(1) @> '{"completed":0,"required":2,"total":null,"rank":null,"tied":false}',
 'No zero score or rank is invented for a missing card');
select is(pg_temp.award_read()->>'state','incomplete','Category is incomplete before the exact quorum');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(1)),'reviews_incomplete','Absent quorum prevents preparation');
select pg_temp.award_write(9832,'judge',pg_temp.award_card(1,9832,1,3.25,1));
select pg_temp.award_write(9833,'judge',pg_temp.award_card(1,9833,1,4,1.25));
select pg_temp.award_write(9832,'judge',pg_temp.award_card(2,9832,1,4,1.5));
select pg_temp.award_write(9833,'judge',pg_temp.award_card(2,9833,1,3,1));
select pg_temp.award_write(9832,'judge',pg_temp.award_card(3,9832,1,3,1));
select is(pg_temp.award_read()->>'state','incomplete','One incomplete candidate prevents early ranking for the whole category');
select pg_temp.award_write(9833,'judge',pg_temp.award_card(3,9833,1,3,1));
select is(pg_temp.award_read()->>'state','ready','Complete eligible rubric-matched cards can be reconciled');
select ok(pg_temp.award_candidate(1) @> '{"completed":2,"required":2,"total":"9.5","rank":1,"tied":true}', 'Sum of unequal rubric points across both judges is exact');
select ok(pg_temp.award_candidate(2) @> '{"completed":2,"required":2,"total":"9.5","rank":1,"tied":true}', 'Equal point totals share a rank');
select ok(pg_temp.award_candidate(3) @> '{"total":"8","rank":3,"tied":false}', 'Lower score is ordered without an invented tie-break');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(1)),'tie_resolution_required','A real tie for the selected candidate needs recorded resolution');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(1,U&'\00a0\202f')),
 'tie_resolution_required','Unicode spacing does not fulfill the rationale requirement');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(3)),'tie_resolution_required','An unresolved top tie cannot be bypassed by selecting a lower candidate');
insert into award_fixtures values('old-digest',pg_temp.award_digest());
select pg_temp.award_write(9833,'judge',pg_temp.award_card(2,9833,2,3,1.0000000000000000001));
select ok(pg_temp.award_candidate(2) @> '{"total":"9.5000000000000000001","rank":1,"tied":false}', 'Database does not round close results to a false tie');
select is(pg_temp.award_candidate(1)->>'rank','2','A later exact revision changes order on the fresh desk');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(1)||jsonb_build_object('basisDigest',pg_temp.award_fixture('old-digest'))),
 'conflict','An outdated preview digest cannot prepare an award');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(1),pg_temp.award_key(120)),'prepared',
 'A committee can choose another candidate with its rationale and no fictional tie text');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(1),pg_temp.award_key(120)),'prepared','Exact preparation replays its durable receipt');
insert into award_fixtures values('initial',pg_temp.award_active()::text);
select is(pg_temp.award_me(1)->'award','null'::jsonb,'Prepared selection is not a participant award outcome');
select is(pg_temp.award_me(1)#>>'{supervisorRequest,editable}','true','Selected owner can enter supervisor evidence');
select is(pg_temp.award_me(2)->'supervisorRequest','null'::jsonb,'Another category candidate receives no supervisor request');
select is(pg_temp.award_me(2)->'award','null'::jsonb,'Other candidates see no winner data');
select is(pg_temp.award_supervisor(2,pg_temp.award_active(),'Foreign'),'denied','Foreign applicant cannot provide a winner’s supervisor receipt');
select is(pg_temp.award_supervisor(1,pg_temp.award_active(),'Initial'),'saved','Selected applicant saves their first evidence receipt');
insert into award_fixtures values('stale-supervisor',pg_temp.award_staff_entry(9830)#>>'{award,supervisor,id}');
select is(pg_temp.award_supervisor(1,pg_temp.award_active(),'Replacement'),'saved','Applicant may replace their receipt before approval');
select is(pg_temp.award_staff_entry(9831)#>'{award,supervisor}','null'::jsonb,'Committee can see readiness without supervisor identity');
select is(pg_temp.award_write(9830,'confirm_award',pg_temp.award_confirm(1,pg_temp.award_fixture('stale-supervisor')::uuid)),
 'conflict','Older supervisor receipt is never silently replaced at confirmation');
select is(pg_temp.award_write(9831,'confirm_award',pg_temp.award_confirm(1,(pg_temp.award_staff_entry(9830)#>>'{award,supervisor,id}')::uuid)),
 'denied','Committee preparation grants neither validation nor confirmation');
select is(pg_temp.award_write(9830,'publish_award',pg_temp.award_target()),'confirmation_required','Publication requires distinct confirmation');
select is(pg_temp.award_write(9830,'confirm_award',pg_temp.award_confirm(1,(pg_temp.award_staff_entry(9830)#>>'{award,supervisor,id}')::uuid)),
 'confirmed','Authorized confirmation binds latest exact reviewed receipt');
select is(pg_temp.award_me(1)#>>'{supervisorRequest,editable}','false','Owner can refresh their saved details read-only after approval');
select is(pg_temp.award_me(1)->'award','null'::jsonb,'Confirmation still does not publish');
select is(pg_temp.award_write(9830,'withdraw_award',pg_temp.award_target()||'{"reason":"Synthetic withdrawal"}'),'locked','Fresh confirmed seal cannot be withdrawn');
select is(pg_temp.award_write(9832,'judge',pg_temp.award_card(1,9832,2,4,1)),'locked','A current confirmation locks further scoring');
select is(pg_temp.award_write(9832,'conflict',jsonb_build_object('assignmentId',pg_temp.award_assignment(2,9832),
 'expectedVersion',2,'reason','Synthetic discovered conflict')),'updated','Recusal remains possible after confirmation');
select is(pg_temp.award_staff_entry(9830)#>>'{award,basisCurrent}','false','Staff identifies a stale confirmed decision');
select is(pg_temp.award_write(9830,'publish_award',pg_temp.award_target()),'reviews_incomplete','Late conflict blocks publication of a formerly confirmed result');
select is(pg_temp.award_write(9831,'withdraw_award',pg_temp.award_target()||'{"reason":"Synthetic withdrawal"}'),'locked','Committee cannot withdraw a prior confirmation');
select is(pg_temp.award_write(9830,'withdraw_award',pg_temp.award_target()||'{"reason":"Repair the stale sealed decision."}'),'withdrawn',
 'Authorized staff can withdraw stale unpublished confirmation');
select is(pg_temp.award_me(1)->'supervisorRequest','null'::jsonb,'Withdrawal closes the old owner request entirely');
select is(pg_temp.award_write(9831,'reassign',pg_temp.award_base(2)||jsonb_build_object('assignmentId',pg_temp.award_assignment(2,9832),
 'judgeId',pg_temp.registration_actor(9834))),'assigned','Withdrawing a stale seal releases the category assignment lock');
select is(pg_temp.award_write(9834,'judge',pg_temp.award_card(2,9834,1,4,1.5)),'updated','Replacement completed score can restore category readiness');
select is(pg_temp.award_read()->>'state','ready','Repair restores whole-category reconciliation');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(1)),'prepared','A new selection captures the repaired category basis');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(3)),'prepared','Current manual selection does not invent a per-category winner limit');
select is(pg_temp.award_me(1)#>'{supervisorRequest,details}','null'::jsonb,'A newly prepared award cannot inherit an older validated receipt');
select is(pg_temp.award_supervisor(1,pg_temp.award_active(),'Current'),'saved','Winning applicant supplies evidence for the active selection');
select is(pg_temp.award_write(9836,'confirm_award',pg_temp.award_confirm(1,(pg_temp.award_staff_entry(9830)#>>'{award,supervisor,id}')::uuid)),
 'confirmed','Super Admin can confirm current evidence');
select is(pg_temp.award_write(9830,'publish_award',pg_temp.award_target(),pg_temp.award_key(121)),'published','Authorized explicit publication releases the label');
select is(pg_temp.award_write(9830,'publish_award',pg_temp.award_target(),pg_temp.award_key(121)),'published','Exact publication replay posts once');
select is(pg_temp.award_me(1)#>>'{award,label}','Research achievement','Only published label is visible to the winner');
select ok(pg_temp.award_me(1)#>>'{award,publishedAt}' ~ 'T[0-9:]{8}[.][0-9]{3}Z$','Owner receives canonical publication time');
select ok(pg_temp.award_me(1)::text !~ 'Private rationale|verification canary|Synthetic judge note|basisDigest','Owner read omits internal scores and reasoning');
select is(pg_temp.award_me(3)->'award','null'::jsonb,'Another prepared selection is kept unpublished');
select is(pg_temp.award_write(9830,'withdraw_award',pg_temp.award_target()||'{"reason":"Synthetic withdrawal"}'),'locked','Published award cannot withdraw through this workflow');

select pg_temp.award_write(9832,'judge',pg_temp.award_card(4,9832,1,4,1));
select pg_temp.award_write(9833,'judge',pg_temp.award_card(4,9833,1,4,1));
select pg_temp.award_write(9832,'judge',pg_temp.award_card(5,9832,1,4,1));
select pg_temp.award_write(9833,'judge',pg_temp.award_card(5,9833,1,4,1));
insert into msrc_research_event.settings_versions
 select 'msrc-2027',2,jsonb_set(value,'{rubric,0,max}','6'::jsonb) from award_configuration;
update msrc_research_event.assignments set settings_version=2 where id=pg_temp.award_assignment(5,9832);
select is(pg_temp.award_read('other')->>'state','incomparable','Different captured rubrics prevent comparing otherwise completed cards');
select is(pg_temp.award_candidate(5,'other')->>'rank',null,'No rank is shown for incomparable records');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(5,'','other')),'reviews_incomplete','Mismatched rubric cannot seal an award');

-- Legacy, unpublished confirmed snapshot and its old supervisor validation.
insert into msrc_research_event.awards(id,submission_id,submission_version,category_id,label,reason,tie_resolution,judging_basis,configuration,actor_id)
 select pg_temp.award_key(61),pg_temp.award_key(4),1,'legacy','Legacy prize','Synthetic history','',msrc_research_event.basis('msrc-2027','legacy'),
 value,pg_temp.registration_actor(9830) from award_configuration;
insert into msrc_research_event.supervisors(id,award_id,actor_id,name,affiliation,email,confirmed)
 values(pg_temp.award_key(71),pg_temp.award_key(61),pg_temp.registration_actor(9824),'Legacy','Synthetic Faculty','legacy@example.invalid',true);
insert into msrc_research_event.confirmations values(pg_temp.award_key(61),pg_temp.award_key(71),pg_temp.registration_actor(9830),'Synthetic history',clock_timestamp());
select is(pg_temp.award_write(9830,'publish_award',pg_temp.award_target(4)),'reconciliation_required','Unsealed old confirmation cannot newly publish');
select is(pg_temp.award_write(9830,'withdraw_award',pg_temp.award_target(4)||'{"reason":"Reconcile historical winner."}'),'withdrawn',
 'Authorized legacy repair records a withdrawal without deleting history');
select is(pg_temp.award_write(9832,'judge',pg_temp.award_card(4,9832,2,4.5,1)),'updated','Withdrawing an unsealed legacy confirmation removes the score lock');
select is(pg_temp.award_write(9831,'prepare_award',pg_temp.award_prepare(4,'','legacy')),'prepared','Legacy category can prepare anew from a current reconciliation');
select is(pg_temp.award_write(9831,'withdraw_award',pg_temp.award_target(4)||jsonb_build_object('reason',repeat(' ',3000)||'X')),
 'invalid','The database enforces the raw withdrawal note length');
insert into msrc_research_event.awards(id,submission_id,submission_version,category_id,label,reason,tie_resolution,judging_basis,configuration,actor_id)
 select pg_temp.award_key(62),pg_temp.award_key(5),1,'other','Historical award','Synthetic history','',msrc_research_event.basis('msrc-2027','other'),
 value,pg_temp.registration_actor(9830) from award_configuration;
insert into msrc_research_event.supervisors(id,award_id,actor_id,name,affiliation,email,confirmed)
 values(pg_temp.award_key(72),pg_temp.award_key(62),pg_temp.registration_actor(9825),'Legacy','Synthetic Faculty','published@example.invalid',true);
insert into msrc_research_event.confirmations values(pg_temp.award_key(62),pg_temp.award_key(72),pg_temp.registration_actor(9830),'Synthetic history',clock_timestamp());
insert into msrc_research_event.award_publications values(pg_temp.award_key(62),pg_temp.registration_actor(9830),clock_timestamp());
select is(pg_temp.award_me(5)#>>'{award,label}','Historical award','A published legacy outcome remains visible without a new seal');
select is(pg_temp.award_write(9830,'withdraw_award',pg_temp.award_target(5)||'{"reason":"Synthetic withdrawal"}'),
 'locked','Published legacy history cannot be recovered as if it were a private draft');
select ok(msrc_research_event.award_category_locked('msrc-2027','other'),'A published legacy confirmation still locks its category');
select ok(msrc_abstracts.retention_preview('msrc-2027',now())#>'{counts,event}' @> '{"awardReconciliations":4}',
 'Private retention totals include each immutable sealed preparation');
select throws_ok($$update msrc_research_event.award_reconciliations set basis_digest=repeat('a',64)$$,'55000',null,
 'A prepared score reconciliation is immutable');
select is((select count(*) from msrc_research_event.award_publications where award_id=pg_temp.award_active()),1::bigint,'New award approval workflow posts exactly once');
select is((select count(*) from msrc_outbox.messages),0::bigint,'Award preparation and local portal publication send no messages');
select * from finish();
rollback;
