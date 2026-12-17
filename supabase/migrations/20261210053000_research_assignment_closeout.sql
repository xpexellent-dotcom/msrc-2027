-- REV-04, REV-10, ARC-01 and REL-05. Close edition-specific assignment access without changing historical evidence.
begin;

create table msrc_research_event.access_closeout (
 edition_key text primary key references msrc_authorization.edition_config(edition_key),
 operation_id uuid not null,
 actor_id uuid not null,
 reason text not null check (char_length(reason) between 1 and 3000),
 closed_at timestamptz not null default clock_timestamp()
);
alter table msrc_research_event.access_closeout enable row level security;
alter table msrc_research_event.access_closeout force row level security;
revoke all on msrc_research_event.access_closeout from public,anon,authenticated,service_role;
create trigger research_access_closeout_immutable
 before insert or update or delete on msrc_research_event.access_closeout
 for each row execute function msrc_staff.audit_immutable();
create trigger research_access_closeout_no_truncate
 before truncate on msrc_research_event.access_closeout
 for each statement execute function msrc_staff.audit_immutable();

create function msrc_research_event.access_closed(edition text) returns boolean
 language sql stable security invoker set search_path='' as $$
 select exists(select 1 from msrc_research_event.access_closeout c where c.edition_key=edition);
$$;

-- Lock only assignment operations. An organizer can still read saved evidence,
-- finish award and certificate publication, and investigate after closing access.
create function msrc_research_event.assignment_access_open(edition text) returns boolean
 language plpgsql volatile security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock_shared(hashtextextended('research-assignment-access:'||edition,0));
 return not msrc_research_event.access_closed(edition);
end$$;

create function public.msrc_staff_research_access_closeout(edition_key text,action text,payload jsonb,operation_id uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare saved msrc_research_event.access_closeout%rowtype; reason text;
begin
 perform msrc_abstracts.guard();
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 if action is distinct from 'close_research_access' or operation_id is null
  or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>16384
  or payload is distinct from jsonb_build_object('reason',payload->'reason','confirmation',true)
  or jsonb_typeof(payload->'reason') is distinct from 'string' then
  return jsonb_build_object('state','invalid');
 end if;
 reason:=btrim(payload->>'reason');
 if char_length(payload->>'reason')>3000 or not msrc_research_event.award_has_text(reason) then
  return jsonb_build_object('state','invalid');
 end if;
 perform pg_advisory_xact_lock(hashtextextended('research-assignment-access:'||edition_key,0));
 if not msrc_research_event.admin(edition_key) then return jsonb_build_object('state','denied');end if;
 select * into saved from msrc_research_event.access_closeout c where c.edition_key=edition_key;
 if found then
  if saved.actor_id=auth.uid() and saved.operation_id=operation_id then
   return jsonb_build_object('state',case when saved.reason=reason then 'updated' else 'conflict' end);
  end if;
  return jsonb_build_object('state','locked');
 end if;
 insert into msrc_research_event.access_closeout(edition_key,operation_id,actor_id,reason)
 values(edition_key,operation_id,auth.uid(),reason);
 perform msrc_research_event.record(edition_key,'staff.close_research_access',null,jsonb_build_object('operationId',operation_id));
 return jsonb_build_object('state','updated');
end$$;

-- Keep the established authorization and evidence rules in the existing implementations.
-- Their execute grants move with them, so revoke the old entry points before re-exposing the guarded RPCs.
alter function public.msrc_staff_research_queue(text) set schema msrc_abstracts;
revoke all on function msrc_abstracts.msrc_staff_research_queue(text) from public,anon,authenticated,service_role;
create function public.msrc_staff_research_queue(edition_key text)
 returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['abstractReviewer'],false) is not null
  and not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','closed');end if;
 return msrc_abstracts.msrc_staff_research_queue(edition_key);
end$$;

alter function public.msrc_staff_research_packet(text,uuid) set schema msrc_abstracts;
revoke all on function msrc_abstracts.msrc_staff_research_packet(text,uuid) from public,anon,authenticated,service_role;
create function public.msrc_staff_research_packet(edition_key text,assignment_id uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['abstractReviewer'],false) is not null
  and not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','closed');end if;
 return msrc_abstracts.msrc_staff_research_packet(edition_key,assignment_id);
end$$;

alter function public.msrc_staff_research_scorecard(text,uuid,integer,jsonb,boolean) set schema msrc_abstracts;
revoke all on function msrc_abstracts.msrc_staff_research_scorecard(text,uuid,integer,jsonb,boolean) from public,anon,authenticated,service_role;
create function public.msrc_staff_research_scorecard(edition_key text,assignment_id uuid,expected_version integer,scorecard jsonb,submit boolean)
 returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['abstractReviewer'],false) is not null
  and not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','closed');end if;
 return msrc_abstracts.msrc_staff_research_scorecard(edition_key,assignment_id,expected_version,scorecard,submit);
end$$;

alter function public.msrc_staff_research_review_response(text,uuid,text,text) set schema msrc_abstracts;
revoke all on function msrc_abstracts.msrc_staff_research_review_response(text,uuid,text,text) from public,anon,authenticated,service_role;
create function public.msrc_staff_research_review_response(edition_key text,assignment_id uuid,response text,reason text)
 returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['abstractReviewer'],false) is not null
  and not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','closed');end if;
 return msrc_abstracts.msrc_staff_research_review_response(edition_key,assignment_id,response,reason);
end$$;

alter function public.msrc_staff_research_declare_affiliations(text,text[]) set schema msrc_abstracts;
revoke all on function msrc_abstracts.msrc_staff_research_declare_affiliations(text,text[]) from public,anon,authenticated,service_role;
create function public.msrc_staff_research_declare_affiliations(edition_key text,affiliations text[])
 returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['abstractReviewer'],false) is not null
  and not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','closed');end if;
 return msrc_abstracts.msrc_staff_research_declare_affiliations(edition_key,affiliations);
end$$;

alter function public.msrc_staff_research_assign(text,uuid,uuid) set schema msrc_abstracts;
revoke all on function msrc_abstracts.msrc_staff_research_assign(text,uuid,uuid) from public,anon,authenticated,service_role;
create function public.msrc_staff_research_assign(edition_key text,submission_id uuid,reviewer_id uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin'],false) is not null
  and not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','closed');end if;
 return msrc_abstracts.msrc_staff_research_assign(edition_key,submission_id,reviewer_id);
end$$;

alter function public.msrc_staff_research_auto_assign(text,uuid) set schema msrc_abstracts;
revoke all on function msrc_abstracts.msrc_staff_research_auto_assign(text,uuid) from public,anon,authenticated,service_role;
create function public.msrc_staff_research_auto_assign(edition_key text,submission_id uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin'],false) is not null
  and not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','closed');end if;
 return msrc_abstracts.msrc_staff_research_auto_assign(edition_key,submission_id);
end$$;

alter function public.msrc_staff_research_request_review(text,uuid,integer,integer,text,uuid) set schema msrc_abstracts;
revoke all on function msrc_abstracts.msrc_staff_research_request_review(text,uuid,integer,integer,text,uuid) from public,anon,authenticated,service_role;
create function public.msrc_staff_research_request_review(edition_key text,submission_id uuid,expected_required integer,
 required_reviews integer,note text,operation_id uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 if msrc_staff.authorize(edition_key,array['scientificAdministrator','superAdmin'],false) is not null
  and not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','closed');end if;
 return msrc_abstracts.msrc_staff_research_request_review(edition_key,submission_id,expected_required,required_reviews,note,operation_id);
end$$;

alter function public.msrc_staff_research_event_read(text,text) set schema msrc_research_event;
revoke all on function msrc_research_event.msrc_staff_research_event_read(text,text) from public,anon,authenticated,service_role;
create function public.msrc_staff_research_event_read(edition_key text,view text)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform msrc_abstracts.guard();
 if view='judge_queue' and msrc_staff.authorize(edition_key,array['facultyJudge'],false) is not null
  and not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','closed');end if;
 result:=msrc_research_event.msrc_staff_research_event_read(edition_key,view);
 if view='list' and result->>'state'='ready' and msrc_research_event.admin(edition_key) then
  return result||jsonb_build_object('closeout',jsonb_build_object('closedAt',(
   select c.closed_at from msrc_research_event.access_closeout c where c.edition_key=$1)));
 end if;
 return result;
end$$;

alter function public.msrc_staff_research_event_write(text,text,jsonb,uuid) set schema msrc_research_event;
revoke all on function msrc_research_event.msrc_staff_research_event_write(text,text,jsonb,uuid) from public,anon,authenticated,service_role;
create function public.msrc_staff_research_event_write(edition_key text,action text,payload jsonb,operation_id uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 if ((action in('judge','conflict') and msrc_staff.authorize(edition_key,array['facultyJudge'],false) is not null)
  or (action in('assign','reassign') and msrc_research_event.committee(edition_key)))
  and not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','closed');end if;
 return msrc_research_event.msrc_staff_research_event_write(edition_key,action,payload,operation_id);
end$$;

alter function public.msrc_research_judge_material_read(text,jsonb,uuid,uuid) set schema msrc_research_event;
revoke all on function msrc_research_event.msrc_research_judge_material_read(text,jsonb,uuid,uuid) from public,anon,authenticated,service_role;
create function public.msrc_research_judge_material_read(edition_key text,session_claims jsonb,assignment_id uuid,file_id uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform msrc_abstracts.guard();
 perform msrc_registration.server_only();
 if not msrc_research_event.assignment_access_open(edition_key) then return jsonb_build_object('state','not_found');end if;
 return msrc_research_event.msrc_research_judge_material_read(edition_key,session_claims,assignment_id,file_id);
end$$;

-- Former research reviewers also lose assignment rows exposed through general reporting.
create or replace function msrc_staff.reporting_review_scope(edition text,roles text[],track_name text,assignment_id uuid) returns boolean
 language sql stable security definer set search_path='' as $$
 select (track_name<>'research' or not msrc_research_event.access_closed(edition)) and exists(
  select 1 from msrc_authorization.role_grants g where g.actor_id=auth.uid() and g.edition_key=edition and g.state='active'
  and g.role_name=any(roles) and (g.scope_kind='edition' or (g.scope_kind='assignment' and g.scope_target=assignment_id::text)
   or (g.scope_kind='track' and g.track=track_name and g.scope_target=track_name)));
$$;

revoke all on function msrc_research_event.access_closed(text),msrc_research_event.assignment_access_open(text),
 public.msrc_research_judge_material_read(text,jsonb,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.msrc_research_judge_material_read(text,jsonb,uuid,uuid) to service_role;
revoke all on function public.msrc_staff_research_access_closeout(text,text,jsonb,uuid),
 public.msrc_staff_research_queue(text),
 public.msrc_staff_research_packet(text,uuid),
 public.msrc_staff_research_scorecard(text,uuid,integer,jsonb,boolean),
 public.msrc_staff_research_review_response(text,uuid,text,text),
 public.msrc_staff_research_declare_affiliations(text,text[]),
 public.msrc_staff_research_assign(text,uuid,uuid),
 public.msrc_staff_research_auto_assign(text,uuid),
 public.msrc_staff_research_request_review(text,uuid,integer,integer,text,uuid),
 public.msrc_staff_research_event_read(text,text),
 public.msrc_staff_research_event_write(text,text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.msrc_staff_research_access_closeout(text,text,jsonb,uuid),
 public.msrc_staff_research_queue(text),
 public.msrc_staff_research_packet(text,uuid),
 public.msrc_staff_research_scorecard(text,uuid,integer,jsonb,boolean),
 public.msrc_staff_research_review_response(text,uuid,text,text),
 public.msrc_staff_research_declare_affiliations(text,text[]),
 public.msrc_staff_research_assign(text,uuid,uuid),
 public.msrc_staff_research_auto_assign(text,uuid),
 public.msrc_staff_research_request_review(text,uuid,integer,integer,text,uuid),
 public.msrc_staff_research_event_read(text,text),
 public.msrc_staff_research_event_write(text,text,jsonb,uuid) to authenticated;

commit;
