-- Keep the existing participant read contract intact for a rolling deployment.
begin;

create index abstract_review_assignment_events
 on msrc_abstracts.audit(edition_key,target_id,created_at)
 where event='review.assigned';

create function msrc_abstracts.participant_progress(edition text, submission jsonb) returns jsonb
 -- The owner read can observe a just-published decision during this statement.
 -- Read its evidence with a fresh snapshot as well.
 language sql volatile security invoker set search_path='' as $$
 with subject as (
  select (submission->>'id')::uuid id,(submission->>'version')::integer version,
   submission->>'status' status,(submission->>'finalizedAt')::timestamptz finalized_at
 ), evidence as (
  select s.*,
   (select min(r.created_at) from msrc_abstracts.screenings r
    where r.submission_id=s.id and r.submission_version=s.version) screening_at,
   (select min(e.created_at) from msrc_abstracts.assignments a
    join msrc_abstracts.audit e on e.edition_key=edition and e.target_id=a.id and e.event='review.assigned'
    where a.edition_key=edition and a.submission_id=s.id and a.submission_version=s.version) review_at,
   (select p.published_at from msrc_abstracts.decisions d
    join msrc_abstracts.publications p on p.decision_id=d.id
    where d.submission_id=s.id and d.submission_version=s.version
     and d.outcome=submission#>>'{decision,outcome}'
    order by p.published_at desc,d.id desc limit 1) published_at
  from subject s where s.finalized_at is not null
 ), progress as (
  select case
   when status in ('accepted','rejected') and published_at is not null then status
   when status='scientific_review' or review_at is not null then 'scientific_review'
   when screening_at is not null then 'administrative_review'
   else 'submitted' end status,
   case
   when status in ('accepted','rejected') and published_at is not null then published_at
   when status='scientific_review' or review_at is not null then review_at
   when screening_at is not null then screening_at
   else finalized_at end stage_at
  from evidence where status in ('submitted','scientific_review','accepted','rejected')
 )
 select coalesce((select submission || jsonb_strip_nulls(jsonb_build_object('status',status,
  'stageUpdatedAt',to_char(stage_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
  from progress),submission);
 $$;

create function public.msrc_abstracts_me_with_progress(edition_key text,session_claims jsonb) returns jsonb
 language sql security definer set search_path='' as $$
 with owned as materialized (
  select msrc_abstracts.forward(edition_key,session_claims,'me',null,null,null,null) result
 )
 select case when result->>'state'='ready' then jsonb_set(result,'{submissions}',coalesce((
  select jsonb_agg(msrc_abstracts.participant_progress(edition_key,s.submission) order by s.ordinality)
  from jsonb_array_elements(result->'submissions') with ordinality as s(submission,ordinality)
 ),'[]'::jsonb)) else result end from owned;
 $$;

revoke all on function msrc_abstracts.participant_progress(text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.msrc_abstracts_me_with_progress(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.msrc_abstracts_me_with_progress(text,jsonb) to service_role;

commit;
