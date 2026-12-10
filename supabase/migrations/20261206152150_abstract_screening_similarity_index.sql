begin;

-- ORG-099, ABS-11, NFR-02. Use the same trigram tokenizer as the exact scorer.
-- Environments without pg_trgm in the standard schema retain the exact path.
do $$
begin
 if exists(select 1 from pg_catalog.pg_extension where extname='pg_trgm' and extnamespace='extensions'::regnamespace) then
  -- The intake cohort is small. Index finalizations immediately so queue reads
  -- do not repeatedly scan the GIN pending list during intake.
  execute 'create index snapshots_similarity_text_trgm_idx on msrc_abstracts.snapshots using gin (msrc_abstracts.similarity_text(document) extensions.gin_trgm_ops) with (fastupdate=off)';
 end if;
end;
$$;

create function msrc_abstracts.screening_below_similarity_review(submission uuid,edition text,payload text)
 returns boolean language plpgsql stable strict security invoker set search_path=''
 set pg_trgm.similarity_threshold='0.5' set gin_fuzzy_search_limit='0' as $$
begin
 if pg_catalog.to_regclass('msrc_abstracts.snapshots_similarity_text_trgm_idx') is null
  or not exists(select 1 from pg_catalog.pg_extension where extname='pg_trgm' and extnamespace='extensions'::regnamespace) then
  return null;
 end if;
 -- The GIN recheck includes scores equal to 50. The same latest immutable
 -- snapshot for each finalized peer also feeds the exact scorer.
 return not exists(
  select 1 from msrc_abstracts.snapshots x join msrc_abstracts.submissions s on s.id=x.submission_id
  where s.edition_key=edition and s.finalized_at is not null and s.id<>submission
   and msrc_abstracts.similarity_text(x.document) OPERATOR(extensions.%) payload
   and not exists(select 1 from msrc_abstracts.snapshots newer where newer.submission_id=x.submission_id and newer.version>x.version)
 );
end;
$$;

revoke all on function msrc_abstracts.screening_below_similarity_review(uuid,text,text) from public,anon,authenticated,service_role;

create or replace function msrc_abstracts.screening_current(submission uuid) returns boolean
 language sql stable security invoker set search_path='' as $$
 select case when r.status='passed' and not r.investigation and r.similarity_policy is not null then
  coalesce(case when s.finalized_at is not null and r.similarity_band='pass' and r.similarity_policy=msrc_abstracts.current_similarity_policy(s.edition_key)
   then msrc_abstracts.screening_below_similarity_review(s.id,s.edition_key,
    (select msrc_abstracts.similarity_text(x.document) from msrc_abstracts.snapshots x where x.submission_id=s.id and x.version=s.version)) end,
   msrc_abstracts.screening_pass_matches(msrc_abstracts.similarity_evidence(s.id,s.edition_key),r))
  else false end
 from msrc_abstracts.submissions s
 left join lateral (
  select q.* from msrc_abstracts.screenings q where q.submission_id=s.id and q.submission_version=s.version
  order by q.sequence desc limit 1
 ) r on true
 where s.id=submission;
$$;

commit;
