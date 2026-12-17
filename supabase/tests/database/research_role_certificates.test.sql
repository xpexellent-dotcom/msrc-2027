-- CRT-03/04. Research roles remain independent from general attendance and awards.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir ../support/registration-fixtures.psql
\ir ../support/abstract-fixtures.psql

update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
update msrc_staff.policy set enabled=true,email_daily_limit=1000;
select pg_temp.registration_settings('msrc-2027');
update msrc_registration.settings set conference_days=array[date '2040-01-01',date '2040-01-02'] where edition_key='msrc-2027';
select pg_temp.registration_fixture(n,'msrc-2027') from generate_series(9841,9844) n;
select pg_temp.registration_staff_fixture(9850,'msrc-2027','scientificAdministrator');
select pg_temp.registration_staff_fixture(9851,'msrc-2027');
select pg_temp.registration_staff_fixture(9852,'msrc-2027','abstractReviewer');
select pg_temp.registration_staff_fixture(9853,'msrc-2027','abstractReviewer');
select pg_temp.registration_staff_fixture(9854,'msrc-2027','registrationWorkshopAdministrator');
select pg_temp.registration_staff_fixture(9855,'msrc-2027','facultyJudge');
select pg_temp.registration_submit('msrc-2027',n,md5(n::text)||md5(n::text)) from generate_series(9841,9842) n;
update msrc_registration.requests set status='confirmed' where edition_key='msrc-2027';
insert into msrc_registration.tickets(request_id,secret_hash)
 select r.id,sha256(convert_to(r.id::text,'UTF8')) from msrc_registration.requests r where r.edition_key='msrc-2027'
 and not exists(select 1 from msrc_registration.tickets t where t.request_id=r.id);
insert into msrc_registration.attendance(ticket_id,conference_day,performer_id,method)
 select t.id,date '2040-01-01',pg_temp.registration_actor(9854),'scan' from msrc_registration.tickets t
 join msrc_registration.requests r on r.id=t.request_id where r.edition_key='msrc-2027';
insert into msrc_certificates.settings(edition_key,enabled,unlinking_approved,feedback_retention_days,download_retention_days,verification_retention_days)
 values('msrc-2027',true,false,null,30,365);
insert into msrc_abstracts.settings(edition_key,version,configuration) values('msrc-2027',1,pg_temp.abstract_settings());
insert into msrc_abstracts.settings_versions values('msrc-2027',1,pg_temp.abstract_settings());
insert into msrc_abstracts.settings_versions values('msrc-2027',2,pg_temp.abstract_settings());
insert into msrc_research_event.settings(edition_key,version,configuration,enabled,evidence_ready)
 values('msrc-2027',1,msrc_research_event.defaults(),true,true);
insert into msrc_research_event.settings_versions values('msrc-2027',1,msrc_research_event.defaults());

create function pg_temp.role_key(n integer) returns uuid language sql immutable as $$
 select ('e7d90000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.role_staff(n integer,a text,p jsonb default '{}',op uuid default gen_random_uuid()) returns jsonb
 language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_certificates('msrc-2027',a,p,op);
end$$;
create function pg_temp.role_entry(n integer) returns jsonb language sql as $$
 select x from jsonb_array_elements(pg_temp.role_staff(9850,'list')->'entries') x where x->>'actorId'=pg_temp.registration_actor(n)::text;
$$;
create function pg_temp.role_policy(r text) returns jsonb language sql as $$
 select x from jsonb_array_elements(pg_temp.role_staff(9850,'list')->'policies') x where x->>'role'=r;
$$;
create function pg_temp.role_template(r text,v integer default 0) returns jsonb language sql immutable as $$
 select jsonb_build_object('role',r,'expectedVersion',v,'titleEn','Synthetic research role','titleAr','دور بحثي تجريبي','signature','Synthetic signature');
$$;
create function pg_temp.role_approve(r text,v integer default 1) returns jsonb language sql stable as $$
 select jsonb_build_object('role',r,'expectedVersion',v,'templateId',(select t.id from msrc_certificates.templates t where t.edition_key='msrc-2027' and t.kind=r));
$$;
create function pg_temp.role_sign(n integer,v integer) returns jsonb language sql as $$
 select jsonb_build_object('role',x->>'role','actorId',pg_temp.registration_actor(n),'expectedSignOffVersion',v,
 'submissionId',x->'submissionId','expectedVersion',x->'expectedVersion','allocationId',x->'allocationId','evidence','PRIVATE SIGN-OFF CANARY')
 from pg_temp.role_entry(n) x;
$$;
create function pg_temp.role_prepare(r text,n integer,p integer default 1,t integer default 1) returns jsonb language sql immutable as $$
 select jsonb_build_object('role',r,'actorIds',array[pg_temp.registration_actor(n)],'policyVersion',p,'templateVersion',t);
$$;
create function pg_temp.role_own(n integer) returns jsonb language sql as $$
 select public.msrc_research_certificate_me('msrc-2027',pg_temp.registration_claims(n));
$$;
create function pg_temp.role_staff_own(n integer) returns jsonb language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_certificate_me('msrc-2027');
end$$;
create function pg_temp.role_old_staff(n integer,p jsonb) returns jsonb language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_certificates_manage('msrc-2027',p||jsonb_build_object('operationId',gen_random_uuid()));
end$$;
create temporary table role_fixtures(key text primary key,value jsonb not null);
create function pg_temp.role_result(k text) returns jsonb language sql stable as $$select value from role_fixtures where key=k$$;
create function pg_temp.role_batch(k text) returns jsonb language sql stable as $$
 select jsonb_build_object('batchId',pg_temp.role_result(k)->>'batchId');
$$;
create function pg_temp.role_cert(n integer) returns uuid language sql stable as $$
 select c.id from msrc_certificates.certificates c where c.edition_key='msrc-2027' and c.actor_id=pg_temp.registration_actor(n);
$$;
create function pg_temp.role_worker_finish(n integer) returns jsonb language sql as $$
 select public.msrc_certificates_generation_finish(c.id,pg_temp.role_key(160),c.lease_token,
 encode(convert_to('%PDF-1.7 synthetic bytes','UTF8'),'base64')) from msrc_certificates.certificates c where c.id=pg_temp.role_cert(n);
$$;

insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.role_key(n),'msrc-2027',pg_temp.registration_actor(9840+n),1,pg_temp.abstract_document(),
  case when n=3 then 'rejected' else 'accepted' end,'SYNTHETIC-ROLE-'||n,12,clock_timestamp() from generate_series(1,3) n;
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,version,document,word_count,1 from msrc_abstracts.submissions where edition_key='msrc-2027';
insert into msrc_abstracts.packets(submission_id,submission_version,packet,prepared_by)
 select id,1,pg_temp.abstract_packet(),pg_temp.registration_actor(9850) from msrc_abstracts.submissions where edition_key='msrc-2027';
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,actor_id,review_basis)
 select pg_temp.role_key(n+20),pg_temp.role_key(n),1,case when n=3 then 'reject' else 'accept' end,
 'Synthetic decision','Synthetic instructions',pg_temp.registration_actor(9850),'{}'::jsonb from generate_series(1,3) n;
insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id)
 values(pg_temp.role_key(40),'msrc-2027',array[pg_temp.role_key(21),pg_temp.role_key(22),pg_temp.role_key(23)],pg_temp.registration_actor(9850));
insert into msrc_abstracts.publications(decision_id,batch_id) select pg_temp.role_key(n),pg_temp.role_key(40) from generate_series(21,23) n;
insert into msrc_research_event.allocations(id,submission_id,submission_version,format,actor_id)
 select pg_temp.role_key(30+n),pg_temp.role_key(n),1,'oral',pg_temp.registration_actor(9850) from generate_series(1,2) n;
insert into msrc_research_event.allocation_publications select pg_temp.role_key(30+n),pg_temp.registration_actor(9850),now() from generate_series(1,2) n;
insert into msrc_abstracts.reviewer_profiles(edition_key,actor_id,affiliations)
 values('msrc-2027',pg_temp.registration_actor(9852),array['Synthetic Faculty']),('msrc-2027',pg_temp.registration_actor(9853),array['Synthetic Faculty']);
insert into msrc_abstracts.assignments(id,edition_key,submission_id,submission_version,rubric_version,reviewer_id,status,scorecard,score_total)
 values(pg_temp.role_key(50),'msrc-2027',pg_temp.role_key(3),1,2,pg_temp.registration_actor(9852),'completed','{"recommendation":"reject"}',4),
 (pg_temp.role_key(51),'msrc-2027',pg_temp.role_key(2),1,1,pg_temp.registration_actor(9852),'draft','{"recommendation":"accept"}',4);
insert into msrc_abstracts.scorecard_versions values(pg_temp.role_key(50),1,'{"recommendation":"reject"}',true,4),
 (pg_temp.role_key(51),1,'{"recommendation":"accept"}',false,4);

select ok(not has_function_privilege('anon','public.msrc_staff_research_certificates(text,text,jsonb,uuid)','EXECUTE')
 and not has_function_privilege('service_role','public.msrc_staff_research_certificates(text,text,jsonb,uuid)','EXECUTE')
 and has_function_privilege('authenticated','public.msrc_staff_research_certificates(text,text,jsonb,uuid)','EXECUTE'),'Staff RPC preserves authenticated boundary');
select ok(not has_function_privilege('authenticated','public.msrc_research_certificate_me(text,jsonb)','EXECUTE')
 and has_function_privilege('service_role','public.msrc_research_certificate_me(text,jsonb)','EXECUTE'),'Participant claims can only be forwarded by trusted server');
select ok(not has_function_privilege('authenticated','public.msrc_research_certificate_download(text,jsonb,uuid)','EXECUTE')
 and has_function_privilege('service_role','public.msrc_research_certificate_download(text,jsonb,uuid)','EXECUTE'),'Downloads use the shared service-only boundary');
select is(pg_temp.role_staff(9850,'list')->>'ready','false','Existing ordinary certificate activation does not open research roles');
select is(pg_temp.role_policy('research_presenter')-'role','{"version":0,"attendanceRule":null,"requiredReviews":null,"template":null}'::jsonb,
 'No presenter evidence rule or template is invented');
select is(pg_temp.role_policy('research_reviewer')-'role','{"version":0,"attendanceRule":null,"requiredReviews":null,"template":null}'::jsonb,
 'No reviewer minimum or template is invented');
select is(pg_temp.role_staff(9854,'list')->>'state','denied','Ordinary registration certificate authority does not grant research oversight');
select is(pg_temp.role_staff(9855,'list')->>'state','denied','Faculty judging does not grant research certificate oversight');
select is(pg_temp.role_staff(9852,'list')->>'state','denied','Reviewer cannot inspect recipient cohort');
select is(pg_temp.role_staff_own(9850)->>'state','denied','Scientific oversight cannot impersonate a reviewer');
select is(pg_temp.role_staff_own(9852)#>>'{entries,0,role}','research_reviewer','Authenticated reviewer loads only their own status');
select is(pg_temp.role_own(9843)->'entries','[]'::jsonb,'Ordinary participants do not inherit presenter entitlement');
select is(pg_temp.role_own(9844)->'entries','[]'::jsonb,'An unrelated owner receives no other presenter record');
select is(pg_temp.role_staff(9850,'save_policy','{"role":"research_presenter","expectedVersion":0,"attendanceRule":"one_day","requiredReviews":null}')->>'state',
 'denied','Only Super Admin can configure research evidence rules');
select is(pg_temp.role_staff(9851,'save_policy','{"role":"research_presenter","expectedVersion":0,"attendanceRule":"one_day","requiredReviews":null}')->>'state',
 'updated','Presenter evidence can be configured independently');
select is(pg_temp.role_staff(9851,'save_policy','{"role":"research_reviewer","expectedVersion":0,"attendanceRule":"none_required","requiredReviews":2}')->>'state',
 'updated','Committee-approved reviewer evidence has its own minimum and attendance rule');
select is(pg_temp.role_entry(9852)->>'completedReviews','1','A completed card for a rejected abstract can use a newer independently captured rubric than intake');
select ok(pg_temp.role_entry(9852)->'reasons' ? 'review_count_required','Reviewer with a draft below the configured minimum remains blocked');
select is(pg_temp.role_staff(9850,'sign_off',pg_temp.role_sign(9852,0))->>'state','ineligible','Staff cannot override configured reviewer evidence by signing off incomplete work');
select is(pg_temp.role_staff(9851,'save_template',pg_temp.role_template('research_presenter'))->>'state','updated','Super Admin saves separate role template');
select is(pg_temp.role_staff(9851,'save_template',pg_temp.role_template('research_reviewer'))->>'state','updated','Reviewer has independently saved template');
select is(pg_temp.role_old_staff(9851,pg_temp.role_approve('research_presenter')||'{"action":"approveTemplate"}'::jsonb)->>'state',
 'denied','Ordinary approval RPC cannot approve the research template');
select is(pg_temp.role_staff(9851,'approve_template',pg_temp.role_approve('research_presenter'))->>'state','updated','Explicit approval binds presenter template and signature version');
select is(pg_temp.role_staff(9851,'approve_template',pg_temp.role_approve('research_reviewer'))->>'state','updated','Explicit approved reviewer template is independent');
select is(pg_temp.role_staff(9850,'prepare_batch',pg_temp.role_prepare('research_presenter',9841))->>'state','closed','Policy and template approval never open prepare/release by themselves');
insert into msrc_certificates.research_role_gates values('msrc-2027','research_presenter',true),('msrc-2027','research_reviewer',true);
select is(pg_temp.role_entry(9841)->>'attendanceDays','1','Approved research one-day proof is based on actual current check-in');
select ok(msrc_certificates.eligibility('msrc-2027',pg_temp.registration_actor(9841),'conference')->'reasons' ? 'both_days_required',
 'This separate presenter rule does not create an ordinary one-day certificate');
select is(pg_temp.role_entry(9841)->>'eligibility','blocked','Published allocation and actual attendance still need sign-off');
select is(pg_temp.role_staff(9850,'sign_off',pg_temp.role_sign(9841,0)||jsonb_build_object('allocationId',pg_temp.role_key(99)))->>'state',
 'conflict','Wrong allocation cannot sign off an exact presenter');
select is(pg_temp.role_staff(9850,'sign_off',pg_temp.role_sign(9841,0),pg_temp.role_key(120))->>'state','updated','Science signs off one present verified owner');
select is(pg_temp.role_staff(9850,'sign_off',pg_temp.role_sign(9841,0),pg_temp.role_key(120))->>'state','updated','Exact sign-off replay commits one immutable record');
select is(pg_temp.role_own(9841)#>>'{entries,0,eligibility}','eligible','Owner refresh sees private current eligibility');
select ok(pg_temp.role_own(9841)::text !~ 'PRIVATE SIGN-OFF|proofHash|actorId|submissionId','Owner view omits staff notes, evidence hashes and identity IDs');
insert into role_fixtures values('stale-presenter',pg_temp.role_staff(9850,'prepare_batch',pg_temp.role_prepare('research_presenter',9841)));
select is(pg_temp.role_result('stale-presenter')->>'state','prepared','Prepare seals the exact selected pending cohort');
select is((select count(*) from msrc_certificates.certificates),0::bigint,'Preparation never creates a live certificate');
update msrc_registration.attendance attend set undone_at=clock_timestamp(),undone_by=pg_temp.registration_actor(9854),undo_reason='Synthetic correction'
 from msrc_registration.tickets ticket join msrc_registration.requests req on req.id=ticket.request_id
 where attend.ticket_id=ticket.id and req.actor_id=pg_temp.registration_actor(9841);
select is(pg_temp.role_entry(9841)->>'signOff','stale','Undo invalidates the existing proof digest');
select ok(pg_temp.role_entry(9841)->'reasons' ? 'attendance_required','Staff sees missing actual attendance');
select is(pg_temp.role_staff(9851,'release_batch',pg_temp.role_batch('stale-presenter'))->>'state','conflict','A stale preview cannot silently release a different cohort');
select is((select count(*) from msrc_certificates.certificates),0::bigint,'A failed stale batch is atomic');

update msrc_registration.attendance attend set undone_at=null,undone_by=null,undo_reason=null,checked_in_at=clock_timestamp()
 from msrc_registration.tickets ticket join msrc_registration.requests req on req.id=ticket.request_id
 where attend.ticket_id=ticket.id and req.actor_id=pg_temp.registration_actor(9841);
select is(pg_temp.role_staff(9850,'sign_off',pg_temp.role_sign(9841,1))->>'state','updated','Current attendance correction needs a fresh explicit sign-off');
select is(pg_temp.role_staff(9850,'sign_off',pg_temp.role_sign(9842,0))->>'state','updated','Second presenter is independently approved');
update msrc_abstracts.assignments set status='completed',version=2 where id=pg_temp.role_key(51);
insert into msrc_abstracts.scorecard_versions values(pg_temp.role_key(51),2,'{"recommendation":"accept"}',true,4);
select is(pg_temp.role_entry(9852)->>'completedReviews','2','Immutable current completed review versions satisfy the configured reviewer minimum');
select is(pg_temp.role_staff(9850,'sign_off',pg_temp.role_sign(9852,0))->>'state','updated','Staff can attest eligible reviewer work independently of attendance');
select is(pg_temp.role_staff_own(9852)#>>'{entries,0,eligibility}','eligible','Reviewer receives own eligibility without participant impersonation');
select is(pg_temp.role_staff_own(9853)#>'{entries,0,certificate}','null'::jsonb,'Different reviewer receives no recipient receipt');
insert into role_fixtures values('presenter',pg_temp.role_staff(9850,'prepare_batch',pg_temp.role_prepare('research_presenter',9841))),
 ('pending-drift',pg_temp.role_staff(9850,'prepare_batch',pg_temp.role_prepare('research_presenter',9842))),
 ('reviewer',pg_temp.role_staff(9850,'prepare_batch',pg_temp.role_prepare('research_reviewer',9852)));
select is(pg_temp.role_staff(9850,'release_batch',pg_temp.role_batch('presenter'))->>'state','denied','Scientific preparation grants no final release');
select is(pg_temp.role_staff(9851,'release_batch',pg_temp.role_batch('presenter'),pg_temp.role_key(150))->>'state','released','Super Admin explicitly releases the exact saved presenter batch');
select is(pg_temp.role_staff(9851,'release_batch',pg_temp.role_batch('presenter'),pg_temp.role_key(150))->>'state','released','Exact release replay adds no duplicate certificate');
select is(pg_temp.role_staff(9851,'release_batch',pg_temp.role_batch('presenter'))->>'state','locked','Distinct operation cannot release the same preview twice');
select is(pg_temp.role_staff(9851,'release_batch',pg_temp.role_batch('pending-drift'))->>'state','released','Second exact presenter preview releases independently');
select is(pg_temp.role_staff(9851,'release_batch',pg_temp.role_batch('reviewer'))->>'state','released','Reviewer release has its own proof and approved template');
select is(pg_temp.role_own(9841)#>>'{entries,0,certificate,status}','pending','Owner sees the released pending certificate before generation');
select is(pg_temp.role_staff_own(9852)#>>'{entries,0,certificate,status}','pending','Staff reviewer receives their own pending certificate');
select is(pg_temp.role_old_staff(9854,jsonb_build_object('action','revoke','certificateId',pg_temp.role_cert(9841),'reason','Synthetic attempt'))->>'state',
 'denied','Ordinary registration staff cannot revoke a research certificate by ID');
select ok(not msrc_certificates.ready('msrc-2027'),'Research release and generation cannot implicitly open the ordinary survey gate');
select is((select count(*) from msrc_outbox.messages where template_key='certificate_notice'),0::bigint,'Explicit release awaits PDF generation before queuing mail');
select set_config('request.jwt.claims','{}',true);
insert into role_fixtures values('leases',public.msrc_certificates_generation_claim(pg_temp.role_key(160),10));
select is(jsonb_array_length(pg_temp.role_result('leases')),3,'Existing worker leases both research roles with verified release snapshots');
select is(pg_temp.role_worker_finish(9841)->>'state','issued','Shared generation issues the current presenter PDF');
select is(pg_temp.role_worker_finish(9852)->>'state','issued','Shared generation issues the reviewer PDF with verified staff identity');
update msrc_registration.attendance attend set undone_at=clock_timestamp(),undone_by=pg_temp.registration_actor(9854),undo_reason='Synthetic late correction'
 from msrc_registration.tickets ticket join msrc_registration.requests req on req.id=ticket.request_id
 where attend.ticket_id=ticket.id and req.actor_id=pg_temp.registration_actor(9842);
select is(pg_temp.role_worker_finish(9842)->>'state','ineligible','Already leased worker still rechecks current attendance and sign-off before issuing');
select is((select count(*) from msrc_outbox.messages where payload ? 'certificate_id' and delivery_hold),2::bigint,'Only two issued PDFs queue a held notice');
select is((select count(*) from msrc_outbox.messages where template_key='certificate_notice' and not delivery_hold),0::bigint,'Local issuance never enables certificate provider delivery');
select is(pg_temp.role_own(9841)#>>'{entries,0,certificate,status}','issued','Owner can refresh and see the issued certificate');
select is(pg_temp.role_staff_own(9852)#>>'{entries,0,certificate,status}','issued','Reviewer can refresh their own issued certificate');
select is(public.msrc_research_certificate_download('msrc-2027',pg_temp.registration_claims(9841),pg_temp.role_cert(9841))->>'state',
 'ready','Verified presenting owner can download private PDF');
select is(public.msrc_research_certificate_download('msrc-2027',pg_temp.registration_claims(9852),pg_temp.role_cert(9852))->>'state',
 'ready','Identity and staff session authorize the owning reviewer PDF');
select is(public.msrc_research_certificate_download('msrc-2027',pg_temp.registration_claims(9853),pg_temp.role_cert(9852))->>'state',
 'not_found','Other reviewer receives no proof of a guessed issued PDF');
select is(public.msrc_research_certificate_download('msrc-2027',pg_temp.registration_claims(9841),pg_temp.role_cert(9852))->>'state',
 'not_found','Presenter ownership grants no reviewer certificate access');
select is(public.msrc_research_certificate_download('msrc-2027',pg_temp.registration_claims(9843),pg_temp.role_cert(9841))->>'state',
 'not_found','Unrelated participant cannot retrieve presented research PDF');
update msrc_certificates.settings set unlinking_approved=true,feedback_retention_days=30 where edition_key='msrc-2027';
select is(public.msrc_certificates_participant_read('msrc-2027',pg_temp.registration_claims(9841))->'certificates','[]'::jsonb,
 'Ordinary participant certificate read stays independent even once its own gate opens');
select is(public.msrc_certificates_download('msrc-2027',pg_temp.registration_claims(9841),pg_temp.role_cert(9841))->>'state',
 'not_found','Ordinary download endpoint handles ordinary records only');
select is(public.msrc_certificates_verify((select code from msrc_certificates.certificates where id=pg_temp.role_cert(9852)),repeat('a',64))->>'validity',
 'valid','Existing public verification exposes only approved certificate data');
select ok(msrc_abstracts.retention_preview('msrc-2027',now())#>'{counts,event}' @>
 '{"researchCertificateGates":2,"researchCertificatePolicies":2,"researchCertificateSignOffs":4,"researchCertificateBatches":4,"researchCertificateReleases":3,"researchCertificates":3}',
 'Private aggregate retention tracks research-specific policy, sign-off, batch and certificate dependencies');
select throws_ok($$update msrc_certificates.research_role_signoffs set evidence='rewritten'$$,'55000',null,'Sign-off evidence retains immutable history');
select throws_ok($$delete from msrc_certificates.research_role_releases$$,'55000',null,'Release snapshot linkage cannot be deleted');

-- Certificate correction reuses the same approved, already issued release.
create function pg_temp.role_correction(n integer,kind text,name text,operation uuid default gen_random_uuid()) returns jsonb
 language plpgsql as $$begin
 if kind='reviewer' then
  perform pg_temp.abstract_claims(n);
  return public.msrc_staff_research_certificate_request('msrc-2027',(pg_temp.role_result(kind||'-original')->>'id')::uuid,name,operation);
 end if;
 return public.msrc_research_certificate_request('msrc-2027',pg_temp.registration_claims(n),
  (pg_temp.role_result(kind||'-original')->>'id')::uuid,name,operation);
end$$;
create function pg_temp.role_correction_handle(n integer,action text,kind text,operation uuid default gen_random_uuid()) returns jsonb
 language plpgsql as $$begin
 perform pg_temp.abstract_claims(n);
 return public.msrc_staff_research_certificate_correction('msrc-2027',action,(pg_temp.role_result(kind||'-request')->>'id')::uuid,
  'PRIVATE CORRECTION REASON CANARY',operation);
end$$;
create function pg_temp.role_capture_correction(kind text) returns jsonb language sql stable as $$
 select jsonb_build_object('id',c.id) from msrc_certificates.corrections c where c.certificate_id=(pg_temp.role_result(kind||'-original')->>'id')::uuid
 and c.status='pending';
$$;
create function pg_temp.role_replacement(kind text) returns msrc_certificates.certificates language sql stable as $$
 select c.* from msrc_certificates.certificates c where c.replaces_id=(pg_temp.role_result($1||'-original')->>'id')::uuid;
$$;
create function pg_temp.role_finish_correction(kind text,valid_pdf boolean default true) returns jsonb language sql as $$
 select public.msrc_certificates_generation_finish(c.id,pg_temp.role_key(161),c.lease_token,
  encode(convert_to(case when valid_pdf then '%PDF-1.7 corrected synthetic bytes' else 'Not a PDF' end,'UTF8'),'base64'))
 from pg_temp.role_replacement(kind) c;
$$;
insert into role_fixtures values ('owner-original',(select to_jsonb(c) from msrc_certificates.certificates c where c.id=pg_temp.role_cert(9841))),
 ('reviewer-original',(select to_jsonb(c) from msrc_certificates.certificates c where c.id=pg_temp.role_cert(9852)));
select ok(not has_function_privilege('authenticated','public.msrc_research_certificate_request(text,jsonb,uuid,text,uuid)','EXECUTE')
 and has_function_privilege('service_role','public.msrc_research_certificate_request(text,jsonb,uuid,text,uuid)','EXECUTE'),
 'The presenter mutation binds verified claims only through a service RPC');
select ok(not has_function_privilege('anon','public.msrc_staff_research_certificate_request(text,uuid,text,uuid)','EXECUTE')
 and has_function_privilege('authenticated','public.msrc_staff_research_certificate_request(text,uuid,text,uuid)','EXECUTE')
 and not has_function_privilege('service_role','public.msrc_staff_research_certificate_request(text,uuid,text,uuid)','EXECUTE'),
 'Reviewer correction binds only an authenticated staff request');
select is(pg_temp.role_correction(9843,'owner','Foreign correction')->>'state','not_found','Unrelated verified presenter cannot request correction');
select is(pg_temp.role_correction(9853,'reviewer','Foreign correction')->>'state','not_found','Different verified reviewer cannot correct owner PDF');
select is(pg_temp.role_correction(9855,'reviewer','Faculty correction')->>'state','denied','Faculty role alone cannot enter reviewer corrections');
select is(pg_temp.role_correction(9841,'owner',(pg_temp.role_result('owner-original')->>'recipient_name'))->>'state',
 'invalid','Unchanged name is not a correction');
select is(pg_temp.role_correction(9841,'owner',repeat('X',121))->>'state','invalid','Research correction preserves ordinary 120-character name bound');
select is(pg_temp.role_correction(9841,'owner','First Correction',pg_temp.role_key(151))->>'state','saved','Current owner can request exact document correction');
select is(pg_temp.role_correction(9841,'owner','First Correction',pg_temp.role_key(151))->>'state','saved','Exact request replay is durable');
select is(pg_temp.role_correction(9841,'owner','Changed Correction',pg_temp.role_key(151))->>'state','conflict','A reused operation cannot change the submitted name');
select is(pg_temp.role_correction(9841,'owner','Changed Correction')->>'state','locked','A second pending request cannot replace the first');
insert into role_fixtures values('owner-request',pg_temp.role_capture_correction('owner'));
select is(pg_temp.role_own(9841)#>>'{entries,0,correction,requestedName}','First Correction','Owner can refresh their own pending request');
select is(pg_temp.role_own(9843)->'entries','[]'::jsonb,'Another account cannot observe the pending request');
select is(pg_temp.role_correction_handle(9850,'approve_correction','owner')->>'state','denied','Scientific oversight cannot approve corrections');
select is(pg_temp.role_correction_handle(9851,'reject_correction','owner',pg_temp.role_key(152))->>'state','rejected','Super Admin can explicitly reject with a private reason');
select is(pg_temp.role_correction_handle(9851,'reject_correction','owner',pg_temp.role_key(152))->>'state','rejected','Rejected decision can be retried without a duplicate job');
select is((pg_temp.role_replacement('owner')).id,null::uuid,'Rejection does not create a replacement job');
select is(pg_temp.role_own(9841)#>>'{entries,0,correction,status}','rejected','Only owner-visible disposition is returned');
select ok(pg_temp.role_own(9841)::text !~ 'PRIVATE CORRECTION REASON|decided_by','Validation rationale does not enter applicant data');
select is(pg_temp.role_correction(9841,'owner','Corrected Presenter')->>'state','saved','Owner can make a new request after rejection');
update role_fixtures set value=pg_temp.role_capture_correction('owner') where key='owner-request';
select is(pg_temp.role_correction_handle(9851,'approve_correction','owner',pg_temp.role_key(153))->>'state','approved','Super Admin approves the exact pending name');
select is(pg_temp.role_correction_handle(9851,'approve_correction','owner',pg_temp.role_key(153))->>'state','approved','Exact approval replay commissions only one job');
select is(pg_temp.role_correction_handle(9851,'approve_correction','owner')->>'state','locked','A new approval cannot duplicate the job');
select is((select count(*) from msrc_certificates.certificates c where c.replaces_id=(pg_temp.role_result('owner-original')->>'id')::uuid),
 1::bigint,'Exactly one pending replacement is linked to the original');
select is(pg_temp.role_own(9841)#>>'{entries,0,certificate,id}',pg_temp.role_result('owner-original')->>'id',
 'The original stays the effective owner certificate during rendering');
select is(pg_temp.role_own(9841)#>>'{entries,0,correction,status}','approved','Approved state does not imply a finished PDF');
select is(public.msrc_certificates_verify(pg_temp.role_result('owner-original')->>'code',repeat('b',64))->>'validity',
 'valid','Original public verification stays valid before successful generation');
select is((pg_temp.role_replacement('owner')).batch_id,(pg_temp.role_result('owner-original')->>'batch_id')::uuid,
 'Replacement preserves the original approved template and release batch');
select is((pg_temp.role_replacement('owner')).signature,pg_temp.role_result('owner-original')->>'signature',
 'Only the name is corrected in the artwork metadata');
select is(public.msrc_certificates_generation_finish((pg_temp.role_replacement('owner')).id,null,null,encode(convert_to('%PDF-1.7 forged','UTF8'),'base64'))->>'state',
 'denied','A replacement requires a real worker lease');
select set_config('request.jwt.claims','{}',true);
select is(jsonb_array_length(public.msrc_certificates_generation_claim(pg_temp.role_key(161),10)),1,'Existing worker leases only the approved correction with current ownership');
select is(pg_temp.role_finish_correction('owner',false)->>'state','invalid','An invalid generated file cannot strand the original');
select is(pg_temp.role_own(9841)#>>'{entries,0,certificate,id}',pg_temp.role_result('owner-original')->>'id','Failed generation keeps original download current');
select is(pg_temp.role_finish_correction('owner')->>'state','issued','Corrected PDF and replaced original commit atomically');
select is(pg_temp.role_own(9841)#>>'{entries,0,certificate,id}',(pg_temp.role_replacement('owner')).id::text,
 'Owner sees the corrected certificate as current only after commit');
select is(pg_temp.role_own(9841)#>>'{entries,0,correction,status}','issued','Owner sees immutable correction receipt after release');
select is((pg_temp.role_replacement('owner')).download_until,(pg_temp.role_result('owner-original')->>'download_until')::timestamptz,
 'Correction preserves the original download deadline');
select is((pg_temp.role_replacement('owner')).verify_until,(pg_temp.role_result('owner-original')->>'verify_until')::timestamptz,
 'Correction preserves the original verification deadline');
select isnt((pg_temp.role_replacement('owner')).code,pg_temp.role_result('owner-original')->>'code','Corrected certificate uses a distinct code');
select is(public.msrc_certificates_verify(pg_temp.role_result('owner-original')->>'code',repeat('b',64))->>'validity',
 'replaced','Original code verifies as replaced only once correction succeeds');
select is(public.msrc_certificates_verify((pg_temp.role_replacement('owner')).code,repeat('b',64))->>'recipient_name',
 'Corrected Presenter','New public verification shows the approved name');
select is(public.msrc_research_certificate_download('msrc-2027',pg_temp.registration_claims(9841),(pg_temp.role_result('owner-original')->>'id')::uuid)->>'state',
 'not_found','Private download switches away from the replaced original');
select is(public.msrc_research_certificate_download('msrc-2027',pg_temp.registration_claims(9841),(pg_temp.role_replacement('owner')).id)->>'state',
 'ready','Only the presenter owner can download the corrected PDF');
select is(pg_temp.role_finish_correction('owner')->>'state','denied','An issued correction cannot be finished twice');
select is((select count(*) from msrc_outbox.messages where template_key='certificate_notice' and delivery_hold),3::bigint,
 'Only successful issue creates one held corrected notice');

-- Retained certificates can be corrected after new research release closes.
update msrc_certificates.research_role_gates set enabled=false where edition_key='msrc-2027';
select is(pg_temp.role_correction(9852,'reviewer','Corrected Reviewer')->>'state','saved','Verified reviewer can request a retained correction after issuance gate closes');
insert into role_fixtures values('reviewer-request',pg_temp.role_capture_correction('reviewer'));
select is(pg_temp.role_correction_handle(9851,'approve_correction','reviewer')->>'state','approved','Verifier can approve the reviewer request independently');
select is(pg_temp.role_staff_own(9852)#>>'{entries,0,correction,status}','approved','Reviewer sees private approved processing state');
select set_config('request.jwt.claims','{}',true);
select is(jsonb_array_length(public.msrc_certificates_generation_claim(pg_temp.role_key(161),10)),1,'Retained authorized correction remains eligible for worker independent of new release');
select is(pg_temp.role_old_staff(9851,jsonb_build_object('action','revoke','certificateId',pg_temp.role_result('reviewer-original')->>'id',
 'reason','Synthetic withdrawal of validity'))->>'state','revoked','Existing explicit revocation remains authoritative');
select set_config('request.jwt.claims','{}',true);
select is(pg_temp.role_finish_correction('reviewer')->>'state','ineligible','Revoked original cannot be resurrected by an already leased worker');
select is(public.msrc_certificates_verify(pg_temp.role_result('reviewer-original')->>'code',repeat('b',64))->>'validity',
 'revoked','Old reviewer code preserves the explicit revocation');
select is((select count(*) from msrc_outbox.messages where template_key='certificate_notice' and delivery_hold),3::bigint,
 'A revoked original cannot generate another notice');
select * from finish();
rollback;
