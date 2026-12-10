-- PRV-05/06, DAT-04, BL-SEC-07/08: aggregate retention reconciliation only.
begin;

-- A missing maintenance marker must deny an otherwise-expired PDF change.
create or replace function msrc_certificates.protect_certificate() returns trigger
 language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception using errcode='42501',message='Certificate history is immutable.';end if;
 if (to_jsonb(new)-array['status','pdf','issued_at','download_until','verify_until','worker_id','lease_token','lease_until'])
 is distinct from (to_jsonb(old)-array['status','pdf','issued_at','download_until','verify_until','worker_id','lease_token','lease_until'])
 or (old.pdf is not null and new.pdf is distinct from old.pdf and not(new.pdf is null and old.download_until is not null
 and old.download_until<=clock_timestamp() and current_setting('msrc_certificates.retention',true) is not distinct from txid_current()::text))
 or (old.status in('revoked','replaced') and new.status<>old.status) or (old.status='issued' and new.status='pending')
 or (old.status='pending' and new.status='issued' and new.pdf is null) then
  raise exception using errcode='42501',message='Certificate snapshot is immutable.';
 end if;
 return new;
end$$;

create function msrc_abstracts.retention_rehearsal(target_edition text, observed_at timestamptz) returns jsonb
 language plpgsql stable security invoker set search_path='' as $$
declare
 inventory jsonb:=msrc_abstracts.retention_preview(target_edition,observed_at);
 research_deadline date;
 verification_deadline constant date:=date '2029-01-28';
 riyadh_date date;
 submissions jsonb;
 certificates jsonb;
 archive jsonb;
 storage_objects regclass:=to_regclass('storage.objects');
 storage_metadata jsonb;
begin
 if inventory->>'state'<>'preview' then return inventory;end if;
 research_deadline:=(inventory->>'deletionDueDate')::date;
 riyadh_date:=(inventory->>'observedRiyadhDate')::date;

 with evidence as (
  select s.finalized_at is not null as finalized,
   exists(select 1 from msrc_participant.retention_holds h where h.actor_id=s.actor_id and h.released_at is null) as held,
   exists(select 1 from msrc_abstracts.snapshots snap where snap.submission_id=s.id) as has_snapshot
  from msrc_abstracts.submissions s where s.edition_key=target_edition
 )
 select jsonb_build_object(
  'total',count(*),
  'held',count(*) filter(where held),
  'notDue',count(*) filter(where not held and riyadh_date<research_deadline),
  'dueForReconciliation',count(*) filter(where not held and riyadh_date>=research_deadline),
  'dueWithSnapshots',count(*) filter(where not held and riyadh_date>=research_deadline and has_snapshot),
  'dueDraftsWithoutSnapshots',count(*) filter(where not held and riyadh_date>=research_deadline and not finalized and not has_snapshot),
  'finalizedWithoutSnapshots',count(*) filter(where finalized and not has_snapshot)
 ) into submissions from evidence;

 with research_certificates as (
  select c.id,c.status,c.pdf is not null as has_pdf,c.download_until,c.verify_until,
   c.status='issued' and c.issued_at is not null and length(btrim(c.recipient_name))>0 as minimal_candidate
  from msrc_certificates.certificates c where c.edition_key=target_edition and msrc_certificates.is_research_role(c.kind)
 ), notices as (
  select m.delivery_hold,m.status from research_certificates c join msrc_outbox.identities i
   on i.key_hash=sha256(convert_to('certificate/'||c.id::text,'UTF8'))
  join msrc_outbox.messages m on m.id=i.id and m.template_key='certificate_notice'
 )
 select jsonb_build_object(
  'total',count(*),
  'pendingGeneration',count(*) filter(where status='pending'),
  'revokedOrReplaced',count(*) filter(where status in('revoked','replaced')),
  'privatePdfs',count(*) filter(where has_pdf),
  'pastConfiguredPdfExpiry',count(*) filter(where has_pdf and download_until<=observed_at),
  'pdfExpiryAfterResearchDate',count(*) filter(where has_pdf and (download_until at time zone 'Asia/Riyadh')::date>research_deadline),
  'verificationExpiryAfterPolicyDate',count(*) filter(where (verify_until at time zone 'Asia/Riyadh')::date>verification_deadline),
  'minimalVerificationCandidates',count(*) filter(where minimal_candidate and riyadh_date<=verification_deadline),
  'verificationCandidatesPastPolicyDate',count(*) filter(where minimal_candidate and riyadh_date>verification_deadline),
  'linkedNotices',(select count(*) from notices),
  'heldPendingNotices',(select count(*) from notices where delivery_hold and status in('queued','failed_retryable')),
  'correctionRequests',(select count(*) from msrc_certificates.corrections q join research_certificates c on c.id=q.certificate_id),
  'pendingCorrectionRequests',(select count(*) from msrc_certificates.corrections q join research_certificates c on c.id=q.certificate_id where q.status='pending'),
  'linkedAuditRows',(select count(*) from msrc_certificates.audit q join research_certificates c on c.id=q.certificate_id where q.edition_key=target_edition)
 ) into certificates from research_certificates;

 with records as (
  select r.id,c.version,c.granted,p.record_id is not null as exact_publication
  from msrc_research_archive.records r
  left join lateral msrc_research_archive.latest_consent(r.id) c on true
  left join msrc_research_archive.publications p on p.record_id=r.id and p.consent_version=c.version
  where r.edition_key=target_edition
 )
 select jsonb_build_object(
  'records',count(*),
  'awaitingConsent',count(*) filter(where version is null),
  'consentedAwaitingApproval',count(*) filter(where granted and not exact_publication),
  'publishedWithCurrentConsent',count(*) filter(where granted and exact_publication),
  'withdrawnConsent',count(*) filter(where not granted),
  'publicationRows',(select count(*) from msrc_research_archive.publications p join records r on r.id=p.record_id),
  'consentEvents',(select count(*) from msrc_research_archive.consent_events c join records r on r.id=c.record_id),
  'operations',(select count(*) from msrc_research_archive.operations o where o.edition_key=target_edition),
  'publicSettingEnabled',exists(select 1 from msrc_research_archive.settings s where s.edition_key=target_edition and s.enabled and s.public_enabled)
 ) into archive from records;

 if storage_objects is not null and (
  select count(*)=4 from pg_catalog.pg_attribute a where a.attrelid=storage_objects and not a.attisdropped
  and ((a.attname='id' and a.atttypid='uuid'::regtype)
   or (a.attname in('bucket_id','name','version') and a.atttypid in('text'::regtype,'varchar'::regtype)))
 ) then
  -- Inspect scoped metadata even for reservations without an upload receipt.
  -- The bucket is shared across editions and an unlinked path cannot be attributed to one.
  execute format($storage$
   with requests as (
    select r.id from msrc_research_event.material_requests r
    join msrc_research_event.allocations a on a.id=r.allocation_id
    join msrc_abstracts.submissions s on s.id=a.submission_id where s.edition_key=$1
   ), files as (
    select f.object_path,receipt.object_id,receipt.object_version from requests r
    join msrc_research_event.material_files f on f.request_id=r.id
    left join msrc_research_event.material_receipts receipt on receipt.file_id=f.id
   ), paths as (
    select o.id,o.version::text,o.name from %s o
    where o.bucket_id='msrc-research-final-materials' and (
     exists(select 1 from requests r where r.id::text=split_part(o.name,'/',1))
     or exists(select 1 from files f where f.object_path=o.name)
    )
   )
   select jsonb_build_object(
    'linkedMetadataRows',(select count(*) from paths o join files f on f.object_path=o.name),
    'uploadedWithoutReceipt',(select count(*) from paths o join files f on f.object_path=o.name where f.object_id is null),
    'receiptPathsMissing',(select count(*) from files f where f.object_id is not null and not exists(select 1 from paths o where o.name=f.object_path)),
    'receiptIdentityMismatches',(select count(*) from paths o join files f on f.object_path=o.name
     where f.object_id is not null and (o.id,o.version) is distinct from (f.object_id,f.object_version)),
    'knownRequestPathsWithoutReservation',(select count(*) from paths o where not exists(select 1 from files f where f.object_path=o.name))
   )
  $storage$,storage_objects) into storage_metadata using target_edition;
 end if;

 return jsonb_build_object(
  'state','rehearsal',
  'inventory',inventory,
  'submissions',submissions,
  'researchCertificates',certificates||jsonb_build_object(
   'verificationDueDate',verification_deadline,
   'verificationDateState',case when riyadh_date<verification_deadline then 'before_deadline'
    when riyadh_date=verification_deadline then 'deadline_date' else 'after_deadline' end,
   'minimalVerificationFields',jsonb_build_array('name','certificateNumber','issuedDate')
  ),
  'archive',archive,
  'closeoutReceipts',(select count(*) from msrc_research_event.access_closeout c where c.edition_key=target_edition),
  'storageMetadata',storage_metadata,
  'flags',jsonb_build_object(
   'productionDeletionEnabled',false,
   'archiveConsentAndExceptionsRequireReview',true,
   'certificateVerificationSeparationRequired',true,
   'externalStoresAndRestoreRequireVerification',true,
   'unattributedBucketPathsRequireReconciliation',true
  )
 );
end;
$$;

alter function msrc_abstracts.retention_rehearsal(text,timestamptz) owner to postgres;
revoke all on function msrc_abstracts.retention_rehearsal(text,timestamptz) from public,anon,authenticated,service_role;
comment on function msrc_abstracts.retention_rehearsal(text,timestamptz) is
 'Native postgres read-only aggregate. The supplied time classifies deadlines and configured certificate expiries. Holds and rows are read from the current database snapshot. Counts guide reconciliation and never authorize disposition.';

commit;
