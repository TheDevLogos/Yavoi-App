-- Owner-authorized reset of trial reward data. Financial ledgers and trip history are not reset.
set lock_timeout = '5s';
lock table public.reward_entries, public.reward_redemptions, public.reward_catalog in share row exclusive mode;

do $reset$
declare batch uuid; counts jsonb;
begin
  if exists(select 1 from private.test_reset_batches where reason='Rewards launch reset and +30% requirements 2026-12-31') then
    raise exception 'This rewards reset was already applied; refusing a second increase or reset.';
  end if;
  -- At review there were no completed trips and no reward-linked trips. Stop if this changed.
  if exists(select 1 from public.trips where status='completed' or reward_redemption_id is not null) then
    raise exception 'Trip activity changed since review; inspect before resetting rewards.';
  end if;
  select jsonb_build_object('reward_entries',(select count(*) from public.reward_entries),
    'reward_redemptions',(select count(*) from public.reward_redemptions),
    'profiles',(select count(*) from public.profiles)) into counts;
  insert into private.test_reset_batches(reason,counts)
  values('Rewards launch reset and +30% requirements 2026-12-31',counts) returning id into batch;
  insert into private.test_reset_archive(batch_id,relation,records)
  select batch,'public.reward_entries',coalesce(jsonb_agg(to_jsonb(e)),'[]') from public.reward_entries e
  union all select batch,'public.reward_redemptions',coalesce(jsonb_agg(to_jsonb(r)),'[]') from public.reward_redemptions r
  union all select batch,'public.reward_catalog',coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.reward_catalog c;
  delete from public.reward_entries;
  delete from public.reward_redemptions;
end $reset$;

-- Increase requirements, not the reward value; preserve referral earnings and the three-invite promotion.
update public.reward_catalog set
 points_cost=ceil(points_cost*1.30)::integer,
 min_trips=ceil(min_trips*1.30)::integer,
 min_income_cents=ceil(min_income_cents*1.30)::integer,
 milestone_every=case when id='passenger_free_local_15' then ceil(milestone_every*1.30)::integer else milestone_every end,
 updated_at=now()
where id<>'passenger_referral_free_local';
update public.reward_catalog set description='Un viaje local en categoría Básico, sin incluir propina, por cada 20 viajes completados.'
where id='passenger_free_local_15';

CREATE OR REPLACE FUNCTION private.reward_metrics(target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare role_value text;available_value integer;lifetime_value integer;trip_value integer;rating_value numeric;income_value integer;incident_value integer;level_value text;next_level_value text;next_points_value integer;level_start integer;free_every integer;
begin
  select role into role_value from public.profiles where id=target;
  if role_value not in ('passenger','driver') then return '{}'::jsonb;end if;
  select coalesce(sum(points),0),coalesce(sum(points) filter(where points>0),0) into available_value,lifetime_value from public.reward_entries where user_id=target;
  select count(*) into trip_value from public.trips where status='completed' and (case when role_value='driver' then driver_id=target else passenger_id=target end);
  select round(avg(stars),2) into rating_value from public.ratings where recipient_id=target;
  select coalesce(sum(fare_cents),0) into income_value from public.trips where status='completed' and driver_id=target;
  if role_value='driver' then
    select count(*) into incident_value from public.complaints c join public.trips t on t.id=c.trip_id where t.driver_id=target and c.owner_id<>target and c.created_at>now()-interval '90 days';
    if lifetime_value>=2704 then level_value:='Referente';next_level_value:=null;next_points_value:=null;
    elsif lifetime_value>=1352 then level_value:='Élite';next_level_value:='Referente';next_points_value:=2704;
    elsif lifetime_value>=507 then level_value:='Destacado';next_level_value:='Élite';next_points_value:=1352;
    else level_value:='Activo';next_level_value:='Destacado';next_points_value:=507;end if;
  else
    incident_value:=0;
    if lifetime_value>=1170 then level_value:='Embajador';next_level_value:=null;next_points_value:=null;
    elsif lifetime_value>=520 then level_value:='Frecuente';next_level_value:='Embajador';next_points_value:=1170;
    elsif lifetime_value>=195 then level_value:='Viajero';next_level_value:='Frecuente';next_points_value:=520;
    else level_value:='Explorador';next_level_value:='Viajero';next_points_value:=195;end if;
  end if;
  level_start:=case level_value when 'Destacado' then 507 when 'Élite' then 1352 when 'Referente' then 2704 when 'Viajero' then 195 when 'Frecuente' then 520 when 'Embajador' then 1170 else 0 end;
  select coalesce(milestone_every,20) into free_every from public.reward_catalog where id='passenger_free_local_15';
  free_every:=greatest(coalesce(free_every,20),1);
  return jsonb_build_object('level_start_points',level_start,'free_ride_every',free_every,'role',role_value,'available_points',greatest(available_value,0),'lifetime_points',lifetime_value,'trip_count',trip_value,'rating',rating_value,'income_cents',income_value,'recent_incidents',incident_value,'level',level_value,'next_level',next_level_value,'next_level_points',next_points_value,'trips_to_free_ride',case when role_value='passenger' then free_every-(trip_value%free_every) else null end);
end $function$;

CREATE OR REPLACE FUNCTION private.transition_v4(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;t public.trips;completed_count integer;driver_points integer;milestone integer;free_every integer;
begin
  result:=private.transition_v3(payload);
  if result ? 'error' then return result;end if;
  select * into t from public.trips where id=(payload->>'trip_id')::uuid;
  if t.status='completed' and payload->>'status'='completed' then
    update public.reward_entries set points=10,entry_type='trip_complete',description='Viaje completado · Puntos Viajeros' where user_id=t.passenger_id and trip_id=t.id and entry_type='trip_complete';
    driver_points:=12+least(8,floor(t.fare_cents/5000.0)::integer);
    update public.reward_entries set points=driver_points,entry_type='trip_complete',description='Viaje e ingreso generado · Rating Yavoi!' where user_id=t.driver_id and trip_id=t.id and entry_type='trip_complete';
    select count(*) into completed_count from public.trips where passenger_id=t.passenger_id and status='completed';
    select milestone_every into free_every from public.reward_catalog where id='passenger_free_local_15' and active and automatic;
    if free_every>0 and completed_count>0 and completed_count%free_every=0 then
      milestone:=completed_count/free_every;
      insert into public.reward_redemptions(user_id,reward_id,code,status,points_spent,source_key,expires_at)
      values(t.passenger_id,'passenger_free_local_15','YV-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),'available',0,'free_local:'||t.passenger_id::text||':'||milestone,now()+interval '365 days') on conflict(source_key) do nothing;
    end if;
  elsif t.status='cancelled' and t.reward_redemption_id is not null then
    update public.reward_redemptions set status='available',trip_id=null,applied_at=null,updated_at=now() where id=t.reward_redemption_id and status='applied';
  end if;
  return to_jsonb(t)||jsonb_build_object('refund_payment_id',result->'refund_payment_id');
end $function$;

