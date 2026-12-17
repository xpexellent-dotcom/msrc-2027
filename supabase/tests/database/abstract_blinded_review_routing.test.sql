-- REV-01–05, REV-07, ORG-099. Exercise persisted assignments and committee routing.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql
\ir ../support/abstract-screening-fixtures.psql

update msrc_staff.policy set enabled=true,email_daily_limit=1000;
insert into msrc_authorization.edition_config(edition_key) values('synthetic-review-route'),('synthetic-review-other');
select pg_temp.registration_staff_fixture(9850,'synthetic-review-route');
select pg_temp.registration_staff_fixture(9851,'synthetic-review-route','scientificAdministrator');
select pg_temp.registration_staff_fixture(n,'synthetic-review-route','abstractReviewer') from generate_series(9852,9856) n;
select pg_temp.registration_staff_fixture(9857,'synthetic-review-other','abstractReviewer');
select pg_temp.registration_staff_fixture(9858,'synthetic-review-other','scientificAdministrator');
insert into msrc_abstracts.settings(edition_key,version,configuration)
 select edition_key,1,pg_temp.screening_configuration() from msrc_authorization.edition_config
 where edition_key in('synthetic-review-route','synthetic-review-other');
insert into msrc_abstracts.settings_versions(edition_key,version,configuration)
 select edition_key,version,configuration from msrc_abstracts.settings where edition_key in('synthetic-review-route','synthetic-review-other');
insert into msrc_abstracts.screening_settings(edition_key,version,bands,actor_id,session_id,similarity_policy)
 values('synthetic-review-route',1,'{"oralMin":95,"posterMin":85,"borderlineMin":60,"acceptanceMin":55}',
 pg_temp.registration_actor(9850),pg_temp.registration_session(9850),pg_temp.internal_similarity_policy());

create function pg_temp.routed(n integer default 1) returns uuid language sql immutable as $$
 select ('e7d20000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.route_assignment(n integer,reviewer integer) returns uuid language sql stable as $$
 select a.id from msrc_abstracts.assignments a where a.submission_id=pg_temp.routed(n) and a.reviewer_id=pg_temp.registration_actor(reviewer);
$$;
create function pg_temp.route_detail(n integer default 1) returns jsonb language sql as $$
 select public.msrc_staff_research_submission('synthetic-review-route',pg_temp.routed(n));
$$;
create function pg_temp.route_row(n integer default 1,stage text default 'all') returns jsonb language sql as $$
 select public.msrc_staff_research_list_page('synthetic-review-route','SYNTHETIC-ROUTE-'||n,stage,12,null,null)->'submissions'->0;
$$;
create function pg_temp.route_card(n integer,reviewer integer,expected integer,recommendation text) returns text language sql as $$
 select public.msrc_staff_research_scorecard('synthetic-review-route',pg_temp.route_assignment(n,reviewer),expected,
 pg_temp.owner_scorecard(3)||jsonb_build_object('recommendation',recommendation,'comments','Synthetic card '||expected),true)->>'state';
$$;
create function pg_temp.route_prepare(n integer default 1) returns jsonb language sql as $$
 select public.msrc_staff_research_decision('synthetic-review-route',pg_temp.routed(n),1,'accept',
  'Synthetic committee rationale based on the eligible scorecards','Synthetic applicant instructions',null);
$$;

insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.routed(q.n),q.edition,pg_temp.registration_actor(q.owner),1,
 pg_temp.abstract_document('registration-staff-9856@example.invalid')||jsonb_build_object(
  'title','Synthetic blinded study '||q.n,'body',
  (select jsonb_object_agg(section,q.token) from unnest(array['background','objectives','methods','results','limitations','conclusion']) section)
 ),'submitted','SYNTHETIC-ROUTE-'||q.n,12,now()
 from (values(1,'synthetic-review-route',9859,'quartz'),(2,'synthetic-review-route',9860,'icicle'),
  (3,'synthetic-review-other',9861,'quartz')) q(n,edition,owner,token);
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,1 from msrc_abstracts.submissions where id in(pg_temp.routed(1),pg_temp.routed(2),pg_temp.routed(3));

select pg_temp.abstract_claims(9852);
select public.msrc_staff_research_declare_affiliations('synthetic-review-route',array['Independent North']);
select pg_temp.abstract_claims(9853);
select public.msrc_staff_research_declare_affiliations('synthetic-review-route',array['Independent South']);
select pg_temp.abstract_claims(9855);
select public.msrc_staff_research_declare_affiliations('synthetic-review-route',array['identity CANARY, institute']);
select pg_temp.abstract_claims(9856);
select public.msrc_staff_research_declare_affiliations('synthetic-review-route',array['No affiliation match but coauthor identity']);

select pg_temp.abstract_claims(9851);
select is(public.msrc_staff_research_auto_assign('synthetic-review-route',pg_temp.routed(3))->>'state','unavailable','Balanced assignment cannot select a submission in another edition');
select is(public.msrc_staff_research_auto_assign('synthetic-review-route',pg_temp.routed())->>'state','screening_required','Balanced assignment requires current screening before checking roster');
select pg_temp.confirm_screening(pg_temp.routed());
select pg_temp.confirm_screening(pg_temp.routed(2));
select is(public.msrc_staff_research_auto_assign('synthetic-review-route',pg_temp.routed())->>'state','packet_required','Balanced assignment requires an attested packet');
select is(public.msrc_staff_research_prepare_packet('synthetic-review-route',pg_temp.routed(),1,pg_temp.abstract_packet(),false)->>'state','invalid','Science staff cannot skip packet attestation');
select is(public.msrc_staff_research_prepare_packet('synthetic-review-route',pg_temp.routed(),1,pg_temp.abstract_packet(),true)->>'state','prepared','An authorized staff member attests the blinded packet');
select is(public.msrc_staff_research_prepare_packet('synthetic-review-route',pg_temp.routed(2),1,pg_temp.abstract_packet(),true)->>'state','prepared','Second packet supports separate additional-review coverage');
select is(pg_temp.route_detail()->'eligibleReviewerIds',jsonb_build_array(pg_temp.registration_actor(9852),pg_temp.registration_actor(9853)),
 'Candidate list excludes matching affiliations, known coauthors, another edition and reviewers missing declarations');
select is(public.msrc_staff_research_assign('synthetic-review-route',pg_temp.routed(),pg_temp.registration_actor(9855))->>'state','coi','A matching normalized declared affiliation prevents manual assignment');
select is(public.msrc_staff_research_assign('synthetic-review-route',pg_temp.routed(),pg_temp.registration_actor(9856))->>'state','coi','Managed email matching to an author prevents manual assignment');
select is(public.msrc_staff_research_assign('synthetic-review-route',pg_temp.routed(),pg_temp.registration_actor(9852))->>'state','assigned','Science assigns the first independent reviewer');
select is(public.msrc_staff_research_assign('synthetic-review-route',pg_temp.routed(),pg_temp.registration_actor(9852))->>'state','duplicate','One reviewer cannot occupy two assignments');
select is(public.msrc_staff_research_auto_assign('synthetic-review-route',pg_temp.routed())->>'count','1','Balanced assign fills only the remaining seat');
select is(public.msrc_staff_research_auto_assign('synthetic-review-route',pg_temp.routed())->>'state','full','A repeated balanced request cannot exceed quorum');
select is((pg_temp.route_row()->>'requiredReviews')::integer,2,'The queue projects the active two-review target');
select is(pg_temp.route_detail()->'eligibleReviewerIds','[]'::jsonb,'Assigned reviewers are excluded from the replacement candidates');
select is(public.msrc_staff_research_request_review('synthetic-review-route',pg_temp.routed(),2,3,'Premature request',gen_random_uuid())->>'state',
 'reviews_incomplete','An extra request cannot preempt the initial two eligible reviews');

select pg_temp.abstract_claims(9852);
select is(pg_temp.route_detail()->>'state','denied','A reviewer cannot inspect the staff-only case view or assignment history');
select is(public.msrc_staff_research_list_page('synthetic-review-route','','all',12,null,null)->>'state','denied','A reviewer cannot browse committee routing');
select is(public.msrc_staff_research_packet('synthetic-review-route',pg_temp.route_assignment(1,9853))->>'state','denied','The first reviewer cannot read their peer packet');
select ok(public.msrc_staff_research_packet('synthetic-review-route',pg_temp.route_assignment(1,9852))::text
 !~ 'Identity Canary|Supervisor Canary|example[.]invalid|eligibleReviewerIds|reviewAssignments|reviewSummary|committeeReviewRequired',
 'Own packet omits author identity, internal evidence and other reviewers');
select is(pg_temp.route_card(1,9852,1,'accept'),'updated','First reviewer records their independent recommendation');
select pg_temp.abstract_claims(9851);
select is(pg_temp.route_prepare()->>'state','reviews_incomplete','One completed card cannot authorize a decision');
select is(pg_temp.route_row()->>'nextAction','reviews','One card leaves the case in blinded review');
select pg_temp.abstract_claims(9853);
select is(pg_temp.route_card(1,9853,1,'reject'),'updated','Second independent recommendation disagrees');
select pg_temp.abstract_claims(9851);
select is(pg_temp.route_row(1,'decision')->>'nextAction','committee','A disagreement moves directly into the scoped Decision stage');
select is(pg_temp.route_row()->>'recommendedBand','borderline','The provisional score band remains recorded separately');
select ok(pg_temp.route_detail() @> '{"committeeReviewRequired":true,"reviewSummary":{"completedReviews":2,"requiredReviews":2}}',
 'The committee case shows the two eligible cards');
select ok(not (pg_temp.route_detail()->'reviewAssignments'->0 ? 'id'),
 'Assignment status and names do not add a link to either anonymous scorecard');
select is(public.msrc_staff_research_request_review('synthetic-review-route',pg_temp.routed(),2,3,'Split alone',gen_random_uuid())->>'state',
 'committee_review_required','The database prevents an extra reviewer for a direct split');
select is((select count(*) from msrc_abstracts.assignments where submission_id=pg_temp.routed()),2::bigint,'The split creates no third assignment');
select is((select count(*) from msrc_abstracts.publications p join msrc_abstracts.decisions d on d.id=p.decision_id where d.submission_id=pg_temp.routed()),
 0::bigint,'Routing to committee never publishes an outcome');
create temporary table routed_decisions(label text primary key,result jsonb);
insert into routed_decisions values('old',pg_temp.route_prepare());
select is((select result->>'state' from routed_decisions where label='old'),'prepared','Committee prepares a reasoned decision at two split cards');
select is(pg_temp.route_row(1,'publication')->>'nextAction','publication','The current approved draft moves into publication preview');
select pg_temp.abstract_claims(9852);
select is(pg_temp.route_card(1,9852,2,'accept'),'updated','An eligible edited scorecard appends a new version');
select pg_temp.abstract_claims(9851);
select is(pg_temp.route_row(1,'decision')->>'nextAction','committee','A changed scorecard routes an old draft back to the committee');

select pg_temp.abstract_claims(9853);
select is(public.msrc_staff_research_review_response('synthetic-review-route',pg_temp.route_assignment(1,9853),'conflict','Private conflict reason')->>'state',
 'updated','A reviewer can recuse even after completing the card');
select is(public.msrc_staff_research_review_response('synthetic-review-route',pg_temp.route_assignment(1,9853),'conflict','Private conflict reason')->>'state',
 'updated','Lost-success conflict replay reuses the terminal response');
select is(public.msrc_staff_research_review_response('synthetic-review-route',pg_temp.route_assignment(1,9853),'conflict','Changed reason')->>'state',
 'locked','A different response cannot rewrite the recorded conflict');
select is((select count(*) from msrc_abstracts.audit where target_id=pg_temp.route_assignment(1,9853) and event='review.conflict'),
 1::bigint,'The exact replay writes one audit event');
select is(public.msrc_staff_research_packet('synthetic-review-route',pg_temp.route_assignment(1,9853))->>'state','denied','The recused reviewer loses packet and card access');
select is(pg_temp.route_card(1,9853,3,'reject'),'locked','A recused reviewer cannot update their scorecard');
select ok(public.msrc_staff_research_queue('synthetic-review-route')::text !~ 'Private conflict reason|committeeReviewRequired|reviewAssignments',
 'The reviewer queue retains only their ordinary blinded status');
select pg_temp.abstract_claims(9851);
select ok(pg_temp.route_detail() @> jsonb_build_object('committeeReviewRequired',false,'reviewAssignments',jsonb_build_array(
 jsonb_build_object('reviewerId',pg_temp.registration_actor(9853),'status','conflict','reason','Private conflict reason'))),
 'Only scoped science staff see the structured recusal and private reason');
select is(pg_temp.route_row(1,'reviews')->>'nextAction','assign','A recusal removes quorum, makes the stale draft unavailable and routes back to coverage');
select is((pg_temp.route_row()->>'completedCount')::integer,1,'The conflicted completed card is excluded from counts');
select is((select count(*) from msrc_abstracts.scorecard_versions where assignment_id=pg_temp.route_assignment(1,9853)),1::bigint,
 'Conflict removal preserves prior immutable scorecard evidence');
select is(public.msrc_staff_research_auto_assign('synthetic-review-route',pg_temp.routed())->>'state','no_eligible_reviewers',
 'An uncovered seat with an exhausted roster returns an actionable result');
select pg_temp.abstract_claims(9854);
select public.msrc_staff_research_declare_affiliations('synthetic-review-route',array['Independent Replacement']);
select pg_temp.abstract_claims(9851);
select is(pg_temp.route_detail()->'eligibleReviewerIds',jsonb_build_array(pg_temp.registration_actor(9854)),
 'Only the independent replacement remains eligible');
select is(public.msrc_staff_research_auto_assign('synthetic-review-route',pg_temp.routed())->>'count','1','Replacement restores one missing seat');
select pg_temp.abstract_claims(9854);
select ok(public.msrc_staff_research_packet('synthetic-review-route',pg_temp.route_assignment(1,9854))::text
 !~ 'Identity Canary|Private conflict reason|Synthetic card [1-9]','A replacement sees neither identities nor the prior reviewer response');
select is(pg_temp.route_card(1,9854,1,'reject'),'updated','Replacement submits their independent card');
select pg_temp.abstract_claims(9851);
select is(pg_temp.route_row(1,'decision')->>'nextAction','committee','Two eligible cards, including replacement, route a fresh split to the committee');
select is((pg_temp.route_row()->>'assignedCount')::integer,2,'A replacement is coverage for a withdrawn seat, not an added adjudication seat');

select pg_temp.abstract_claims(9858);
select is(pg_temp.route_detail()->>'state','denied','Committee assignment history is withheld from a different edition');
select pg_temp.abstract_claims(9850);
select ok(pg_temp.route_detail() @> '{"committeeReviewRequired":true}','Super Admin oversight sees the same committee route');

-- A separate, concordant case can request extra review after it reaches the ordinary quorum.
select pg_temp.abstract_claims(9851);
select public.msrc_staff_research_assign('synthetic-review-route',pg_temp.routed(2),pg_temp.registration_actor(9852));
select public.msrc_staff_research_assign('synthetic-review-route',pg_temp.routed(2),pg_temp.registration_actor(9853));
select pg_temp.abstract_claims(9852);
select is(pg_temp.route_card(2,9852,1,'accept'),'updated','First card on the separate case');
select pg_temp.abstract_claims(9853);
select is(pg_temp.route_card(2,9853,1,'accept'),'updated','Concordant second card on the separate case');
select pg_temp.abstract_claims(9851);
select is(pg_temp.route_row(2,'reviews')->>'nextAction','additional','Concordant borderline case stays in the independent additional-review path');
select is(public.msrc_staff_research_request_review('synthetic-review-route',pg_temp.routed(2),2,3,'Separate provisional borderline',
 'e7d20000-0000-4000-8000-000000000100')->>'state','updated','Explicit extra review remains available on a concordant case');
select is(public.msrc_staff_research_request_review('synthetic-review-route',pg_temp.routed(2),2,3,'Separate provisional borderline',
 'e7d20000-0000-4000-8000-000000000100')->>'state','updated','Exact additional-review retry keeps the committed quorum');
select is(pg_temp.route_row(2,'reviews')->>'requiredReviews','3','Queue exposes higher independent quorum for the added reviewer');
select is(pg_temp.route_row(2,'reviews')->>'nextAction','assign','The new vacancy routes to assignment');
select pg_temp.abstract_claims(9853);
select is(pg_temp.route_card(2,9853,2,'reject'),'updated','A later edit creates disagreement after a separate authorized quorum already exists');
select pg_temp.abstract_claims(9851);
select ok(pg_temp.route_detail(2) @> '{"committeeReviewRequired":false,"reviewSummary":{"requiredReviews":3,"completedReviews":2}}',
 'A recorded independent higher quorum keeps its eligible review requirements');
select is(pg_temp.route_prepare(2)->>'state','reviews_incomplete','The independently increased quorum still blocks ordinary decision');
select pg_temp.abstract_claims(9853);
select is(public.msrc_staff_research_review_response('synthetic-review-route',pg_temp.route_assignment(2,9853),'decline','Private decline reason')->>'state',
 'updated','Declining a separate assignment releases that review seat');
select pg_temp.abstract_claims(9851);
select ok(pg_temp.route_detail(2) @> '{"reviewAssignments":[{"status":"declined","reason":"Private decline reason"}]}',
 'The scoped coordinator sees a decline distinctly from a conflict');

select pg_temp.abstract_claims(9852);
select is(public.msrc_staff_research_packet('synthetic-review-route',pg_temp.route_assignment(1,9852))->>'state','ready',
 'An active reviewer session can open its assignment immediately before closeout');
select is(public.msrc_staff_research_access_closeout('synthetic-review-route','close_research_access',
 '{"reason":"Synthetic closure","confirmation":true}',pg_temp.routed(200))->>'state','denied','Reviewer cannot close the edition');
select pg_temp.abstract_claims(9851);
select is(public.msrc_staff_research_access_closeout('synthetic-review-route','close_research_access',
 '{"reason":"Synthetic closure","confirmation":false}',pg_temp.routed(200))->>'state','invalid','Closeout requires an explicit confirmation');
select is(public.msrc_staff_research_access_closeout('synthetic-review-route','close_research_access',
 '{"reason":"Synthetic closure","confirmation":true}',pg_temp.routed(200))->>'state','updated','Scientific Administrator closes assignment access');
select is(public.msrc_staff_research_access_closeout('synthetic-review-route','close_research_access',
 '{"reason":"Synthetic closure","confirmation":true}',pg_temp.routed(200))->>'state','updated','An exact retry returns the committed result');
select is(public.msrc_staff_research_access_closeout('synthetic-review-route','close_research_access',
 '{"reason":"Changed explanation","confirmation":true}',pg_temp.routed(200))->>'state','conflict','An operation cannot edit the closeout reason');
select is(public.msrc_staff_research_access_closeout('synthetic-review-route','close_research_access',
 '{"reason":"Duplicate closure","confirmation":true}',pg_temp.routed(201))->>'state','locked','A new operation cannot repeat closeout');
select is(public.msrc_staff_research_auto_assign('synthetic-review-route',pg_temp.routed(2))->>'state','closed','Organizer cannot add reviewer assignments after closure');
select is(public.msrc_staff_research_assign('synthetic-review-route',pg_temp.routed(2),pg_temp.registration_actor(9854))->>'state','closed','Manual assignment also closes');
select is((select count(*) from msrc_research_event.audit where edition_key='synthetic-review-route' and event='staff.close_research_access'),
 1::bigint,'Closeout leaves one audit event');
select pg_temp.abstract_claims(9852);
select is(public.msrc_staff_research_queue('synthetic-review-route'),'{"state":"closed"}'::jsonb,'Same reviewer session cannot read its previous queue');
select is(public.msrc_staff_research_packet('synthetic-review-route',pg_temp.route_assignment(1,9852))->>'state','closed','Saved packet identifier is denied');
select is(pg_temp.route_card(1,9852,2,'accept'),'closed','A previous packet cannot submit a scorecard');
select is(public.msrc_staff_research_review_response('synthetic-review-route',pg_temp.route_assignment(1,9852),'conflict','Synthetic late update')->>'state','closed',
 'Reviewer cannot change the frozen conflict status');
select is(public.msrc_staff_research_declare_affiliations('synthetic-review-route',array['Synthetic new affiliation'])->>'state','closed',
 'Reviewer cannot change their historical eligibility evidence through the closed review route');
select ok(not msrc_staff.reporting_review_scope('synthetic-review-route',array['abstractReviewer'],'research',pg_temp.route_assignment(1,9852)),
 'General reporting does not disclose former research assignments');
select pg_temp.abstract_claims(9857);
select is(public.msrc_staff_research_queue('synthetic-review-other')->>'state','ready','Another edition stays open');
select pg_temp.abstract_claims(9850);
select is(public.msrc_staff_research_request_review('synthetic-review-route',pg_temp.routed(2),3,4,'Synthetic request',pg_temp.routed(202))->>'state','closed',
 'Super Admin oversight cannot reopen closed reviewer assignments by increasing the quorum');
select is(public.msrc_staff_research_queue('synthetic-review-route')->>'state','ready','Authorized oversight retains the historical queue');
select is(public.msrc_staff_research_packet('synthetic-review-route',pg_temp.route_assignment(1,9852))->>'state','ready',
 'Super Admin can inspect the original blinded packet through oversight');
select ok(not has_function_privilege('authenticated','msrc_abstracts.msrc_staff_research_packet(text,uuid)','EXECUTE'),
 'Underlying private queue implementation cannot bypass closeout');

select * from finish();
rollback;
