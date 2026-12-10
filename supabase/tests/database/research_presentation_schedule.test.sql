-- REV-05/06/07 and ORG-099. Synthetic program slots exercise release and capacity.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql

update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
update msrc_staff.policy set enabled=true,email_daily_limit=1000;
insert into msrc_authorization.edition_config(edition_key) values('msrc-2027'),('synthetic-schedule-other');
select pg_temp.registration_fixture(n,'msrc-2027') from generate_series(9751,9755) n;
select pg_temp.registration_staff_fixture(9760,'msrc-2027','scientificAdministrator');
select pg_temp.registration_staff_fixture(9761,'msrc-2027','judgingCommittee');
select pg_temp.registration_staff_fixture(9762,'msrc-2027','facultyJudge');
select pg_temp.registration_staff_fixture(9763,'synthetic-schedule-other','scientificAdministrator');
select pg_temp.registration_staff_fixture(9764,'msrc-2027','facultyJudge');
insert into msrc_authorization.role_grants(actor_id,edition_key,role_name,scope_kind,scope_target,grant_reason)
 values(pg_temp.registration_actor(9764),'msrc-2027','judgingCommittee','resource','research-category:synthetic-room','Synthetic category scope');
-- The fixture's previously verified session must attest to the final grant set.
with rebound as (
 update msrc_staff_email.challenges c
 set binding=msrc_staff_email.basis(c.actor_id,c.session_id)->>'binding'
 where c.actor_id=pg_temp.registration_actor(9764)
 returning c.id,c.binding
)
update msrc_staff_email.receipts r set binding=c.binding from rebound c where r.challenge_id=c.id;
insert into msrc_abstracts.settings(edition_key,version,configuration) values('msrc-2027',1,pg_temp.abstract_settings());
insert into msrc_abstracts.settings_versions values('msrc-2027',1,pg_temp.abstract_settings());
insert into msrc_research_event.settings(edition_key,version,configuration) values
 ('msrc-2027',1,msrc_research_event.defaults()),('synthetic-schedule-other',1,msrc_research_event.defaults());
insert into msrc_research_event.settings_versions values
 ('msrc-2027',1,msrc_research_event.defaults()),('synthetic-schedule-other',1,msrc_research_event.defaults());

create function pg_temp.schedule_key(n integer) returns uuid language sql immutable as $$
 select ('e7d50000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.slot_write(a text,p jsonb,operation uuid default gen_random_uuid(),staff integer default 9760,edition text default 'msrc-2027')
 returns text language plpgsql as $$begin
 perform pg_temp.abstract_claims(staff);
 return public.msrc_staff_research_event_schedule_write(edition,a,p,operation)->>'state';
end$$;
create function pg_temp.format_write(a text,p jsonb,operation uuid default gen_random_uuid())
 returns text language plpgsql as $$begin
 perform pg_temp.abstract_claims(9760);
 return public.msrc_staff_research_event_write('msrc-2027',a,p,operation)->>'state';
end$$;
create function pg_temp.schedule_list(staff integer default 9760,edition text default 'msrc-2027') returns jsonb language plpgsql as $$begin
 perform pg_temp.abstract_claims(staff);
 return public.msrc_staff_research_event_read(edition,'list');
end$$;
create function pg_temp.schedule_owner(n integer) returns jsonb language sql as $$
 select public.msrc_research_event_me('msrc-2027',pg_temp.registration_claims(9750+n));
$$;
create function pg_temp.schedule_case(n integer) returns jsonb language sql immutable as $$
 select jsonb_build_object('submissionId',pg_temp.schedule_key(n),'expectedVersion',1);
$$;
create function pg_temp.schedule_allocation(n integer,kind text) returns uuid language sql stable as $$
 select id from msrc_research_event.allocations where submission_id=pg_temp.schedule_key(n) and format=kind order by created_at desc,id desc limit 1;
$$;
create function pg_temp.schedule_session(label text,edition text default 'msrc-2027') returns uuid language sql stable as $$
 select (s->>'id')::uuid from jsonb_array_elements(msrc_research_event.presentation_session_list(edition)) s where s->>'titleEn'=label;
$$;
create function pg_temp.schedule_session_row(label text) returns jsonb language sql stable as $$
 select s from jsonb_array_elements(msrc_research_event.presentation_session_list('msrc-2027')) s where s->>'titleEn'=label;
$$;
create function pg_temp.schedule_draft(n integer) returns uuid language sql stable as $$
 select (msrc_research_event.schedule_candidate(pg_temp.schedule_key(n),1)).id;
$$;
create function pg_temp.schedule_room(title text,kind text default 'oral',room text default 'Lab 1',arabic_room text default 'مختبر أول',
 begins text default '2027-04-07T06:00:00Z',ends text default '2027-04-07T07:00:00Z',seats integer default 1)
 returns jsonb language sql immutable as $$
 select jsonb_build_object('format',kind,'titleEn',title,'titleAr','جلسة تجريبية','roomEn',room,'roomAr',arabic_room,'startsAt',begins,'endsAt',ends,'capacity',seats);
$$;
create function pg_temp.schedule_prepare(n integer,kind text,session text,session_version integer default 1) returns text language sql as $$
 select pg_temp.slot_write('prepare_presentation_slot',pg_temp.schedule_case(n)||
  jsonb_build_object('allocationId',pg_temp.schedule_allocation(n,kind),'sessionId',pg_temp.schedule_session(session),'sessionVersion',session_version));
$$;
create function pg_temp.schedule_release(n integer,kind text,draft uuid,operation uuid default gen_random_uuid()) returns text language sql as $$
 select pg_temp.slot_write('publish_presentation_slot',pg_temp.schedule_case(n)||
  jsonb_build_object('allocationId',pg_temp.schedule_allocation(n,kind),'scheduleId',draft),operation);
$$;

insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.schedule_key(n),'msrc-2027',pg_temp.registration_actor(9750+n),1,
 pg_temp.abstract_document()||jsonb_build_object('title','Synthetic schedule item '||n),'accepted','SYNTHETIC-SLOT-'||n,12,clock_timestamp()
 from generate_series(1,4) n;
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,1 from msrc_abstracts.submissions where edition_key='msrc-2027';
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,actor_id,review_basis)
 select pg_temp.schedule_key(20+n),pg_temp.schedule_key(n),1,'accept','Confidential committee approval','Synthetic instructions',pg_temp.registration_actor(9760),'{}'::jsonb
 from generate_series(1,4) n;
insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id)
 values(pg_temp.schedule_key(31),'msrc-2027',array[pg_temp.schedule_key(21),pg_temp.schedule_key(22),pg_temp.schedule_key(23)],pg_temp.registration_actor(9760));
insert into msrc_abstracts.publications(decision_id,batch_id)
 select pg_temp.schedule_key(n),pg_temp.schedule_key(31) from generate_series(21,23) n;

select ok(has_function_privilege('authenticated','public.msrc_staff_research_event_schedule_write(text,text,jsonb,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.msrc_staff_research_event_schedule_write(text,text,jsonb,uuid)','EXECUTE')
 and not has_function_privilege('service_role','public.msrc_staff_research_event_schedule_write(text,text,jsonb,uuid)','EXECUTE'),
 'The schedule mutation endpoint requires an authenticated staff session');
select ok((select bool_and(relrowsecurity and relforcerowsecurity) and count(*)=4 from pg_class
 where oid in('msrc_research_event.presentation_sessions'::regclass,'msrc_research_event.presentation_session_versions'::regclass,
 'msrc_research_event.presentation_placements'::regclass,'msrc_research_event.presentation_slot_publications'::regclass)),
 'All four schedule tables force RLS');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Early')),'closed','Existing event release gates cover new schedule writes');
update msrc_research_event.settings set enabled=true,evidence_ready=true;
select is(pg_temp.schedule_list()->'presentationSessions','[]'::jsonb,'The schedule initializes without invented sessions or counts');
select ok(pg_temp.schedule_list()->'entries' @> jsonb_build_array(jsonb_build_object('id',pg_temp.schedule_key(1),
 'presentationSchedule','{"draft":null,"published":null}'::jsonb)),'An unscheduled staff row has explicit empty schedule');

select is(pg_temp.format_write('allocate',pg_temp.schedule_case(1)||'{"format":"oral"}'::jsonb),'prepared','Legacy oral allocation can be prepared');
select is(pg_temp.format_write('publish_allocation',pg_temp.schedule_case(1)||jsonb_build_object('allocationId',pg_temp.schedule_allocation(1,'oral')),pg_temp.schedule_key(100)),
 'published','Without sessions old direct publication works');
select is(pg_temp.schedule_owner(1)#>>'{entries,0,presentationFormat}','oral','The owner can still see the format-only legacy publication');
select is(pg_temp.schedule_owner(1)#>'{entries,0,presentationSchedule}','null'::jsonb,'Format-only publication leaves schedule empty');
select pg_temp.abstract_claims(9760);
select is(public.msrc_staff_research_event_presenter_window('msrc-2027',pg_temp.schedule_key(1),1,pg_temp.schedule_allocation(1,'oral'),
 clock_timestamp()+interval '1 day',pg_temp.schedule_key(101))->>'state','updated','Legacy presenter can be invited');
select is(public.msrc_research_event_presenter_response('msrc-2027',pg_temp.registration_claims(9751),pg_temp.schedule_allocation(1,'oral'),
 'decline',pg_temp.schedule_key(102))->>'state','saved','The owner’s existing response will stay attached to the allocation');

select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Forbidden'),gen_random_uuid(),9761),'denied','Judging committee cannot configure slots');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Forbidden'),gen_random_uuid(),9762),'denied','Faculty judge cannot configure slots');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Forbidden'),gen_random_uuid(),9763),'denied','Another edition admin cannot configure slots');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Too soon','oral','Lab 1','مختبر أول','2027-04-07T07:00:00Z')),'invalid','Equal starts/ends are invalid');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Local wall time','oral','Lab 1','مختبر أول','2027-04-07T06:00:00')),'invalid','The RPC requires an explicit UTC instant');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Zero')||'{"capacity":0}'::jsonb),'invalid','Zero is not a valid capacity');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Overflow')||'{"capacity":10001}'::jsonb),'invalid','Capacity honours its technical wire bound');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room(E'Line\nbreak')),'invalid','Direct writes reject C0 controls');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room(U&'Line\2028break')),'invalid','Direct writes reject Unicode line separators');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room(U&'Line\0085break')),'invalid','Direct writes reject C1 controls');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room(U&'\00a0\3000')),'invalid','Unicode-only blank labels fail before publication');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room(U&'\00a0Morning\3000'),'e7d50000-0000-4000-8000-000000000110'),
 'updated','Edition admin saves an oral session with fixed capacity');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room(U&'\00a0Morning\3000'),'e7d50000-0000-4000-8000-000000000110'),
 'updated','Exact session save replay is idempotent');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Altered'),'e7d50000-0000-4000-8000-000000000110'),
 'conflict','An idempotency key cannot save edited details');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('English conflict','poster',U&' LAB\20031 ','مختبر آخر')),
 'overlap','Concurrent use of the same English room folds case and Unicode spaces across formats');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Arabic conflict','poster','Lab 2','مختبر   أول')),
 'overlap','Same Arabic room also blocks overlapping use');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Adjacent','oral','Lab 1','مختبر أول',
 '2027-04-07T07:00:00Z','2027-04-07T08:00:00Z')),
 'updated','Adjacent sessions in the same room are allowed');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Posters','poster','Lab 2','مختبر ثان')),
 'updated','Concurrent sessions in different rooms are allowed');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Other morning'),gen_random_uuid(),9763,'synthetic-schedule-other'),
 'updated','Room overlaps and capacities are scoped to each edition');
select is(jsonb_array_length(pg_temp.schedule_list(9761)->'presentationSessions'),3,'An edition-wide judging committee can read the edition schedule inventory');
select is(pg_temp.schedule_list(9762)->>'state','denied','A faculty judge cannot enumerate the edition schedule inventory');
insert into msrc_research_event.categories values(pg_temp.schedule_key(1),1,'synthetic-room');
select is(pg_temp.schedule_list(9764)->'presentationSessions','[]'::jsonb,'A category-scoped committee cannot enumerate edition-wide sessions');
select is(jsonb_array_length(pg_temp.schedule_list(9764)->'entries'),1,'Category scope still limits the accepted-work list to its own entry');
select is(pg_temp.schedule_session_row('Morning')->>'startsAt','2027-04-07T06:00:00.000Z','Staff receives the stored UTC instant');
select is(pg_temp.schedule_session_row('Morning')->>'publishedCount','0','A legacy format-only publication uses no configured session yet');
select is(pg_temp.format_write('publish_allocation',pg_temp.schedule_case(1)||jsonb_build_object('allocationId',pg_temp.schedule_allocation(1,'oral')),pg_temp.schedule_key(100)),
 'published','Exact replay of a prior legacy release still works after session setup');

select is(pg_temp.format_write('allocate',pg_temp.schedule_case(2)||'{"format":"oral"}'),'prepared','A newly prepared format remains supported');
select is(pg_temp.format_write('publish_allocation',pg_temp.schedule_case(2)||jsonb_build_object('allocationId',pg_temp.schedule_allocation(2,'oral'))),
 'schedule_required','New direct publication cannot bypass capacity once a session exists');
select is(pg_temp.schedule_prepare(2,'oral','Posters'),'conflict','Oral allocation cannot use a poster session');
select is(pg_temp.slot_write('prepare_presentation_slot',pg_temp.schedule_case(2)||
 jsonb_build_object('allocationId',pg_temp.schedule_allocation(2,'oral'),'sessionId',pg_temp.schedule_session('Other morning','synthetic-schedule-other'),'sessionVersion',1)),
 'conflict','Other-edition sessions cannot be used as hints');
select is(pg_temp.slot_write('prepare_presentation_slot',pg_temp.schedule_case(4)||
 jsonb_build_object('allocationId',pg_temp.schedule_key(900),'sessionId',pg_temp.schedule_session('Morning'),'sessionVersion',1)),
 'denied','A scientific decision still awaiting publication is excluded');
select is(pg_temp.format_write('allocate',pg_temp.schedule_case(1)||'{"format":"poster"}'),'prepared','A legacy live format can coexist with a private replacement format');
select ok(pg_temp.schedule_list()->'entries' @> jsonb_build_array(jsonb_build_object('id',pg_temp.schedule_key(1),
 'allocation',jsonb_build_object('id',pg_temp.schedule_allocation(1,'poster'),'format','poster','published',false),
 'publishedAllocation',jsonb_build_object('id',pg_temp.schedule_allocation(1,'oral'),'format','oral'))),
 'Staff can distinguish the older published format from its latest private replacement');
select is(pg_temp.schedule_prepare(1,'oral','Morning'),'prepared','An existing format-only allocation can be scheduled');
select is(pg_temp.schedule_owner(1)#>'{entries,0,presentationSchedule}','null'::jsonb,'Private draft does not leak to its owner');
select is(pg_temp.schedule_session_row('Morning')->>'publishedCount','0','A draft does not reserve a seat');
select is(pg_temp.schedule_release(1,'oral',pg_temp.schedule_draft(1),pg_temp.schedule_key(111)),'published','Backfill attaches a published schedule to the current allocation');
select is(pg_temp.schedule_release(1,'oral',pg_temp.schedule_draft(1),pg_temp.schedule_key(111)),'published','Exact publication retry returns the original result');
select is(pg_temp.schedule_release(1,'oral',pg_temp.schedule_draft(1)),'locked','A fresh operation cannot republish the same immutable placement');
select is(pg_temp.schedule_owner(1)#>>'{entries,0,presentationSchedule,roomAr}','مختبر أول','The owning participant can refresh and read the bilingual published details');
select is(pg_temp.schedule_owner(1)#>>'{entries,0,presenterResponse,state}','declined','The scheduling backfill preserves the response on the same allocation');
select is(pg_temp.schedule_owner(5)->'entries','[]'::jsonb,'Another participant cannot enumerate published schedules');
select is(pg_temp.schedule_session_row('Morning')->>'publishedCount','1','A decline does not automatically reopen program capacity');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Changed')||
 jsonb_build_object('sessionId',pg_temp.schedule_session('Morning'),'expectedVersion',1)),
 'locked','A session edit cannot rewrite a currently published appointment');

select is(pg_temp.schedule_prepare(2,'oral','Morning'),'prepared','Staff can privately draft a place in a full session');
select is(pg_temp.schedule_release(2,'oral',pg_temp.schedule_draft(2),pg_temp.schedule_key(112)),
 'full','Publication fails at the current seat limit');
select is(pg_temp.schedule_owner(2)#>'{entries,0,presentationFormat}','null'::jsonb,'Failed atomic release publishes neither format nor schedule');
select is(pg_temp.schedule_owner(2)#>'{entries,0,presentationSchedule}','null'::jsonb,'The full-session candidate stays private');
select is(pg_temp.schedule_prepare(1,'oral','Adjacent'),'prepared','Staff can privately prepare a same-allocation move');
select is(pg_temp.schedule_owner(1)#>>'{entries,0,presentationSchedule,titleEn}','Morning','The existing appointment stays visible while a move is private');
select is(pg_temp.schedule_release(1,'oral',pg_temp.schedule_draft(1)),'published','Publishing the move switches the appointment and frees the old seat');
select is(pg_temp.schedule_owner(1)#>>'{entries,0,presenterResponse,state}','declined','Same-allocation move keeps the recorded response');
select is(pg_temp.schedule_release(2,'oral',pg_temp.schedule_draft(2),pg_temp.schedule_key(112)),
 'published','A failed operation may succeed after staff explicitly frees a place');
select is(pg_temp.schedule_owner(2)#>>'{entries,0,presentationFormat}','oral','A current new format and appointment become visible together');
select is(pg_temp.schedule_owner(2)#>>'{entries,0,presentationSchedule,titleEn}','Morning','Participant receives the published appointment');
select is(pg_temp.schedule_owner(2)#>>'{entries,0,presenterResponse,state}','not_open','New allocations do not implicitly invite responses');
select is(pg_temp.schedule_prepare(2,'oral','Morning'),'prepared','Staff can prepare another revision of the same appointment');
select is(pg_temp.schedule_release(2,'oral',pg_temp.schedule_draft(2)),'published','Publishing in one’s current session counts that allocation once');
select is(pg_temp.schedule_session_row('Morning')->>'publishedCount','1','Historical revisions do not occupy additional places');

select is(pg_temp.format_write('allocate',pg_temp.schedule_case(1)||'{"format":"poster"}'),'prepared','Staff can prepare a replacement format');
select is(pg_temp.schedule_prepare(1,'poster','Posters'),'prepared','The current format draft can be assigned a private compatible session');
create temporary table previous_slot as select pg_temp.schedule_draft(1) id;
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Posters revised','poster','Lab 2','مختبر ثان')||
 jsonb_build_object('sessionId',pg_temp.schedule_session('Posters'),'expectedVersion',1)),
 'updated','An unoccupied session can be edited with the current revision');
select is(pg_temp.schedule_release(1,'poster',(select id from previous_slot)),'conflict','Changing a session invalidates the old pinned private choice');
select is(pg_temp.schedule_prepare(1,'poster','Posters revised',1),'conflict','Staff cannot prepare against a stale session list');
select is(pg_temp.schedule_prepare(1,'poster','Posters revised',2),'prepared','A refreshed choice uses the updated session text');
select is(pg_temp.schedule_release(1,'poster',(select id from previous_slot)),'conflict','A superseded placement cannot be published');
select is(pg_temp.schedule_owner(1)#>>'{entries,0,presentationSchedule,titleEn}','Adjacent','An unpublished allocation leaves the prior published appointment visible');
select is(pg_temp.schedule_release(1,'poster',pg_temp.schedule_draft(1)),'published','A new format and its compatible appointment publish atomically');
select is(pg_temp.schedule_owner(1)#>>'{entries,0,presentationFormat}','poster','Owner sees the replacement format');
select is(pg_temp.schedule_owner(1)#>>'{entries,0,presentationSchedule,titleEn}','Posters revised','Owner sees the matching replacement appointment');
select is(pg_temp.schedule_owner(1)#>>'{entries,0,presenterResponse,state}','not_open','A replacement opens no RSVP and inherits no prior response');
select is(pg_temp.schedule_session_row('Adjacent')->>'publishedCount','0','Replacing format releases its prior session capacity');
select is((select count(*) from msrc_research_event.presenter_responses where allocation_id=pg_temp.schedule_allocation(1,'oral')),
 1::bigint,'The obsolete allocation’s RSVP remains in private history');
select ok(msrc_abstracts.retention_preview('msrc-2027',now())#>'{counts,event}' @>
 '{"presentationSessions":3,"presentationSessionVersions":4,"presentationPlacements":6,"presentationSlotPublications":5}',
 'Retention inventory counts scoped program records, including historical revisions');
select is(pg_temp.slot_write('save_presentation_session',pg_temp.schedule_room('Adjacent updated','oral','Lab 1','مختبر أول',
 '2027-04-07T07:00:00Z','2027-04-07T08:00:00Z')||jsonb_build_object('sessionId',pg_temp.schedule_session('Adjacent'),'expectedVersion',1)),
 'updated','A formerly occupied session can be edited after all current places move');
select is((select v.title_en from msrc_research_event.presentation_session_versions v where v.session_id=pg_temp.schedule_session('Adjacent updated') and v.version=1),
 'Adjacent','Previously published placement still refers to the immutable historical session text');
select throws_ok($$update msrc_research_event.presentation_session_versions set capacity=2$$,'55000',null,'Published session history is immutable');
select throws_ok($$delete from msrc_research_event.presentation_slot_publications$$,'55000',null,'Published appointment history is immutable');
select is((select count(*) from msrc_outbox.messages),0::bigint,'Scheduling creates no delivery jobs');

select * from finish();
rollback;
