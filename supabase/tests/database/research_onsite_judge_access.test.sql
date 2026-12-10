-- ABS-15, REV-06/07/10. Disposable synthetic users and object metadata only.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql

update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
update msrc_staff.policy set enabled=true,email_daily_limit=1000;
insert into msrc_authorization.edition_config(edition_key) values('msrc-2027'),('synthetic-onsite-other');
select pg_temp.registration_staff_fixture(9810,'msrc-2027','scientificAdministrator');
select pg_temp.registration_staff_fixture(9811,'msrc-2027','judgingCommittee');
select pg_temp.registration_staff_fixture(n,'msrc-2027','facultyJudge') from generate_series(9812,9815) n;
select pg_temp.registration_staff_fixture(9816,'synthetic-onsite-other','facultyJudge');
select pg_temp.registration_staff_fixture(9817,'msrc-2027','finance');
select pg_temp.registration_staff_fixture(9819,'msrc-2027');
select pg_temp.registration_fixture(n,'msrc-2027') from generate_series(9790,9792) n;
insert into msrc_abstracts.settings(edition_key,version,configuration) values('msrc-2027',1,pg_temp.abstract_settings());
insert into msrc_abstracts.settings_versions values('msrc-2027',1,pg_temp.abstract_settings());
create temporary table onsite_settings as select msrc_research_event.defaults()||jsonb_build_object(
 'rubric','[{"id":"onsite","label":"Synthetic onsite criterion","min":1,"max":5}]'::jsonb,
 'judgeCount',1,'tieRule','Synthetic procedure','categories','[{"id":"event-category","label":"Synthetic category"}]'::jsonb,
 'lockAt',clock_timestamp()+interval '3 days','supervisorDeadline',clock_timestamp()+interval '5 days','supervisorEvidence','Synthetic approval') value;
insert into msrc_research_event.settings(edition_key,version,configuration) select 'msrc-2027',1,value from onsite_settings;
insert into msrc_research_event.settings_versions select 'msrc-2027',1,value from onsite_settings;

create table if not exists storage.buckets(id text primary key,name text not null,public boolean not null);
create table if not exists storage.objects(id uuid primary key,bucket_id text not null,name text not null,version text,metadata jsonb);
insert into storage.buckets(id,name,public)
 values('msrc-research-final-materials','msrc-research-final-materials',false) on conflict(id) do nothing;

create function pg_temp.onsite_key(n integer) returns uuid language sql immutable as $$
 select ('e7d70000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.onsite_staff(n integer,a text,p jsonb,op uuid default gen_random_uuid()) returns text
 language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_onsite('msrc-2027',a,p,op)->>'state';
end$$;
create function pg_temp.onsite_event(n integer,a text,p jsonb,op uuid default gen_random_uuid()) returns text
 language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_event_write('msrc-2027',a,p,op)->>'state';
end$$;
create function pg_temp.onsite_list(n integer,v text default 'list') returns jsonb
 language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_event_read('msrc-2027',v);
end$$;
create function pg_temp.onsite_entry(n integer,item integer default 1) returns jsonb language sql as $$
 select entry from jsonb_array_elements(pg_temp.onsite_list(n)->'entries') entry where entry->>'id'=pg_temp.onsite_key(item)::text;
$$;
create function pg_temp.onsite_base(item integer default 1) returns jsonb language sql immutable as $$
 select jsonb_build_object('submissionId',pg_temp.onsite_key(item),'expectedVersion',1);
$$;
create function pg_temp.onsite_attachment(item integer default 1) returns jsonb language sql immutable as $$
 select pg_temp.onsite_base(item)||jsonb_build_object('allocationId',pg_temp.onsite_key(30+item));
$$;
create function pg_temp.onsite_pi(v integer,judge integer) returns jsonb language sql immutable as $$
 select pg_temp.onsite_attachment()||jsonb_build_object('expectedPiVersion',v,
  'piActorId',case when judge is not null then pg_temp.registration_actor(judge) end,'evidence','PI PRIVATE EVIDENCE CANARY');
$$;
create function pg_temp.onsite_assign(item integer,judge integer) returns jsonb language sql immutable as $$
 select pg_temp.onsite_base(item)||jsonb_build_object('categoryId','event-category','judgeId',pg_temp.registration_actor(judge));
$$;
create function pg_temp.onsite_assignment(item integer,judge integer) returns uuid language sql stable as $$
 select a.id from msrc_research_event.assignments a where a.submission_id=pg_temp.onsite_key(item) and a.judge_id=pg_temp.registration_actor(judge)
 order by (a.replaces_assignment_id is not null) desc,a.id desc limit 1;
$$;
create function pg_temp.onsite_reassign(item integer,old_judge integer,new_judge integer) returns jsonb language sql stable as $$
 select pg_temp.onsite_base(item)||jsonb_build_object('assignmentId',pg_temp.onsite_assignment(item,old_judge),'judgeId',pg_temp.registration_actor(new_judge));
$$;
create function pg_temp.onsite_card(item integer,judge integer,v integer) returns jsonb language sql stable as $$
 select jsonb_build_object('assignmentId',pg_temp.onsite_assignment(item,judge),'expectedVersion',v,'submit',true,
 'scorecard','{"scores":[{"criterionId":"onsite","value":4}],"comments":"Synthetic card"}'::jsonb);
$$;
create function pg_temp.onsite_download(claimant integer,judge integer,file_number integer,item integer default 1) returns jsonb language sql as $$
 select public.msrc_research_judge_material_read('msrc-2027',pg_temp.registration_claims(claimant),
  pg_temp.onsite_assignment(item,judge),pg_temp.onsite_key(file_number));
$$;
create function pg_temp.onsite_object(n integer,v integer) returns void language plpgsql as $$begin
 insert into msrc_research_event.material_files(id,request_id,deliverable_key,version,format,name,object_path,mime,byte_size,actor_id)
 values(pg_temp.onsite_key(n),pg_temp.onsite_key(50),'presentation',v,'pdf','synthetic-'||v||'.pdf',
 pg_temp.onsite_key(50)::text||'/'||pg_temp.onsite_key(n)::text||'.pdf','application/pdf',20,pg_temp.registration_actor(9790));
 insert into storage.objects(id,bucket_id,name,version,metadata) values(pg_temp.onsite_key(n+30),'msrc-research-final-materials',
 pg_temp.onsite_key(50)::text||'/'||pg_temp.onsite_key(n)::text||'.pdf',pg_temp.onsite_key(n+50)::text,'{"size":20,"mimetype":"application/pdf"}');
 insert into msrc_research_event.material_receipts values(pg_temp.onsite_key(n),pg_temp.onsite_key(n+30),pg_temp.onsite_key(n+50)::text,clock_timestamp());
end$$;

insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.onsite_key(n),'msrc-2027',pg_temp.registration_actor(9789+n),1,pg_temp.abstract_document(),
  'accepted','SYNTHETIC-ONSITE-'||n,12,clock_timestamp() from generate_series(1,3) n;
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,1 from msrc_abstracts.submissions where edition_key='msrc-2027';
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,actor_id,review_basis)
 select pg_temp.onsite_key(n+20),pg_temp.onsite_key(n),1,'accept','Synthetic pre-event secret','Synthetic acceptance',pg_temp.registration_actor(9810),'{}'::jsonb
 from generate_series(1,3) n;
insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id)
 values(pg_temp.onsite_key(40),'msrc-2027',array[pg_temp.onsite_key(21),pg_temp.onsite_key(22),pg_temp.onsite_key(23)],pg_temp.registration_actor(9810));
insert into msrc_abstracts.publications(decision_id,batch_id) select pg_temp.onsite_key(n),pg_temp.onsite_key(40) from generate_series(21,23) n;
insert into msrc_research_event.allocations(id,submission_id,submission_version,format,actor_id) values
 (pg_temp.onsite_key(31),pg_temp.onsite_key(1),1,'oral',pg_temp.registration_actor(9810)),
 (pg_temp.onsite_key(32),pg_temp.onsite_key(2),1,'poster',pg_temp.registration_actor(9810));
insert into msrc_research_event.allocation_publications values
 (pg_temp.onsite_key(31),pg_temp.registration_actor(9810),clock_timestamp()),
 (pg_temp.onsite_key(32),pg_temp.registration_actor(9810),clock_timestamp());
insert into msrc_research_event.material_requests(id,allocation_id,deadline,instructions_en,instructions_ar,deliverables,actor_id)
 values(pg_temp.onsite_key(50),pg_temp.onsite_key(31),clock_timestamp()+interval '1 day','PI CANARY IN REQUEST','تعليمات خاصة',
 '[{"key":"presentation","labelEn":"Presentation","labelAr":"العرض","formats":["pdf"],"maxBytes":4000}]'::jsonb,pg_temp.registration_actor(9810));
insert into msrc_research_event.material_publications values(pg_temp.onsite_key(50),pg_temp.registration_actor(9810),clock_timestamp());
select pg_temp.onsite_object(51,1);
insert into msrc_research_event.material_scan_results(file_id,verdict,content_hash) values(pg_temp.onsite_key(51),'clean',repeat('a',64));

select ok(has_function_privilege('authenticated','public.msrc_staff_research_onsite(text,text,jsonb,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.msrc_staff_research_onsite(text,text,jsonb,uuid)','EXECUTE')
 and not has_function_privilege('service_role','public.msrc_staff_research_onsite(text,text,jsonb,uuid)','EXECUTE'),'Staff API retains authenticated role boundary');
select ok(has_function_privilege('service_role','public.msrc_research_judge_material_read(text,jsonb,uuid,uuid)','EXECUTE')
 and not has_function_privilege('authenticated','public.msrc_research_judge_material_read(text,jsonb,uuid,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.msrc_research_judge_material_read(text,jsonb,uuid,uuid)','EXECUTE'),'Only server can broker a faculty stream');
select is(pg_temp.onsite_staff(9810,'verify_oral_pi',pg_temp.onsite_pi(0,9812)),'closed','Existing judging release gate prevents onsite mutations');
update msrc_research_event.settings set enabled=true,evidence_ready=true where edition_key='msrc-2027';
select is(pg_temp.onsite_entry(9810)#>>'{onsite,piStatus}','required','Oral allocation needs evidence of a PI check');
select ok(pg_temp.onsite_entry(9819) ? 'onsite','Super Admin can inspect the private onsite readiness projection');
select ok(not (pg_temp.onsite_entry(9811) ? 'onsite'),'Committee progress omits restricted PI and material projection');
select ok(not (pg_temp.onsite_entry(9810,3) ? 'onsite'),'Absent published allocation yields no onsite projection');
select is(pg_temp.onsite_entry(9810,2)#>>'{onsite,piStatus}','not_required','Poster allocation does not assume oral PI rules');
select is(pg_temp.onsite_event(9811,'assign',pg_temp.onsite_assign(3,9813)),'allocation_required','An unpublished allocation cannot acquire a faculty packet');
select is(pg_temp.onsite_event(9811,'assign',pg_temp.onsite_assign(1,9813)),'pi_required','An unverified oral entry cannot be assigned');
select is(pg_temp.onsite_staff(9811,'verify_oral_pi',pg_temp.onsite_pi(0,9812)),'denied','Judging committee cannot establish a PI match');
select is(pg_temp.onsite_staff(9817,'verify_oral_pi',pg_temp.onsite_pi(0,9812)),'denied','Finance cannot establish a PI match');
select is(pg_temp.onsite_staff(9810,'verify_oral_pi',pg_temp.onsite_pi(0,9816)),'invalid','Another edition’s physician does not match this faculty roster');
select is(pg_temp.onsite_staff(9810,'verify_oral_pi',pg_temp.onsite_pi(0,null),pg_temp.onsite_key(150)),
 'updated','Science explicitly verifies no match against the known current roster');
select is(pg_temp.onsite_staff(9810,'verify_oral_pi',pg_temp.onsite_pi(0,null),pg_temp.onsite_key(150)),'updated','Exact PI verification replay is idempotent');
select is(pg_temp.onsite_entry(9810)#>>'{onsite,piStatus}','no_match','A current no-match record clears this check');
select is(pg_temp.onsite_event(9811,'assign',pg_temp.onsite_assign(1,9813)),'assigned','Eligible doctor can judge an explicitly verified oral entry');
select is((select allocation_id from msrc_research_event.assignments where id=pg_temp.onsite_assignment(1,9813)),pg_temp.onsite_key(31),'New assignment is pinned to the current published allocation');
select is(pg_temp.onsite_list(9813,'judge_queue')#>'{assignments,0,approvedFiles}','[]'::jsonb,'A clean file is not automatically shared');
select is(pg_temp.onsite_download(9813,9813,51)->>'state','not_found','Clean but unapproved file cannot stream');
select is(pg_temp.onsite_staff(9811,'share_judge_material',pg_temp.onsite_attachment()||jsonb_build_object('fileId',pg_temp.onsite_key(51))),
 'denied','Ordinary committee cannot share applicant files');
select is(pg_temp.onsite_staff(9810,'share_judge_material',pg_temp.onsite_attachment()||jsonb_build_object('fileId',pg_temp.onsite_key(51)),pg_temp.onsite_key(151)),
 'updated','Staff explicitly approves this clean file version');
select is(pg_temp.onsite_staff(9810,'share_judge_material',pg_temp.onsite_attachment()||jsonb_build_object('fileId',pg_temp.onsite_key(51)),pg_temp.onsite_key(151)),
 'updated','Exact file approval retry creates no duplicate grant');
select ok(pg_temp.onsite_list(9813,'judge_queue')#>'{assignments,0,approvedFiles}' @>
 jsonb_build_array(jsonb_build_object('id',pg_temp.onsite_key(51),'name','synthetic-1.pdf','size',20,'mime','application/pdf')),
 'Assigned nonconflicted physician sees only approved file metadata');
select ok(pg_temp.onsite_list(9813,'judge_queue')::text !~ 'PI PRIVATE|PI CANARY|Synthetic pre-event secret|msrc-research-final-materials|object_path',
 'Judge packet omits PI evidence, storage targets and the pre-event record');
select ok(pg_temp.onsite_download(9813,9813,51) @> '{"state":"available","size":20,"mime":"application/pdf"}','Server can stream the approved exact file for assigned current faculty');
select is(pg_temp.onsite_download(9814,9813,51)->>'state','not_found','Other doctor cannot borrow this assignment or file ID');
select is(pg_temp.onsite_download(9816,9813,51)->>'state','not_found','Doctor from another edition cannot stream');
select is(pg_temp.onsite_download(9810,9813,51)->>'state','not_found','Scientific oversight confers no faculty identity');
select is(pg_temp.onsite_download(9790,9813,51)->>'state','not_found','Participant claims cannot use a faculty stream');
select is(pg_temp.onsite_event(9813,'judge',pg_temp.onsite_card(1,9813,1)),'updated','Assigned physician independently completes a scorecard');
select is(jsonb_array_length(msrc_research_event.basis('msrc-2027','event-category')),1,'Eligible scorecard contributes to the category basis');

select pg_temp.registration_staff_fixture(9818,'msrc-2027','facultyJudge');
select is(pg_temp.onsite_entry(9810)#>>'{onsite,piStatus}','stale','A roster change invalidates a previous no-match verification');
select is(pg_temp.onsite_list(9813,'judge_queue')->'assignments','[]'::jsonb,'Stale PI verification conceals the assignment packet as well as files');
select is(pg_temp.onsite_download(9813,9813,51)->>'state','not_found','Stale no-match faculty access fails closed');
select is(pg_temp.onsite_event(9813,'judge',pg_temp.onsite_card(1,9813,2)),'pi_required','An old page cannot amend cards after no-match evidence stales');
select is(jsonb_array_length(msrc_research_event.basis('msrc-2027','event-category')),0,'Stale oral card no longer counts toward award basis');
select is(pg_temp.onsite_staff(9810,'verify_oral_pi',pg_temp.onsite_pi(0,9813)),'conflict','A competing correction cannot replace a newer PI record');
select is(pg_temp.onsite_staff(9810,'verify_oral_pi',pg_temp.onsite_pi(1,9813)),'updated','Science can correct the PI record to an exact faculty member');
select is(pg_temp.onsite_entry(9810)#>>'{onsite,piStatus}','matched','Staff sees verification state without PI identity or evidence');
select is(pg_temp.onsite_entry(9810)#>>'{onsite,piVerificationVersion}','2','Correction advances PI verification independently of immutable abstract version');
select ok(pg_temp.onsite_entry(9810)::text !~ 'PI PRIVATE EVIDENCE CANARY|piActorId','Even staff list does not disclose the private source text or PI identity');
select is(pg_temp.onsite_event(9811,'assign',pg_temp.onsite_assign(1,9813)),'coi','A matched PI cannot judge their own oral presentation');
select is(pg_temp.onsite_download(9813,9813,51)->>'state','not_found','A later PI match immediately denies a previously permitted file');
select is(pg_temp.onsite_event(9813,'judge',pg_temp.onsite_card(1,9813,2)),'coi','A later PI match denies a previously permitted card');
select ok(pg_temp.onsite_entry(9811)->'assignments' @> '[{"requiresReassignment":true}]','Scoped committee can see the need for repair without PI details');
select is(pg_temp.onsite_event(9811,'reassign',pg_temp.onsite_reassign(1,9813,9814)),'assigned','Committee can replace an ineligible judge explicitly');
select is(pg_temp.onsite_event(9811,'reassign',pg_temp.onsite_reassign(1,9813,9815)),'locked','One former assignment cannot be replaced twice');
select is((select status from msrc_research_event.assignments where id=pg_temp.onsite_assignment(1,9813)),'withdrawn','Repaired ineligible assignment remains private history');
select is((select count(*) from msrc_research_event.scorecard_versions where assignment_id=pg_temp.onsite_assignment(1,9813)),2::bigint,
 'A correction preserves both the earlier completed card and the withdrawal record');
select is(pg_temp.onsite_download(9814,9814,51)->>'state','available','Replacement assigned to the same allocation inherits only existing approved materials');

select pg_temp.onsite_object(52,2);
select is(pg_temp.onsite_staff(9810,'share_judge_material',pg_temp.onsite_attachment()||jsonb_build_object('fileId',pg_temp.onsite_key(52))),
 'not_found','A pending replacement cannot be shared');
select is(pg_temp.onsite_download(9814,9814,51)->>'state','available','Pending replacement leaves earlier approved clean bytes current');
insert into msrc_research_event.material_scan_results(file_id,verdict,content_hash) values(pg_temp.onsite_key(52),'clean',repeat('b',64));
select is(pg_temp.onsite_list(9814,'judge_queue')#>'{assignments,0,approvedFiles}','[]'::jsonb,'New clean bytes require a fresh explicit staff approval');
select is(pg_temp.onsite_download(9814,9814,51)->>'state','not_found','Old shared file stops streaming at replacement promotion');
select is(pg_temp.onsite_staff(9819,'share_judge_material',pg_temp.onsite_attachment()||jsonb_build_object('fileId',pg_temp.onsite_key(52))),
 'updated','Super Admin can share the exact replacement version');
select is(pg_temp.onsite_download(9814,9814,52)->>'state','available','Replacement streams only after its own approval');
select is(pg_temp.onsite_staff(9810,'unshare_judge_material',pg_temp.onsite_attachment()||jsonb_build_object('fileId',pg_temp.onsite_key(52))),
 'updated','Staff can revoke faculty access independently of owner release');
select is(pg_temp.onsite_download(9814,9814,52)->>'state','not_found','A revoked approval is denied by the next request');
select is(pg_temp.onsite_staff(9810,'share_judge_material',pg_temp.onsite_attachment()||jsonb_build_object('fileId',pg_temp.onsite_key(52))),
 'updated','A fresh explicit approval can restore access');
update storage.objects set version=gen_random_uuid()::text where id=pg_temp.onsite_key(82);
select is(pg_temp.onsite_download(9814,9814,52)->>'state','not_found','Changed Storage version cannot stream as the approved bytes');
update storage.objects set version=pg_temp.onsite_key(102)::text where id=pg_temp.onsite_key(82);

insert into msrc_research_event.settings_versions select 'msrc-2027',99,jsonb_set(value,'{lockAt}',to_jsonb(clock_timestamp()-interval '1 minute')) from onsite_settings;
update msrc_research_event.assignments set settings_version=99 where id=pg_temp.onsite_assignment(1,9814);
select is(pg_temp.onsite_list(9814,'judge_queue')#>>'{assignments,0,scoreLocked}','true','Queue reports actual frozen score cutoff');
select is(pg_temp.onsite_event(9814,'judge',pg_temp.onsite_card(1,9814,1)),'locked','Frozen assignment cutoff controls writes despite a later live settings clock');
select is(pg_temp.onsite_download(9814,9814,52)->>'state','available','Closing the scorecard does not silently revoke approved file access');
select is(pg_temp.onsite_event(9814,'conflict',jsonb_build_object(
 'assignmentId',pg_temp.onsite_assignment(1,9814),'expectedVersion',1,'reason','Synthetic late discovery')),'updated','Faculty may still recuse after score cutoff');
select is(pg_temp.onsite_download(9814,9814,52)->>'state','not_found','Recusal removes file access immediately');
select is(pg_temp.onsite_list(9814,'judge_queue')->'assignments','[]'::jsonb,'Recusal removes the packet from the live queue');
select is(pg_temp.onsite_event(9814,'judge',pg_temp.onsite_card(1,9814,2)),'denied','Recused doctor cannot post a score even with the latest version');
select is(pg_temp.onsite_event(9811,'reassign',pg_temp.onsite_reassign(1,9814,9815)),'assigned','A recused doctor can be replaced within the live assignment window');
select is(pg_temp.onsite_download(9815,9815,52)->>'state','available','Current faculty grant permits access before revocation');
update msrc_authorization.role_grants set state='revoked',revoked_at=clock_timestamp(),revocation_reason='Synthetic access withdrawal'
 where actor_id=pg_temp.registration_actor(9815) and edition_key='msrc-2027' and role_name='facultyJudge';
select is(pg_temp.onsite_download(9815,9815,52)->>'state','not_found','Revoked faculty access is denied even with an old assignment identifier');
select is(pg_temp.onsite_event(9815,'judge',pg_temp.onsite_card(1,9815,1)),'denied','Old session cannot post a new score after faculty revocation');

insert into msrc_research_event.categories values(pg_temp.onsite_key(2),1,'event-category');
insert into msrc_research_event.assignments(id,edition_key,submission_id,submission_version,category_id,judge_id,settings_version)
 values(pg_temp.onsite_key(70),'msrc-2027',pg_temp.onsite_key(2),1,'event-category',pg_temp.registration_actor(9812),1);
select is(pg_temp.onsite_list(9812,'judge_queue')->'assignments','[]'::jsonb,'Legacy unbound assignment cannot assume eligibility for current published format');
select is(pg_temp.onsite_event(9811,'reassign',pg_temp.onsite_reassign(2,9812,9812)),'assigned','Poster assignment can be repaired without inferring oral PI identity');
select is(jsonb_array_length(pg_temp.onsite_list(9812,'judge_queue')->'assignments'),1,'The visibly current poster assignment is eligible');
select is(pg_temp.onsite_event(9810,'allocate',pg_temp.onsite_base(2)||'{"format":"poster"}'),'prepared','Staff can prepare a replacement allocation');
select is(jsonb_array_length(pg_temp.onsite_list(9812,'judge_queue')->'assignments'),1,'A pending allocation draft preserves the current faculty packet');
select is(pg_temp.onsite_event(9810,'publish_allocation',pg_temp.onsite_base(2)||jsonb_build_object('allocationId',(
 select id from msrc_research_event.allocations where submission_id=pg_temp.onsite_key(2) order by created_at desc,id desc limit 1))),
 'published','Explicit presentation replacement takes effect');
select is(pg_temp.onsite_list(9812,'judge_queue')->'assignments','[]'::jsonb,'Older assignment cannot follow the replaced format');
select is(pg_temp.onsite_event(9812,'judge',pg_temp.onsite_card(2,9812,1)),'conflict','A stale screen cannot score the replaced allocation');
update msrc_research_event.settings set configuration=jsonb_set(configuration,'{lockAt}',to_jsonb(clock_timestamp()-interval '1 minute'))
 where edition_key='msrc-2027';
select is(pg_temp.onsite_event(9811,'reassign',pg_temp.onsite_reassign(2,9812,9815)),'closed','Committee cannot silently extend the assignment cutoff');
select ok(msrc_abstracts.retention_preview('msrc-2027',now())#>'{counts,event}' @>
 '{"oralPiVerifications":2,"judgeMaterialGrants":4,"judgeAssignmentReplacements":3}','Retention inventory includes private PI, material grant and reassignment revisions');
select throws_ok($$update msrc_research_event.oral_pi_verifications set evidence='changed'$$,'55000',null,'PI verification revisions are immutable');
select throws_ok($$delete from msrc_research_event.judge_material_grants$$,'55000',null,'File authorization revisions are immutable');

update msrc_research_event.settings set configuration=(select value from onsite_settings) where edition_key='msrc-2027';
select is(pg_temp.onsite_event(9811,'reassign',pg_temp.onsite_reassign(1,9815,9818)),'assigned','A current replacement can be assigned before operational closeout');
select is(pg_temp.onsite_download(9818,9818,52)->>'state','available','Current judge can request approved bytes before closeout');
select is(pg_temp.onsite_event(9818,'judge',pg_temp.onsite_card(1,9818,1)),'updated','Current judge submits the last award-basis scorecard');
select pg_temp.abstract_claims(9810);
select is(public.msrc_staff_research_access_closeout('msrc-2027','close_research_access',
 '{"reason":"Synthetic conference closeout","confirmation":true}',pg_temp.onsite_key(220))->>'state','updated','Organizer closes the conference assignment stage');
select ok((pg_temp.onsite_list(9810)#>>'{closeout,closedAt}')::timestamptz<=clock_timestamp(),'Staff sees the exact saved closeout time');
select ok(not (pg_temp.onsite_list(9811) ? 'closeout'),'Committee does not receive the private action control');
select is(pg_temp.onsite_list(9818,'judge_queue'),'{"state":"closed"}'::jsonb,'Same assigned doctor cannot see an old judging packet');
select is(pg_temp.onsite_download(9818,9818,52)->>'state','not_found','An old permitted attachment request is denied after closure');
select is(pg_temp.onsite_event(9818,'judge',pg_temp.onsite_card(1,9818,2)),'closed','Judge cannot edit the closed scorecard');
select is(pg_temp.onsite_event(9818,'conflict',jsonb_build_object('assignmentId',pg_temp.onsite_assignment(1,9818),
 'expectedVersion',2,'reason','Synthetic late conflict')),'closed','Closed access also blocks judge assignment changes');
select is(jsonb_array_length(msrc_research_event.basis('msrc-2027','event-category')),1,'Closeout preserves the completed score for awards');
select is(public.msrc_research_event_me('msrc-2027',pg_temp.registration_claims(9790))#>>'{entries,0,presentationFormat}','oral',
 'The owner still sees their published research receipt');
select ok(not has_function_privilege('service_role','msrc_research_event.msrc_research_judge_material_read(text,jsonb,uuid,uuid)','EXECUTE'),
 'The server transport cannot call the unguarded exact-file implementation');
select throws_ok($$delete from msrc_research_event.access_closeout$$,'55000',null,'Closeout event cannot be undone through a row mutation');
select * from finish();
rollback;
