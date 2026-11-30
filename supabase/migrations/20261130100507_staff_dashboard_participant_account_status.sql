-- AUTH-01/02, ADM-01/03. Add a platform-wide participant account summary to
-- the Super Admin dashboard. The existing cells retain edition and export scope.
create or replace function public.msrc_staff_dashboard(edition_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 modules text[];
 cells jsonb;
 super_admin boolean;
 participant_accounts jsonb;
 result jsonb;
begin
 perform msrc_staff.reporting_guard();
 if msrc_staff.authorize(edition_key,null,false) is null then
   return jsonb_build_object('state','denied');
 end if;
 modules := msrc_staff.reporting_modules(edition_key);
 super_admin := msrc_staff.authorize(edition_key,array['superAdmin'],false) is not null;
 with raw as materialized (select * from msrc_staff.reporting_cells(edition_key,modules)),
 safe as (select r.*,min(r.n) over(partition by r.module,r.dimension) as smallest from raw r)
 select coalesce(jsonb_agg(jsonb_build_object(
   'module',s.module,'dimension',s.dimension,'value',s.value,
   'count',case when super_admin or s.smallest>=5 then s.n else null end
 ) order by s.module,s.dimension,s.value),'[]'::jsonb)
 into cells from safe s;

 result := jsonb_build_object('state','ready','dashboard',jsonb_build_object(
   'cells',cells,'modules',to_jsonb(modules),'suppressionThreshold',5
 ));
 if super_admin and 'accounts'=any(modules) then
   -- The admission trigger creates the profile with the native user. A
   -- reservation or delivery attempt alone cannot create a reported account.
   -- Suspension and bans affect sign-in eligibility, independently of verification.
   select jsonb_build_object(
     'total',count(*),
     'verified',count(*) filter (where u.email_confirmed_at is not null and p.state='verified'),
     'pending',count(*) filter (where u.email_confirmed_at is null),
     'finalizing',count(*) filter (where u.email_confirmed_at is not null and p.state='pending')
   ) into participant_accounts
   from msrc_participant.profiles p
   join auth.users u on u.id=p.actor_id
   where u.deleted_at is null and u.is_anonymous is not true and nullif(btrim(u.email),'') is not null
     and not exists(select 1 from msrc_participant.subject_refs s where s.actor_id=p.actor_id and s.erased_at is not null);

   -- Older app releases and exports read the existing dashboard field.
   result := result || jsonb_build_object('participantAccounts',participant_accounts);
 end if;
 return result;
end
$$;
