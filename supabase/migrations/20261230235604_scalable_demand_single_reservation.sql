CREATE OR REPLACE FUNCTION private.driver_candidate_eligible_v5(target uuid, women_required boolean, accessible_required boolean, current_offer uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.drivers d join public.profiles p on p.id=d.id join public.driver_presence dp on dp.driver_id=d.id
 where d.id=target and not p.suspended and d.online and d.approved and d.account_active
 and coalesce((private.driver_permission_status_v1(d.id)->>'allowed')::boolean,false)
 and private.driver_shift_active_v1(d.id) and dp.heartbeat_at>now()-interval '1 minute'
 and (not women_required or d.female_verified) and (not accessible_required or d.accessible_verified)
 and (select count(*) from public.trips t where t.driver_id=d.id and t.status in ('accepted','arrived','in_progress'))<2
 and not exists(select 1 from public.trip_offers o where o.driver_id=d.id and o.status='offered' and o.expires_at>now() and o.id is distinct from current_offer))
$function$
;
-- Only future acceptance is limited. Existing reservations are not cancelled.
create table private.driver_availability_overrides_v3(
 driver_id uuid primary key references public.drivers(id) on delete cascade,
 authorized_by uuid not null references public.profiles(id),
 starts_at timestamptz not null default now(),expires_at timestamptz not null,
 note text not null,check(expires_at>starts_at)
);
alter table private.driver_availability_overrides_v3 enable row level security;
revoke all on private.driver_availability_overrides_v3 from public,anon,authenticated;
create function private.driver_override_active_v3(target uuid,at_time timestamptz default now()) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.driver_availability_overrides_v3 where driver_id=target and starts_at<=at_time and expires_at>at_time)
$$;
revoke all on function private.driver_override_active_v3(uuid,timestamptz) from public,anon,authenticated;
create or replace function private.driver_shift_active_v1(target uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.drivers d join public.service_shifts s on s.code=d.service_shift_code and s.active
 where d.id=target and (private.shift_active_v1(d.service_shift_code,now()) or private.driver_override_active_v3(target)))
$$;

create function private.driver_capacity_v3(target uuid,at_time timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d public.drivers; signal timestamptz; assigned integer; valid boolean; status_value text;
begin
 select * into d from public.drivers where id=target;
 select heartbeat_at into signal from public.driver_presence where driver_id=target;
 select count(*) into assigned from public.trips where driver_id=target and status in ('accepted','arrived','in_progress');
 valid:=exists(select 1 from public.service_shifts s where s.code=d.service_shift_code and s.active) and d.id is not null and d.approved and d.account_active and exists(select 1 from public.profiles where id=target and not suspended)
 and coalesce((private.driver_permission_status_v1(target)->>'allowed')::boolean,false);
 status_value:=case when not valid then 'not_authorized' when not d.online or signal is null or signal<=at_time-interval '1 minute' then 'offline'
 when not (private.shift_active_v1(d.service_shift_code,at_time) or private.driver_override_active_v3(target,at_time)) then 'outside_shift'
 when assigned>=2 then 'occupied' when assigned=1 then 'available_for_reservation' else 'free' end;
 return jsonb_build_object('status',status_value,'assigned',assigned,'reserved',greatest(0,assigned-1),
 'free',status_value='free','available_for_reservation',status_value='available_for_reservation',
 'available',status_value in ('free','available_for_reservation'),'occupied',status_value='occupied',
 'extraordinary_until',(select expires_at from private.driver_availability_overrides_v3 where driver_id=target and expires_at>at_time));
end $$;
revoke all on function private.driver_capacity_v3(uuid,timestamptz) from public,anon,authenticated;

create function private.operations_availability_v3(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); target uuid:=nullif(payload->>'driver_id','')::uuid; d record; total integer:=0; online_count integer:=0;
 duration integer:=coalesce((payload->>'minutes')::integer,120); note_value text:=trim(coalesce(payload->>'note','')); message_id uuid;
begin
 if uid is null or not private.is_admin() or coalesce(auth.jwt()->>'aal','')<>'aal2' then raise exception 'Operaciones requiere verificación en dos pasos' using errcode='42501';end if;
 if duration not between 15 and 120 or char_length(note_value)<5 then raise exception 'Indica motivo y duración de 15 a 120 minutos';end if;
 for d in select x.id from public.drivers x join public.profiles p on p.id=x.id join public.service_shifts s on s.code=x.service_shift_code and s.active
 where (target is null or x.id=target) and x.approved and x.account_active and not p.suspended
 and coalesce((private.driver_permission_status_v1(x.id)->>'allowed')::boolean,false) for update of x loop
  insert into private.driver_availability_overrides_v3(driver_id,authorized_by,starts_at,expires_at,note)
  values(d.id,uid,now(),now()+make_interval(mins=>duration),note_value)
  on conflict(driver_id) do update set authorized_by=excluded.authorized_by,starts_at=excluded.starts_at,expires_at=excluded.expires_at,note=excluded.note;
  -- Never advertise a disconnected device without a recent GPS heartbeat as free.
  update public.drivers set online=true,updated_at=now() where id=d.id and not online
   and exists(select 1 from public.driver_presence where driver_id=d.id and heartbeat_at>now()-interval '1 minute');
  if found then online_count:=online_count+1;end if;
  insert into public.communication_messages(recipient_id,audience,category,title,body,send_push,ends_at,is_system)
  values(d.id,'driver','service','Operaciones habilitó tu conexión extraordinaria 🚗',
   'Puedes conectarte fuera de tu horario durante '||duration||' minutos. Abre Drive cuando estés listo. Si ya tienes una reserva, terminarás tus servicios antes de recibir otra.',true,now()+make_interval(mins=>duration),false) returning id into message_id;
  insert into public.communication_push_jobs(message_id) values(message_id);
  total:=total+1;
 end loop;
 insert into public.audit_log(actor_id,action,target_id,detail) values(uid,'operations_extraordinary_availability',coalesce(target,uid),jsonb_build_object('drivers',total,'connected_with_recent_signal',online_count,'minutes',duration,'note',note_value));
 return jsonb_build_object('enabled_drivers',total,'connected_with_recent_signal',online_count,'expires_at',now()+make_interval(mins=>duration));
end $$;
revoke all on function private.operations_availability_v3(jsonb) from public,anon;
grant execute on function private.operations_availability_v3(jsonb) to authenticated;

create function private.scalable_demand_factor_v3(requests integer,expected numeric,available integer,pending integer,aged5 integer,aged8 integer,aged12 integer)
returns integer language sql immutable set search_path='' as $$
 select case
 when requests>=greatest(25,ceil(expected*2.5)) and pending>=greatest(12,ceil(requests*.40),available*3)
  and aged12>=greatest(5,ceil(pending*.25)) then 15000
 when requests>=greatest(18,ceil(expected*2)) and pending>=greatest(8,ceil(requests*.30),ceil(available*2))
  and aged8>=greatest(4,ceil(pending*.25)) then 12500
 when requests>=greatest(12,ceil(expected*1.5)) and pending>=greatest(5,ceil(requests*.20),ceil(available*1.5))
  and aged5>=greatest(3,ceil(pending*.25)) then 11500
 else 10000 end
$$;
revoke all on function private.scalable_demand_factor_v3(integer,numeric,integer,integer,integer,integer,integer) from public,anon,authenticated;

create index if not exists trips_demand_zone_time_v3 on public.trips((floor(origin_lat*100)::integer),(floor(origin_lng*100)::integer),created_at,passenger_id)
 where status in ('requested','accepted','arrived','in_progress','completed');
create function private.scalable_demand_metrics_v3(p_lat float8,p_lng float8,at_time timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare lat_cell integer:=floor(p_lat*100)::integer;lng_cell integer:=floor(p_lng*100)::integer;
 requests integer;pending integer;free_count integer;reserve_count integer;history numeric;recent numeric;expected numeric;
 aged5 integer;aged8 integer;aged12 integer;factor integer;settings public.finance_settings;local_end timestamp:=at_time at time zone 'America/Chihuahua';
begin
 select * into settings from public.finance_settings where id=true;
 select count(distinct passenger_id)::integer into requests from public.trips where floor(origin_lat*100)::integer=lat_cell and floor(origin_lng*100)::integer=lng_cell
 and created_at>at_time-interval '15 minutes' and created_at<=at_time and status in ('requested','accepted','arrived','in_progress','completed') and (scheduled_at is null or scheduled_at<=at_time);
 select count(distinct passenger_id)::integer,
 count(distinct passenger_id) filter(where created_at<=at_time-interval '5 minutes')::integer,
 count(distinct passenger_id) filter(where created_at<=at_time-interval '8 minutes')::integer,
 count(distinct passenger_id) filter(where created_at<=at_time-interval '12 minutes')::integer
 into pending,aged5,aged8,aged12 from public.trips where floor(origin_lat*100)::integer=lat_cell and floor(origin_lng*100)::integer=lng_cell
 and created_at>at_time-interval '30 minutes' and created_at<=at_time and status='requested' and driver_id is null and (scheduled_at is null or scheduled_at<=at_time);
 select percentile_cont(.8) within group(order by n) filter(where n>0) into history from (
 select w,count(distinct t.passenger_id)::numeric n from generate_series(1,8) w left join public.trips t on
 floor(t.origin_lat*100)::integer=lat_cell and floor(t.origin_lng*100)::integer=lng_cell
 and t.created_at>((local_end-make_interval(weeks=>w)-interval '15 minutes') at time zone 'America/Chihuahua')
 and t.created_at<=((local_end-make_interval(weeks=>w)) at time zone 'America/Chihuahua')
 and t.status in ('requested','accepted','arrived','in_progress','completed') and (t.scheduled_at is null or t.scheduled_at<=t.created_at) group by w) h;
 select count(distinct passenger_id)::numeric/4 into recent from public.trips where floor(origin_lat*100)::integer=lat_cell and floor(origin_lng*100)::integer=lng_cell
 and created_at>at_time-interval '75 minutes' and created_at<=at_time-interval '15 minutes' and status in ('requested','accepted','arrived','in_progress','completed') and (scheduled_at is null or scheduled_at<=created_at);
 expected:=greatest(coalesce(history,0),coalesce(recent,0),8);
 select count(*) filter(where (capacity->>'free')::boolean)::integer,
 count(*) filter(where (capacity->>'available_for_reservation')::boolean)::integer into free_count,reserve_count
 from public.drivers d join public.driver_presence p on p.driver_id=d.id
 cross join lateral(select private.driver_capacity_v3(d.id,at_time) capacity) x
 where p.heartbeat_at>at_time-interval '1 minute' and p.heartbeat_at<=at_time and private.haversine_km(p_lat,p_lng,p.lat,p.lng)<=2.5;
 factor:=private.scalable_demand_factor_v3(requests,expected,free_count+reserve_count,pending,aged5,aged8,aged12);
 if not coalesce(settings.dynamic_enabled,false) or not coalesce(settings.dynamic_schedule_enabled,false) then factor:=10000;end if;
 factor:=least(factor,settings.dynamic_max_bps);
 return jsonb_build_object('eligible',factor>10000,'multiplier_bps',factor,'zone_id',lat_cell||':'||lng_cell,'window_minutes',15,
 'unique_passengers',requests,'pending_passengers',pending,'available_drivers',free_count+reserve_count,'free_drivers',free_count,'reservable_drivers',reserve_count,
 'historical_p80',coalesce(history,0),'recent_baseline',coalesce(recent,0),'baseline',expected,'waiting_over_5',aged5,'waiting_over_8',aged8,'waiting_over_12',aged12,
 'policy_version','scalable-capacity-v3');
end $$;
revoke all on function private.scalable_demand_metrics_v3(float8,float8,timestamptz) from public,anon,authenticated;
create or replace function private.extraordinary_demand_metrics_v2(p_lat float8,p_lng float8,at_time timestamptz default now()) returns jsonb
language sql stable security definer set search_path='' as $$select private.scalable_demand_metrics_v3(p_lat,p_lng,at_time)$$;

create table private.demand_observations_v3(zone_id text primary key,bucket timestamptz not null,proposed_bps integer not null,consecutive integer not null,metrics jsonb not null);
alter table private.demand_observations_v3 enable row level security;
revoke all on private.demand_observations_v3 from public,anon,authenticated;
create function private.confirm_demand_factor_v3(target_zone text,proposed integer,metrics_value jsonb,at_time timestamptz default now()) returns integer
language plpgsql security definer set search_path='' as $$
declare previous private.demand_observations_v3; prior private.demand_periods; checks integer;
 slot timestamptz:=date_trunc('hour',at_time)+floor(extract(minute from at_time)/5)*interval '5 minutes';
begin
 select * into previous from private.demand_observations_v3 where zone_id=target_zone for update;
 if proposed<=10000 then checks:=0;
 elsif previous.zone_id is null then checks:=1;
 elsif previous.bucket=slot and previous.proposed_bps>=proposed then checks:=previous.consecutive;
 elsif previous.bucket=slot-interval '5 minutes' and previous.proposed_bps>=proposed then checks:=previous.consecutive+1;
 else checks:=1;end if;
 insert into private.demand_observations_v3(zone_id,bucket,proposed_bps,consecutive,metrics) values(target_zone,slot,proposed,checks,metrics_value)
 on conflict(zone_id) do update set bucket=excluded.bucket,proposed_bps=excluded.proposed_bps,consecutive=excluded.consecutive,metrics=excluded.metrics;
 if proposed<=10000 then return 10000;end if;
 if checks>=2 then return proposed;end if;
 select * into prior from private.demand_periods where zone_id=target_zone and active and updated_at>at_time-interval '6 minutes';
 return case when prior.zone_id is not null then least(prior.multiplier_bps,proposed) else 10000 end;
end $$;
revoke all on function private.confirm_demand_factor_v3(text,integer,jsonb,timestamptz) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION private.availability_v9(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); going_online boolean:=coalesce((payload->>'online')::boolean,false); d public.drivers; p public.profiles; shift_value public.service_shifts; settings private.transport_compliance_settings; item record; permit jsonb;
begin
  if uid is null then raise exception 'Acceso de conductor requerido.' using errcode='42501'; end if;
  perform private.reconcile_weekly_commission_settlements(now());
  select * into p from public.profiles where id=uid; select * into d from public.drivers where id=uid for update;
  if not found or p.role<>'driver' then raise exception 'Acceso de conductor requerido.' using errcode='42501'; end if;
  select * into settings from private.transport_compliance_settings where id;
  if going_online and settings.enforcement_mode='enforce' and (not private.company_transport_ready_v1() or not private.driver_dossier_complete(uid)) then raise exception 'Cumplimiento de transporte pendiente. Revisa el expediente y la póliza de la empresa con Operaciones.'; end if;
  permit:=private.driver_permission_status_v1(uid);
  if going_online and not coalesce((permit->>'allowed')::boolean,false) then
    if permit->>'code'='settlement_overdue' then update public.drivers set account_active=false,online=false,updated_at=now() where id=uid; end if;
    raise exception '%',permit->>'message';
  end if;
  if going_online then
    if d.service_shift_code is null then raise exception 'Operaciones debe asignarte un turno antes de conectarte.'; end if;
    select * into shift_value from public.service_shifts where code=d.service_shift_code and active;
    if not found or not (private.shift_active_v1(d.service_shift_code,now()) or private.driver_override_active_v3(uid)) then raise exception 'Tu turno asignado no está activo en este momento.'; end if;
  end if;
  if exists(select 1 from public.trips where driver_id=uid and status not in ('completed','cancelled')) then raise exception 'Termina tu viaje antes de cambiar tu disponibilidad.'; end if;
  update public.drivers set online=going_online,shift_connected_at=case when going_online then now() else null end,updated_at=now() where id=uid;
  if not going_online then
    for item in update public.trip_offers set status='rejected',responded_at=now(),response_reason='Conductor desconectado' where driver_id=uid and status='offered' returning trip_id loop
      perform private.auto_assign_trip(item.trip_id,(select preferred_driver_id from public.trips where id=item.trip_id));
    end loop;
    delete from public.driver_presence where driver_id=uid;
  end if;
  return jsonb_build_object('ok',true,'account_active',d.account_active,'commission_bps',coalesce(d.cash_commission_bps,1500),'shift_code',d.service_shift_code,'shift_name',shift_value.name,'permission',permit);
end $function$;

CREATE OR REPLACE FUNCTION private.refresh_demand_periods_v1()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cell record; metric jsonb; factor integer; old_signature text; new_signature text;
 chosen private.demand_periods; message_id uuid; count_changes integer:=0; factor_label text;
begin
 perform pg_advisory_xact_lock(hashtext('yavoi-demand-v2'));
 select string_agg(zone_id||':'||multiplier_bps,',' order by zone_id) into old_signature from private.demand_periods where active;
 for cell in select distinct floor(origin_lat*100)::integer lat_cell,floor(origin_lng*100)::integer lng_cell
 from public.trips where created_at>now()-interval '15 minutes'
 union select lat_cell,lng_cell from private.demand_periods where active loop
  metric:=private.extraordinary_demand_metrics_v2((cell.lat_cell+0.5)/100.0,(cell.lng_cell+0.5)/100.0);
  factor:=private.confirm_demand_factor_v3(metric->>'zone_id',coalesce((metric->>'multiplier_bps')::integer,10000),metric);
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
end $function$;

CREATE OR REPLACE FUNCTION private.driver_readiness_v2(target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d public.drivers; p public.profiles; f public.driver_fiscal_profiles; mode boolean; prerequisites jsonb; evidence jsonb;
begin
 if auth.uid() is null or (auth.uid() is distinct from target and not (private.is_admin() and coalesce(auth.jwt()->>'aal','')='aal2')) then raise exception 'No autorizado' using errcode='42501'; end if;
 select * into d from public.drivers where id=target;select * into p from public.profiles where id=target;
 if d.id is null then return '{}'::jsonb;end if;
 select * into f from public.driver_fiscal_profiles where driver_id=target; select livemode into mode from private.stripe_settings where id=true;
 prerequisites:=private.driver_permit_prerequisites_v1(target);
 select jsonb_agg(jsonb_build_object('label',label,'ready',coalesce(ok,false)) order by position) into evidence from (values
 (1,'Fotografía guardada',exists(select 1 from storage.objects where bucket_id='yavoi-avatars' and name=p.avatar_path and (storage.foldername(name))[1]=target::text)),
 (2,'INE guardada',exists(select 1 from storage.objects where bucket_id='yavoi-documents' and name=d.government_id_path and (storage.foldername(name))[1]=target::text)),
 (3,'Licencia guardada',exists(select 1 from storage.objects where bucket_id='yavoi-documents' and name=d.license_path and (storage.foldername(name))[1]=target::text)),
 (4,'Circulación guardada',exists(select 1 from storage.objects where bucket_id='yavoi-documents' and name=d.vehicle_registration_path and (storage.foldername(name))[1]=target::text)),
 (5,'Seguro guardado',exists(select 1 from storage.objects where bucket_id='yavoi-documents' and name=d.insurance_path and (storage.foldername(name))[1]=target::text)),
 (6,'Privacidad vigente aceptada',p.privacy_policy_accepted_at is not null and p.privacy_policy_version='2026-09-11'),
 (7,'Términos vigentes aceptados',p.terms_accepted_at is not null and p.terms_version='2026-09-11')
 ) checks(position,label,ok);

 return jsonb_build_object('capacity',private.driver_capacity_v3(target),'driver_id',target,'documents_approved',d.approved,'dossier_complete',private.driver_dossier_complete(target),
 'evidence_checks',evidence,'legal_missing',to_jsonb(private.driver_legal_missing_v1(target))||coalesce((select jsonb_agg(x->>'label') from jsonb_array_elements(evidence) x where not (x->>'ready')::boolean),'[]'::jsonb),'permission',private.driver_permission_status_v1(target),'prerequisites',prerequisites,
 'can_authorize',coalesce((prerequisites->>'allowed')::boolean,false) and not exists(select 1 from public.driver_commission_settlements s where s.driver_id=target and s.status in ('overdue','submitted')),
 'fiscal_verified',f.verified_by is not null and f.verified_at is not null,'fiscal_entity',f.entity,'rfc',coalesce(f.rfc,''),'rfc_provided',coalesce(f.rfc_provided,false),
 'liquidation_terms',private.driver_liquidation_policy_status_v1(target),'stripe_ready',coalesce(private.stripe_driver_ready(target,mode),false),
 'account_active',d.account_active,'online',d.online,'shift',d.service_shift_code,
 'cash_and_electronic_separate',true);
end $function$;

CREATE OR REPLACE FUNCTION public.yavoi(command text, payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare result jsonb; item jsonb; rows jsonb; guide_id uuid; role_value text;
begin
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
  select coalesce(jsonb_agg(x||jsonb_build_object('queued_after_trip_id',t.queued_after_trip_id,'queue_accepted_at',t.queue_accepted_at)
   order by case when t.status in ('completed','cancelled') then 2 when t.queued_after_trip_id is null then 0 else 1 end,coalesce(t.queue_accepted_at,t.created_at),t.id),'[]') into rows
   from jsonb_array_elements(coalesce(result->'trips','[]')) x join public.trips t on t.id=(x->>'id')::uuid;
  result:=result||jsonb_build_object('trips',rows);
 end if;
 return result;
end $function$;

CREATE OR REPLACE FUNCTION private.dynamic_quote_policy_v1(p_lat double precision, p_lng double precision)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select jsonb_build_object('eligible',coalesce(p.active,false) and coalesce(s.dynamic_enabled,false)
 and coalesce(s.dynamic_schedule_enabled,false) and coalesce(p.updated_at>now()-interval '6 minutes',false),
 'multiplier_bps',case when p.active and s.dynamic_enabled and s.dynamic_schedule_enabled
 and p.updated_at>now()-interval '6 minutes' then least(p.multiplier_bps,s.dynamic_max_bps) else 10000 end,
 'zone_id',floor(p_lat*100)::integer||':'||floor(p_lng*100)::integer,
 'evaluated_at',p.updated_at,'policy_version','scalable-capacity-v3')
 from public.finance_settings s left join private.demand_periods p
 on p.zone_id=floor(p_lat*100)::integer||':'||floor(p_lng*100)::integer where s.id=true
$function$;

select private.refresh_demand_periods_v1();
