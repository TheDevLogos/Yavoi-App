-- The current deployment is one operating region. Geographic cells do not decide surge.
alter table public.trips add column if not exists demand_requested_at timestamptz;
create function private.capture_demand_request_v4() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status='requested' and new.demand_requested_at is null then new.demand_requested_at:=now();end if;
 return new;
end $$;
revoke all on function private.capture_demand_request_v4() from public,anon,authenticated;
create trigger capture_demand_request_v4 before insert or update of status on public.trips for each row execute function private.capture_demand_request_v4();
create index trips_regional_demand_time_v4 on public.trips((coalesce(demand_requested_at,created_at)))
 where status in ('requested','accepted','arrived','in_progress','completed');

-- Replace the legacy invariant which incorrectly prohibited every second assignment.
drop index if exists public.one_active_trip_per_driver;
create unique index one_current_trip_per_driver_v4 on public.trips(driver_id)
 where driver_id is not null and queued_after_trip_id is null and status in ('accepted','arrived','in_progress');
create unique index one_reserved_trip_per_driver_v4 on public.trips(driver_id)
 where driver_id is not null and queued_after_trip_id is not null and status in ('accepted','arrived','in_progress');

create table private.regional_demand_rules_v4(
 multiplier_bps integer primary key,minimum_hourly_requests integer not null,growth_bps integer not null,
 capacity_load_bps integer not null,pending_share_bps integer not null,pending_per_available_bps integer not null,
 minimum_pending integer not null,wait_minutes integer not null,aged_share_bps integer not null,minimum_aged integer not null
);
insert into private.regional_demand_rules_v4 values
 (11500,15,15000,11500,1000,10000,5,5,2500,3),
 (12500,25,17500,13500,1500,15000,8,8,2500,4),
 (15000,40,22500,16000,2500,20000,12,12,2500,5);
alter table private.regional_demand_rules_v4 enable row level security;
revoke all on private.regional_demand_rules_v4 from public,anon,authenticated;
create function private.regional_demand_factor_v4(requests integer,expected numeric,hourly_capacity numeric,available integer,pending integer,aged5 integer,aged8 integer,aged12 integer)
returns integer language sql stable security definer set search_path='' as $$
 select coalesce(max(multiplier_bps),10000) from private.regional_demand_rules_v4 r
 where requests>=greatest(r.minimum_hourly_requests,ceil(expected*r.growth_bps/10000))
 and requests>=ceil(hourly_capacity*r.capacity_load_bps/10000)
 and pending>=greatest(r.minimum_pending,ceil(requests*r.pending_share_bps/10000.0),ceil(available*r.pending_per_available_bps/10000.0))
 and case r.wait_minutes when 5 then aged5 when 8 then aged8 else aged12 end>=greatest(r.minimum_aged,ceil(pending*r.aged_share_bps/10000.0))
$$;
revoke all on function private.regional_demand_factor_v4(integer,numeric,numeric,integer,integer,integer,integer,integer) from public,anon,authenticated;

create function private.regional_demand_metrics_v4(at_time timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare requests integer;pending integer;aged5 integer;aged8 integer;aged12 integer;free_count integer;reservable integer;
 history numeric;recent numeric;baseline numeric;cycle numeric;hourly_capacity numeric;factor integer;
 settings public.finance_settings; local_end timestamp:=at_time at time zone 'America/Chihuahua';
begin
 select * into settings from public.finance_settings where id=true;
 -- One active request per passenger and idempotent request_key are existing database invariants.
 -- Distinct trip IDs count legitimate repeated completed journeys within the hour.
 select count(*)::integer into requests from public.trips where coalesce(demand_requested_at,created_at)>at_time-interval '1 hour'
 and coalesce(demand_requested_at,created_at)<=at_time and status in ('requested','accepted','arrived','in_progress','completed')
 and (scheduled_at is null or scheduled_at<=at_time);
 select count(*)::integer,count(*) filter(where coalesce(demand_requested_at,created_at)<=at_time-interval '5 minutes')::integer,
 count(*) filter(where coalesce(demand_requested_at,created_at)<=at_time-interval '8 minutes')::integer,
 count(*) filter(where coalesce(demand_requested_at,created_at)<=at_time-interval '12 minutes')::integer
 into pending,aged5,aged8,aged12 from public.trips where status='requested' and driver_id is null
 and coalesce(demand_requested_at,created_at)<=at_time and (scheduled_at is null or scheduled_at<=at_time);
 select percentile_cont(.8) within group(order by n) filter(where n>0) into history from (
  select w,count(t.id)::numeric n from generate_series(1,8) w left join public.trips t on
  coalesce(t.demand_requested_at,t.created_at)>((local_end-make_interval(weeks=>w)-interval '1 hour') at time zone 'America/Chihuahua')
  and coalesce(t.demand_requested_at,t.created_at)<=((local_end-make_interval(weeks=>w)) at time zone 'America/Chihuahua')
  and t.status in ('requested','accepted','arrived','in_progress','completed')
  and (t.scheduled_at is null or t.scheduled_at<=coalesce(t.demand_requested_at,t.created_at)) group by w) h;
 select count(*)::numeric into recent from public.trips where coalesce(demand_requested_at,created_at)>at_time-interval '2 hours'
 and coalesce(demand_requested_at,created_at)<=at_time-interval '1 hour' and status in ('requested','accepted','arrived','in_progress','completed')
 and (scheduled_at is null or scheduled_at<=coalesce(demand_requested_at,created_at));
 baseline:=greatest(coalesce(history,0),coalesce(recent,0),20);
 select count(*) filter(where (c->>'free')::boolean)::integer,count(*) filter(where (c->>'available_for_reservation')::boolean)::integer
 into free_count,reservable from public.drivers d cross join lateral(select private.driver_capacity_v3(d.id,at_time)c)x;
 -- Real accepted-to-completed cycle, including pickup; estimated duration is a fallback.
 select percentile_cont(.5) within group(order by minutes) into cycle from (
  select coalesce(extract(epoch from(t.completed_at-(select max(e.created_at) from public.trip_events e where e.trip_id=t.id and e.event in ('accepted','queue_advanced'))))/60,
    nullif(coalesce(t.pickup_eta_minutes,0)+coalesce(t.trip_eta_minutes,0),0))::numeric minutes
  from public.trips t where t.status='completed' and t.completed_at>at_time-interval '14 days' and t.completed_at<=at_time
 ) samples where minutes>0;
 cycle:=greatest(10,least(90,coalesce(cycle,30)));
 hourly_capacity:=round((free_count+reservable)*60/cycle,2);
 factor:=private.regional_demand_factor_v4(requests,baseline,hourly_capacity,free_count+reservable,pending,aged5,aged8,aged12);
 if not coalesce(settings.dynamic_enabled,false) or not coalesce(settings.dynamic_schedule_enabled,false) then factor:=10000;end if;
 factor:=least(factor,settings.dynamic_max_bps);
 return jsonb_build_object('zone_id','regional:main','scope','entire_operating_region','window_minutes',60,'hourly_requests',requests,
 'pending_requests',pending,'pending_percent',case when requests>0 then round(pending*100.0/requests,2) else 0 end,
 'baseline_hourly',baseline,'growth_percent',round((requests/baseline-1)*100,2),'historical_hourly_p80',coalesce(history,0),'previous_hour_requests',recent,
 'free_drivers',free_count,'reservable_drivers',reservable,'available_drivers',free_count+reservable,'estimated_cycle_minutes',cycle,
 'estimated_hourly_capacity',hourly_capacity,'capacity_load_percent',case when hourly_capacity>0 then round(requests*100/hourly_capacity,2) else null end,
 'waiting_over_5',aged5,'waiting_over_8',aged8,'waiting_over_12',aged12,'eligible',factor>10000,'multiplier_bps',factor,'policy_version','regional-hourly-v4');
end $$;
revoke all on function private.regional_demand_metrics_v4(timestamptz) from public,anon,authenticated;
create or replace function private.extraordinary_demand_metrics_v2(p_lat float8,p_lng float8,at_time timestamptz default now()) returns jsonb
language sql stable security definer set search_path='' as $$select private.regional_demand_metrics_v4(at_time)$$;
create or replace function private.dynamic_quote_policy_v1(p_lat float8,p_lng float8) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('eligible',coalesce(p.active,false) and s.dynamic_enabled and s.dynamic_schedule_enabled and coalesce(p.updated_at>now()-interval '6 minutes',false),
 'multiplier_bps',case when p.active and s.dynamic_enabled and s.dynamic_schedule_enabled and p.updated_at>now()-interval '6 minutes' then least(p.multiplier_bps,s.dynamic_max_bps) else 10000 end,
 'zone_id','regional:main','scope','entire_operating_region','evaluated_at',p.updated_at,'policy_version','regional-hourly-v4')
 from public.finance_settings s left join private.demand_periods p on p.zone_id='regional:main' where s.id=true
$$;

create or replace function private.refresh_demand_periods_v1() returns integer
language plpgsql security definer set search_path='' as $$
declare metric jsonb;factor integer;old_signature text;new_signature text;chosen private.demand_periods;message_id uuid;
begin
 perform pg_advisory_xact_lock(hashtext('yavoi-demand-v2'));
 select string_agg(zone_id||':'||multiplier_bps,',' order by zone_id) into old_signature from private.demand_periods where active;
 metric:=private.regional_demand_metrics_v4();
 factor:=private.confirm_demand_factor_v3('regional:main',(metric->>'multiplier_bps')::integer,metric);
 update private.demand_periods set active=false,multiplier_bps=10000,normal_since=now(),ended_at=now(),updated_at=now() where active and zone_id<>'regional:main';
 insert into private.demand_periods(zone_id,lat_cell,lng_cell,active,multiplier_bps,started_at,normal_since,ended_at,updated_at)
 values('regional:main',0,0,factor>10000,factor,now(),case when factor=10000 then now() end,case when factor=10000 then now() end,now())
 on conflict(zone_id) do update set active=excluded.active,multiplier_bps=excluded.multiplier_bps,
 started_at=case when private.demand_periods.active and excluded.active then private.demand_periods.started_at else now() end,
 normal_since=excluded.normal_since,ended_at=excluded.ended_at,updated_at=now();
 select string_agg(zone_id||':'||multiplier_bps,',' order by zone_id) into new_signature from private.demand_periods where active;
 update public.communication_messages m set ends_at=greatest(m.created_at+interval '1 second',now())
 where m.demand_zone_id is not null and m.ends_at>now() and not exists(select 1 from private.demand_periods p where p.zone_id=m.demand_zone_id
 and p.active and p.started_at=m.demand_period_started_at and p.updated_at>now()-interval '6 minutes');
 if old_signature is not distinct from new_signature then return 0;end if;
 if factor>10000 then
  select * into chosen from private.demand_periods where zone_id='regional:main';
  insert into public.communication_messages(audience,category,title,body,send_push,ends_at,is_system,demand_zone_id,demand_period_started_at)
  values('driver','service','Demanda alta en Yavoi!',
   'La región necesita más conductores. Hay tarifa temporal de '||trim(to_char(factor::numeric/10000,'FM9.00'))||'×. Si tu cuenta está autorizada, puedes conectarte fuera de horario. Revisa la ganancia de cada oferta antes de aceptar.',true,now()+interval '6 minutes',true,chosen.zone_id,chosen.started_at) returning id into message_id;
 else
  insert into public.communication_messages(audience,category,title,body,send_push,ends_at,is_system)
  values('driver','service','Demanda normalizada','La demanda regional se normalizó. Las nuevas cotizaciones vuelven a tarifa normal. Revisa tu horario o habilitación de Operaciones. Los viajes ya aceptados conservan su tarifa.',true,now()+interval '30 minutes',true) returning id into message_id;
 end if;
 insert into public.communication_push_jobs(message_id) values(message_id);return 1;
end $$;

create function private.dispatch_radius_v4(age_seconds integer) returns numeric language sql immutable set search_path='' as $$
 select case when age_seconds<7 then .5 when age_seconds<14 then 1 when age_seconds<21 then 1.5 when age_seconds<28 then 2
 when age_seconds<35 then 3 when age_seconds<42 then 5 when age_seconds<49 then 10 when age_seconds<56 then 20 when age_seconds<63 then 40 else null end
$$;
revoke all on function private.dispatch_radius_v4(integer) from public,anon,authenticated;
create table private.dispatch_search_v4(trip_id uuid primary key references public.trips(id) on delete cascade,next_attempt_at timestamptz not null,attempts integer not null default 0);
alter table private.dispatch_search_v4 enable row level security;
revoke all on private.dispatch_search_v4 from public,anon,authenticated;
create index dispatch_search_due_v4 on private.dispatch_search_v4(next_attempt_at,trip_id);
create index trips_regional_dispatch_v4 on public.trips(created_at,id) where status='requested' and driver_id is null;
create function private.process_dispatch_queue_v4(batch_size integer default 100) returns integer
language plpgsql security definer set search_path='' as $$
declare waiting record;processed integer:=0;
begin
 if not pg_try_advisory_xact_lock(hashtext('yavoi-dispatch-queue-v4')) then return 0;end if;
 perform private.expire_idle_drivers_v1();
 for waiting in select t.id,t.preferred_driver_id from public.trips t left join private.dispatch_search_v4 s on s.trip_id=t.id
 where t.status='requested' and t.driver_id is null and (s.next_attempt_at is null or s.next_attempt_at<=now())
 order by coalesce(s.next_attempt_at,t.created_at),t.created_at,t.id limit greatest(1,least(200,batch_size)) loop
  perform private.auto_assign_trip_v4(waiting.id,waiting.preferred_driver_id);processed:=processed+1;
 end loop;
 return processed;
end $$;
revoke all on function private.process_dispatch_queue_v4(integer) from public,anon,authenticated;
create or replace function private.dispatch_waiting_trips_v4() returns trigger language plpgsql security definer set search_path='' as $$
begin perform private.process_dispatch_queue_v4(100);return null;end $$;
create function private.finish_dispatch_search_v4() returns trigger language plpgsql security definer set search_path='' as $$
begin if new.status<>'requested' then delete from private.dispatch_search_v4 where trip_id=new.id;end if;return new;end $$;
revoke all on function private.finish_dispatch_search_v4() from public,anon,authenticated;
create trigger finish_dispatch_search_v4 after update of status on public.trips for each row execute function private.finish_dispatch_search_v4();
CREATE OR REPLACE FUNCTION private.auto_assign_trip_v4(target_trip uuid, preferred uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.trips; chosen uuid; reopened uuid; age_seconds integer; radius_km numeric; eligible_type text; selected_type text;
begin
  select * into t from public.trips where id=target_trip for update;
  if not found or t.driver_id is not null or t.status<>'requested' then return t.driver_id; end if;
  update public.trip_offers set status='expired',responded_at=now(),response_reason='Tiempo de respuesta agotado'
    where trip_id=t.id and status='offered' and expires_at<=now();
  select driver_id into chosen from public.trip_offers where trip_id=t.id and status='offered' and expires_at>now();
  if chosen is not null then return chosen; end if;
  if exists(select 1 from private.dispatch_search_v4 where trip_id=t.id and next_attempt_at>now()) then return null;end if;
  age_seconds:=greatest(0,extract(epoch from now()-coalesce(t.demand_requested_at,t.created_at))::integer);
  radius_km:=private.dispatch_radius_v4(age_seconds);
  eligible_type:=null;
  select d.id,d.driver_type into chosen,selected_type from public.drivers d join public.driver_presence dp on dp.driver_id=d.id
   where private.driver_candidate_eligible_v5(d.id,t.women_only,t.accessible) and (not t.stripe_payment or private.stripe_driver_ready(d.id,t.stripe_livemode))
     and (eligible_type is null or d.driver_type=eligible_type)
     and (radius_km is null or private.haversine_km(dp.lat,dp.lng,t.origin_lat,t.origin_lng)<=radius_km)
     and not exists(select 1 from public.trip_offers prior where prior.trip_id=t.id and prior.driver_id=d.id)
   order by private.haversine_km(dp.lat,dp.lng,t.origin_lat,t.origin_lng),case when d.id=preferred then 0 else 1 end,dp.heartbeat_at desc,d.id
   for update of d skip locked limit 1;
  if chosen is null then
    select d.id,d.driver_type into chosen,selected_type from public.drivers d join public.driver_presence dp on dp.driver_id=d.id
     where private.driver_candidate_eligible_v5(d.id,t.women_only,t.accessible) and (not t.stripe_payment or private.stripe_driver_ready(d.id,t.stripe_livemode))
       and (eligible_type is null or d.driver_type=eligible_type)
       and (radius_km is null or private.haversine_km(dp.lat,dp.lng,t.origin_lat,t.origin_lng)<=radius_km)
       and coalesce((select max(prior.offered_at) from public.trip_offers prior where prior.trip_id=t.id and prior.driver_id=d.id),'-infinity'::timestamptz)<=now()-interval '90 seconds'
     order by private.haversine_km(dp.lat,dp.lng,t.origin_lat,t.origin_lng),coalesce((select max(prior.offered_at) from public.trip_offers prior where prior.trip_id=t.id and prior.driver_id=d.id),'-infinity'::timestamptz),d.id
     for update of d skip locked limit 1;
  end if;
  if chosen is not null then
    update public.trip_offers set status='offered',offered_at=now(),expires_at=now()+interval '7 seconds',responded_at=null,response_reason=''
      where trip_id=t.id and driver_id=chosen and status in ('expired','rejected','cancelled') returning id into reopened;
    if reopened is null then
      insert into public.trip_offers(trip_id,driver_id,expires_at) values(t.id,chosen,now()+interval '7 seconds')
      on conflict(trip_id,driver_id) do update set status='offered',offered_at=now(),expires_at=now()+interval '7 seconds',responded_at=null,response_reason=''
      returning id into reopened;
    end if;
    insert into public.trip_events(trip_id,actor_id,event,detail) values(t.id,chosen,'offer_sent',jsonb_build_object('expires_in_seconds',7,'retry_after_seconds',90,'radius_km',radius_km,'search_age_seconds',age_seconds,'driver_type',selected_type,'push_queued',true));
  end if;
  insert into private.dispatch_search_v4(trip_id,next_attempt_at,attempts) values(t.id,now()+interval '7 seconds',1)
  on conflict(trip_id) do update set next_attempt_at=excluded.next_attempt_at,attempts=private.dispatch_search_v4.attempts+1;
  return chosen;
end $function$;

CREATE OR REPLACE FUNCTION private.passenger_demand_entry_v2()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); chosen private.demand_periods; period_start timestamptz; message_id uuid;
begin
 if uid is null or not exists(select 1 from public.profiles where id=uid and role='passenger' and not suspended) then return '{"active":false}'::jsonb; end if;
 if not private.demand_active_v2() then return '{"active":false}'::jsonb; end if;
 perform pg_advisory_xact_lock(hashtextextended('demand-entry:'||uid::text,0));
 select min(started_at) into period_start from private.demand_periods where active and updated_at>now()-interval '6 minutes';
 select * into chosen from private.demand_periods where active and updated_at>now()-interval '6 minutes' order by multiplier_bps desc,zone_id limit 1;
 if not exists(select 1 from private.demand_entry_receipts where profile_id=uid and period_started_at=period_start) then
  insert into public.communication_messages(recipient_id,audience,category,title,body,send_push,ends_at,is_system,demand_zone_id,demand_period_started_at)
  values(uid,'passenger','service','Alta demanda: revisa tu cotización 📍',
   'Hay alta demanda de servicio en la región. Las cotizaciones pueden ajustarse temporalmente para favorecer una atención rápida mientras dura este periodo. Revisa el precio antes de confirmar tu viaje.',
   true,now()+interval '15 minutes',false,chosen.zone_id,chosen.started_at) returning id into message_id;
  insert into private.demand_entry_receipts values(uid,period_start,message_id);
  insert into public.communication_push_jobs(message_id) values(message_id);
 else
  select r.message_id into message_id from private.demand_entry_receipts r where r.profile_id=uid and r.period_started_at=period_start;
  -- Keep the same inbox notice available on re-entry without sending another push.
  update public.communication_messages set ends_at=now()+interval '15 minutes',demand_zone_id=chosen.zone_id,
   demand_period_started_at=chosen.started_at where id=message_id;
 end if;
 return jsonb_build_object('active',true,'message_id',message_id,'temporary_shift_extension',true);
end $function$;

CREATE OR REPLACE FUNCTION private.offers_v10(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); d public.drivers; waiting record;
begin
  perform private.expire_idle_drivers_v1();
  select * into d from public.drivers where id=uid;
  if uid is null or not found or not d.online or not d.approved or not d.account_active or not private.driver_shift_active_v1(uid)
    or not exists(select 1 from public.driver_presence p where p.driver_id=uid and p.heartbeat_at>now()-interval '1 minute') then return '[]'::jsonb; end if;
  perform private.process_dispatch_queue_v4(100);
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.expires_at),'[]'::jsonb) from (
    select o.id offer_id,o.offered_at,o.expires_at,t.id,t.origin,t.destination,t.origin_lat,t.origin_lng,t.dest_lat,t.dest_lng,t.planned_route,t.fare_cents,
      d.billing_mode,private.driver_commission_bps(uid,t.payment_method) commission_bps,round(t.fare_cents*private.driver_commission_bps(uid,t.payment_method)/10000.0)::integer commission_cents,
      t.fare_cents-round(t.fare_cents*private.driver_commission_bps(uid,t.payment_method)/10000.0)::integer+t.tip_cents net_cents,
      t.category,t.party_size,t.payment_method,t.distance_km,t.trip_eta_minutes,t.pickup_eta_minutes,t.service_notes,pr.full_name passenger_name,pr.avatar_path passenger_avatar_path,
      round(private.haversine_km(dp.lat,dp.lng,t.origin_lat,t.origin_lng)*1.22,2) pickup_from_driver_km
    from public.trip_offers o join public.trips t on t.id=o.trip_id join public.profiles pr on pr.id=t.passenger_id join public.driver_presence dp on dp.driver_id=o.driver_id
    where o.driver_id=uid and o.status='offered' and o.expires_at>now() and t.status='requested' and t.driver_id is null
  ) x);
end $function$;

CREATE OR REPLACE FUNCTION private.accept_offer_v5(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); o public.trip_offers; t public.trips; d public.drivers; tail uuid; bps integer;
begin
 if uid is null then raise exception 'Acceso requerido' using errcode='42501'; end if;
 select * into o from public.trip_offers where id=(payload->>'offer_id')::uuid and driver_id=uid;
 if not found then raise exception 'La solicitud ya no está disponible.';end if;
 select * into t from public.trips where id=o.trip_id for update;
 select * into d from public.drivers where id=uid for update;
 select * into o from public.trip_offers where id=(payload->>'offer_id')::uuid and driver_id=uid for update;
 if not found or o.status<>'offered' or o.expires_at<=now() then raise exception 'La solicitud ya no está disponible.';end if;
 if not private.driver_candidate_eligible_v5(uid,t.women_only,t.accessible,o.id) or t.status<>'requested' or t.driver_id is not null then raise exception 'La solicitud ya no está disponible o tu cola está completa.'; end if;
 if t.stripe_payment and not private.stripe_driver_ready(uid,t.stripe_livemode) then raise exception 'Completa tu cuenta Stripe antes de aceptar pagos electrónicos.'; end if;
 select id into tail from public.trips where driver_id=uid and status in ('accepted','arrived','in_progress') order by coalesce(queue_accepted_at,created_at) desc,id desc limit 1;
 bps:=private.driver_commission_bps(uid,t.payment_method);
 update public.trip_offers set status='accepted',responded_at=now() where id=o.id;
 update public.trip_offers set status='expired',responded_at=now(),response_reason='Solicitud tomada por otra unidad' where trip_id=t.id and id<>o.id and status='offered';
 update public.trips set driver_id=uid,status='accepted',billing_mode=d.billing_mode,commission_bps_applied=bps,
 commission_cents=round(fare_cents*bps/10000.0)::integer,queued_after_trip_id=tail,queue_accepted_at=clock_timestamp(),updated_at=now() where id=t.id returning * into t;
 insert into public.trip_events(trip_id,actor_id,event,detail) values(t.id,uid,case when tail is null then 'accepted' else 'accepted_as_next_trip' end,jsonb_build_object('offer_id',o.id,'after_trip_id',tail));
 return to_jsonb(t);
end $function$;
-- All dispatch entry points use the same distance waves and capacity guard.
create or replace function private.auto_assign_trip(target_trip uuid,preferred uuid default null) returns uuid language sql security definer set search_path='' as $$select private.auto_assign_trip_v4(target_trip,preferred)$$;
create or replace function private.auto_assign_trip_v2(target_trip uuid,preferred uuid default null) returns uuid language sql security definer set search_path='' as $$select private.auto_assign_trip_v4(target_trip,preferred)$$;
create or replace function private.auto_assign_trip_v3(target_trip uuid,preferred uuid default null) returns uuid language sql security definer set search_path='' as $$select private.auto_assign_trip_v4(target_trip,preferred)$$;
revoke all on function private.auto_assign_trip(uuid,uuid),private.auto_assign_trip_v2(uuid,uuid),private.auto_assign_trip_v3(uuid,uuid),private.auto_assign_trip_v4(uuid,uuid) from public,anon,authenticated;
CREATE OR REPLACE FUNCTION private.reject_offer_v1(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid();o public.trip_offers;next_driver uuid;reason text;
begin
 select * into o from public.trip_offers where id=(payload->>'offer_id')::uuid and driver_id=uid;
 if uid is null or not found then raise exception 'La solicitud ya no está disponible.' using errcode='42501';end if;
 perform 1 from public.trips where id=o.trip_id for update;
 select * into o from public.trip_offers where id=(payload->>'offer_id')::uuid and driver_id=uid for update;
 if uid is null or not found or o.status<>'offered' then raise exception 'La solicitud ya no está disponible.' using errcode='42501';end if;
 reason:=left(trim(coalesce(payload->>'reason','No disponible')),200);
 update public.trip_offers set status='rejected',responded_at=now(),response_reason=reason where id=o.id;
 insert into public.trip_events(trip_id,actor_id,event,detail) values(o.trip_id,uid,'offer_rejected',jsonb_build_object('reason',reason));
 next_driver:=private.auto_assign_trip(o.trip_id,(select preferred_driver_id from public.trips where id=o.trip_id));
 return jsonb_build_object('ok',true,'next_driver_notified',next_driver is not null);
end $function$;
select cron.schedule('yavoi-dispatch-proximity-waves','10 seconds','select private.process_dispatch_queue_v4(100)');
select private.refresh_demand_periods_v1();
