-- PRV-05/06 / BL-SEC-07/08. This entire synthetic rehearsal rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
set local timezone='Pacific/Honolulu';
select no_plan();
\ir ../support/registration-fixtures.psql

create function pg_temp.retention_key(n integer) returns uuid language sql immutable as $$
 select ('e7da0000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.retention_rehearse(at_time timestamptz default '2028-01-28 00:00+03') returns jsonb language sql stable as $$
 select msrc_abstracts.retention_rehearsal('msrc-2027',at_time);
$$;

select is(pg_temp.retention_rehearse()->>'state','edition_not_configured','Known edition must be configured');
select is(msrc_abstracts.retention_rehearsal('synthetic-other','2028-01-28 00:00+03')->>'state','unsupported_edition','Unknown editions stay outside this policy');
select throws_ok($$select pg_temp.retention_rehearse('infinity')$$,'22023',null,'An infinite observed time is refused');
select throws_ok($$select pg_temp.retention_rehearse(null)$$,'22023',null,'A missing observed time is refused');
select ok(not has_function_privilege(who,'msrc_abstracts.retention_rehearsal(text,timestamptz)','EXECUTE'),
 who||' cannot execute the private rehearsal') from unnest(array['anon','authenticated','service_role']) who;
select ok((select p.proowner='postgres'::regrole and not p.prosecdef and p.provolatile='s' and 'search_path=""'=any(p.proconfig)
 from pg_proc p where p.oid='msrc_abstracts.retention_rehearsal(text,timestamptz)'::regprocedure), 'Read-only stable invoker uses the native postgres privilege boundary');
set local role service_role;
select throws_ok($$select msrc_abstracts.retention_rehearsal('msrc-2027','2028-01-28 00:00+03')$$,'42501',null,'Service role native call is denied');
reset role;

insert into msrc_authorization.edition_config(edition_key) values('msrc-2027'),('synthetic-retention-rehearsal-other');
insert into msrc_abstracts.settings(edition_key,version,configuration) values('msrc-2027',1,'{}'),('synthetic-retention-rehearsal-other',1,'{}');
insert into msrc_abstracts.settings_versions(edition_key,version,configuration)
 select edition_key,version,configuration from msrc_abstracts.settings where edition_key in('msrc-2027','synthetic-retention-rehearsal-other');
insert into msrc_research_event.settings(edition_key,version,configuration)
 values('msrc-2027',1,msrc_research_event.defaults()),('synthetic-retention-rehearsal-other',1,msrc_research_event.defaults());
update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
select pg_temp.registration_fixture(n,'msrc-2027') from generate_series(9841,9845) n;
select pg_temp.registration_fixture(9846,'synthetic-retention-rehearsal-other');
insert into msrc_participant.retention_holds(actor_id,reason,released_at) values
 (pg_temp.registration_actor(9842),'legal',null), (pg_temp.registration_actor(9842),'security',null),
 (pg_temp.registration_actor(9845),'operational',clock_timestamp()), (pg_temp.registration_actor(9846),'legal',null);

select is(pg_temp.retention_rehearse()#>'{flags}',jsonb_build_object(
 'productionDeletionEnabled',false,'archiveConsentAndExceptionsRequireReview',true,
 'certificateVerificationSeparationRequired',true,'externalStoresAndRestoreRequireVerification',true,
 'unattributedBucketPathsRequireReconciliation',true),'An empty inventory keeps independent approvals and checks visible');
select is(pg_temp.retention_rehearse()->'storageMetadata',
 case when (select count(*) from pg_attribute where attrelid=to_regclass('storage.objects') and not attisdropped
  and attname in ('id','bucket_id','name','version'))=4 then
  '{"linkedMetadataRows":0,"uploadedWithoutReceipt":0,"receiptPathsMissing":0,"receiptIdentityMismatches":0,"knownRequestPathsWithoutReservation":0}'::jsonb
  else 'null'::jsonb end,
 'Unavailable or incomplete Storage metadata is distinguished from zero scoped rows');
-- The local CI identity fixture may already exist without any material metadata columns.
create table if not exists storage.objects(id uuid primary key,owner uuid,owner_id text);
select ok(exists(select 1 from pg_attribute where attrelid='storage.objects'::regclass and not attisdropped and attname='bucket_id')
 or pg_temp.retention_rehearse()->'storageMetadata'='null'::jsonb,'An identity-only Storage catalog never reports a clean inventory');

insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select pg_temp.retention_key(n),case when n=6 then 'synthetic-retention-rehearsal-other' else 'msrc-2027' end,
  pg_temp.registration_actor(9840+n),1,'{"title":"Private research-retention canary"}',
  case when n in(3,6) then 'accepted' else 'draft' end,case when n in(3,6) then 'REHEARSAL-'||n end,
  4,case when n in(3,6) then clock_timestamp() end
 from unnest(array[1,2,3,5,6]) n;
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select id,1,document,word_count,1 from msrc_abstracts.submissions where id in(pg_temp.retention_key(3),pg_temp.retention_key(6));
insert into msrc_abstracts.authors(submission_id,submission_version,position,author_id,name,email,affiliations)
 values(pg_temp.retention_key(3),1,1,gen_random_uuid(),'Private research-retention canary','retention-author@example.invalid',array['Synthetic']);
insert into msrc_abstracts.audit(edition_key,actor_id,event,target_id,details) values
 ('msrc-2027',pg_temp.registration_actor(9843),'synthetic.rehearsal',pg_temp.retention_key(3),'{"note":"Private research-retention canary"}');
insert into msrc_research_event.access_closeout(edition_key,operation_id,actor_id,reason) values
 ('msrc-2027',pg_temp.retention_key(90),pg_temp.registration_actor(9843),'Private research-retention canary');

insert into msrc_certificates.settings(edition_key,enabled) values('msrc-2027',true),('synthetic-retention-rehearsal-other',true);
insert into msrc_certificates.templates(id,edition_key,kind,title_en,title_ar,signature) values
 (pg_temp.retention_key(51),'msrc-2027','research_presenter','Synthetic presentation certificate','شهادة عرض تجريبية','Synthetic signature'),
 (pg_temp.retention_key(52),'synthetic-retention-rehearsal-other','research_presenter','Other synthetic certificate','شهادة تجريبية أخرى','Synthetic signature');
insert into msrc_certificates.batches(id,edition_key,template_id,released_by,template_snapshot) values
 (pg_temp.retention_key(53),'msrc-2027',pg_temp.retention_key(51),pg_temp.registration_actor(9843),'{}'),
 (pg_temp.retention_key(54),'synthetic-retention-rehearsal-other',pg_temp.retention_key(52),pg_temp.registration_actor(9846),'{}');
insert into msrc_certificates.certificates(id,edition_key,actor_id,batch_id,kind,recipient_name,certificate_type,edition,activity,signature,
 status,issued_at,pdf,download_until,verify_until)
 select pg_temp.retention_key(x.n),case when x.n=65 then 'synthetic-retention-rehearsal-other' else 'msrc-2027' end,
  pg_temp.registration_actor(x.owner),pg_temp.retention_key(case when x.n=65 then 54 else 53 end),
  'research_presenter','Private research-retention canary','Synthetic presentation certificate','Synthetic edition','Synthetic report','Synthetic signature',
  x.status,case when x.status<>'pending' then '2027-04-08 15:00+03'::timestamptz end,
  case when x.status='issued' then convert_to('%PDF-synthetic-rehearsal','UTF8') end,x.download_until,x.verify_until
 from (values(61,9843,'issued',least(now()-interval '1 day','2028-01-27 00:00+03'),'2029-01-30 00:00+03'::timestamptz),
  (62,9845,'pending',null,null),(63,9841,'issued',greatest(now()+interval '1 day','2028-01-29 00:00+03'),'2029-01-28 07:00+03'),
  (64,9842,'revoked',null,null),(65,9846,'issued',greatest(now()+interval '1 day','2028-02-01 00:00+03'),'2029-02-01 00:00+03')) x(n,owner,status,download_until,verify_until);
insert into msrc_certificates.corrections(certificate_id,requested_name) values
 (pg_temp.retention_key(63),'Private research-retention canary correction');
insert into msrc_certificates.audit(edition_key,certificate_id,event,reason) values
 ('msrc-2027',pg_temp.retention_key(63),'synthetic.correction','Private research-retention canary');
-- Use the same held outbox association as issuance, with synthetic test addresses only.
select msrc_certificates.enqueue(c) from msrc_certificates.certificates c where c.id in(pg_temp.retention_key(61),pg_temp.retention_key(65));

insert into msrc_research_archive.settings(edition_key,enabled,public_enabled) values('msrc-2027',true,true);
insert into msrc_research_archive.records(id,edition_key,award_id,owner_id,display_name,award_label,prepared_by)
 select pg_temp.retention_key(n),case when n=84 then 'synthetic-retention-rehearsal-other' else 'msrc-2027' end,
  pg_temp.retention_key(n+100),pg_temp.registration_actor(9843),'Private research-retention canary','Synthetic award',pg_temp.registration_actor(9843)
 from generate_series(80,84) n;
insert into msrc_research_archive.consent_events(record_id,version,granted,owner_id)
 select pg_temp.retention_key(n),v,g,pg_temp.registration_actor(9843)
 from (values(80,1,true),(81,1,true),(81,2,false),(82,1,true),(84,1,true)) x(n,v,g);
insert into msrc_research_archive.publications(record_id,consent_version,approved_by)
 select pg_temp.retention_key(n),1,pg_temp.registration_actor(9843) from unnest(array[80,81,84]) n;

create table if not exists storage.buckets(id text primary key,name text not null,public boolean not null);
alter table storage.objects add column if not exists bucket_id text, add column if not exists name text,
 add column if not exists version text, add column if not exists metadata jsonb;
insert into storage.buckets(id,name,public) values('msrc-research-final-materials','msrc-research-final-materials',false) on conflict(id) do nothing;
insert into msrc_research_event.allocations(id,submission_id,submission_version,format,actor_id) values
 (pg_temp.retention_key(31),pg_temp.retention_key(3),1,'poster',pg_temp.registration_actor(9843)),
 (pg_temp.retention_key(32),pg_temp.retention_key(6),1,'oral',pg_temp.registration_actor(9846));
insert into msrc_research_event.allocation_publications(allocation_id,actor_id) values
 (pg_temp.retention_key(31),pg_temp.registration_actor(9843)),(pg_temp.retention_key(32),pg_temp.registration_actor(9846));
insert into msrc_research_event.material_requests(id,allocation_id,deadline,instructions_en,instructions_ar,deliverables,actor_id) values
 (pg_temp.retention_key(40),pg_temp.retention_key(31),now(),'Synthetic request','طلب تجريبي','[]',pg_temp.registration_actor(9843)),
 (pg_temp.retention_key(41),pg_temp.retention_key(32),now(),'Synthetic request','طلب تجريبي','[]',pg_temp.registration_actor(9846));
insert into msrc_research_event.material_publications(request_id,actor_id,published_at) values
 (pg_temp.retention_key(40),pg_temp.registration_actor(9843),now()),(pg_temp.retention_key(41),pg_temp.registration_actor(9846),now());
insert into msrc_research_event.material_files(id,request_id,deliverable_key,version,format,name,object_path,mime,byte_size,actor_id)
 select pg_temp.retention_key(n),pg_temp.retention_key(case when n=46 then 41 else 40 end),'presentation',n-41,'pdf','private-canary.pdf',
  pg_temp.retention_key(case when n=46 then 41 else 40 end)::text||'/'||pg_temp.retention_key(n)::text||'.pdf','application/pdf',18,pg_temp.registration_actor(9843)
 from generate_series(42,46) n;
insert into msrc_research_event.material_receipts(file_id,object_id,object_version,finalized_at) values
 (pg_temp.retention_key(43),pg_temp.retention_key(73),'recorded',now()),
 (pg_temp.retention_key(44),pg_temp.retention_key(74),'recorded',now()),
 (pg_temp.retention_key(45),pg_temp.retention_key(75),'recorded',now());
insert into storage.objects(id,bucket_id,name,version,metadata)
 select pg_temp.retention_key(n+30),'msrc-research-final-materials',
  pg_temp.retention_key(case when n=46 then 41 when n=49 then 99 else 40 end)::text||'/'||pg_temp.retention_key(n)::text||'.pdf',
  case when n=44 then 'new-version' else 'recorded' end,'{"size":18,"mimetype":"application/pdf"}'
 from unnest(array[42,44,45,46,48,49]) n;

select is(pg_temp.retention_rehearse('2028-01-27 20:59:59.999999+00')#>>'{inventory,dateState}','before_deadline','One microsecond before Riyadh midnight remains before deadline');
select is(pg_temp.retention_rehearse('2028-01-27 20:59:59.999999+00')->'submissions',
 '{"total":4,"held":1,"notDue":3,"dueForReconciliation":0,"dueWithSnapshots":0,"dueDraftsWithoutSnapshots":0,"finalizedWithoutSnapshots":0}'::jsonb,
 'Different edition excluded and two open holds count one held submission');
select is(pg_temp.retention_rehearse('2028-01-27 21:00:00+00')#>>'{inventory,dateState}','deadline_date','Exact Riyadh midnight enters deadline date');
select is(pg_temp.retention_rehearse()->'submissions',
 '{"total":4,"held":1,"notDue":0,"dueForReconciliation":3,"dueWithSnapshots":1,"dueDraftsWithoutSnapshots":2,"finalizedWithoutSnapshots":0}'::jsonb,
 'Evidence-backed and draft candidates are counted, including the released hold');
select is(pg_temp.retention_rehearse('2028-01-28 21:00+00')#>>'{inventory,dateState}','after_deadline','Next Riyadh midnight marks after deadline');
select is(pg_temp.retention_rehearse()->'closeoutReceipts','1'::jsonb,'Private closeout acts are inventoried without their reasons');
select is(pg_temp.retention_rehearse()->'archive',
 '{"records":4,"awaitingConsent":1,"consentedAwaitingApproval":1,"publishedWithCurrentConsent":1,"withdrawnConsent":1,"publicationRows":2,"consentEvents":4,"operations":0,"publicSettingEnabled":true}'::jsonb,
 'Archive inventory separates exact approval from historic publication, pending or withdrawn consent');
select is(jsonb_array_length(public.msrc_research_archive_public('msrc-2027')->'winners'),1,'Only the current consented archive snapshot is visible');
insert into msrc_research_archive.consent_events(record_id,version,granted,owner_id) values
 (pg_temp.retention_key(80),2,false,pg_temp.registration_actor(9843));
select is(jsonb_array_length(public.msrc_research_archive_public('msrc-2027')->'winners'),0,'Withdrawal removes the public snapshot');
select ok(pg_temp.retention_rehearse()->'archive' @> '{"publishedWithCurrentConsent":0,"withdrawnConsent":2,"publicationRows":2,"consentEvents":5}'::jsonb,
 'Withdrawal remains accountable in aggregates without purging archive evidence');
select is(pg_temp.retention_rehearse()->'storageMetadata',
 '{"linkedMetadataRows":3,"uploadedWithoutReceipt":1,"receiptPathsMissing":1,"receiptIdentityMismatches":1,"knownRequestPathsWithoutReservation":1}'::jsonb,
 'Storage manifest counts reservations, missing files, changed identity and orphan paths under scoped requests');
select ok(pg_temp.retention_rehearse()->'researchCertificates' @>
 '{"total":4,"pendingGeneration":1,"revokedOrReplaced":1,"privatePdfs":2,"pastConfiguredPdfExpiry":1,"pdfExpiryAfterResearchDate":1,"verificationExpiryAfterPolicyDate":1,"minimalVerificationCandidates":2,"verificationCandidatesPastPolicyDate":0,"linkedNotices":1,"heldPendingNotices":1,"verificationDueDate":"2029-01-28","verificationDateState":"before_deadline","minimalVerificationFields":["name","certificateNumber","issuedDate"],"correctionRequests":1,"pendingCorrectionRequests":1,"linkedAuditRows":1}'::jsonb,
 'PDFs, notices and correction evidence remain separate from the approved verification fields');
select is(pg_temp.retention_rehearse('2029-01-27 20:59:59.999999+00')#>>'{researchCertificates,verificationDateState}','before_deadline','Certificate verification has its own Riyadh boundary');
select is(pg_temp.retention_rehearse('2029-01-27 21:00+00')#>>'{researchCertificates,verificationDateState}','deadline_date','Verification deadline date begins exactly at midnight in Riyadh');
select ok(pg_temp.retention_rehearse('2029-01-28 21:00+00')->'researchCertificates' @>
 '{"verificationDateState":"after_deadline","minimalVerificationCandidates":0,"verificationCandidatesPastPolicyDate":2}'::jsonb,
 'The next day no verification records remain candidates for retention in the policy window');
select ok(pg_temp.retention_rehearse()::text !~ 'Private research-retention canary|retention-author|example\.invalid|e7da0000',
 'Rehearsal carries no private text, identifiers or recipient data');
select ok(exists(select 1 from msrc_outbox.messages m join msrc_outbox.identities i on i.id=m.id
 where i.key_hash=sha256(convert_to('certificate/'||pg_temp.retention_key(61)::text,'UTF8')) and m.delivery_hold and m.status='queued')
 and exists(select 1 from storage.objects o where o.id=pg_temp.retention_key(72))
 and exists(select 1 from msrc_certificates.certificates c where c.id=pg_temp.retention_key(61) and c.pdf is not null),
 'Inventory calls did not claim email, clear PDF bytes, change metadata or alter record states');

select throws_like($$delete from msrc_abstracts.submissions where id=pg_temp.retention_key(3)$$,
 '%violates%foreign key constraint%snapshots_submission_id_fkey%', 'Finalized submission cannot be erased around its actual linked snapshots');
select throws_ok($$delete from msrc_abstracts.snapshots where submission_id=pg_temp.retention_key(3)$$,'55000',null,'The append-only snapshot cannot be deleted as an ad hoc cleanup');
select throws_ok($$delete from msrc_abstracts.audit where target_id=pg_temp.retention_key(3)$$,'55000',null,'Audit links need separate authorized disposition');
select throws_ok($$delete from msrc_certificates.certificates where id=pg_temp.retention_key(61)$$,'42501',null,'The operational certificate row cannot be treated as a disposable verification projection');
select throws_ok($$update msrc_certificates.certificates set pdf=null where id=pg_temp.retention_key(61)$$,'42501',null,'Private PDF remains protected by the existing maintenance guard');

-- Reconcile only the one fixture eligible for the existing certificate worker.
-- Abort the transaction if any other potentially affected input is present.
do $$begin
 if exists(select 1 from msrc_certificates.answers) or exists(select 1 from msrc_certificates.certificates c
  where c.pdf is not null and c.download_until<=clock_timestamp() and c.id<>pg_temp.retention_key(61)) then
  raise exception 'Certificate maintenance rehearsal requires an empty baseline apart from its synthetic fixtures.';
 end if;
end$$;
select is(msrc_certificates.maintain(),'{"state":"updated","feedbackPurged":0,"pdfsPurged":1}'::jsonb,
 'Existing certificate maintenance can clear the expired synthetic PDF under its own guard');
select ok(pg_temp.retention_rehearse()->'researchCertificates' @> '{"privatePdfs":1,"minimalVerificationCandidates":2,"heldPendingNotices":1}'::jsonb,
 'Clearing expired PDF bytes preserves the distinct verification candidates and inventories the held notice');

-- Rehearse a minimal verification export and restore suppression inside this rollback.
-- Keep synthetic draft UUIDs explicit. No foreign keys or immutability triggers are bypassed.
create temporary table retention_verification_sample on commit drop as
 select c.recipient_name as name,c.code as "certificateNumber",(c.issued_at at time zone 'Asia/Riyadh')::date as "issuedDate"
 from msrc_certificates.certificates c where c.id in(pg_temp.retention_key(61),pg_temp.retention_key(63)) and c.status='issued';
select is((select count(*) from retention_verification_sample),2::bigint,'Exactly two synthetic issued verification records can be projected');
select is((select array_agg(k order by k) from jsonb_object_keys(to_jsonb((select v from retention_verification_sample v limit 1))) k),
 array['certificateNumber','issuedDate','name']::text[],'Verification sample has only the three fields in the approved policy');
create temporary table retention_restore_sample on commit drop as
 select s.id,s.edition_key,s.document from msrc_abstracts.submissions s where s.id in(pg_temp.retention_key(1),pg_temp.retention_key(2),pg_temp.retention_key(6));
create temporary table retention_discarded(id uuid primary key) on commit drop;
with rehearsal_delete as (
 delete from msrc_abstracts.submissions s where s.id in(pg_temp.retention_key(1),pg_temp.retention_key(2),pg_temp.retention_key(6))
 and s.edition_key='msrc-2027' and s.status='draft' and s.finalized_at is null
 and not exists(select 1 from msrc_participant.retention_holds h where h.actor_id=s.actor_id and h.released_at is null)
 and not exists(select 1 from msrc_abstracts.snapshots x where x.submission_id=s.id) returning s.id
) insert into retention_discarded select id from rehearsal_delete;
select is((select array_agg(id) from retention_discarded),array[pg_temp.retention_key(1)],'Only the allowlisted, disposable, unheld draft was deleted');
select is(pg_temp.retention_rehearse()->'submissions',
 '{"total":3,"held":1,"notDue":0,"dueForReconciliation":2,"dueWithSnapshots":1,"dueDraftsWithoutSnapshots":1,"finalizedWithoutSnapshots":0}'::jsonb,
 'Rehearsal counts change by exactly one draft while held and finalized submissions remain');
select is((select count(*) from retention_restore_sample copy where not exists(select 1 from retention_discarded log where log.id=copy.id)),
 2::bigint,'The test restore filter suppresses the deleted draft and keeps the held and other-edition copies');
select is((select count(*) from retention_verification_sample),2::bigint,'Draft removal leaves the independent minimal verification sample');

select * from finish();
rollback;
