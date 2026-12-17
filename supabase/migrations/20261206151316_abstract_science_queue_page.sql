begin;

-- ADM-01/02, REV-01–07 and ORG-099. Keep the old list RPC for app/database rollout.
create function public.msrc_staff_research_list_page(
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
  with cohort_bands as materialized (
   select msrc_abstracts.recommendation_cohort(edition_key) bands
  ), matched as (
   select s.id,s.edition_key,s.version,s.reference,s.status,s.finalized_at,s.word_count,s.document->>'title' title
   from msrc_abstracts.submissions s
   where s.edition_key=edition_key and s.finalized_at is not null
    and (needle='' or strpos(lower(normalize(concat_ws(' ',s.reference,s.document->>'title'),NFKC)),needle)>0)
  ), evidence as (
   select s.*,coalesce(r.status,'pending') screening_status,b.bands->>(s.id::text) recommended_band,
    exists(select 1 from msrc_abstracts.packets p where p.submission_id=s.id and p.submission_version=s.version) packet_ready,
    d.id decision_id,d.outcome decision_outcome,d.state decision_state
   from matched s cross join cohort_bands b
   left join lateral (
    select x.status from msrc_abstracts.screenings x
    where x.submission_id=s.id and x.submission_version=s.version order by x.sequence desc limit 1
   ) r on true
   left join lateral (
    select x.id,x.outcome,case when p.decision_id is null then 'draft' else 'published' end state
    from msrc_abstracts.decisions x left join msrc_abstracts.publications p on p.decision_id=x.id
    where x.submission_id=s.id and x.submission_version=s.version order by x.created_at desc,x.id desc limit 1
   ) d on true
  ), classified as materialized (
   select e.*,case
    when e.status not in('submitted','scientific_review') then 'closed'
    when e.recommended_band in('investigation','screening_required') then 'screening'
    when e.decision_state='draft' and e.decision_outcome<>'revise'
     and e.recommended_band is distinct from 'reviews_incomplete' then 'publication'
    when e.screening_status='failed_final' then 'decision'
    when e.screening_status<>'passed' then 'screening'
    when not e.packet_ready then 'packet'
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
     'assignedCount',a.assigned,'completedCount',a.completed,'workStage',q.stage,
     'nextAction',case
      when q.stage='screening' and q.recommended_band='investigation' then 'investigation'
      when q.stage='reviews' and q.recommended_band in('additional_review','borderline') then 'additional'
      when q.stage='reviews' and a.assigned<2 then 'assign'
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

revoke all on function public.msrc_staff_research_list_page(text,text,text,integer,timestamptz,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.msrc_staff_research_list_page(text,text,text,integer,timestamptz,uuid) to authenticated;
notify pgrst,'reload schema';

commit;
