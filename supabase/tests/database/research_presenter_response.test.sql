-- REV-06/07 and PRV-05/06. Disposable synthetic cases roll back together.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql

update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
update msrc_staff.policy set enabled=true,email_daily_limit=1000;
insert into msrc_authorization.edition_config(edition_key) values('msrc-2027'),('synthetic-rsvp-other');
select pg_temp.registration_fixture(n,'msrc-2027') from generate_series(9630,9634) n;
select pg_temp.registration_staff_fixture(9640,'msrc-2027','scientificAdministrator');
select pg_temp.registration_staff_fixture(9641,'msrc-2027','judgingCommittee');
select pg_temp.registration_staff_fixture(9642,'msrc-2027','facultyJudge');
select pg_temp.registration_staff_fixture(9643,'synthetic-rsvp-other','scientificAdministrator');
insert into msrc_abstracts.settings(edition_key,version,configuration) values('msrc-2027',1,pg_temp.abstract_settings());
insert into msrc_abstracts.settings_versions values('msrc-2027',1,pg_temp.abstract_settings());
insert into msrc_research_event.settings(edition_key,version,configuration) values('msrc-2027',1,msrc_research_event.defaults());
insert into msrc_research_event.settings_versions values('msrc-2027',1,msrc_research_event.defaults());

create function pg_temp.rsvp_key(n integer) returns uuid language sql immutable as $$
 select ('e7d40000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.rsvp_owner(n integer) returns jsonb language sql as $$
 select public.msrc_research_event_me('msrc-2027',pg_temp.registration_claims(n));
$$;
create function pg_temp.rsvp_write(n integer,a text,p jsonb) returns jsonb language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_event_write('msrc-2027',a,p,gen_random_uuid());
end$$;
create function pg_temp.rsvp_open(staff integer,submission integer,allocation uuid,deadline timestamptz,operation uuid,version integer default 1)
 returns jsonb language plpgsql as $$begin
 perform pg_temp.abstract_claims(staff);
 return public.msrc_staff_research_event_presenter_window('msrc-2027',pg_temp.rsvp_key(submission),version,allocation,deadline,operation);
end$$;
create function pg_temp.rsvp_respond(owner integer,allocation uuid,answer text,operation uuid) returns jsonb language sql as $$
 select public.msrc_research_event_presenter_response('msrc-2027',pg_temp.registration_claims(owner),allocation,answer,operation);
$$;
create function pg_temp.rsvp_staff_view(n integer,a text) returns jsonb language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_event_read('msrc-2027',a);
end$$;
create function pg_temp.rsvp_case(n integer) returns jsonb language sql stable as $$
 select jsonb_build_object('submissionId',pg_temp.rsvp_key(n),'expectedVersion',1);
$$;

insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.rsvp_key(n),'msrc-2027',pg_temp.registration_actor(9629+n),1,
 pg_temp.abstract_document()||jsonb_build_object('title','Synthetic presenter case '||n),'accepted','SYNTHETIC-RSVP-'||n,12,clock_timestamp()
 from generate_series(1,4) n;
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,1 from msrc_abstracts.submissions where edition_key='msrc-2027';
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,actor_id,review_basis)
 select pg_temp.rsvp_key(20+n),pg_temp.rsvp_key(n),1,'accept','Confidential committee approval','Synthetic applicant instructions',pg_temp.registration_actor(9640),'{}'::jsonb
 from generate_series(1,4) n;
insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id)
 values(pg_temp.rsvp_key(31),'msrc-2027',array[pg_temp.rsvp_key(21),pg_temp.rsvp_key(22),pg_temp.rsvp_key(23)],pg_temp.registration_actor(9640));
insert into msrc_abstracts.publications(decision_id,batch_id)
 select pg_temp.rsvp_key(n),pg_temp.rsvp_key(31) from generate_series(21,23) n;

select ok(not has_function_privilege('anon','public.msrc_research_event_presenter_response(text,jsonb,uuid,text,uuid)','EXECUTE')
 and not has_function_privilege('authenticated','public.msrc_research_event_presenter_response(text,jsonb,uuid,text,uuid)','EXECUTE')
 and has_function_privilege('service_role','public.msrc_research_event_presenter_response(text,jsonb,uuid,text,uuid)','EXECUTE'),
 'Participant response accepts only server-bound claims');
select ok(has_function_privilege('authenticated','public.msrc_staff_research_event_presenter_window(text,uuid,integer,uuid,timestamptz,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.msrc_staff_research_event_presenter_window(text,uuid,integer,uuid,timestamptz,uuid)','EXECUTE')
 and not has_function_privilege('service_role','public.msrc_staff_research_event_presenter_window(text,uuid,integer,uuid,timestamptz,uuid)','EXECUTE'),
 'The deadline endpoint honours the authenticated staff boundary');
select ok((select bool_and(relrowsecurity and relforcerowsecurity) from pg_class
 where oid in('msrc_research_event.presenter_response_windows'::regclass,'msrc_research_event.presenter_responses'::regclass)),
 'Both new research tables force row-level security');
select is(pg_temp.rsvp_open(9640,1,pg_temp.rsvp_key(900),now()+interval '1 day',pg_temp.rsvp_key(100))->>'state','closed','Ordinary event settings do not open RSVP');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_key(900),'confirm',pg_temp.rsvp_key(100))->>'state','closed','Participant mutation respects the event hold');
update msrc_research_event.settings set enabled=true,evidence_ready=true where edition_key='msrc-2027';
select is(pg_temp.rsvp_owner(9633)->'entries','[]'::jsonb,'An unreleased scientific decision cannot be a presenter invitation');
select is(pg_temp.rsvp_owner(9630)#>'{entries,0,presenterResponse}','null'::jsonb,'Accepted work without an allocation has no presentation response');

create temporary table rsvp_results(key text primary key,value jsonb);
create temporary table rsvp_allocations(key text primary key,id uuid not null);
create function pg_temp.rsvp_allocation(k text) returns uuid language sql stable as $$select id from rsvp_allocations where key=k$$;
select is(pg_temp.rsvp_write(9640,'allocate',pg_temp.rsvp_case(1)||'{"format":"oral"}'::jsonb)->>'state','prepared','Staff can prepare the oral allocation');
insert into rsvp_allocations values('first',(select id from msrc_research_event.allocations where submission_id=pg_temp.rsvp_key(1)));
select is(pg_temp.rsvp_owner(9630)#>'{entries,0,presenterResponse}','null'::jsonb,'The owner sees no invitation from a draft allocation');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('first'),'confirm',pg_temp.rsvp_key(101))->>'state','denied','Draft allocation cannot accept a response');
select is(pg_temp.rsvp_open(9640,1,pg_temp.rsvp_allocation('first'),now()+interval '1 day',pg_temp.rsvp_key(102))->>'state','conflict','Staff opens RSVP only for a published allocation');
select is(pg_temp.rsvp_write(9640,'publish_allocation',pg_temp.rsvp_case(1)||jsonb_build_object('allocationId',pg_temp.rsvp_allocation('first')))->>'state','published','Explicit publication releases the format');
select is(pg_temp.rsvp_owner(9630)#>>'{entries,0,presentationFormat}','oral','The oral allocation is owner-visible');
select is(pg_temp.rsvp_owner(9630)#>>'{entries,0,presenterResponse,state}','not_open','A published allocation does not imply a response deadline');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('first'),'confirm',pg_temp.rsvp_key(103))->>'state','locked','Owner cannot respond before staff opens a deadline');
select is(pg_temp.rsvp_open(9641,1,pg_temp.rsvp_allocation('first'),now()+interval '1 day',pg_temp.rsvp_key(104))->>'state','denied','Judging committee access alone cannot configure invitations');
select is(pg_temp.rsvp_open(9642,1,pg_temp.rsvp_allocation('first'),now()+interval '1 day',pg_temp.rsvp_key(104))->>'state','denied','Faculty judge cannot configure invitations');
select is(pg_temp.rsvp_open(9643,1,pg_temp.rsvp_allocation('first'),now()+interval '1 day',pg_temp.rsvp_key(104))->>'state','denied','Another edition’s administrator cannot configure invitations');
select is(pg_temp.rsvp_open(9640,1,pg_temp.rsvp_allocation('first'),now()+interval '1 day',pg_temp.rsvp_key(104),2)->>'state','conflict','A current-version compare prevents a stale window');
select is(pg_temp.rsvp_open(9640,1,pg_temp.rsvp_allocation('first'),'infinity',pg_temp.rsvp_key(104))->>'state','invalid','An infinite deadline is invalid');
select is(pg_temp.rsvp_open(9640,1,pg_temp.rsvp_allocation('first'),clock_timestamp(),pg_temp.rsvp_key(104))->>'state','invalid','Opening a zero-length response period fails');
insert into rsvp_results values('open',pg_temp.rsvp_open(9640,1,pg_temp.rsvp_allocation('first'),now()+interval '1 day',pg_temp.rsvp_key(105)));
select ok((select value @> '{"state":"updated","presenterResponse":{"state":"pending","respondedAt":null}}' from rsvp_results where key='open'),
 'Authorized staff open a specific future deadline without changing allocation');
select is(pg_temp.rsvp_open(9640,1,pg_temp.rsvp_allocation('first'),now()+interval '1 day',pg_temp.rsvp_key(105)),
 (select value from rsvp_results where key='open'),'Staff exact retry returns the original result');
select is(pg_temp.rsvp_open(9640,1,pg_temp.rsvp_allocation('first'),now()+interval '2 days',pg_temp.rsvp_key(105))->>'state','conflict','One operation cannot open a different deadline');
select is(pg_temp.rsvp_open(9640,1,pg_temp.rsvp_allocation('first'),now()+interval '2 days',pg_temp.rsvp_key(106))->>'state','locked','The recorded deadline is immutable for this allocation');
select is(pg_temp.rsvp_owner(9630)#>>'{entries,0,presenterResponse,state}','pending','The owner sees the explicit pending invitation');
select is(pg_temp.rsvp_respond(9634,pg_temp.rsvp_allocation('first'),'confirm',pg_temp.rsvp_key(107))->>'state','denied','Another participant cannot respond using the allocation ID');
select is(pg_temp.rsvp_owner(9634)->'entries','[]'::jsonb,'Another participant cannot enumerate RSVP data');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('first'),'yes',pg_temp.rsvp_key(107))->>'state','invalid','Only the supported explicit responses are accepted');

select is(pg_temp.rsvp_write(9640,'allocate',pg_temp.rsvp_case(1)||'{"format":"poster"}'::jsonb)->>'state','prepared','Staff stage an independent format correction');
insert into rsvp_allocations values('replacement',(select id from msrc_research_event.allocations where submission_id=pg_temp.rsvp_key(1) and format='poster'));
select is(pg_temp.rsvp_owner(9630)#>>'{entries,0,presenterResponse,allocationId}',pg_temp.rsvp_allocation('first')::text,'The unpublished correction does not replace the current invitation');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('replacement'),'decline',pg_temp.rsvp_key(108))->>'state','denied','The unpublished correction cannot receive an RSVP');
insert into rsvp_results values('confirmed',pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('first'),'confirm',pg_temp.rsvp_key(109)));
select ok((select value @> '{"state":"saved","presenterResponse":{"state":"confirmed"}}' and jsonb_typeof(value#>'{presenterResponse,respondedAt}')='string'
 from rsvp_results where key='confirmed'),'Verified owner can confirm without a registration order or attendance gate');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('first'),'confirm',pg_temp.rsvp_key(109)),(select value from rsvp_results where key='confirmed'),
 'Exact response retry returns one durable receipt');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('first'),'decline',pg_temp.rsvp_key(109))->>'state','conflict','A modified response cannot reuse an operation ID');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('first'),'decline',pg_temp.rsvp_key(110))->>'state','locked','A different operation cannot overwrite the recorded answer');
select ok((pg_temp.rsvp_staff_view(9641,'list')->'entries') @> jsonb_build_array(jsonb_build_object('id',pg_temp.rsvp_key(1),
 'presenterResponse',jsonb_build_object('allocationId',pg_temp.rsvp_allocation('first'),'state','confirmed'))),
 'The authorized committee list shows published response coverage while the correction is still a draft');
select is(pg_temp.rsvp_staff_view(9642,'list')->>'state','denied','Judge lacks access to presenter response coverage');
select is(pg_temp.rsvp_write(9640,'publish_allocation',pg_temp.rsvp_case(1)||jsonb_build_object('allocationId',pg_temp.rsvp_allocation('replacement')))->>'state','published','A replacement format requires explicit publication');
select is(pg_temp.rsvp_owner(9630)#>>'{entries,0,presenterResponse,allocationId}',pg_temp.rsvp_allocation('replacement')::text,'Owner sees the new active allocation');
select is(pg_temp.rsvp_owner(9630)#>>'{entries,0,presenterResponse,state}','not_open','A prior confirmation does not attach to a replacement allocation');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('first'),'confirm',pg_temp.rsvp_key(111))->>'state','conflict','A stale tab cannot respond to a superseded published allocation');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('first'),'confirm',pg_temp.rsvp_key(109)),(select value from rsvp_results where key='confirmed'),
 'An already saved receipt can still replay idempotently after replacement');
select is(pg_temp.rsvp_open(9640,1,pg_temp.rsvp_allocation('first'),now()+interval '1 day',pg_temp.rsvp_key(112))->>'state','conflict','Staff cannot reopen a superseded invitation');
select is(pg_temp.rsvp_open(9640,1,pg_temp.rsvp_allocation('replacement'),now()+interval '1 day',pg_temp.rsvp_key(113))->>'state','updated','A replacement can receive its own explicit deadline');
select is(pg_temp.rsvp_respond(9630,pg_temp.rsvp_allocation('replacement'),'decline',pg_temp.rsvp_key(114))#>>'{presenterResponse,state}',
 'declined','Owner can explicitly decline the replacement');
select is(pg_temp.rsvp_owner(9630)#>>'{entries,0,presenterResponse,state}','declined','Published decline remains visible after refresh');
select is((select status from msrc_abstracts.submissions where id=pg_temp.rsvp_key(1)),'accepted','A decline does not undo scientific acceptance');
select is((select count(*) from msrc_research_event.presenter_responses where actor_id=pg_temp.registration_actor(9630)),2::bigint,'Both independent allocation receipts stay recorded');

select pg_temp.rsvp_write(9640,'allocate',pg_temp.rsvp_case(2)||'{"format":"poster"}'::jsonb);
insert into rsvp_allocations values('expired',(select id from msrc_research_event.allocations where submission_id=pg_temp.rsvp_key(2)));
select pg_temp.rsvp_write(9640,'publish_allocation',pg_temp.rsvp_case(2)||jsonb_build_object('allocationId',pg_temp.rsvp_allocation('expired')));
insert into msrc_research_event.presenter_response_windows(allocation_id,deadline,actor_id,opened_at)
 values(pg_temp.rsvp_allocation('expired'),clock_timestamp()-interval '1 second',pg_temp.registration_actor(9640),clock_timestamp()-interval '1 day');
select is(pg_temp.rsvp_owner(9631)#>>'{entries,0,presenterResponse,state}','expired','Owner sees DB-clock expiry without a background job');
select is(pg_temp.rsvp_owner(9631)#>'{entries,0,presenterResponse,respondedAt}','null'::jsonb,'Expiry does not fabricate an applicant action');
select is(pg_temp.rsvp_respond(9631,pg_temp.rsvp_allocation('expired'),'confirm',pg_temp.rsvp_key(115))->>'state','expired','A late click cannot revive an expired invitation');
select ok(not exists(select 1 from msrc_research_event.presenter_responses where allocation_id=pg_temp.rsvp_allocation('expired')),
 'Expiry leaves the immutable response table empty');
select ok(msrc_abstracts.retention_preview('msrc-2027',now())#>'{counts,event}' @> '{"presenterResponseWindows":3,"presenterResponses":2}',
 'The private aggregate retention inventory counts invitation and response dependencies');
select is((select count(*) from msrc_research_event.audit where event='staff.open_presenter_rsvp'),2::bigint,'Deadline retries create no duplicate audit records');
select is((select count(*) from msrc_research_event.audit where event='participant.presenter_rsvp'),2::bigint,'Only the two committed attendee responses are audited');
select throws_ok($$update msrc_research_event.presenter_responses set response='declined'$$,'55000',null,'Committed responses are immutable');
select throws_ok($$update msrc_research_event.presenter_response_windows set deadline=deadline+interval '1 day'$$,'55000',null,'Opened deadlines retain their audit history');
select is((select count(*) from msrc_outbox.messages),0::bigint,'Opening and responding to presenter invitations adds no delivery jobs');

select * from finish();
rollback;
