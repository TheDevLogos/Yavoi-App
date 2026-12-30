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
 else
  select r.message_id into message_id from private.demand_entry_receipts r where r.profile_id=uid and r.period_started_at=period_start;
  -- Keep the same inbox notice available on re-entry without sending another push.
  update public.communication_messages set ends_at=now()+interval '15 minutes',demand_zone_id=chosen.zone_id,
   demand_period_started_at=chosen.started_at where id=message_id;
 end if;
 return jsonb_build_object('active',true,'message_id',message_id,'temporary_shift_extension',true);
end $$;
revoke all on function private.passenger_demand_entry_v2() from public,anon;
grant execute on function private.passenger_demand_entry_v2() to authenticated;

create or replace function public.yavoi_demand_message_valid(target_message_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Servicio requerido' using errcode='42501'; end if;
 if exists(select 1 from public.communication_messages where id=target_message_id and is_system and title='Demanda normalizada' and ends_at>now()) then
  return not private.demand_active_v2();
 end if;
 return exists(select 1 from public.communication_messages m join private.demand_periods p
 on p.zone_id=m.demand_zone_id and p.started_at=m.demand_period_started_at
 where m.id=target_message_id and m.ends_at>now() and p.active and p.updated_at>now()-interval '6 minutes'
 and private.demand_active_v2());
end $$;
