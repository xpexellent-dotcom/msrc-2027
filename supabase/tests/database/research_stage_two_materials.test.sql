-- ABS-14/15 and SEC-03/04. All fixtures roll back, including object metadata.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql

update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
update msrc_staff.policy set enabled=true,email_daily_limit=1000;
insert into msrc_authorization.edition_config(edition_key) values('msrc-2027'),('synthetic-material-other');
select pg_temp.registration_fixture(n,'msrc-2027') from generate_series(9771,9774) n;
select pg_temp.registration_staff_fixture(9780,'msrc-2027','scientificAdministrator');
select pg_temp.registration_staff_fixture(9781,'msrc-2027','judgingCommittee');
select pg_temp.registration_staff_fixture(9782,'msrc-2027','facultyJudge');
select pg_temp.registration_staff_fixture(9783,'synthetic-material-other','scientificAdministrator');
insert into msrc_abstracts.settings(edition_key,version,configuration) values('msrc-2027',1,pg_temp.abstract_settings());
insert into msrc_abstracts.settings_versions values('msrc-2027',1,pg_temp.abstract_settings());
insert into msrc_research_event.settings(edition_key,version,configuration,enabled,evidence_ready)
 values('msrc-2027',1,msrc_research_event.defaults(),true,true);
insert into msrc_research_event.settings_versions values('msrc-2027',1,msrc_research_event.defaults());

-- PostgreSQL without Supabase Storage uses only the narrow read contract.
-- An Auth-only runner may already provide the identity columns on objects.
create table if not exists storage.buckets(id text primary key,name text not null,public boolean not null);
create table if not exists storage.objects(id uuid primary key);
alter table storage.objects add column if not exists bucket_id text,add column if not exists name text,
 add column if not exists version text,add column if not exists metadata jsonb;
insert into storage.buckets(id,name,public)
 values('msrc-research-final-materials','msrc-research-final-materials',false) on conflict(id) do nothing;

create function pg_temp.material_key(n integer) returns uuid language sql immutable as $$
 select ('e7d60000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.material_staff(a text,p jsonb default '{}',op uuid default gen_random_uuid(),staff integer default 9780)
 returns jsonb language plpgsql as $$begin
 perform pg_temp.abstract_claims(staff);
 return public.msrc_staff_research_materials('msrc-2027',a,p,op);
end$$;
create function pg_temp.material_owner(a text,p jsonb default '{}',op uuid default gen_random_uuid(),owner integer default 9771)
 returns jsonb language sql as $$
 select public.msrc_research_materials('msrc-2027',pg_temp.registration_claims(owner),a,p,op);
$$;
create function pg_temp.material_case(n integer default 1) returns jsonb language sql immutable as $$
 select jsonb_build_object('submissionId',pg_temp.material_key(n),'expectedVersion',1,'allocationId',pg_temp.material_key(30+n));
$$;
create function pg_temp.material_prepare(n integer default 1) returns jsonb language sql stable as $$
 select pg_temp.material_case(n)||jsonb_build_object(
  'deadline',to_char((now()+interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'instructionsEn','Submit the approved final presentation.','instructionsAr','أرسل العرض النهائي.',
  'deliverables','[{"key":"presentation","labelEn":"Presentation","labelAr":"العرض","formats":["pdf","pptx"],"maxBytes":50000},
   {"key":"notes","labelEn":"Notes","labelAr":"الملاحظات","formats":["docx"],"maxBytes":10000}]'::jsonb);
$$;
create function pg_temp.material_draft() returns uuid language sql as $$
 select (pg_temp.material_staff('list')#>>'{entries,0,draft,id}')::uuid;
$$;
create function pg_temp.material_request_id() returns uuid language sql as $$
 select (pg_temp.material_owner('list')#>>'{entries,0,request,id}')::uuid;
$$;
create function pg_temp.material_upload(v integer default 0,filename text default 'synthetic.pdf',mimetype text default 'application/pdf',bytes bigint default 20)
 returns jsonb language sql as $$
 select jsonb_build_object('requestId',pg_temp.material_request_id(),'deliverableKey','presentation',
  'expectedVersion',v,'name',filename,'mime',mimetype,'size',bytes);
$$;
create function pg_temp.material_slot() returns jsonb language sql as $$
 select pg_temp.material_owner('list')#>'{entries,0,request,deliverables,0}';
$$;
create temporary table material_test_data(key text primary key,value jsonb not null);
create function pg_temp.material_result(k text) returns jsonb language sql stable as $$
 select value from material_test_data where key=k;
$$;
create function pg_temp.material_file(k text) returns uuid language sql stable as $$
 select (pg_temp.material_result(k)->>'fileId')::uuid;
$$;
create function pg_temp.material_finalize(k text,op uuid default gen_random_uuid(),owner integer default 9771) returns jsonb language sql as $$
 select pg_temp.material_owner('finalize',jsonb_build_object('fileId',pg_temp.material_file(k),
  'expectedVersion',pg_temp.material_result(k)->'version'),op,owner);
$$;
create function pg_temp.material_object(k text,bytes bigint default 20,mimetype text default 'application/pdf') returns void language sql as $$
 insert into storage.objects(id,bucket_id,name,version,metadata)
 values(gen_random_uuid(),'msrc-research-final-materials',pg_temp.material_result(k)->>'path',gen_random_uuid()::text,
  jsonb_build_object('size',bytes,'mimetype',mimetype));
$$;
create function pg_temp.material_scan(k text,v text) returns jsonb language sql as $$
 select public.msrc_research_material_scan_finish('msrc-2027',pg_temp.material_file(k),
  (pg_temp.material_result(k)->>'leaseToken')::uuid,v,case when v<>'retry' then repeat('a',64) end);
$$;

insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.material_key(n),'msrc-2027',pg_temp.registration_actor(9770+n),1,pg_temp.abstract_document(),'accepted','SYNTHETIC-MATERIAL-'||n,12,clock_timestamp()
 from generate_series(1,3) n;
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,1 from msrc_abstracts.submissions where edition_key='msrc-2027';
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,actor_id,review_basis)
 select pg_temp.material_key(20+n),pg_temp.material_key(n),1,'accept','Private synthetic approval','Synthetic instructions',pg_temp.registration_actor(9780),'{}'::jsonb
 from generate_series(1,3) n;
insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id)
 values(pg_temp.material_key(65),'msrc-2027',array[pg_temp.material_key(21),pg_temp.material_key(22)],pg_temp.registration_actor(9780));
insert into msrc_abstracts.publications(decision_id,batch_id) select pg_temp.material_key(n),pg_temp.material_key(65) from generate_series(21,22) n;
insert into msrc_research_event.allocations(id,submission_id,submission_version,format,actor_id)
 select pg_temp.material_key(30+n),pg_temp.material_key(n),1,'oral',pg_temp.registration_actor(9780) from generate_series(1,3) n;
insert into msrc_research_event.allocation_publications
 values(pg_temp.material_key(31),pg_temp.registration_actor(9780),now()),(pg_temp.material_key(32),pg_temp.registration_actor(9780),now());

select ok(has_function_privilege('authenticated','public.msrc_staff_research_materials(text,text,jsonb,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.msrc_staff_research_materials(text,text,jsonb,uuid)','EXECUTE')
 and not has_function_privilege('service_role','public.msrc_staff_research_materials(text,text,jsonb,uuid)','EXECUTE'), 'Only staff sessions call staff RPC');
select ok(has_function_privilege('service_role','public.msrc_research_materials(text,jsonb,text,jsonb,uuid)','EXECUTE')
 and not has_function_privilege('authenticated','public.msrc_research_materials(text,jsonb,text,jsonb,uuid)','EXECUTE'),
 'Participant RPC accepts only server-bound claims');
select ok(has_function_privilege('service_role','public.msrc_research_material_scan_claim(text)','EXECUTE')
 and has_function_privilege('service_role','public.msrc_research_material_scan_finish(text,uuid,uuid,text,text)','EXECUTE')
 and not has_function_privilege('authenticated','public.msrc_research_material_scan_claim(text)','EXECUTE')
 and not has_function_privilege('authenticated','public.msrc_research_material_scan_finish(text,uuid,uuid,text,text)','EXECUTE'),
 'Application clients cannot claim or promote scanner work');
select ok((select count(*)=7 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class where oid in(
 'msrc_research_event.material_settings'::regclass,'msrc_research_event.material_requests'::regclass,'msrc_research_event.material_publications'::regclass,
 'msrc_research_event.material_files'::regclass,'msrc_research_event.material_receipts'::regclass,
 'msrc_research_event.material_scan_jobs'::regclass,'msrc_research_event.material_scan_results'::regclass)), 'All seven materials tables force RLS');
select is(pg_temp.material_staff('list')->>'uploadsEnabled','false','Existing event release does not enable file workflows');
select is(pg_temp.material_staff('prepare_request',pg_temp.material_prepare())->>'state','closed','Preparing a file request requires independent readiness');
select is(public.msrc_research_material_scan_claim('msrc-2027')->>'state','closed','Scanner is held independently by default');
insert into msrc_research_event.material_settings(edition_key,files_ready) values('msrc-2027',true);
select is(pg_temp.material_staff('list','{}',null,9781)->>'state','denied','Judging committee cannot access the materials desk');
select is(pg_temp.material_staff('list','{}',null,9782)->>'state','denied','Faculty judges receive no materials by default');
select is(pg_temp.material_staff('list','{}',null,9783)->>'state','denied','Another edition admin cannot enumerate materials');
select is(pg_temp.material_staff('prepare_request',pg_temp.material_prepare(3))->>'state','denied','An unpublished decision cannot get a final-material request');
select is(pg_temp.material_staff('prepare_request',pg_temp.material_prepare()||jsonb_build_object('allocationId',pg_temp.material_key(99)))->>'state','conflict',
 'A request must refer to the published current allocation');
select is(pg_temp.material_staff('prepare_request',pg_temp.material_prepare()||'{"deliverables":[]}'::jsonb)->>'state','invalid','A request needs at least one output');
select is(pg_temp.material_staff('prepare_request',pg_temp.material_prepare()||'{"deliverables":[
 {"key":"bad","labelEn":"Bad","labelAr":"خطأ","formats":["docm"],"maxBytes":50001}]}'::jsonb)->>'state','invalid','Macro-enabled formats are excluded');
select is(pg_temp.material_staff('prepare_request',pg_temp.material_prepare()||'{"deliverables":[
 {"key":"pdf","labelEn":"PDF","labelAr":"نسخة","formats":["pdf"],"maxBytes":50000001}]}'::jsonb)->>'state','invalid','Configured bytes cannot exceed the file maximum');
select is(pg_temp.material_staff('prepare_request',pg_temp.material_prepare(),pg_temp.material_key(110))->>'state','prepared','Admin saves a private bilingual draft');
select is(pg_temp.material_staff('prepare_request',pg_temp.material_prepare(),pg_temp.material_key(110))->>'state','prepared','Exact draft retry is durable');
select is(pg_temp.material_owner('list')->'entries','[]'::jsonb,'A private request is absent from the owner portal');
select is(pg_temp.material_staff('prepare_request',pg_temp.material_prepare()||'{"instructionsEn":"Updated."}'::jsonb)->>'state','prepared','A changed request makes a new draft');
select is(pg_temp.material_staff('publish_request',pg_temp.material_case()||jsonb_build_object('requestId',(
 select id from msrc_research_event.material_requests order by created_at,id limit 1)))->>'state','conflict','Only the latest draft can publish');
select is(pg_temp.material_staff('publish_request',pg_temp.material_case()||jsonb_build_object('requestId',pg_temp.material_draft()),pg_temp.material_key(111))->>'state',
 'published','Admin explicitly publishes the draft');
select ok(pg_temp.material_owner('list')#>'{entries,0,request}' @> '{"instructionsEn":"Updated.","open":true}', 'Owner sees the published text and open window');
select is(jsonb_array_length(pg_temp.material_owner('list')#>'{entries,0,request,deliverables}'),2,'Two configured files have independent slots');
select is(pg_temp.material_owner('list','{}',null,9774)->'entries','[]'::jsonb,'Unrelated owner cannot enumerate a published request');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload(),gen_random_uuid(),9774)->>'state','denied','Guessed request ID grants no reservation');

select is(pg_temp.material_owner('reserve',pg_temp.material_upload(0,'payload.pdf','application/octet-stream'))->>'state','invalid','Mismatched file MIME is rejected');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload(0,'folder/payload.pdf'))->>'state','invalid','Filename cannot be an object path');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload(0,'.pptx','application/vnd.openxmlformats-officedocument.presentationml.presentation'))->>'state',
 'invalid','Extension alone is not an accepted filename');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload(0,'synthetic.pdf','application/pdf',50001))->>'state','invalid','File must fit the deliverable-specific bound');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload()||'{"deliverableKey":"notes"}'::jsonb)->>'state','invalid','Each slot enforces its own format allowlist');
insert into material_test_data values('v1',pg_temp.material_owner('reserve',pg_temp.material_upload(),pg_temp.material_key(112)));
select ok(pg_temp.material_result('v1') @> '{"state":"reserved","version":1,"bucket":"msrc-research-final-materials"}','Owner obtains a versioned private reservation');
select is(pg_temp.material_result('v1')->>'path',pg_temp.material_request_id()::text||'/'||pg_temp.material_file('v1')::text||'.pdf',
 'Storage path uses only generated IDs and canonical extension');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload(),pg_temp.material_key(112)),pg_temp.material_result('v1'),'Reserve retries return the current reservation');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload(0,'different.pdf'),pg_temp.material_key(112))->>'state','conflict','Operation reuse cannot alter bytes metadata');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload())->>'state','conflict','A concurrent stale reserve cannot create the same version');
select is(pg_temp.material_finalize('v1',gen_random_uuid(),9774)->>'state','denied','Other owner cannot finalize a reserved file');
select is(pg_temp.material_finalize('v1')->>'state','unavailable','An absent object cannot create a receipt');
select pg_temp.material_object('v1',21);
select is(pg_temp.material_finalize('v1')->>'state','unavailable','Size-mismatched Storage object cannot create a receipt');
update storage.objects set metadata='{"size":20,"mimetype":"application/octet-stream"}' where name=pg_temp.material_result('v1')->>'path';
select is(pg_temp.material_finalize('v1')->>'state','unavailable','MIME-mismatched Storage object cannot create a receipt');
update storage.objects set metadata='{"size":20,"mimetype":"application/pdf"}' where name=pg_temp.material_result('v1')->>'path';
insert into material_test_data values('receipt1',pg_temp.material_finalize('v1',pg_temp.material_key(113)));
select ok(pg_temp.material_result('receipt1') @> '{"state":"submitted","version":1}'
 and pg_temp.material_result('receipt1')->>'finalizedAt' ~ 'T[0-9:]{8}[.][0-9]{3}Z$', 'Finalization stores a server-timed durable receipt');
select is(pg_temp.material_finalize('v1',pg_temp.material_key(113)),pg_temp.material_result('receipt1'),'Exact finalize retry returns the receipt');
select is(pg_temp.material_finalize('v1')->>'state','locked','A distinct operation cannot finalize twice');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload(),pg_temp.material_key(112))->>'state','locked','A finalized version cannot obtain another upload URL');
select is(pg_temp.material_slot()#>>'{latest,state}','pending','A valid received file must wait for the scanner');
select is(pg_temp.material_owner('file_read',jsonb_build_object('fileId',pg_temp.material_file('v1')))->>'state','not_found','Quarantined file has no applicant download');
select ok(position('object' in pg_temp.material_owner('list')::text)=0 and position('msrc-research-final-materials' in pg_temp.material_owner('list')::text)=0,
 'Applicant list omits all raw paths and identifiers of Storage objects');
insert into material_test_data values('scan1',public.msrc_research_material_scan_claim('msrc-2027'));
select ok(pg_temp.material_result('scan1') @> '{"state":"claimed","size":20,"format":"pdf"}','Trusted worker leases the exact pinned object');
select is(public.msrc_research_material_scan_claim('msrc-2027')->>'state','empty','An active lease excludes concurrent worker claims');
select is(public.msrc_research_material_scan_finish('msrc-2027',pg_temp.material_file('v1'),gen_random_uuid(),'clean',repeat('a',64))->>'state','conflict',
 'A guessed lease cannot promote the file');
select is(pg_temp.material_scan('scan1','clean')->>'state','updated','Trusted clean result promotes matching finalized bytes');
select is(pg_temp.material_scan('scan1','clean')->>'state','updated','Exact terminal scanner completion can retry');
select is(pg_temp.material_scan('scan1','rejected')->>'state','conflict','Terminal scan result cannot be overwritten');
select is(pg_temp.material_slot()#>>'{clean,state}','clean','Verified file is the effective delivered material');
select is(pg_temp.material_staff('file_read',jsonb_build_object('fileId',pg_temp.material_file('v1')))->>'state','available','Authorized staff can request clean download');
select is(pg_temp.material_owner('file_read',jsonb_build_object('fileId',pg_temp.material_file('v1')))->>'state','available','Owner can request clean download');
select is(pg_temp.material_owner('file_read',jsonb_build_object('fileId',pg_temp.material_file('v1')),null,9774)->>'state','not_found','Clean status grants no cross-owner download');

insert into material_test_data values('v2',pg_temp.material_owner('reserve',pg_temp.material_upload(1,'replacement.pdf')));
select pg_temp.material_object('v2');
select is(pg_temp.material_finalize('v2')->>'state','submitted','Owner can version a replacement while the request is open');
select is(pg_temp.material_slot()#>>'{clean,id}',pg_temp.material_file('v1')::text,'Pending replacement preserves last verified material');
insert into material_test_data values('scan2',public.msrc_research_material_scan_claim('msrc-2027'));
select is(pg_temp.material_scan('scan2','rejected')->>'state','updated','Trusted failed content check records remediation');
select is(pg_temp.material_slot()#>>'{latest,state}','rejected','Owner sees the rejected replacement status');
select is(pg_temp.material_slot()#>>'{clean,id}',pg_temp.material_file('v1')::text,'Rejected file does not supersede verified material');

insert into material_test_data values('v3',pg_temp.material_owner('reserve',pg_temp.material_upload(2,'final.pdf')));
select pg_temp.material_object('v3');
select is(pg_temp.material_finalize('v3')->>'state','submitted','A rejected file can be replaced before deadline');
insert into material_test_data values('scan3',public.msrc_research_material_scan_claim('msrc-2027'));
select is(pg_temp.material_scan('scan3','retry')->>'state','retry','Transient scanner errors schedule a durable retry');
select is(public.msrc_research_material_scan_claim('msrc-2027')->>'state','empty','A retry has a database backoff');
update msrc_research_event.material_scan_jobs set eligible_at=clock_timestamp()-interval '1 second' where file_id=pg_temp.material_file('v3');
insert into material_test_data values('scan3b',public.msrc_research_material_scan_claim('msrc-2027'));
select is(pg_temp.material_scan('scan3','clean')->>'state','conflict','A previous lease cannot report on a retry');
select is(pg_temp.material_scan('scan3b','clean')->>'state','updated','The re-leased clean file replaces the previous approval');
select is(pg_temp.material_slot()#>>'{clean,id}',pg_temp.material_file('v3')::text,'Newest clean version becomes the effective material');
select is(pg_temp.material_owner('file_read',jsonb_build_object('fileId',pg_temp.material_file('v1')))->>'state','not_found','Superseded clean version has no direct download');
update storage.objects set version=gen_random_uuid()::text where name=pg_temp.material_result('v3')->>'path';
select is(pg_temp.material_owner('file_read',jsonb_build_object('fileId',pg_temp.material_file('v3')))->>'state','not_found','Clean download is bound to the exact Storage object version');
update storage.objects set version=(select object_version from msrc_research_event.material_receipts where file_id=pg_temp.material_file('v3'))
 where name=pg_temp.material_result('v3')->>'path';

update msrc_research_event.material_settings set files_ready=false where edition_key='msrc-2027';
select is(pg_temp.material_owner('list')#>>'{entries,0,request,open}','false','Closing writes leaves the published request and receipts visible');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload(3,'blocked.pdf'))->>'state','closed','New reservations fail when the workflow is closed');
select is(pg_temp.material_owner('file_read',jsonb_build_object('fileId',pg_temp.material_file('v3')))->>'state','available','Closure keeps the latest valid owner download');
select is(pg_temp.material_finalize('v1',pg_temp.material_key(113)),pg_temp.material_result('receipt1'),'Finalized receipt can replay after closure');
select is((select status from msrc_abstracts.submissions where id=pg_temp.material_key(1)),'accepted','Versioned materials do not change scientific acceptance');
select ok(msrc_abstracts.retention_preview('msrc-2027',now())#>'{counts,event}' @>
 '{"materialSettings":1,"materialRequests":2,"materialPublications":1,"materialFiles":3,"materialReceipts":3,"materialScanJobs":3,"materialScanResults":3}',
 'Retention inventory covers the material request and all submitted and scanned revisions');

update msrc_research_event.material_settings set files_ready=true where edition_key='msrc-2027';
insert into material_test_data values('v4',pg_temp.material_owner('reserve',pg_temp.material_upload(3,'retry-later.pdf')));
select pg_temp.material_object('v4');
select is(pg_temp.material_finalize('v4')->>'state','submitted','A new replacement records its own receipt');
insert into material_test_data values('scan4',public.msrc_research_material_scan_claim('msrc-2027'));
update msrc_research_event.material_scan_jobs set lease_until=clock_timestamp()-interval '1 second' where file_id=pg_temp.material_file('v4');
select is(pg_temp.material_scan('scan4','clean')->>'state','conflict','An expired lease cannot finish its scan');
insert into material_test_data values('scan4b',public.msrc_research_material_scan_claim('msrc-2027'));
update msrc_research_event.material_scan_jobs set lease_until=clock_timestamp()-interval '1 second' where file_id=pg_temp.material_file('v4');
insert into material_test_data values('scan4c',public.msrc_research_material_scan_claim('msrc-2027'));
select is(pg_temp.material_scan('scan4c','retry')->>'state','failed','The third failed attempt reaches terminal scanner failure');
select is(pg_temp.material_slot()#>>'{latest,state}','failed','A terminal transport failure is visible without promoting bytes');
select is(pg_temp.material_slot()#>>'{clean,id}',pg_temp.material_file('v3')::text,'Scanner exhaustion preserves the previous verified file');

insert into material_test_data values('v5',pg_temp.material_owner('reserve',pg_temp.material_upload(4,'prior-replacement.pdf')));
select pg_temp.material_object('v5');
select is(pg_temp.material_finalize('v5')->>'state','submitted','A pending replacement can be re-versioned');
insert into material_test_data values('scan5',public.msrc_research_material_scan_claim('msrc-2027'));
insert into material_test_data values('v6',pg_temp.material_owner('reserve',pg_temp.material_upload(5,'new-replacement.pdf')));
select pg_temp.material_object('v6');
select is(pg_temp.material_finalize('v6')->>'state','submitted','A newer version can finalize while the previous one scans');
insert into material_test_data values('scan6',public.msrc_research_material_scan_claim('msrc-2027'));
select is(pg_temp.material_scan('scan6','clean')->>'state','updated','Newer version can scan first');
select is(pg_temp.material_scan('scan5','clean')->>'state','updated','An older leased file has its own durable scan result');
select is(pg_temp.material_slot()#>>'{clean,id}',pg_temp.material_file('v6')::text,'Out-of-order scan jobs cannot regress the effective version');

insert into material_test_data values('v7',pg_temp.material_owner('reserve',pg_temp.material_upload(6,'changed-storage.pdf')));
select pg_temp.material_object('v7');
select is(pg_temp.material_finalize('v7')->>'state','submitted','The version under the generated reservation can finalize');
insert into material_test_data values('scan7',public.msrc_research_material_scan_claim('msrc-2027'));
update storage.objects set version=gen_random_uuid()::text where name=pg_temp.material_result('v7')->>'path';
select is(pg_temp.material_scan('scan7','clean')->>'state','failed','Object identity changed after claim cannot be promoted');
select is(pg_temp.material_slot()#>>'{clean,id}',pg_temp.material_file('v6')::text,'Changed Storage bytes do not replace the last approved version');

-- Simulate records that predate the current clock with two independent slots.
-- This fixes the cutoff deterministically without sleeping inside the suite.
insert into msrc_research_event.material_requests(id,allocation_id,deadline,instructions_en,instructions_ar,deliverables,actor_id,created_at)
 values(pg_temp.material_key(50),pg_temp.material_key(32),clock_timestamp()-interval '1 hour','Expired test','اختبار',
 pg_temp.material_prepare()->'deliverables',pg_temp.registration_actor(9780),clock_timestamp()-interval '3 hours');
insert into msrc_research_event.material_publications values(pg_temp.material_key(50),pg_temp.registration_actor(9780),clock_timestamp()-interval '2 hours');
insert into msrc_research_event.material_files(id,request_id,deliverable_key,version,format,name,object_path,mime,byte_size,actor_id,reserved_at)
 values(pg_temp.material_key(51),pg_temp.material_key(50),'presentation',1,'pdf','received.pdf','expired-test/received.pdf','application/pdf',20,
  pg_temp.registration_actor(9772),clock_timestamp()-interval '2 hours'),
 (pg_temp.material_key(52),pg_temp.material_key(50),'presentation',2,'pdf','unfinalized.pdf','expired-test/unfinalized.pdf','application/pdf',20,
  pg_temp.registration_actor(9772),clock_timestamp()-interval '2 hours');
insert into storage.objects(id,bucket_id,name,version,metadata)
 values(pg_temp.material_key(81),'msrc-research-final-materials','expired-test/received.pdf',pg_temp.material_key(83)::text,'{"size":20,"mimetype":"application/pdf"}'),
 (pg_temp.material_key(82),'msrc-research-final-materials','expired-test/unfinalized.pdf',pg_temp.material_key(84)::text,'{"size":20,"mimetype":"application/pdf"}');
insert into msrc_research_event.material_receipts values(pg_temp.material_key(51),pg_temp.material_key(81),pg_temp.material_key(83)::text,clock_timestamp()-interval '90 minutes');
insert into msrc_research_event.material_scan_jobs(file_id,edition_key) values(pg_temp.material_key(51),'msrc-2027');
select is(pg_temp.material_owner('list','{}',null,9772)#>>'{entries,0,request,open}','false','The deadline closes owner controls using database time');
select is(pg_temp.material_owner('reserve',pg_temp.material_upload(2)||jsonb_build_object('requestId',pg_temp.material_key(50)),gen_random_uuid(),9772)->>'state',
 'expired','An elapsed deadline is distinct from the readiness hold');
select is(pg_temp.material_owner('finalize',jsonb_build_object('fileId',pg_temp.material_key(52),'expectedVersion',2),gen_random_uuid(),9772)->>'state',
 'expired','Bytes uploaded for a reservation do not substitute for pre-deadline finalization');
insert into material_test_data values('scan_late',public.msrc_research_material_scan_claim('msrc-2027'));
select is(pg_temp.material_file('scan_late'),pg_temp.material_key(51),'The trusted scanner can finish a timely receipt after cutoff');
select is(pg_temp.material_scan('scan_late','clean')->>'state','updated','Scanning chronology does not invalidate a timely receipt');
select is(pg_temp.material_owner('file_read',jsonb_build_object('fileId',pg_temp.material_key(51)),null,9772)->>'state',
 'available','The effective presentation remains downloadable after cutoff');
select ok(not exists(select 1 from msrc_research_event.material_scan_jobs where file_id=pg_temp.material_key(52)),
 'A late finalize cannot schedule work for the uploaded object');
select ok((select count(*)>0 and bool_and(actor_id is null and session_id is null)
 from msrc_research_event.audit where event like 'material.scan_%'), 'Scanner audit identifies trusted service actions independently of any request claims');

select throws_ok($$update msrc_research_event.material_receipts set finalized_at=clock_timestamp()$$,'55000',null,'A finalized receipt cannot be revised');
select is((select count(*) from msrc_outbox.messages),0::bigint,'This slice creates no delivery jobs');

select * from finish();
rollback;
