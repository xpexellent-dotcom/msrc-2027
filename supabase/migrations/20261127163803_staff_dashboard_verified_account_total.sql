-- ADM-01/03. Keep the edition activity count and add the platform total to
-- the Super Admin dashboard. Edition reports retain their existing scope.
create or replace function public.msrc_staff_dashboard(edition_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 modules text[];
 cells jsonb;
 super_admin boolean;
 verified_total bigint;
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

 if super_admin and 'accounts'=any(modules) then
   select count(p.actor_id) into verified_total
   from msrc_participant.profiles p
   join auth.users u on u.id=p.actor_id
   where p.state='verified' and u.email_confirmed_at is not null and u.deleted_at is null;

   cells := cells || jsonb_build_array(jsonb_build_object(
     'module','accounts','dimension','scope','value','all_verified','count',verified_total
   ));
 end if;
 return jsonb_build_object('state','ready','dashboard',jsonb_build_object(
   'cells',cells,'modules',to_jsonb(modules),'suppressionThreshold',5
 ));
end
$$;

create or replace function public.msrc_staff_dashboard_export(
 edition_key text,module_filter text,export_kind text default 'aggregate',status_filter text default 'all'
) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare modules text[];rows jsonb;columns jsonb;dashboard jsonb;
begin
 perform msrc_staff.reporting_guard();
 if msrc_staff.authorize(edition_key,null,false) is null then return jsonb_build_object('state','denied');end if;
 modules:=msrc_staff.reporting_modules(edition_key);
 if module_filter is null or (module_filter<>'all' and not module_filter=any(modules)) or export_kind is null or export_kind not in('aggregate','operational','personal') or status_filter is null or not msrc_staff.reporting_status_valid(module_filter,status_filter) then return jsonb_build_object('state','denied');end if;
 if export_kind='personal' and msrc_staff.authorize(edition_key,array['superAdmin'],false) is null then return jsonb_build_object('state','denied');end if;
 if export_kind='aggregate' then
   if status_filter<>'all' then return jsonb_build_object('state','invalid');end if;
   dashboard:=public.msrc_staff_dashboard(edition_key);
   select coalesce(jsonb_agg(jsonb_build_array(c->>'module',c->>'dimension',c->>'value',c->'count')
     order by c->>'module',c->>'dimension',c->>'value'),'[]'::jsonb)
   into rows from jsonb_array_elements(dashboard->'dashboard'->'cells') c
   where (module_filter='all' or c->>'module'=module_filter)
     and not (c->>'module'='accounts' and c->>'dimension'='scope' and c->>'value'='all_verified');
   columns:='["module","dimension","value","count"]'::jsonb;
 else
   if module_filter='all' then return jsonb_build_object('state','invalid');end if;
   select coalesce(jsonb_agg(case when export_kind='personal' then jsonb_build_array(module_filter,r.reference,r.status,r.actor_id,p.name,u.email) else jsonb_build_array(module_filter,r.reference,r.status) end order by r.reference,r.status),'[]'::jsonb) into rows
   from msrc_staff.reporting_records(edition_key,module_filter) r left join msrc_participant.profiles p on p.actor_id=r.actor_id left join auth.users u on u.id=r.actor_id where status_filter='all' or r.status=status_filter;
   columns:=case when export_kind='personal' then '["module","reference","status","actorId","name","email"]'::jsonb else '["module","reference","status"]'::jsonb end;
 end if;
 if jsonb_array_length(rows)>100000 then return jsonb_build_object('state','too_large');end if;
 insert into msrc_staff.reporting_audit(edition_key,actor_id,session_id,action,row_count,filters)
 values(edition_key,auth.uid(),(auth.jwt()->>'session_id')::uuid,'export.generate',jsonb_array_length(rows),jsonb_build_object('module',module_filter,'kind',export_kind,'status',status_filter));
 return jsonb_build_object('state','ready','columns',columns,'rows',rows);
end
$$;
