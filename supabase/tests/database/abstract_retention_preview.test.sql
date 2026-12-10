-- PRV-05/06 / BL-SEC-07. Synthetic records under rollback, never a hosted run.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
set local timezone='Pacific/Honolulu';
select no_plan();
\ir ../support/registration-fixtures.psql

select is(msrc_abstracts.retention_preview('msrc-2027','2028-01-28 00:00+03'),
 '{"state":"edition_not_configured"}'::jsonb,'Known policy requires the edition configuration');
select is(msrc_abstracts.retention_preview(null,'2028-01-28 00:00+03'),
 '{"state":"unsupported_edition"}'::jsonb,'An explicit known edition is required');
select throws_ok($$select msrc_abstracts.retention_preview('msrc-2027',null)$$,'22023',null,'A missing time is invalid');
select throws_ok($$select msrc_abstracts.retention_preview('msrc-2027','infinity')$$,'22023',null,'An infinite time is invalid');
select ok(not has_function_privilege(role_name,'msrc_abstracts.retention_preview(text,timestamptz)','EXECUTE'),
 role_name||' has no planner execute grant') from unnest(array['anon','authenticated','service_role']) role_name;
select ok((select p.proowner='postgres'::regrole and not p.prosecdef and p.provolatile='s'
 and 'search_path=""'=any(p.proconfig) from pg_proc p
 where p.oid='msrc_abstracts.retention_preview(text,timestamptz)'::regprocedure),
 'Planner remains a stable postgres-owned invoker in the private schema');
set local role service_role;
select throws_ok($$select msrc_abstracts.retention_preview('msrc-2027','2028-01-28 00:00+03')$$,'42501',null,'Direct service role invocation is denied');
reset role;

insert into msrc_authorization.edition_config(edition_key) values('msrc-2027'),('synthetic-retention-other');
select ok(msrc_abstracts.retention_preview('msrc-2027','2028-01-28 00:00+03')#>'{flags}' @>
 '{"activeSubmitterHolds":false,"heldOutboxPending":false,"activeAdvisoryJobs":false,"externalStoresRequireVerification":true}'::jsonb,
 'An empty database never clears external reconciliation');
insert into msrc_abstracts.settings(edition_key,version,configuration)
 values('msrc-2027',1,'{}'),('synthetic-retention-other',1,'{}');
insert into msrc_abstracts.settings_versions(edition_key,version,configuration)
 select edition_key,1,'{}' from msrc_abstracts.settings;
insert into msrc_abstracts.advisory_settings(edition_key,version,configuration)
 select edition_key,1,'{}' from msrc_abstracts.settings;
insert into msrc_research_event.settings(edition_key,version,configuration)
 select edition_key,1,'{}' from msrc_abstracts.settings;
insert into msrc_research_event.settings_versions(edition_key,version,configuration)
 select edition_key,1,'{}' from msrc_abstracts.settings;
update msrc_participant.policy set enabled=true,privacy_version='synthetic-registration-notice',email_daily_limit=1000;
update msrc_participant.retention_policy set enabled=true;
select pg_temp.registration_fixture(9811,'msrc-2027');
select pg_temp.registration_fixture(9812,'synthetic-retention-other');
insert into msrc_participant.retention_holds(actor_id,reason,released_at) values
 (pg_temp.registration_actor(9811),'legal',null),
 (pg_temp.registration_actor(9811),'security',null),
 (pg_temp.registration_actor(9812),'operational',null);

create temporary table retention_fixture as
 select edition_key,actor_id,gen_random_uuid() submission_id,gen_random_uuid() decision_id,
  gen_random_uuid() batch_id,gen_random_uuid() screening_id,gen_random_uuid() supervisor_outbox_id,
  gen_random_uuid() advisory_run_id,gen_random_uuid() advisory_job_id,gen_random_uuid() advisory_id,
  gen_random_uuid() review_assignment_id,gen_random_uuid() allocation_id,gen_random_uuid() event_assignment_id,
  gen_random_uuid() award_id,gen_random_uuid() winner_id
 from (values ('msrc-2027',pg_temp.registration_actor(9811)),
  ('synthetic-retention-other',pg_temp.registration_actor(9812))) fixture(edition_key,actor_id);
insert into msrc_abstracts.submissions(id,edition_key,actor_id,version,document,status,reference,word_count,finalized_at)
 select submission_id,edition_key,actor_id,1,'{"title":"Sensitive synthetic canary"}','accepted',edition_key||'-SYNTHETIC',6,now()
 from retention_fixture;
-- Unfinalized documents can remain after superseding and may have no profile or snapshot.
insert into msrc_abstracts.submissions(edition_key,actor_id,version,document,status,word_count)
 values ('msrc-2027',gen_random_uuid(),1,'{"title":"Sensitive synthetic canary"}','draft',6);
insert into msrc_abstracts.snapshots(submission_id,version,document,word_count,settings_version)
 select submission_id,1,'{"title":"Sensitive synthetic canary"}',6,1 from retention_fixture;
insert into msrc_abstracts.authors(submission_id,submission_version,position,author_id,name,email,affiliations)
 select submission_id,1,1,gen_random_uuid(),'Sensitive synthetic canary','author-canary@example.invalid',array['Synthetic']
 from retention_fixture;
insert into msrc_abstracts.operations(edition_key,actor_id,operation_id,input_hash,result)
 select edition_key,actor_id,gen_random_uuid(),sha256('payload'),'{"title":"Sensitive synthetic canary"}' from retention_fixture;
insert into msrc_abstracts.audit(edition_key,actor_id,event,target_id,details)
 select edition_key,actor_id,'synthetic.preview',submission_id,'{"title":"Sensitive synthetic canary"}' from retention_fixture;
insert into msrc_abstracts.packets(submission_id,submission_version,packet,prepared_by)
 select submission_id,1,'{"title":"Sensitive synthetic canary"}',actor_id from retention_fixture;
insert into msrc_abstracts.screenings(id,submission_id,submission_version,sequence,status,actor_id,session_id,
 operation_id,input_hash,input,note,investigation,investigation_note,similarity_matches,external_checked,external_reference)
 select screening_id,submission_id,1,1,'pending',actor_id,gen_random_uuid(),gen_random_uuid(),
  sha256('payload'),'{}','Sensitive synthetic canary',true,'Synthetic','[]',false,''
 from retention_fixture;
insert into msrc_abstracts.screening_gates(screening_id,gate,passed,note,actor_id,correctable)
 select screening_id,7,null,'Synthetic',actor_id,false from retention_fixture;
insert into msrc_abstracts.assignments(id,edition_key,submission_id,submission_version,rubric_version,reviewer_id)
 select review_assignment_id,edition_key,submission_id,1,1,gen_random_uuid() from retention_fixture;
insert into msrc_abstracts.scorecard_versions(assignment_id,version,scorecard,completed)
 select review_assignment_id,1,'{}',false from retention_fixture;
insert into msrc_abstracts.advisory_runs(id,edition_key,operation_id,actor_id,input_hash,configuration,abstract_count,estimated_cost)
 select advisory_run_id,edition_key,gen_random_uuid(),actor_id,'synthetic','{}',1,1 from retention_fixture;
insert into msrc_abstracts.advisory_jobs(id,run_id,edition_key,submission_id,submission_version,rubric_version)
 select advisory_job_id,advisory_run_id,edition_key,submission_id,1,1 from retention_fixture;
insert into msrc_abstracts.advisory_records(id,job_id,scores,model,prompt_version)
 select advisory_id,advisory_job_id,'[]','synthetic','synthetic' from retention_fixture;
insert into msrc_abstracts.advisory_confirmations(advisory_id,item_key,value,actor_id,session_id,operation_id,screening_id)
 select advisory_id,'G1','{}',actor_id,gen_random_uuid(),gen_random_uuid(),screening_id from retention_fixture;
insert into msrc_abstracts.decisions(id,submission_id,submission_version,outcome,reason,instructions,actor_id,review_basis)
 select decision_id,submission_id,1,'accept','Synthetic','Sensitive synthetic canary',actor_id,'{}' from retention_fixture;
insert into msrc_abstracts.batches(id,edition_key,decision_ids,actor_id)
 select batch_id,edition_key,array[decision_id],actor_id from retention_fixture;
insert into msrc_abstracts.publications(decision_id,batch_id)
 select decision_id,batch_id from retention_fixture;
select msrc_abstracts.enqueue(decision_id,'applicant-canary@example.invalid',
 jsonb_build_object('reference',edition_key||'-SYNTHETIC','outcome','accept','instructions','Sensitive synthetic canary','revision_deadline',null))
 from retention_fixture;
-- A held message with a similarly shaped payload but no graph link is not attributed to this edition.
select msrc_abstracts.enqueue(gen_random_uuid(),'applicant-canary@example.invalid',
 '{"reference":"msrc-2027-SYNTHETIC","outcome":"accept","instructions":"Sensitive synthetic canary","revision_deadline":null}');
insert into msrc_outbox.identities(id,key_hash,input_hash)
 select supervisor_outbox_id,sha256(convert_to(supervisor_outbox_id::text,'UTF8')),sha256('synthetic') from retention_fixture;
insert into msrc_abstracts.supervisor_notifications(edition_key,submission_id,submission_version,screening_id,outbox_id)
 select edition_key,submission_id,1,screening_id,supervisor_outbox_id from retention_fixture;
insert into msrc_outbox.messages(id,template_key,template_version,locale,recipient_email,payload,provider_idempotency_key,delivery_hold)
 select supervisor_outbox_id,'abstract_supervisor',1,'en','supervisor-canary@example.invalid',
  '{"supervisor_name":"Synthetic","abstract_title":"Sensitive synthetic canary","presenter_name":"Synthetic"}',
  'msrc-outbox/'||supervisor_outbox_id::text,true from retention_fixture;
insert into msrc_research_event.allocations(id,submission_id,submission_version,format,actor_id)
 select allocation_id,submission_id,1,'oral',actor_id from retention_fixture;
insert into msrc_research_event.allocation_publications(allocation_id,actor_id)
 select allocation_id,actor_id from retention_fixture;
insert into msrc_research_event.assignments(id,edition_key,submission_id,submission_version,category_id,judge_id,settings_version)
 select event_assignment_id,edition_key,submission_id,1,'synthetic',gen_random_uuid(),1 from retention_fixture;
insert into msrc_research_event.scorecard_versions(assignment_id,version,scorecard,status)
 select event_assignment_id,1,'{}','draft' from retention_fixture;
insert into msrc_research_event.awards(id,submission_id,submission_version,category_id,label,reason,tie_resolution,judging_basis,configuration,actor_id)
 select award_id,submission_id,1,'synthetic','Synthetic','Synthetic','Synthetic','{}','{}',actor_id from retention_fixture;
insert into msrc_research_event.supervisors(id,award_id,actor_id,name,affiliation,email,confirmed)
 select winner_id,award_id,actor_id,'Sensitive synthetic canary','Synthetic','winner-canary@example.invalid',true from retention_fixture;
insert into msrc_research_event.confirmations(award_id,supervisor_id,actor_id,validation_reason)
 select award_id,winner_id,actor_id,'Synthetic' from retention_fixture;
insert into msrc_research_event.award_publications(award_id,actor_id)
 select award_id,actor_id from retention_fixture;

create function pg_temp.retention_graph_check() returns text language sql stable as $$
 select md5(jsonb_build_array(
  (select jsonb_agg(to_jsonb(x) order by x.id) from msrc_abstracts.submissions x),
  (select jsonb_agg(to_jsonb(x) order by x.submission_id,x.version) from msrc_abstracts.snapshots x),
  (select jsonb_agg(to_jsonb(x) order by x.submission_id,x.submission_version,x.position) from msrc_abstracts.authors x),
  (select jsonb_agg(to_jsonb(x) order by x.operation_id) from msrc_abstracts.operations x),
  (select jsonb_agg(to_jsonb(x) order by x.id) from msrc_abstracts.audit x),
  (select jsonb_agg(to_jsonb(x) order by x.id) from msrc_abstracts.screenings x),
  (select jsonb_agg(to_jsonb(x) order by x.id) from msrc_abstracts.advisory_jobs x),
  (select jsonb_agg(to_jsonb(x) order by x.id) from msrc_outbox.messages x),
  (select jsonb_agg(to_jsonb(x) order by x.id) from msrc_outbox.identities x),
  (select jsonb_agg(to_jsonb(x) order by x.id) from msrc_research_event.awards x),
  (select jsonb_agg(to_jsonb(x) order by x.id) from msrc_research_event.supervisors x),
  (select jsonb_agg(to_jsonb(x) order by x.id) from msrc_participant.retention_holds x)
 )::text);
$$;
create temporary table retention_graph_before as select pg_temp.retention_graph_check() checksum;
create temporary table retention_result as
 select msrc_abstracts.retention_preview('msrc-2027','2028-01-27 21:00+00') as result;

select is(msrc_abstracts.retention_preview('synthetic-retention-other','2028-01-28 21:00+00'),
 '{"state":"unsupported_edition"}'::jsonb,'A separately configured edition receives no deadline or counts');
select is(msrc_abstracts.retention_preview('msrc-2027','2028-01-27 20:59:59.999999+00')->>'dateState',
 'before_deadline','One microsecond before Riyadh midnight is the preceding date');
select is((select result->>'dateState' from retention_result),'deadline_date','Riyadh Jan 28 starts at 21:00 UTC the day before');
select is(msrc_abstracts.retention_preview('msrc-2027','2028-01-28 20:59:59.999999+00')->>'dateState',
 'deadline_date','The last instant of Jan 28 is still the scheduled date');
select is(msrc_abstracts.retention_preview('msrc-2027','2028-01-28 21:00+00')->>'dateState',
 'after_deadline','After Jan 28 is a separate state');
select is((select result->>'deletionDueDate' from retention_result),'2028-01-28','Preview uses the fixed policy deadline');
select is((select result#> '{counts,intake}' from retention_result),
 '{"unfinalizedSubmissions":1,"finalizedSubmissions":1,"snapshots":1,"authors":1,"operations":1,"audit":1,"ownersWithActiveHolds":1}'::jsonb,
 'Counts drafts without profiles, edition-owned copies and distinct held submitters');
select is((select result#> '{counts,review}' from retention_result),
 '{"packets":1,"screenings":1,"screeningGates":1,"additionalReviewRequests":0,"assignments":1,"scorecardVersions":1,"advisoryRuns":1,"advisoryJobs":1,"activeAdvisoryJobs":1,"advisoryRecords":1,"advisoryConfirmations":1,"decisions":1,"batches":1,"publications":1}'::jsonb,
 'Counts the selected edition review graph only');
select is((select result#> '{counts,outbox}' from retention_result),
 '{"supervisorLinks":1,"linkedIdentities":2,"linkedMessages":2,"heldPendingMessages":2}'::jsonb,
 'Outbox counts use real links, excluding the other edition and an unlinked message with a similar reference');
select is((select result#> '{counts,event}' from retention_result),
 '{"researchCertificateGates":0,"researchCertificatePolicies":0,"researchCertificateSignOffs":0,"researchCertificateBatches":0,"researchCertificateReleases":0,"researchCertificates":0,"oralPiVerifications":0,"judgeMaterialGrants":0,"judgeAssignmentReplacements":0,"materialSettings":0,"materialRequests":0,"materialPublications":0,"materialFiles":0,"materialReceipts":0,"materialScanJobs":0,"materialScanResults":0,"allocations":1,"allocationPublications":1,"presenterResponseWindows":0,"presenterResponses":0,"presentationSessions":0,"presentationSessionVersions":0,"presentationPlacements":0,"presentationSlotPublications":0,"categories":0,"assignments":1,"scorecardVersions":1,"conflicts":0,"awards":1,"awardReconciliations":0,"awardChanges":0,"winnerSupervisors":1,"awardConfirmations":1,"awardPublications":1,"operations":0,"audit":0}'::jsonb,
 'Onsite counts use the selected edition submission graph');
select ok((select result#>'{flags}' @> '{"activeSubmitterHolds":true,"heldOutboxPending":true,"activeAdvisoryJobs":true,"indirectReferencesRequireReconciliation":true,"schemaAndArtifactInventoryRequired":true,"externalStoresRequireVerification":true,"auditExceptionsAndRestoreEvidenceRequired":true}'::jsonb from retention_result),
 'Activity and unresolved follow-up flags remain visible');
select ok((select result::text !~ 'canary|example[.]invalid|SYNTHETIC|[0-9a-f]{8}-[0-9a-f]{4}' from retention_result),
 'Preview contains counts and policy metadata without personal data, references, or UUIDs');
select is(msrc_abstracts.retention_preview('msrc-2027','2028-01-27 21:00+00'),(select result from retention_result),
 'Same observation and unchanged data repeat exactly');
select is(pg_temp.retention_graph_check(),(select checksum from retention_graph_before),
 'Repeated before, on, and after deadline previews leave protected and mutable records unchanged');

update msrc_participant.retention_holds set released_at=clock_timestamp()
 where actor_id=pg_temp.registration_actor(9811) and released_at is null;
select is(msrc_abstracts.retention_preview('msrc-2027','2028-01-28 21:00+00')#>>'{flags,activeSubmitterHolds}',
 'false','Released holds and other-edition holds do not flag an active submitter hold');

select * from finish();
rollback;
