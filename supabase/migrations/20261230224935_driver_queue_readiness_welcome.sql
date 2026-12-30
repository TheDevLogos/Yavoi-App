CREATE OR REPLACE FUNCTION private.driver_permit_prerequisites_v1(target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d public.drivers; p public.profiles; policy private.driver_liquidation_policy_settings; terms jsonb;
  missing text[];
begin
  select * into p from public.profiles where id=target;
  select * into d from public.drivers where id=target;
  if target is null or p.id is null or p.role is distinct from 'driver' or d.id is null then
    return jsonb_build_object('allowed',false,'code','not_driver','label','Perfil de conductor no disponible','message','El perfil de conductor no está disponible.');
  end if;
  if p.suspended then return jsonb_build_object('allowed',false,'code','profile_suspended','label','Cuenta suspendida','message','Operaciones debe revisar la suspensión.'); end if;
  if not private.driver_dossier_complete(target) then
    return jsonb_build_object('allowed',false,'code','documents_or_policies','label','Documentos o políticas pendientes','message','Se requieren fotografía, INE, licencia, tarjeta de circulación, póliza vigente y aceptación de Privacidad y Términos.');
  end if;
  if not d.approved then return jsonb_build_object('allowed',false,'code','operations_review','label','Expediente sin autorización','message','Operaciones debe revisar y autorizar el expediente.'); end if;
  missing:=private.driver_legal_missing_v1(target);
  if cardinality(missing)>0 then
    return jsonb_build_object('allowed',false,'code','official_data_or_expiry','label','Vigencias o datos oficiales pendientes','message','Operaciones debe revisar: '||array_to_string(missing,', ')||'.');
  end if;
  if coalesce(d.license_expires<current_date,true) then return jsonb_build_object('allowed',false,'code','license_expired','label','Licencia vencida','message','Actualiza tu licencia vigente con Operaciones.'); end if;
  if coalesce(d.insurance_expires<current_date,true) then return jsonb_build_object('allowed',false,'code','insurance_expired','label','Seguro vencido','message','Actualiza tu póliza vigente con Operaciones.'); end if;
  if coalesce(d.vehicle_registration_expires<current_date,true) then return jsonb_build_object('allowed',false,'code','registration_expired','label','Tarjeta de circulación vencida','message','Actualiza la vigencia de tu tarjeta de circulación con Operaciones.'); end if;
  if coalesce(d.transport_card_expires<current_date,true) then return jsonb_build_object('allowed',false,'code','transport_card_expired','label','Tarjetón de transporte vencido','message','Operaciones debe actualizar el registro oficial de transporte.'); end if;
  if coalesce(d.affiliation_expires<current_date,true) then return jsonb_build_object('allowed',false,'code','affiliation_expired','label','Afiliación vencida','message','Operaciones debe renovar tu permiso de afiliación.'); end if;
  if d.billing_mode not in ('commission','weekly_fee') then return jsonb_build_object('allowed',false,'code','billing_mode_pending','label','Modalidad semanal pendiente','message','Operaciones debe confirmar la modalidad semanal.'); end if;
  if d.requested_billing_mode is not null and d.billing_mode is distinct from d.requested_billing_mode then
    return jsonb_build_object('allowed',false,'code','billing_mode_mismatch','label','Modalidad semanal pendiente','message','Operaciones debe confirmar la modalidad elegida por el conductor.');
  end if;
  if d.billing_mode='weekly_fee' and exists (select 1 from public.weekly_fees f where f.driver_id=target and f.status='overdue') then
    return jsonb_build_object('allowed',false,'code','weekly_fee_overdue','label','Aportación semanal pendiente','message','Operaciones debe conciliar la aportación semanal vencida.');
  end if;
  return jsonb_build_object('allowed',true,'code','ready','label','Requisitos para conducir vigentes','message','Expediente y vigencias completos. La validación fiscal y Stripe se revisan por separado para pagos electrónicos.');
end $function$;

CREATE OR REPLACE FUNCTION private.driver_legal_missing_v1(target uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(label order by sort_order) filter(where not coalesce(ok,false)),array[]::text[])
  from public.drivers d join public.profiles p on p.id=d.id
  cross join lateral (values
    (1,'Fotografía del conductor',p.avatar_path is not null),
    (2,'Identificación oficial INE',d.government_id_path is not null),
    (3,'Licencia vigente',d.license_path is not null and d.license_expires>=current_date),
    (4,'Tarjeta de circulación vigente',d.vehicle_registration_path is not null and d.vehicle_registration_expires>=current_date),
    (5,'Póliza particular vigente',d.insurance_path is not null and d.insurance_expires>=current_date),
    (6,'Datos oficiales de la unidad',length(trim(d.vehicle_make))>=2 and length(trim(d.vehicle_model))>=1 and d.vehicle_year between 1990 and extract(year from current_date)::integer+1 and length(trim(d.vehicle_color))>=3 and length(trim(d.plate))>=5),
    (7,'Tarjetón de transporte',length(trim(d.transport_card_number))>=3 and d.transport_card_expires>=current_date),
    (8,'Afiliación Yavoi!',d.affiliation_number is not null and d.affiliation_expires>=current_date)
  ) as requirement(sort_order,label,ok)
  where d.id=target
$function$;

alter table public.trips add column if not exists queued_after_trip_id uuid references public.trips(id),
 add column if not exists queue_accepted_at timestamptz;
create index if not exists trips_driver_queue_v2 on public.trips(driver_id,queue_accepted_at) where status in ('accepted','arrived','in_progress');

-- One current service plus up to three future reservations, independent of phase
-- and distance to the current destination. Existing geographic search remains.
create or replace function private.driver_candidate_eligible_v5(target uuid,women_required boolean,accessible_required boolean,current_offer uuid default null) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.drivers d join public.profiles p on p.id=d.id join public.driver_presence dp on dp.driver_id=d.id
 where d.id=target and not p.suspended and d.online and d.approved and d.account_active
 and coalesce((private.driver_permission_status_v1(d.id)->>'allowed')::boolean,false)
 and private.driver_shift_active_v1(d.id) and dp.heartbeat_at>now()-interval '1 minute'
 and (not women_required or d.female_verified) and (not accessible_required or d.accessible_verified)
 and (select count(*) from public.trips t where t.driver_id=d.id and t.status in ('accepted','arrived','in_progress'))<4
 and not exists(select 1 from public.trip_offers o where o.driver_id=d.id and o.status='offered' and o.expires_at>now() and o.id is distinct from current_offer))
$$;
create or replace function private.driver_candidate_eligible_v4(target uuid,women_required boolean,accessible_required boolean,current_offer uuid default null) returns boolean
language sql stable security definer set search_path='' as $$select private.driver_candidate_eligible_v5(target,women_required,accessible_required,current_offer)$$;

create or replace function private.accept_offer_v5(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); o public.trip_offers; t public.trips; d public.drivers; tail uuid; bps integer;
begin
 if uid is null then raise exception 'Acceso requerido' using errcode='42501'; end if;
 select * into d from public.drivers where id=uid for update;
 select * into o from public.trip_offers where id=(payload->>'offer_id')::uuid and driver_id=uid for update;
 if not found or o.status<>'offered' or o.expires_at<=now() then raise exception 'La solicitud ya no está disponible.'; end if;
 select * into t from public.trips where id=o.trip_id for update;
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
end $$;

create or replace function private.guard_trip_queue_v2() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status in ('arrived','in_progress') and new.queued_after_trip_id is not null and exists(select 1 from public.trips where id=new.queued_after_trip_id and status not in ('completed','cancelled')) then
 raise exception 'Este viaje está en cola. Termina el servicio anterior antes de activar la recolección.'; end if;
 return new;
end $$;
create or replace function private.advance_trip_queue_v2() returns trigger language plpgsql security definer set search_path='' as $$
declare child uuid;
begin
 if new.status in ('completed','cancelled') and old.status not in ('completed','cancelled') then
  -- Serialize promotion with acceptance for the same driver.
  perform 1 from public.drivers where id=new.driver_id for update;
  for child in update public.trips set queued_after_trip_id=new.queued_after_trip_id,updated_at=now() where queued_after_trip_id=new.id and driver_id=new.driver_id and status='accepted' returning id loop
   insert into public.trip_events(trip_id,actor_id,event,detail) values(child,new.driver_id,'queue_advanced',jsonb_build_object('after_trip_id',new.id,'active',new.queued_after_trip_id is null));
  end loop;
 end if;
 return new;
end $$;
revoke all on function private.guard_trip_queue_v2(),private.advance_trip_queue_v2() from public,anon,authenticated;
create trigger aa_guard_trip_queue_v2 before update on public.trips for each row execute function private.guard_trip_queue_v2();
create trigger advance_trip_queue_v2 after update on public.trips for each row execute function private.advance_trip_queue_v2();

create or replace function private.driver_readiness_v2(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d public.drivers; p public.profiles; f public.driver_fiscal_profiles; mode boolean; prerequisites jsonb;
begin
 if auth.uid() is null or (auth.uid() is distinct from target and not (private.is_admin() and coalesce(auth.jwt()->>'aal','')='aal2')) then raise exception 'No autorizado' using errcode='42501'; end if;
 select * into d from public.drivers where id=target;select * into p from public.profiles where id=target;
 if d.id is null then return '{}'::jsonb;end if;
 select * into f from public.driver_fiscal_profiles where driver_id=target; select livemode into mode from private.stripe_settings where id=true;
 prerequisites:=private.driver_permit_prerequisites_v1(target);
 return jsonb_build_object('driver_id',target,'documents_approved',d.approved,'dossier_complete',private.driver_dossier_complete(target),
 'legal_missing',to_jsonb(private.driver_legal_missing_v1(target)),'permission',private.driver_permission_status_v1(target),'prerequisites',prerequisites,
 'can_authorize',coalesce((prerequisites->>'allowed')::boolean,false) and not exists(select 1 from public.driver_commission_settlements s where s.driver_id=target and s.status in ('overdue','submitted')),
 'fiscal_verified',f.verified_by is not null and f.verified_at is not null,'fiscal_entity',f.entity,'rfc',coalesce(f.rfc,''),'rfc_provided',coalesce(f.rfc_provided,false),
 'liquidation_terms',private.driver_liquidation_policy_status_v1(target),'stripe_ready',coalesce(private.stripe_driver_ready(target,mode),false),
 'account_active',d.account_active,'online',d.online,'shift',d.service_shift_code,
 'cash_and_electronic_separate',true);
end $$;
revoke all on function private.driver_readiness_v2(uuid) from public,anon;
grant execute on function private.driver_readiness_v2(uuid) to authenticated;

create table private.registration_guide_receipts(profile_id uuid references public.profiles(id) on delete cascade,audience text,version text,message_id uuid references public.communication_messages(id) on delete cascade,primary key(profile_id,audience,version));
alter table private.registration_guide_receipts enable row level security;
revoke all on private.registration_guide_receipts from public,anon,authenticated;

create or replace function private.ensure_registration_guide_v2() returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); p public.profiles; message_id uuid; content text; title_value text;
begin
 select * into p from public.profiles where id=uid and not suspended;
 if uid is null or p.role not in ('driver','passenger') or not coalesce(p.onboarding_complete,false) then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended('registration-guide:'||uid::text,0));
 select r.message_id into message_id from private.registration_guide_receipts r where r.profile_id=uid and r.audience=p.role and r.version='2026-12-v2';
 if message_id is not null then return message_id;end if;
 if p.role='driver' then
 title_value:='Bienvenido a Drive: todos los pasos para comenzar 🚗';
 content:=E'Completa estos pasos desde Mi perfil y conserva esta guía:\n1. Verifica tu correo y registra nombre completo, teléfono y datos personales correctos.\n2. Sube una fotografía tuya, clara y de frente.\n3. Registra marca, modelo, año, color, placas y demás datos de tu vehículo.\n4. Sube INE, licencia de conducir, tarjeta de circulación y póliza de seguro legibles; registra sus vigencias.\n5. Acepta Privacidad, Términos, políticas y compromisos que muestre Drive.\n6. Envía el expediente. Operaciones revisará documentos, datos oficiales, tarjetón y afiliación, vigencias y autorización para conducir. Atiende las observaciones del Inbox.\n7. Confirma tu modalidad comercial y turno con Operaciones. Revisa el permiso para conducir: documentos autorizados y permiso activo son estados diferentes.\n8. Completa tu tipo fiscal y RFC si corresponde. Operaciones validará esos datos; después revisa y acepta el esquema de liquidación aplicable. No se cambia tu información fiscal sin revisión.\n9. En Mi cuenta para recibir pagos, inicia la vinculación con Stripe. Completa los datos personales/fiscales y de identidad que solicite; registra una cuenta bancaria o CLABE válida y un titular que corresponda. Stripe puede pedir comprobantes adicionales.\n10. Termina los pendientes de Stripe hasta que la app confirme pagos habilitados. Conectar una cuenta no equivale a estar autorizado por Stripe. Los pagos electrónicos requieren esa habilitación; el permiso para efectivo se revisa por separado.\n11. Permite ubicación y notificaciones. Antes de salir revisa documentos, turno y permiso; conéctate cuando estés listo.\n12. Consulta Mis ingresos, Inbox y la cola de viajes. Revisa las ofertas cuando puedas hacerlo de forma segura. Nunca compartas contraseñas ni códigos.';
 else
 title_value:='Bienvenido a Yavoi!: prepara tu cuenta y tus pagos 💛';
 content:=E'Conserva esta guía para completar tu registro:\n1. Crea tu cuenta con correo o Google y verifica el correo cuando se te solicite.\n2. En Mi perfil registra nombre completo y teléfono correctos.\n3. Sube una fotografía clara y guarda tus datos.\n4. Lee y acepta Privacidad, Términos y la política de viajes y cancelaciones que muestra la app.\n5. Configura ubicación para elegir tu punto de salida y notificaciones para recibir actualizaciones; revisa también tus preferencias de avisos.\n6. Para pagar con tarjeta, entra a los métodos de pago de Mi perfil. Yavoi! prepara tu perfil de pagos con Stripe; como pasajero no necesitas abrir una cuenta comercial ni Stripe Connect.\n7. Agrega tu tarjeta en el formulario seguro y completa la verificación que pida tu banco, incluido 3D Secure cuando corresponda. Nunca compartas códigos de autorización.\n8. Confirma que la tarjeta aparezca guardada y selecciona la predeterminada. Mantén vigentes sus datos; la tarjeta puede quedar fijada durante un viaje electrónico activo.\n9. Antes de pedir, revisa origen, destino, tarifa y método de pago. En alta demanda algunas cotizaciones pueden ajustarse; el precio se muestra antes de confirmar.\n10. Si eliges pago electrónico, el sistema intenta cobrar el total final al terminar el viaje. Si el banco solicita otra confirmación o rechaza el pago, sigue las instrucciones de la app y revisa su estado.\n11. Consulta el detalle y el historial de pagos. Reporta cualquier cargo o problema desde los canales de ayuda de Yavoi!.';
 end if;
 if char_length(content)>2000 then raise exception 'Guía demasiado extensa';end if;
 insert into public.communication_messages(recipient_id,audience,category,title,body,send_push,ends_at,is_system)
 values(uid,p.role,'news',title_value,content,false,now()+interval '1 year',false) returning id into message_id;
 insert into private.registration_guide_receipts values(uid,p.role,'2026-12-v2',message_id);
 return message_id;
end $$;
revoke all on function private.ensure_registration_guide_v2() from public,anon;
grant execute on function private.ensure_registration_guide_v2() to authenticated;

create or replace function public.yavoi(command text,payload jsonb default '{}'::jsonb) returns jsonb language plpgsql set search_path='' as $$
declare result jsonb; item jsonb; rows jsonb; guide_id uuid; role_value text;
begin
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
  end if;
  -- Existing apps select their current trip from this list. Keep the active root
  -- before FIFO reservations and attach explicit queue metadata.
  select coalesce(jsonb_agg(x||jsonb_build_object('queued_after_trip_id',t.queued_after_trip_id,'queue_accepted_at',t.queue_accepted_at)
   order by case when t.status in ('completed','cancelled') then 2 when t.queued_after_trip_id is null then 0 else 1 end,coalesce(t.queue_accepted_at,t.created_at),t.id),'[]') into rows
   from jsonb_array_elements(coalesce(result->'trips','[]')) x join public.trips t on t.id=(x->>'id')::uuid;
  result:=result||jsonb_build_object('trips',rows);
 end if;
 return result;
end $$;
