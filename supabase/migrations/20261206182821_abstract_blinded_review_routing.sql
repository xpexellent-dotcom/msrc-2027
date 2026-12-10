begin;

-- REV-01–05, REV-07, ORG-099. Route a split at the ordinary quorum using
-- the current eligible cards. Independently recorded higher quorums remain in effect.
create function msrc_abstracts.split_at_initial_quorum(summary jsonb) returns boolean
 language sql immutable security invoker set search_path='' as $$
 select coalesce((summary->>'requiredReviews')::integer=2 and (summary->>'completedReviews')::integer=2
  and (summary#>>'{reviews,0,scorecard,recommendation}') <> (summary#>>'{reviews,1,scorecard,recommendation}'),false);
$$;

create function msrc_abstracts.reviewer_candidates(edition text,submission uuid,submission_version integer) returns setof uuid
 language sql stable security invoker set search_path='' as $$
 select r.actor_id
 from msrc_abstracts.reviewer_profiles r
 where r.edition_key=edition
  and msrc_abstracts.reviewer_eligible(edition,r.actor_id)
  and not msrc_abstracts.has_conflict(edition,submission,r.actor_id)
  and not exists(select 1 from msrc_abstracts.assignments a
   where a.submission_id=submission and a.submission_version=reviewer_candidates.submission_version and a.reviewer_id=r.actor_id);
$$;

create function msrc_abstracts.review_assignment_status(edition text,submission uuid,submission_version integer) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'reviewerId',a.reviewer_id,'name',p.name,
  'status',case
   when a.status not in('assigned','draft','completed') then a.status
   when msrc_abstracts.has_conflict(edition,submission,a.reviewer_id) then 'conflict'
   when not msrc_abstracts.reviewer_eligible(edition,a.reviewer_id) then 'ineligible'
   else a.status end,
  'reason',case when a.status in('declined','conflict','withdrawn') then a.response_reason end
 ) order by p.name nulls last,a.reviewer_id),'[]'::jsonb)
 from msrc_abstracts.assignments a left join msrc_staff.profiles p on p.actor_id=a.reviewer_id
 where a.edition_key=edition and a.submission_id=submission and a.submission_version=review_assignment_status.submission_version;
$$;

create function msrc_abstracts.review_work_cohort(edition text) returns jsonb
 language sql stable security invoker set search_path='' as $$
 with cfg as (select q.* from msrc_abstracts.screening_settings q where q.edition_key=edition order by q.version desc limit 1),
 cohort as materialized (
  select q.id,q.status,coalesce(msrc_abstracts.screening_current(q.id),false) screened,
   msrc_abstracts.screening_rejection_current(r,q.edition_key) rejection_current,
   coalesce(r.investigation,false) investigation,
   msrc_abstracts.review_summary(q.id) summary
  from msrc_abstracts.submissions q
  left join lateral(select latest.* from msrc_abstracts.screenings latest where latest.submission_id=q.id and latest.submission_version=q.version
   order by latest.sequence desc limit 1) r on true
  where q.edition_key=edition and q.finalized_at is not null),
 classified as materialized (
  select c.*,case when c.investigation then 'investigation' when c.rejection_current then 'reject' when not c.screened then 'screening_required'
   else msrc_abstracts.provisional_band((c.summary->>'meanScore')::numeric,
    (select coalesce(jsonb_agg(r->'scorecard'),'[]'::jsonb) from jsonb_array_elements(c.summary->'reviews') r),cfg.bands,null) end band
  from cohort c left join cfg on true),
 oral_ranks as (
  select c.id,rank() over(order by (c.summary->>'meanScore')::numeric desc)-1 higher,
   count(*) over(partition by (c.summary->>'meanScore')::numeric) tied
  from classified c where c.band='oral_candidate' and c.status not in('rejected','withdrawn'))
 select coalesce(jsonb_object_agg(c.id::text,jsonb_build_object(
  'band',case
   when c.band='oral_candidate' and cfg.oral_capacity is not null and r.higher>=cfg.oral_capacity then 'poster'
   when c.band='oral_candidate' and cfg.oral_capacity is not null and r.higher+r.tied>cfg.oral_capacity then 'additional_review'
   else c.band end,
  'requiredReviews',c.summary->'requiredReviews',
  'reviewsComplete',(c.summary->>'completedReviews')::integer >= (c.summary->>'requiredReviews')::integer,
  'committeeReviewRequired',c.status in('submitted','scientific_review') and c.screened and not c.investigation
   and msrc_abstracts.split_at_initial_quorum(c.summary)
 )),'{}'::jsonb)
 from classified c left join oral_ranks r on r.id=c.id left join cfg on true;
$$;

create or replace function msrc_abstracts.recommendation_cohort(edition text) returns jsonb
 language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_object_agg(w.key,w.value->'band'),'{}'::jsonb)
 from jsonb_each(msrc_abstracts.review_work_cohort(edition)) w;
$$;

create or replace function public.msrc_staff_research_list_page(
 edition_key text, search_query text, work_stage text, page_size integer,
 after_finalized_at timestamptz, after_submission_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 needle text;
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin'],false) is null then
  return jsonb_build_object('state','denied');
 end if;
 if search_query is null or char_length(search_query)>160
  or work_stage is null or work_stage not in('all','screening','packet','reviews','decision','publication','closed')
  or page_size is null or page_size not between 1 and 50
  or (after_finalized_at is null)<>(after_submission_id is null)
  or (after_finalized_at is not null and not isfinite(after_finalized_at)) then
  return jsonb_build_object('state','invalid');
 end if;
 needle := lower(btrim(normalize(search_query,NFKC)));

 -- Recommendation ranks and oral-capacity ties remain edition-wide. The stage
 -- counts and page then share the search-matched set and the same SQL snapshot.
 return (
  with cohort_work as materialized (
   select msrc_abstracts.review_work_cohort(edition_key) work
  ), matched as (
   select s.id,s.edition_key,s.version,s.reference,s.status,s.finalized_at,s.word_count,s.document->>'title' title
   from msrc_abstracts.submissions s
   where s.edition_key=edition_key and s.finalized_at is not null
    and (needle='' or strpos(lower(normalize(concat_ws(' ',s.reference,s.document->>'title'),NFKC)),needle)>0)
  ), evidence as (
   select s.*,coalesce(r.status,'pending') screening_status,b.work->(s.id::text)->>'band' recommended_band,
    (b.work->(s.id::text)->>'requiredReviews')::integer required_reviews,
    (b.work->(s.id::text)->>'reviewsComplete')::boolean reviews_complete,
    (b.work->(s.id::text)->>'committeeReviewRequired')::boolean committee_review_required,
    exists(select 1 from msrc_abstracts.packets p where p.submission_id=s.id and p.submission_version=s.version) packet_ready,
    d.id decision_id,d.outcome decision_outcome,d.state decision_state,d.review_basis decision_basis
   from matched s cross join cohort_work b
   left join lateral (
    select x.status from msrc_abstracts.screenings x
    where x.submission_id=s.id and x.submission_version=s.version order by x.sequence desc limit 1
   ) r on true
   left join lateral (
    select x.id,x.outcome,x.review_basis,case when p.decision_id is null then 'draft' else 'published' end state
    from msrc_abstracts.decisions x left join msrc_abstracts.publications p on p.decision_id=x.id
    where x.submission_id=s.id and x.submission_version=s.version order by x.created_at desc,x.id desc limit 1
   ) d on true
  ), classified as materialized (
   select e.*,case
    when e.status not in('submitted','scientific_review') then 'closed'
    when e.recommended_band in('investigation','screening_required') then 'screening'
    when e.decision_state='draft' and e.decision_outcome<>'revise'
     and (e.reviews_complete or (e.screening_status='failed_final' and e.decision_outcome='reject'))
     and case when e.committee_review_required then e.decision_basis=msrc_abstracts.review_basis(e.id,e.version) else true end then 'publication'
    when e.screening_status='failed_final' then 'decision'
    when e.screening_status<>'passed' then 'screening'
    when not e.packet_ready then 'packet'
    when e.committee_review_required then 'decision'
    when e.recommended_band in('additional_review','borderline') then 'reviews'
    when e.recommended_band in('oral_candidate','poster','reject') then 'decision'
    else 'reviews' end stage
   from evidence e
  ), bounded as materialized (
   select c.* from classified c
   where (work_stage='all' or c.stage=work_stage)
    and (after_finalized_at is null or (c.finalized_at,c.id)<(after_finalized_at,after_submission_id))
   order by c.finalized_at desc,c.id desc limit page_size+1
  ), page as materialized (
   select b.* from bounded b order by b.finalized_at desc,b.id desc limit page_size
  ), count_by_stage as (
   select jsonb_build_object(
    'all',count(*),
    'screening',count(*) filter(where c.stage='screening'),
    'packet',count(*) filter(where c.stage='packet'),
    'reviews',count(*) filter(where c.stage='reviews'),
    'decision',count(*) filter(where c.stage='decision'),
    'publication',count(*) filter(where c.stage='publication'),
    'closed',count(*) filter(where c.stage='closed')
   ) counts from classified c
  )
  select jsonb_build_object(
   'state','ready',
   'submissions',coalesce((
    select jsonb_agg(jsonb_build_object(
     'id',q.id,'reference',q.reference,'status',q.status,'version',q.version,'title',q.title,'wordCount',q.word_count,
     'screeningStatus',q.screening_status,'recommendedBand',q.recommended_band,'packetReady',q.packet_ready,
     'assignedCount',a.assigned,'completedCount',a.completed,'requiredReviews',q.required_reviews,'workStage',q.stage,
     'nextAction',case
      when q.stage='screening' and q.recommended_band='investigation' then 'investigation'
      when q.stage='reviews' and q.recommended_band in('additional_review','borderline') then 'additional'
      when q.stage='decision' and q.committee_review_required then 'committee'
      when q.stage='reviews' and a.assigned<q.required_reviews then 'assign'
      else q.stage end,
     'decision',case when d.id is not null then jsonb_build_object(
      'id',d.id,'outcome',d.outcome,'reason',d.reason,'instructions',d.instructions,
      'revisionDeadline',d.revision_deadline,'state',q.decision_state) end
    ) order by q.finalized_at desc,q.id desc)
    from page q
    cross join lateral (
     select count(*) assigned,count(*) filter(where r.status='completed' and r.scoring_rule='msrc2027_org069') completed
     from msrc_abstracts.assignments r
     where r.submission_id=q.id and r.submission_version=q.version and r.status in('assigned','draft','completed')
      and msrc_abstracts.reviewer_eligible(q.edition_key,r.reviewer_id)
      and not msrc_abstracts.has_conflict(q.edition_key,q.id,r.reviewer_id)
    ) a
    left join msrc_abstracts.decisions d on d.id=q.decision_id
   ),'[]'::jsonb),
   'stageCounts',counts,
   'total',counts->work_stage,
   'nextCursor',case when (select count(*) from bounded)>page_size then (
    select jsonb_build_object(
     'finalizedAt',to_char(q.finalized_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
     'submissionId',q.id)
    from page q order by q.finalized_at,q.id limit 1
   ) end
  ) from count_by_stage
 );
end;
$$;

create or replace function public.msrc_staff_research_submission(edition_key text,submission_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare result jsonb;begin
 perform msrc_abstracts.guard();if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin'],false) is null then return jsonb_build_object('state','denied');end if;
 -- All review context uses the same statement snapshot as the two scorecards.
 select jsonb_build_object(
  'state','ready',
  'submission',(msrc_abstracts.projection(s)-'document')||jsonb_build_object('document',msrc_abstracts.science_document(s.document)),
  'packet',case when p.packet is null then null else msrc_abstracts.packet_projection(p.packet) end,
  'screening',msrc_abstracts.screening_projection(s.id),
  'recommendedBand',c.work->>'band',
  'packetVersion',case when p.packet is null then 0 else s.version end,
  'reviewSummary',msrc_abstracts.review_summary(s.id),
  'committeeReviewRequired',c.work->'committeeReviewRequired',
  'reviewAssignments',msrc_abstracts.review_assignment_status(edition_key,s.id,s.version),
  'eligibleReviewerIds',coalesce((select jsonb_agg(candidate order by candidate)
   from msrc_abstracts.reviewer_candidates(edition_key,s.id,s.version) candidate),'[]'::jsonb)
 ) into result
 from msrc_abstracts.submissions s
 cross join lateral (select msrc_abstracts.review_work_cohort(edition_key)->(s.id::text) work) c
 left join msrc_abstracts.packets p on p.submission_id=s.id and p.submission_version=s.version
 where s.id=submission_id and s.edition_key=edition_key and s.finalized_at is not null;
 if not found then return jsonb_build_object('state','unavailable');end if;
 perform msrc_abstracts.record(edition_key,'submission.read',submission_id);
 return result;
end$$;

create or replace function public.msrc_staff_research_request_review(edition_key text,submission_id uuid,expected_required integer,required_reviews integer,note text,operation_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare s msrc_abstracts.submissions%rowtype;previous msrc_abstracts.additional_reviews%rowtype;summary jsonb;begin
 perform msrc_abstracts.guard();if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if expected_required is null or expected_required not between 2 and 4 or required_reviews is null or required_reviews not between 3 and 5 or required_reviews<=expected_required
  or note is null or length(btrim(note)) not between 1 and 3000 or operation_id is null then return jsonb_build_object('state','invalid');end if;
 perform pg_advisory_xact_lock(hashtextextended('abstract-additional-review:'||operation_id::text,0));
 perform 1 from msrc_abstracts.settings q where q.edition_key=edition_key for update;
 select * into s from msrc_abstracts.submissions q where q.id=submission_id and q.edition_key=edition_key for update;
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if s.id is null or s.finalized_at is null then return jsonb_build_object('state','unavailable');end if;
 select * into previous from msrc_abstracts.additional_reviews r where r.operation_id=operation_id;
 if found then
  if previous.submission_id<>s.id or previous.submission_version<>s.version or previous.actor_id<>auth.uid() or previous.required_reviews<>required_reviews or previous.expected_required<>expected_required or previous.note<>note then return jsonb_build_object('state','conflict');end if;
  return jsonb_build_object('state','updated');
 end if;
 if s.status not in('submitted','scientific_review') or not coalesce(msrc_abstracts.screening_current(s.id),false) then return jsonb_build_object('state','screening_required');end if;
 summary:=msrc_abstracts.review_summary(s.id);
 if (summary->>'requiredReviews')::integer<>expected_required then return jsonb_build_object('state','conflict');end if;
 if (summary->>'completedReviews')::integer<expected_required then return jsonb_build_object('state','reviews_incomplete');end if;
 if msrc_abstracts.split_at_initial_quorum(summary) then
  return jsonb_build_object('state','committee_review_required');
 end if;
 insert into msrc_abstracts.additional_reviews(submission_id,submission_version,required_reviews,expected_required,actor_id,session_id,note,operation_id)
 values(s.id,s.version,required_reviews,expected_required,auth.uid(),(auth.jwt()->>'session_id')::uuid,note,operation_id);
 perform msrc_abstracts.record(edition_key,'review.additional_requested',s.id,jsonb_build_object('submissionVersion',s.version,'requiredReviews',required_reviews));
 return jsonb_build_object('state','updated');
end$$;

create or replace function public.msrc_staff_research_review_response(edition_key text,assignment_id uuid,response text,reason text) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare a msrc_abstracts.assignments%rowtype;response_status text;begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['abstractReviewer']) is null then return jsonb_build_object('state','denied');end if;
 if response is null or response not in('decline','conflict') or reason is null or char_length(btrim(reason)) not between 1 and 3000 then
  return jsonb_build_object('state','invalid');
 end if;
 response_status:=case response when 'decline' then 'declined' else 'conflict' end;
 perform 1 from msrc_abstracts.settings s where s.edition_key=edition_key for share;
 select * into a from msrc_abstracts.assignments q where q.id=assignment_id and q.edition_key=edition_key and q.reviewer_id=auth.uid() for update;
 if msrc_staff.authorize(edition_key,array['abstractReviewer']) is null or a.id is null then return jsonb_build_object('state','denied');end if;
 if a.status=response_status and a.response_reason=reason then return jsonb_build_object('state','updated');end if;
 if a.status in('withdrawn','declined','conflict') or not exists(
  select 1 from msrc_abstracts.submissions s where s.id=a.submission_id and s.version=a.submission_version and s.status='scientific_review'
 ) then return jsonb_build_object('state','locked');end if;
 update msrc_abstracts.assignments set status=response_status,response_reason=reason,version=version+1 where id=a.id;
 perform msrc_abstracts.record(edition_key,'review.'||response,a.id);
 return jsonb_build_object('state','updated');
end$$;

create or replace function public.msrc_staff_research_auto_assign(edition_key text,submission_id uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 s msrc_abstracts.submissions%rowtype;
 c msrc_abstracts.settings%rowtype;
 reviewer uuid;
 result jsonb;
 assigned integer:=0;
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 select * into c from msrc_abstracts.settings q where q.edition_key=edition_key for update;
 if c.edition_key is null or not msrc_abstracts.review_settings_ready_2027(c.configuration) then return jsonb_build_object('state','area_not_ready');end if;
 select * into s from msrc_abstracts.submissions q where q.id=submission_id and q.edition_key=edition_key for update;
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin']) is null then return jsonb_build_object('state','denied');end if;
 if s.id is null or s.finalized_at is null or s.status not in('submitted','scientific_review') then
  return jsonb_build_object('state','unavailable','count',0);
 end if;
 if not coalesce(msrc_abstracts.screening_current(s.id),false) then return jsonb_build_object('state','screening_required');end if;
 if clock_timestamp()>=(c.configuration->>'reviewDeadline')::timestamptz then return jsonb_build_object('state','locked');end if;
 if not exists(select 1 from msrc_abstracts.packets p where p.submission_id=s.id and p.submission_version=s.version) then
  return jsonb_build_object('state','packet_required');
 end if;
 if (select count(*) from msrc_abstracts.assignments a
     where a.submission_id=s.id and a.submission_version=s.version and a.status in('assigned','draft','completed')
     and msrc_abstracts.reviewer_eligible(edition_key,a.reviewer_id) and not msrc_abstracts.has_conflict(edition_key,s.id,a.reviewer_id))
    >=msrc_abstracts.required_reviews_2027(s.id) then
  return jsonb_build_object('state','full');
 end if;
 for reviewer in
  select candidate from msrc_abstracts.reviewer_candidates(edition_key,s.id,s.version) candidate
  order by (select count(*) from msrc_abstracts.assignments a
   where a.edition_key=edition_key and a.reviewer_id=candidate and a.status in('assigned','draft','completed')),candidate
 loop
  result:=msrc_abstracts.assign(edition_key,s.id,reviewer);
  if result->>'state'='full' then exit;end if;
  if result->>'state'<>'assigned' then return result;end if;
  assigned:=assigned+1;
 end loop;
 if assigned=0 then return jsonb_build_object('state','no_eligible_reviewers');end if;
 perform msrc_abstracts.record(edition_key,'review.auto_assigned',s.id,jsonb_build_object('assigned',assigned));
 return jsonb_build_object('state','assigned','count',assigned);
end$$;

revoke all on function msrc_abstracts.split_at_initial_quorum(jsonb),
 msrc_abstracts.reviewer_candidates(text,uuid,integer),
 msrc_abstracts.review_assignment_status(text,uuid,integer),
 msrc_abstracts.review_work_cohort(text) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';

commit;
