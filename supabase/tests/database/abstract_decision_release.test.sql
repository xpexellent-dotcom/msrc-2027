-- REV-05/07, EML-03/04/05, AT-10. Synthetic rows and rolled-back releases only.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql
\ir ../support/abstract-screening-fixtures.psql

update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
update msrc_staff.policy set enabled=true,email_daily_limit=1000;
insert into msrc_authorization.edition_config(edition_key) values('synthetic-release'),('synthetic-release-other');
select pg_temp.registration_staff_fixture(9870,'synthetic-release','scientificAdministrator');
select pg_temp.registration_staff_fixture(9871,'synthetic-release','abstractReviewer');
select pg_temp.registration_staff_fixture(9872,'synthetic-release','abstractReviewer');
select pg_temp.registration_staff_fixture(9873,'synthetic-release-other','scientificAdministrator');
select pg_temp.registration_fixture(n,'synthetic-release') from generate_series(9874,9877) n;
-- The application forbids participant mailbox edits. This independent native
-- fixture exercises the release check against a destination changed upstream.
insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,is_anonymous)
 values(pg_temp.registration_actor(9878),'release-native-before@example.invalid',now(),now(),now(),false);
insert into msrc_abstracts.settings(edition_key,version,configuration)
 select edition_key,1,pg_temp.screening_configuration() from msrc_authorization.edition_config
 where edition_key in('synthetic-release','synthetic-release-other');
insert into msrc_abstracts.settings_versions(edition_key,version,configuration)
 select edition_key,version,configuration from msrc_abstracts.settings
 where edition_key in('synthetic-release','synthetic-release-other');
insert into msrc_abstracts.screening_settings(edition_key,version,actor_id,session_id,similarity_policy)
 values('synthetic-release',1,pg_temp.registration_actor(9870),pg_temp.registration_session(9870),pg_temp.internal_similarity_policy());

create function pg_temp.release_key(n integer) returns uuid language sql immutable as $$
 select ('e7d30000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.release_card(reviewer integer,recommendation text) returns text language sql as $$
 select public.msrc_staff_research_scorecard('synthetic-release',
  (select id from msrc_abstracts.assignments where submission_id=pg_temp.release_key(1) and reviewer_id=pg_temp.registration_actor(reviewer)),
  1,pg_temp.owner_scorecard(3)||jsonb_build_object('recommendation',recommendation,'comments','Private release canary scorecard'),true)->>'state';
$$;
create function pg_temp.release_prepare(n integer,outcome text,english text,arabic text) returns jsonb language sql as $$
 select public.msrc_staff_research_decision('synthetic-release',pg_temp.release_key(n),1,outcome,'Private release canary rationale',english,null,arabic);
$$;
create function pg_temp.release_receipt(actor integer) returns jsonb language sql as $$
 select public.msrc_abstracts_me_with_progress('synthetic-release',pg_temp.registration_claims(actor))#>'{submissions,0}';
$$;

insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.release_key(n),'synthetic-release',pg_temp.registration_actor(owner),1,
  pg_temp.abstract_document()||jsonb_build_object('title','Synthetic release case '||n,'body',
   (select jsonb_object_agg(section,token) from unnest(array['background','objectives','methods','results','limitations','conclusion']) section)),
  'submitted','SYNTHETIC-RELEASE-'||n,12,clock_timestamp()
 from (values(1,9874,'Cryogenic'),(2,9875,'Arthropod'),(3,9876,'Quasar'),(4,9878,'Tungsten')) synthetic(n,owner,token);
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,1 from msrc_abstracts.submissions where edition_key='synthetic-release';
select pg_temp.abstract_claims(9871);
select public.msrc_staff_research_declare_affiliations('synthetic-release',array['Independent Release North']);
select pg_temp.abstract_claims(9872);
select public.msrc_staff_research_declare_affiliations('synthetic-release',array['Independent Release South']);
select pg_temp.abstract_claims(9870);
select is(pg_temp.confirm_screening(pg_temp.release_key(1)),'updated','Eligible study has current screening evidence');
select is(public.msrc_staff_research_prepare_packet('synthetic-release',pg_temp.release_key(1),1,pg_temp.abstract_packet(),true)->>'state',
 'prepared','Accepted candidate has a blinded packet');
select is(public.msrc_staff_research_auto_assign('synthetic-release',pg_temp.release_key(1))->>'count','2','Both independent reviewers are assigned');
select public.msrc_staff_research_confirm_screening('synthetic-release',pg_temp.release_key(n),1,0,gen_random_uuid(),
 pg_temp.screening_input()||'{"relevance":{"passed":false,"note":"Private release canary screening"}}'::jsonb)
 from generate_series(2,4) n;
select pg_temp.abstract_claims(9871);
select is(pg_temp.release_card(9871,'accept'),'updated','First blinded review recommends acceptance');
select is(pg_temp.release_prepare(1,'accept','Accept instructions.','يرجى مراجعة حسابك.')->>'state','denied','Reviewer cannot record committee approval');
select pg_temp.abstract_claims(9872);
select is(pg_temp.release_card(9872,'reject'),'updated','Second blinded review disagrees');
select pg_temp.abstract_claims(9870);
select is(pg_temp.release_prepare(1,'accept','Accept instructions.','... ، ؟')->>'state','invalid','Arabic punctuation alone does not stand in for authored instructions');
select is(pg_temp.release_prepare(1,'accept','...','يرجى'||chr(127))->>'state','invalid','Control characters cannot poison a new bilingual decision');
select is(pg_temp.release_prepare(1,'accept','راجع حسابك.','راجع حسابك.')->>'state','invalid','A duplicated language block does not qualify as a translation');
select is(pg_temp.release_prepare(1,'accept','Accept instructions.',repeat('ع',4001))->>'state','invalid','A reviewed Arabic instruction has a bounded length');

create temporary table releases(key text primary key,result jsonb);
insert into releases values('first',pg_temp.release_prepare(1,'accept','Initial acceptance instructions.','راجع تعليمات القبول الأولية.')),
 ('second',pg_temp.release_prepare(2,'reject','Initial rejection instructions.','راجع تعليمات عدم القبول الأولية.'));
select ok((select bool_and(result->>'state'='prepared') from releases),'Authorized committee saves both eligible outcomes with reviewed text');
create function pg_temp.release_ids(first_key text default 'first',second_key text default 'second') returns uuid[] language sql stable as $$
 select array(select (result->>'decisionId')::uuid from releases where key in(first_key,second_key) order by key);
$$;
create function pg_temp.release_batch(n integer,action text,selected uuid[] default pg_temp.release_ids()) returns jsonb language sql as $$
 select public.msrc_staff_research_batch('synthetic-release',selected,pg_temp.release_key(n),action);
$$;

select is(pg_temp.release_receipt(9874)->'decision','null'::jsonb,'Owner cannot see a committee draft');
select is(pg_temp.release_batch(10,'publish')->>'state','preview_required','Committee decision is separate from mandatory batch preview');
update auth.users set deleted_at=clock_timestamp() where id=pg_temp.registration_actor(9875);
select is(pg_temp.release_batch(10,'prepare')->>'state','recipient_unavailable','Missing verified recipient blocks every row before preview');
select is((select count(*) from msrc_abstracts.batches),0::bigint,'A blocked preview leaves no batch behind');
update auth.users set deleted_at=null where id=pg_temp.registration_actor(9875);
insert into releases values('preview',pg_temp.release_batch(10,'prepare'));
select ok((select result @> '{"state":"prepared","count":2,"emailState":"draft_held"}' from releases where key='preview'),
 'Mixed preview declares the exact count and that email delivery is held');
select ok((select result->'decisions' @> '[{"reference":"SYNTHETIC-RELEASE-1","outcome":"accept","instructions":"Initial acceptance instructions.","instructionsArabic":"راجع تعليمات القبول الأولية."},
 {"reference":"SYNTHETIC-RELEASE-2","outcome":"reject","instructions":"Initial rejection instructions.","instructionsArabic":"راجع تعليمات عدم القبول الأولية."}]'
 from releases where key='preview'),'Batch rows show both authored instruction pairs against their correct reference and outcome');
select ok((select result::text !~ 'example[.]invalid|Private release canary' from releases where key='preview'),'Preview carries no recipient address or internal reason');
select is(pg_temp.release_receipt(9874)->'decision','null'::jsonb,'Preview leaves applicant decision hidden');
select is((select count(*) from msrc_outbox.messages where template_key='abstract_decision'),0::bigint,'Preview neither enqueues nor sends a decision email');
select pg_temp.abstract_claims(9873);
select is(pg_temp.release_batch(10,'publish')->>'state','denied','Out-of-edition staff cannot use an exact preview to publish');
select pg_temp.abstract_claims(9870);
select is(pg_temp.release_batch(10,'publish',array[(pg_temp.release_ids())[1]])->>'state','conflict','An edited selection requires a new preview');

update auth.users set deleted_at=clock_timestamp() where id=pg_temp.registration_actor(9875);
select is(pg_temp.release_batch(10,'publish')->>'state','recipient_unavailable','A withdrawn destination at confirmation stops the batch');
update auth.users set deleted_at=null where id=pg_temp.registration_actor(9875);
insert into releases values('address-check',pg_temp.release_prepare(4,'reject','Synthetic native fixture instructions.','راجع التعليمات في حسابك.'));
select is(pg_temp.release_batch(14,'prepare',pg_temp.release_ids('address-check','address-check'))->>'state','prepared','Initial verified upstream destination is included in the exact preview');
update auth.users set email='release-native-after@example.invalid' where id=pg_temp.registration_actor(9878);
select is(pg_temp.release_batch(14,'publish',pg_temp.release_ids('address-check','address-check'))->>'state','conflict','A changed verified destination must be included in a fresh preview');
select is(pg_temp.release_batch(11,'prepare')->>'state','prepared','Staff can preview again using the validated destinations');
insert into releases values('updated-second',pg_temp.release_prepare(2,'reject','Final rejection instructions.','راجع تعليمات عدم القبول النهائية.'));
select is(pg_temp.release_batch(11,'publish')->>'state','conflict','Superseding one approval invalidates the entire preview');
select is((select count(*) from msrc_abstracts.publications),0::bigint,'None of the intended decisions partially publish');
select is((select count(*) from msrc_outbox.messages where template_key='abstract_decision'),0::bigint,'Rejected batches leave no partial held messages');
select is(pg_temp.release_receipt(9874)->'decision','null'::jsonb,'Even the unaffected applicant still sees only progress after a blocked batch');

select is(pg_temp.release_batch(12,'prepare',pg_temp.release_ids('first','updated-second'))->>'state','prepared','Fresh preview uses both latest approvals');
select is(pg_temp.release_batch(12,'publish',pg_temp.release_ids('first','updated-second'))->>'state','published','Explicit confirmation publishes mixed outcomes and creates held jobs');
select is(pg_temp.release_batch(12,'publish',pg_temp.release_ids('first','updated-second'))->>'state','published','Exact replay recovers a lost successful confirmation');
select is(pg_temp.release_receipt(9874)->>'status','accepted','The owner sees published acceptance');
select is(pg_temp.release_receipt(9874)#>'{decision}',
 '{"outcome":"accept","instructions":"Initial acceptance instructions.","instructionsArabic":"راجع تعليمات القبول الأولية.","revisionDeadline":null,"permittedFields":[]}'::jsonb,
 'The owner sees precisely both published acceptance instructions and no internal evidence');
select ok(pg_temp.release_receipt(9875) @> '{"status":"rejected","decision":{"outcome":"reject","instructions":"Final rejection instructions.","instructionsArabic":"راجع تعليمات عدم القبول النهائية."}}',
 'The second owner sees only the final rejection with both published instructions');
select is((public.msrc_abstracts_me_with_progress('synthetic-release',pg_temp.registration_claims(9877))->'submissions'),'[]'::jsonb,
 'Another authenticated participant cannot inspect a released result');
select ok((select count(*)=2 and bool_and(delivery_hold and status='queued') from msrc_outbox.messages where template_key='abstract_decision'),
 'Exactly two jobs remain held even after confirmation replay');
select ok((select bool_and(payload=jsonb_build_object('reference',case recipient_email when 'registration-9874@example.invalid' then 'SYNTHETIC-RELEASE-1' else 'SYNTHETIC-RELEASE-2' end,
  'outcome',case recipient_email when 'registration-9874@example.invalid' then 'accept' else 'reject' end,
  'instructions',case recipient_email when 'registration-9874@example.invalid' then 'Initial acceptance instructions.' else 'Final rejection instructions.' end,
  'instructions_ar',case recipient_email when 'registration-9874@example.invalid' then 'راجع تعليمات القبول الأولية.' else 'راجع تعليمات عدم القبول النهائية.' end,
  'revision_deadline',null)) and count(*)=2 from msrc_outbox.messages
  where template_key='abstract_decision' and recipient_email in('registration-9874@example.invalid','registration-9875@example.invalid')),
 'Each verified destination receives only its own published bilingual payload');
select throws_ok($$update msrc_outbox.messages set delivery_hold=false where template_key='abstract_decision'$$,'23514',null,
 'The database forbids clearing the decision delivery hold');
select throws_ok($$update msrc_abstracts.decisions set instructions_ar='تعليمات جديدة'$$,'55000',null,
 'Releasing a draft cannot enable changing either approved language');

insert into releases values('legacy',public.msrc_staff_research_decision('synthetic-release',pg_temp.release_key(3),1,'reject',
 'Historical committee rationale','Historical English instructions.',null));
select is(pg_temp.release_batch(13,'prepare',pg_temp.release_ids('legacy','legacy'))#>'{decisions,0,instructionsArabic}',
 'null'::jsonb,'Legacy English-only decisions remain visible as missing a language pair');
select is(pg_temp.release_batch(13,'publish',pg_temp.release_ids('legacy','legacy'))->>'state','published','Historic decisions continue to release with held legacy email');
select ok(not (pg_temp.release_receipt(9876)->'decision' ? 'instructionsArabic'),'Historic receipts preserve their prior English-only instruction shape');
select ok((select not (payload ? 'instructions_ar') and delivery_hold from msrc_outbox.messages where recipient_email='registration-9876@example.invalid'),
 'Legacy held email keeps its validated four-field payload');
update msrc_outbox.settings set delivery_enabled=true,daily_cap=100;
select is(public.msrc_outbox_claim(gen_random_uuid(),10,100),'[]'::jsonb,'The delivery worker cannot claim any decision draft even on a test-enabled queue');

-- EML-05: seed finalized mandatory-rejection cases to exercise 301 durable
-- decision jobs without scorecard setup obscuring release behavior and costs.
insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,is_anonymous)
 select pg_temp.registration_actor(11000+n),'release-load-'||n||'@example.invalid',now(),now(),now(),false
 from generate_series(1,301) n;
insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.release_key(1000+n),'synthetic-release',pg_temp.registration_actor(11000+n),1,
 pg_temp.abstract_document(),'submitted','SYNTHETIC-RELEASE-LOAD-'||n,12,now()
 from generate_series(1,301) n;
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,1 from msrc_abstracts.submissions where reference like 'SYNTHETIC-RELEASE-LOAD-%';
with failed as (
 insert into msrc_abstracts.screenings(submission_id,submission_version,sequence,status,actor_id,session_id,operation_id,input_hash,input,note,
  investigation,investigation_note,similarity_matches,external_checked,external_reference)
 select id,version,1,'failed_final',pg_temp.registration_actor(9870),pg_temp.registration_session(9870),gen_random_uuid(),sha256(convert_to(reference,'UTF8')),
  '{}'::jsonb,'Synthetic mandatory failure',false,'','[]'::jsonb,false,''
 from msrc_abstracts.submissions where reference like 'SYNTHETIC-RELEASE-LOAD-%'
 returning id,actor_id
)
insert into msrc_abstracts.screening_gates(screening_id,gate,passed,note,actor_id,correctable)
 select id,6,false,'Synthetic mandatory failure',actor_id,false from failed;
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,actor_id,review_basis,instructions_ar)
 select pg_temp.release_key(2000+n),pg_temp.release_key(1000+n),1,'reject','Synthetic committee approval','Check your dashboard.',
  pg_temp.registration_actor(9870),msrc_abstracts.review_basis(pg_temp.release_key(1000+n),1),'راجع حسابك.'
 from generate_series(1,301) n;
create function pg_temp.release_load(first integer,last integer) returns uuid[] language sql as $$
 select array(select pg_temp.release_key(2000+n) from generate_series(first,last) n);
$$;
select is(pg_temp.release_batch(20,'prepare',pg_temp.release_load(1,301))->>'state','invalid','A combined request still respects the 200-decision bound');
select ok(pg_temp.release_batch(21,'prepare',pg_temp.release_load(1,200)) @> '{"state":"prepared","count":200}',
 'The first 200 jobs can be previewed as one atomic batch');
select ok(pg_temp.release_batch(22,'prepare',pg_temp.release_load(201,301)) @> '{"state":"prepared","count":101}',
 'The remaining 101 jobs have their own exact preview');
select is((select count(*) from msrc_outbox.messages where recipient_email like 'release-load-%'),0::bigint,
 'Neither preview adds a job even at 301 recipients');
select ok(pg_temp.release_batch(21,'publish',pg_temp.release_load(1,200)) @> '{"state":"published","count":200,"emailState":"draft_held"}',
 'The first bounded batch publishes and holds exactly 200 jobs');
select ok(pg_temp.release_batch(22,'publish',pg_temp.release_load(201,301)) @> '{"state":"published","count":101,"emailState":"draft_held"}',
 'The second bounded batch publishes and holds exactly 101 jobs');
select is(pg_temp.release_batch(21,'publish',pg_temp.release_load(1,200))->>'state','published','A retry does not duplicate the first 200 jobs');
select ok((select count(*)=301 and count(distinct recipient_email)=301 and bool_and(delivery_hold and status='queued'
  and payload @> jsonb_build_object('outcome','reject','instructions_ar','راجع حسابك.')
  and payload->>'reference'=replace(split_part(recipient_email,'@',1),'release-load-','SYNTHETIC-RELEASE-LOAD-'))
 from msrc_outbox.messages where recipient_email like 'release-load-%@example.invalid'),
 'Exactly one held and correctly addressed bilingual job exists for each of the 301 published results');

select * from finish();
rollback;
