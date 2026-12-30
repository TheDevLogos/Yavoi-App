-- Extraordinary demand: rolling 15-minute unique passengers; five-minute decisions.
-- Existing accepted fares, account approvals and permanent shifts remain unchanged.
alter table public.communication_messages add column if not exists demand_zone_id text,
 add column if not exists demand_period_started_at timestamptz;
create table if not exists private.demand_entry_receipts(
 profile_id uuid not null references public.profiles(id) on delete cascade,
 period_started_at timestamptz not null,
 message_id uuid not null references public.communication_messages(id) on delete cascade,
 primary key(profile_id,period_started_at)
);
alter table private.demand_entry_receipts enable row level security;
revoke all on private.demand_entry_receipts from public,anon,authenticated;

create or replace function private.extraordinary_demand_metrics_v2(p_lat float8,p_lng float8,at_time timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lat_cell integer:=floor(p_lat*100)::integer; lng_cell integer:=floor(p_lng*100)::integer;
 requests integer; pending integer; supply integer; historical numeric; baseline numeric; factor integer:=10000;
 local_end timestamp:=at_time at time zone 'America/Chihuahua'; settings public.finance_settings;
begin
 select * into settings from public.finance_settings where id=true;
 select count(distinct passenger_id)::integer into requests from public.trips
 where floor(origin_lat*100)::integer=lat_cell and floor(origin_lng*100)::integer=lng_cell
 and created_at>at_time-interval '15 minutes' and created_at<=at_time
 and status in ('requested','accepted','arrived','in_progress','completed')
 and (scheduled_at is null or scheduled_at<=at_time);
 select count(distinct passenger_id)::integer into pending from public.trips
 where floor(origin_lat*100)::integer=lat_cell and floor(origin_lng*100)::integer=lng_cell
 and created_at>at_time-interval '15 minutes' and created_at<=at_time
 and status='requested' and driver_id is null and (scheduled_at is null or scheduled_at<=at_time);
 select avg(n) into historical from (
  select w, count(distinct t.passenger_id)::numeric n
  from generate_series(1,4) w left join public.trips t on
   floor(t.origin_lat*100)::integer=lat_cell and floor(t.origin_lng*100)::integer=lng_cell
   and t.created_at>((local_end-make_interval(weeks=>w)-interval '15 minutes') at time zone 'America/Chihuahua')
   and t.created_at<=((local_end-make_interval(weeks=>w)) at time zone 'America/Chihuahua')
   and t.status in ('requested','accepted','arrived','in_progress','completed')
   and (t.scheduled_at is null or t.scheduled_at<=t.created_at)
  group by w
 ) h;
 baseline:=greatest(coalesce(historical,0),4);
 select count(*)::integer into supply from public.drivers d
 join public.profiles u on u.id=d.id join public.driver_presence p on p.driver_id=d.id
 where d.online and d.approved and d.account_active and not u.suspended
 and p.heartbeat_at>at_time-interval '2 minutes' and p.heartbeat_at<=at_time
 and private.haversine_km(p_lat,p_lng,p.lat,p.lng)<=2.5
 and private.shift_active_v1(d.service_shift_code,at_time)
 and coalesce((private.driver_permission_status_v1(d.id)->>'allowed')::boolean,false)
 and not exists(select 1 from public.trips t where t.driver_id=d.id and t.status in ('accepted','arrived','in_progress'));
 if coalesce(settings.dynamic_enabled,false) and coalesce(settings.dynamic_schedule_enabled,false)
 and requests>=8 and requests>=ceil(baseline*2) and pending>=4 and pending>=2*greatest(supply,1) then
  factor:=case when requests>=20 and requests>=ceil(baseline*4) and pending>=10 and pending>=4*greatest(supply,1) then 15000
   when requests>=12 and requests>=ceil(baseline*3) and pending>=6 and pending>=3*greatest(supply,1) then 12500
   else 11500 end;
  factor:=least(factor,settings.dynamic_max_bps);
 end if;
 return jsonb_build_object('eligible',factor>10000,'multiplier_bps',factor,'zone_id',lat_cell||':'||lng_cell,
 'window_minutes',15,'unique_passengers',requests,'pending_passengers',pending,'available_drivers',supply,
 'historical_average',coalesce(historical,0),'baseline',baseline,'policy_version','extraordinary-15m-2026-12');
end $$;
revoke all on function private.extraordinary_demand_metrics_v2(float8,float8,timestamptz) from public,anon,authenticated;

create or replace function private.demand_active_v2(at_time timestamptz default now()) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.demand_periods p cross join public.finance_settings s
 where s.id=true and s.dynamic_enabled and s.dynamic_schedule_enabled
 and p.active and p.multiplier_bps>10000 and p.updated_at>at_time-interval '6 minutes' and p.updated_at<=at_time)
$$;
revoke all on function private.demand_active_v2(timestamptz) from public,anon,authenticated;

create or replace function private.dynamic_quote_policy_v1(p_lat float8,p_lng float8) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('eligible',coalesce(p.active,false) and coalesce(s.dynamic_enabled,false)
 and coalesce(s.dynamic_schedule_enabled,false) and coalesce(p.updated_at>now()-interval '6 minutes',false),
 'multiplier_bps',case when p.active and s.dynamic_enabled and s.dynamic_schedule_enabled
 and p.updated_at>now()-interval '6 minutes' then least(p.multiplier_bps,s.dynamic_max_bps) else 10000 end,
 'zone_id',floor(p_lat*100)::integer||':'||floor(p_lng*100)::integer,
 'evaluated_at',p.updated_at,'policy_version','extraordinary-15m-2026-12')
 from public.finance_settings s left join private.demand_periods p
 on p.zone_id=floor(p_lat*100)::integer||':'||floor(p_lng*100)::integer where s.id=true
$$;

-- Temporarily extend an existing enabled shift. This does not set online=true,
-- approve documents, clear debt, or change account_active.
create or replace function private.shift_active_v1(shift_code_value text,at_value timestamptz default now()) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select s.active and (case when s.code='all_day' then true
 when s.start_time<s.end_time then (at_value at time zone 'America/Chihuahua')::time>=s.start_time and (at_value at time zone 'America/Chihuahua')::time<s.end_time
 else (at_value at time zone 'America/Chihuahua')::time>=s.start_time or (at_value at time zone 'America/Chihuahua')::time<s.end_time end
 or private.demand_active_v2(at_value)) from public.service_shifts s where s.code=shift_code_value),false)
$$;

create or replace function private.refresh_demand_periods_v1() returns integer
language plpgsql security definer set search_path='' as $$
declare cell record; metric jsonb; factor integer; old_signature text; new_signature text;
 chosen private.demand_periods; message_id uuid; count_changes integer:=0; factor_label text;
begin
 perform pg_advisory_xact_lock(hashtext('yavoi-demand-v2'));
 select string_agg(zone_id||':'||multiplier_bps,',' order by zone_id) into old_signature from private.demand_periods where active;
 for cell in select distinct floor(origin_lat*100)::integer lat_cell,floor(origin_lng*100)::integer lng_cell
 from public.trips where created_at>now()-interval '15 minutes'
 union select lat_cell,lng_cell from private.demand_periods where active loop
  metric:=private.extraordinary_demand_metrics_v2((cell.lat_cell+0.5)/100.0,(cell.lng_cell+0.5)/100.0);
  factor:=coalesce((metric->>'multiplier_bps')::integer,10000);
  if factor>10000 then
   insert into private.demand_periods(zone_id,lat_cell,lng_cell,active,multiplier_bps,started_at,normal_since,ended_at,updated_at)
   values(cell.lat_cell||':'||cell.lng_cell,cell.lat_cell,cell.lng_cell,true,factor,now(),null,null,now())
   on conflict(zone_id) do update set active=true,multiplier_bps=excluded.multiplier_bps,
    started_at=case when private.demand_periods.active then private.demand_periods.started_at else now() end,
    normal_since=null,ended_at=null,updated_at=now();
  else
   update private.demand_periods set active=false,multiplier_bps=10000,normal_since=now(),ended_at=now(),updated_at=now()
   where zone_id=cell.lat_cell||':'||cell.lng_cell and active;
  end if;
 end loop;
 select string_agg(zone_id||':'||multiplier_bps,',' order by zone_id) into new_signature from private.demand_periods where active;
 -- Expire previous start/entry notices as soon as their actual period ends.
 update public.communication_messages m set ends_at=greatest(m.created_at+interval '1 second',now())
 where m.demand_zone_id is not null and m.ends_at>now() and not exists(
  select 1 from private.demand_periods p where p.zone_id=m.demand_zone_id and p.active
  and p.started_at=m.demand_period_started_at and p.updated_at>now()-interval '6 minutes');
 if old_signature is distinct from new_signature then
  if new_signature is not null then
   select * into chosen from private.demand_periods where active order by multiplier_bps desc,zone_id limit 1;
   factor_label:=trim(to_char(chosen.multiplier_bps::numeric/10000,'FM9.00'));
   insert into public.communication_messages(audience,category,title,body,send_push,ends_at,is_system,demand_zone_id,demand_period_started_at)
   values('driver','service','Demanda alta en Yavoi!',
    'Hay alta demanda en algunas zonas y tarifa dinámica de hasta '||factor_label||'×. Si tu cuenta está autorizada, puedes conectarte fuera de tu turno mientras dure este periodo. Revisa la ganancia de cada oferta antes de aceptar.',
    true,now()+interval '6 minutes',true,chosen.zone_id,chosen.started_at) returning id into message_id;
  else
   insert into public.communication_messages(audience,category,title,body,send_push,ends_at,is_system)
   values('driver','service','Demanda normalizada',
    'El periodo de alta demanda terminó. Las nuevas cotizaciones vuelven a tarifa normal y se restablecen los horarios asignados. Los viajes ya aceptados conservan su tarifa.',true,now()+interval '30 minutes',true)
   returning id into message_id;
  end if;
  insert into public.communication_push_jobs(message_id) values(message_id);
  count_changes:=1;
 end if;
 return count_changes;
end $$;

create or replace function private.passenger_demand_entry_v2() returns jsonb
language plpgsql security definer set search_path='' as $$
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
   'Hay alta demanda de servicio en algunas zonas. Las cotizaciones pueden ajustarse temporalmente para favorecer una atención rápida mientras dura este periodo. Revisa el precio antes de confirmar tu viaje.',
   true,now()+interval '15 minutes',false,chosen.zone_id,chosen.started_at) returning id into message_id;
  insert into private.demand_entry_receipts values(uid,period_start,message_id);
  insert into public.communication_push_jobs(message_id) values(message_id);
 end if;
 return jsonb_build_object('active',true,'message_id',message_id,'temporary_shift_extension',true);
end $$;
revoke all on function private.passenger_demand_entry_v2() from public,anon;
grant execute on function private.passenger_demand_entry_v2() to authenticated;

create or replace function public.yavoi_demand_message_valid(target_message_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Servicio requerido' using errcode='42501'; end if;
 return exists(select 1 from public.communication_messages m join private.demand_periods p
 on p.zone_id=m.demand_zone_id and p.started_at=m.demand_period_started_at
 where m.id=target_message_id and m.ends_at>now() and p.active and p.updated_at>now()-interval '6 minutes'
 and private.demand_active_v2());
end $$;
revoke all on function public.yavoi_demand_message_valid(uuid) from public,anon,authenticated;
grant execute on function public.yavoi_demand_message_valid(uuid) to service_role;

create or replace function public.yavoi(command text,payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare result jsonb;
begin
 if command='demand_entry' then return private.passenger_demand_entry_v2(); end if;
 if command='final_trip_fare' then return private.final_trip_fare_v1(payload); end if;
 result:=public.yavoi_before_android_auto_final_fare(command,payload);
 if command='bootstrap' then result:=result||jsonb_build_object('demand_notice',private.passenger_demand_entry_v2()); end if;
 return result;
end $$;
select cron.alter_job(jobid,schedule:='*/5 * * * *') from cron.job where jobname='yavoi-demand-every-two-minutes';
-- Re-evaluate immediately with the stricter policy; no fabricated demand.
select private.refresh_demand_periods_v1();
