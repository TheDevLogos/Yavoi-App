-- Smaller increments; historical quotes and accepted trip snapshots remain immutable.
delete from private.regional_demand_rules_v4;
insert into private.regional_demand_rules_v4 values
 (10500,15,15000,11500,1000,10000,5,5,2500,3),
 (10800,20,17000,12500,1200,12500,6,5,2500,3),
 (11000,25,19000,13500,1500,15000,8,8,2500,4),
 (11200,30,21000,14500,2000,17500,10,8,2500,4),
 (11500,40,23000,16000,2500,20000,12,12,2500,5);
update public.finance_settings set dynamic_max_bps=least(dynamic_max_bps,11500),updated_at=now() where id=true;

create function private.confirm_gentle_demand_factor_v5(region text,proposed integer,metric jsonb,at_time timestamptz default now()) returns integer
language plpgsql security definer set search_path='' as $$
declare confirmed integer;prior private.demand_periods;next_step integer;slot timestamptz:=date_trunc('hour',at_time)+floor(extract(minute from at_time)/5)*interval '5 minutes';
begin
 confirmed:=private.confirm_demand_factor_v3(region,proposed,metric,at_time);
 if confirmed<=10000 then return 10000;end if;
 select * into prior from private.demand_periods where zone_id=region and active and updated_at>at_time-interval '6 minutes';
 if prior.zone_id is not null and confirmed<=prior.multiplier_bps then return confirmed;end if;
 -- Repeated manual refreshes inside one five-minute bucket must not advance tiers.
 if prior.zone_id is not null and prior.updated_at>=slot then return prior.multiplier_bps;end if;
 select min(multiplier_bps) into next_step from private.regional_demand_rules_v4 where multiplier_bps>coalesce(prior.multiplier_bps,10000);
 return least(confirmed,coalesce(next_step,confirmed));
end $$;
revoke all on function private.confirm_gentle_demand_factor_v5(text,integer,jsonb,timestamptz) from public,anon,authenticated;

create function private.trip_dynamic_impact_v5(t public.trips) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare delta bigint:=greatest(0,least(coalesce((t.financial_terms->>'dynamic_cents')::bigint,0),t.fare_cents));
 multiplier integer:=coalesce((t.financial_terms->>'dynamic_bps')::integer,10000);rate integer:=coalesce(t.commission_bps_applied,(t.financial_terms->>'commission_bps')::integer);
 base_fare bigint;commission_delta bigint;driver_delta bigint;commission_base_delta bigint;state_delta bigint;
 full_split jsonb;base_split jsonb;full_gross bigint;base_gross bigint;base_commission bigint;known boolean;
begin
 base_fare:=t.fare_cents-delta;
 known:=t.driver_id is not null and rate is not null and t.financial_terms<>'{}'::jsonb and (t.payment_method<>'card' or t.financial_terms ? 'entity');
 if known then
  base_commission:=round(base_fare*rate/10000.0);commission_delta:=coalesce(t.commission_cents,round(t.fare_cents*rate/10000.0))-base_commission;
  full_gross:=greatest(0,t.fare_cents-coalesce(t.reward_discount_cents,0));base_gross:=greatest(0,base_fare-coalesce(t.reward_discount_cents,0));
  full_split:=private.finance_split(full_gross,coalesce(t.tip_cents,0),coalesce(t.commission_cents,round(t.fare_cents*rate/10000.0))::bigint,t.payment_method='card',t.financial_terms);
  base_split:=private.finance_split(base_gross,coalesce(t.tip_cents,0),base_commission,t.payment_method='card',t.financial_terms);
  driver_delta:=(full_split->>'net_cents')::bigint-(base_split->>'net_cents')::bigint;
  commission_base_delta:=(full_split->>'commission_base_cents')::bigint-(base_split->>'commission_base_cents')::bigint;
  state_delta:=round(full_gross*150/10000.0)-round(base_gross*150/10000.0);
 end if;
 return jsonb_build_object('has_dynamic',multiplier>10000 or delta>0,'multiplier_bps',multiplier,'increment_percent',(multiplier-10000)/100.0,
 'fare_without_dynamic_cents',base_fare,'fare_with_dynamic_cents',t.fare_cents,'extra_fare_cents',delta,
 'commission_extra_cents',commission_delta,'commission_base_extra_cents',commission_base_delta,
 'driver_contractual_extra_cents',driver_delta,'state_extra_cents',state_delta,'platform_contribution_extra_cents',commission_base_delta-state_delta,
 'attribution_known',known,'completed',t.status='completed','payment_status',t.payment_status,
 'refunded',coalesce(t.payment_status in ('refunded','refund_pending'),false),'basis','locked_fare_counterfactual_before_provider_costs','model_version','surge-attribution-v1');
end $$;
revoke all on function private.trip_dynamic_impact_v5(public.trips) from public,anon,authenticated;

create function private.operations_dynamic_report_v5(a timestamptz,b timestamptz,target uuid default null) returns jsonb
language sql stable security definer set search_path='' as $$
 with rows as materialized(
 select t.id,t.driver_id,p.full_name driver_name,t.status,t.origin,t.destination,coalesce(t.completed_at,t.cancelled_at,t.created_at) at_time,
 private.trip_dynamic_impact_v5(t) impact from public.trips t left join public.profiles p on p.id=t.driver_id
 where coalesce(t.completed_at,t.cancelled_at,t.created_at)>=a and coalesce(t.completed_at,t.cancelled_at,t.created_at)<b
 and (target is null or t.driver_id=target)
 ), dynamic as materialized(select *,status='completed' and not (impact->>'refunded')::boolean included from rows where (impact->>'has_dynamic')::boolean),
 summary as(select jsonb_build_object('all_trips',(select count(*) from rows),'dynamic_trips',count(*),'completed_dynamic_trips',count(*) filter(where included),
 'dynamic_share_percent',case when (select count(*) from rows)>0 then round(count(*)*100.0/(select count(*) from rows),2) else 0 end,
 'extra_fare_cents',coalesce(sum((impact->>'extra_fare_cents')::bigint) filter(where included),0),
 'commission_extra_cents',coalesce(sum((impact->>'commission_extra_cents')::bigint) filter(where included),0),
 'commission_base_extra_cents',coalesce(sum((impact->>'commission_base_extra_cents')::bigint) filter(where included),0),
 'driver_contractual_extra_cents',coalesce(sum((impact->>'driver_contractual_extra_cents')::bigint) filter(where included),0),
 'platform_contribution_extra_cents',coalesce(sum((impact->>'platform_contribution_extra_cents')::bigint) filter(where included),0),
 'unknown_attribution_trips',count(*) filter(where included and not (impact->>'attribution_known')::boolean),
 'refunded_trips',count(*) filter(where (impact->>'refunded')::boolean)) value from dynamic)
 select jsonb_build_object('summary',(select value from summary),
 'drivers',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from(select driver_id,driver_name,count(*) trips,
 coalesce(sum((impact->>'extra_fare_cents')::bigint)filter(where included),0)extra_fare_cents,
 coalesce(sum((impact->>'commission_extra_cents')::bigint)filter(where included),0)commission_extra_cents,
 coalesce(sum((impact->>'driver_contractual_extra_cents')::bigint)filter(where included),0)driver_contractual_extra_cents from dynamic group by driver_id,driver_name)x),
 'multipliers',(select coalesce(jsonb_agg(to_jsonb(x) order by x.multiplier_bps),'[]')from(select(impact->>'multiplier_bps')::integer multiplier_bps,count(*) trips from dynamic group by 1)x),
 'days',(select coalesce(jsonb_agg(to_jsonb(x) order by x.day),'[]')from(select(at_time at time zone 'America/Chihuahua')::date as day,count(*) trips,
 coalesce(sum((impact->>'extra_fare_cents')::bigint)filter(where included),0)extra_fare_cents from dynamic group by 1)x),
 'trips',(select coalesce(jsonb_agg(to_jsonb(x)order by x.at_time desc),'[]')from(select * from dynamic order by at_time desc,id limit 500)x),
 'detail_limit',500,'basis','completed_nonrefunded_accrual_not_platform_cash_or_final_driver_profit')
$$;
revoke all on function private.operations_dynamic_report_v5(timestamptz,timestamptz,uuid) from public,anon,authenticated;
create function private.operations_report_v6(payload jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 result:=private.operations_report_v5(payload); -- Existing admin + MFA authorization and date validation.
 return result||jsonb_build_object('dynamic_pricing',private.operations_dynamic_report_v5((result#>>'{meta,from}')::timestamptz,(result#>>'{meta,to}')::timestamptz,nullif(payload->>'driver_id','')::uuid));
end $$;
revoke all on function private.operations_report_v6(jsonb) from public,anon;
grant execute on function private.operations_report_v6(jsonb) to authenticated;
CREATE OR REPLACE FUNCTION private.dynamic_quote_policy_v1(p_lat double precision, p_lng double precision)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select jsonb_build_object('eligible',coalesce(p.active,false) and s.dynamic_enabled and s.dynamic_schedule_enabled and coalesce(p.updated_at>now()-interval '6 minutes',false),
 'multiplier_bps',case when p.active and s.dynamic_enabled and s.dynamic_schedule_enabled and p.updated_at>now()-interval '6 minutes' then least(p.multiplier_bps,s.dynamic_max_bps) else 10000 end,
 'zone_id','regional:main','scope','entire_operating_region','evaluated_at',p.updated_at,'policy_version','regional-hourly-v5-gentle')
 from public.finance_settings s left join private.demand_periods p on p.zone_id='regional:main' where s.id=true
$function$;

CREATE OR REPLACE FUNCTION private.refresh_demand_periods_v1()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare metric jsonb;factor integer;old_signature text;new_signature text;chosen private.demand_periods;message_id uuid;
begin
 perform pg_advisory_xact_lock(hashtext('yavoi-demand-v2'));
 select string_agg(zone_id||':'||multiplier_bps,',' order by zone_id) into old_signature from private.demand_periods where active;
 metric:=private.regional_demand_metrics_v4();
 factor:=private.confirm_gentle_demand_factor_v5('regional:main',(metric->>'multiplier_bps')::integer,metric);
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
end $function$;

CREATE OR REPLACE FUNCTION private.regional_demand_metrics_v4(at_time timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 'waiting_over_5',aged5,'waiting_over_8',aged8,'waiting_over_12',aged12,'eligible',factor>10000,'multiplier_bps',factor,'policy_version','regional-hourly-v5-gentle');
end $function$;

CREATE OR REPLACE FUNCTION public.yavoi(command text, payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare result jsonb; item jsonb; rows jsonb; guide_id uuid; role_value text;
begin
 if command='operations_report' then return private.operations_report_v6(payload);end if;
 if command='operations_availability' then return private.operations_availability_v3(payload);end if;
 if command='driver_readiness' then return private.driver_readiness_v2(coalesce(nullif(payload->>'driver_id','')::uuid,auth.uid()));end if;
 if command='demand_entry' then return private.passenger_demand_entry_v2();end if;
 if command='final_trip_fare' then return private.final_trip_fare_v1(payload);end if;
 result:=public.yavoi_before_android_auto_final_fare(command,payload);
 if command in ('bootstrap','onboard') then
  guide_id:=private.ensure_registration_guide_v2();
  result:=result||jsonb_build_object('registration_guide_id',guide_id);
  if command='bootstrap' then result:=result||jsonb_build_object('demand_notice',private.passenger_demand_entry_v2());end if;
 end if;
 if command='dashboard' then
  select role into role_value from public.profiles where id=auth.uid() and not suspended;
  if role_value='admin' and private.is_admin() and coalesce(auth.jwt()->>'aal','')='aal2' then
   select coalesce(jsonb_agg(x||jsonb_build_object('readiness',private.driver_readiness_v2((x->>'id')::uuid))),'[]') into rows from jsonb_array_elements(coalesce(result->'drivers','[]')) x;
   result:=result||jsonb_build_object('drivers',rows);
   select coalesce(jsonb_agg(x||jsonb_build_object('capacity',private.driver_capacity_v3((x->>'driver_id')::uuid))),'[]') into rows from jsonb_array_elements(coalesce(result->'operations_units','[]')) x;
   result:=result||jsonb_build_object('operations_units',rows);
  end if;
  -- Existing apps select their current trip from this list. Keep the active root
  -- before FIFO reservations and attach explicit queue metadata.
  select coalesce(jsonb_agg(x||jsonb_build_object('dynamic_impact',case when role_value='admin' and coalesce(auth.jwt()->>'aal','')='aal2' then private.trip_dynamic_impact_v5(t) else jsonb_build_object('has_dynamic',coalesce((t.financial_terms->>'dynamic_bps')::integer,10000)>10000,'multiplier_bps',coalesce((t.financial_terms->>'dynamic_bps')::integer,10000)) end,'queued_after_trip_id',t.queued_after_trip_id,'queue_accepted_at',t.queue_accepted_at)
   order by case when t.status in ('completed','cancelled') then 2 when t.queued_after_trip_id is null then 0 else 1 end,coalesce(t.queue_accepted_at,t.created_at),t.id),'[]') into rows
   from jsonb_array_elements(coalesce(result->'trips','[]')) x join public.trips t on t.id=(x->>'id')::uuid;
  result:=result||jsonb_build_object('trips',rows);
 end if;
 return result;
end $function$;
select private.refresh_demand_periods_v1();
