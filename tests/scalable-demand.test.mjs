import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const sql=fs.readFileSync(new URL('../supabase/migrations/20261230224935_driver_queue_readiness_welcome.sql',import.meta.url),'utf8');
const driver='00000000-0000-0000-0000-000000000001',passenger='00000000-0000-0000-0000-000000000002';
test('scalable capacity and one reservation production migration',async t=>{
 const db=new PGlite();
 try {
 await db.exec(`create schema private;create schema auth;
 create role anon;create role authenticated;
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select nullif(auth.jwt()->>'sub','')::uuid$$;
 create table public.profiles(id uuid primary key,role text,full_name text,avatar_path text,suspended boolean default false,onboarding_complete boolean default true);
 create table public.drivers(id uuid primary key,online boolean,approved boolean,account_active boolean,billing_mode text,requested_billing_mode text,service_shift_code text,female_verified boolean default false,accessible_verified boolean default false,license_expires date,insurance_expires date,vehicle_registration_expires date,transport_card_expires date,affiliation_expires date,government_id_path text,license_path text,vehicle_registration_path text,insurance_path text,vehicle_make text,vehicle_model text,vehicle_year integer,vehicle_color text,plate text,transport_card_number text,affiliation_number text,doc_ready boolean default true);
 create table public.trips(id uuid primary key,passenger_id uuid,driver_id uuid,status text,created_at timestamptz default now(),updated_at timestamptz default now(),women_only boolean default false,accessible boolean default false,stripe_payment boolean default false,stripe_livemode boolean default false,payment_method text default 'cash',fare_cents integer default 10000,commission_bps_applied integer,commission_cents integer,billing_mode text);
 create table public.trip_offers(id uuid primary key default gen_random_uuid(),driver_id uuid,trip_id uuid,status text default 'offered',expires_at timestamptz default now()+interval '1 hour',responded_at timestamptz,response_reason text);
 create table public.trip_events(trip_id uuid,actor_id uuid,event text,detail jsonb);
 create table public.driver_presence(driver_id uuid,heartbeat_at timestamptz default now());
 create table private.driver_liquidation_policy_settings(id boolean);
 create table private.stripe_settings(id boolean,livemode boolean);insert into private.stripe_settings values(true,false);
 create table public.driver_fiscal_profiles(driver_id uuid,entity text,rfc text,rfc_provided boolean,verified_by uuid,verified_at timestamptz);
 create table public.weekly_fees(driver_id uuid,status text);
 create table public.driver_commission_settlements(driver_id uuid,status text);
 create table public.communication_messages(id uuid primary key default gen_random_uuid(),recipient_id uuid,audience text,category text,title text,body text check(char_length(body)<=2000),send_push boolean,ends_at timestamptz,is_system boolean);
 create function private.is_admin() returns boolean language sql stable as $$select auth.jwt()->>'role'='admin'$$;
 create function private.driver_dossier_complete(uuid) returns boolean language sql stable as $$select doc_ready from public.drivers where id=$1$$;
 create function private.driver_shift_active_v1(uuid) returns boolean language sql stable as $$select true$$;
 create function private.driver_commission_bps(uuid,text) returns integer language sql stable as $$select 1500$$;
 create function private.stripe_driver_ready(uuid,boolean) returns boolean language sql stable as $$select false$$;
 create function private.driver_permission_status_v1(uuid) returns jsonb language plpgsql stable as $$declare r jsonb;begin r:=private.driver_permit_prerequisites_v1($1);if not (r->>'allowed')::boolean then return r;end if;return jsonb_build_object('allowed',(select account_active from public.drivers where id=$1));end$$;
 create function private.driver_liquidation_policy_status_v1(uuid) returns jsonb language sql stable as $$select '{"fiscal_profile_verified":false,"accepted":false}'::jsonb$$;
 create function private.passenger_demand_entry_v2() returns jsonb language sql as $$select '{"active":false}'::jsonb$$;
 create function private.final_trip_fare_v1(jsonb) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function public.yavoi_before_android_auto_final_fare(text,jsonb) returns jsonb language sql as $$select case when $1='dashboard' then jsonb_build_object('drivers',coalesce((select jsonb_agg(to_jsonb(d)) from public.drivers d),'[]'),'trips',coalesce((select jsonb_agg(to_jsonb(t)) from public.trips t),'[]')) else '{}'::jsonb end$$;
 insert into public.profiles values('${driver}','driver','Conductor prueba','photo',false,true),('${passenger}','passenger','Pasajero prueba','photo',false,true);
 insert into public.drivers(id,online,approved,account_active,billing_mode,service_shift_code,license_expires,insurance_expires,vehicle_registration_expires,transport_card_expires,affiliation_expires,government_id_path,license_path,vehicle_registration_path,insurance_path,vehicle_make,vehicle_model,vehicle_year,vehicle_color,plate,transport_card_number,affiliation_number)
 values('${driver}',true,true,true,'commission','all_day',current_date+365,current_date+365,current_date+365,current_date+365,current_date+365,'id','license','registration','insurance','Marca','Modelo',2025,'Azul','ABC123','T123','AF123');
 insert into public.driver_presence values('${driver}',now());`);
 await db.exec(sql);
 await db.exec(`create schema storage;create table storage.objects(bucket_id text,name text);
 create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
 alter table public.profiles add column privacy_policy_accepted_at timestamptz,add column privacy_policy_version text,add column terms_accepted_at timestamptz,add column terms_version text;`);
 await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261230225541_readiness_evidence_details.sql',import.meta.url),'utf8'));

 await db.exec(`alter table public.drivers add column updated_at timestamptz;
 alter table public.driver_presence add column lat float8 default 28.185,add column lng float8 default -105.475;
 alter table public.trips add column origin_lat float8 default 28.185,add column origin_lng float8 default -105.475,add column scheduled_at timestamptz;
 create table public.service_shifts(code text primary key,active boolean);insert into public.service_shifts values('all_day',true);
 create function private.shift_active_v1(text,timestamptz default now()) returns boolean language sql stable as $$select coalesce((auth.jwt()->>'shift_active')::boolean,true)$$;
 create table public.finance_settings(id boolean primary key,dynamic_enabled boolean,dynamic_schedule_enabled boolean,dynamic_max_bps integer);insert into public.finance_settings values(true,true,true,15000);
 create table private.demand_periods(zone_id text primary key,lat_cell integer,lng_cell integer,active boolean,multiplier_bps integer,started_at timestamptz,normal_since timestamptz,ended_at timestamptz,updated_at timestamptz);
 create table public.communication_push_jobs(message_id uuid);
 alter table public.communication_messages add column created_at timestamptz default now(),add column demand_zone_id text,add column demand_period_started_at timestamptz;
 create table public.audit_log(actor_id uuid,action text,target_id uuid,detail jsonb);
 create table private.transport_compliance_settings(id boolean,enforcement_mode text);
 create function private.reconcile_weekly_commission_settlements(timestamptz) returns void language sql as $$select$$;
 create function private.company_transport_ready_v1() returns boolean language sql as $$select true$$;
 create function private.haversine_km(float8,float8,float8,float8) returns numeric language sql immutable as $$select abs($1-$3)::numeric+abs($2-$4)::numeric$$;
 `);
 await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261230235604_scalable_demand_single_reservation.sql',import.meta.url),'utf8'));
 const claims=async(sub=driver,role='authenticated',aal='aal1',shift_active=true)=>db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub,role,aal,shift_active})]);
 const capacity=async()=> (await db.query('select private.driver_capacity_v3($1) v',[driver])).rows[0].v;
 await claims();
 await t.test('only one future reservation at every phase, FIFO activates after completion',async()=>{
  const accept=async()=>{
   const trip=(await db.query(`insert into public.trips(id,passenger_id,status) values(gen_random_uuid(),$1,'requested') returning id`,[passenger])).rows[0].id;
   const offer=(await db.query(`insert into public.trip_offers(driver_id,trip_id) values($1,$2) returning id`,[driver,trip])).rows[0].id;
   return (await db.query('select private.accept_offer_v5($1::jsonb) v',[JSON.stringify({offer_id:offer})])).rows[0].v;
  };
  assert.equal((await capacity()).status,'free');
  for(const stage of ['accepted','arrived','in_progress']){
   await db.exec('delete from public.trip_offers;delete from public.trips');
   const a=await accept();await db.query('update public.trips set status=$1 where id=$2',[stage,a.id]);
   assert.equal((await capacity()).status,'available_for_reservation');
   const b=await accept();assert.equal(b.queued_after_trip_id,a.id);assert.equal((await capacity()).status,'occupied');
   await assert.rejects(accept(),/cola está completa/);
   await assert.rejects(db.query("update public.trips set status='in_progress' where id=$1",[b.id]),/está en cola/);
   await db.query("update public.trips set status='completed' where id=$1",[a.id]);
   assert.equal((await db.query('select queued_after_trip_id from public.trips where id=$1',[b.id])).rows[0].queued_after_trip_id,null);
  }
  await db.exec('delete from public.trip_offers;delete from public.trips');
 });
 await t.test('500 requests are normal with adequate baseline or no aged backlog',async()=>{
  const factor=async(...args)=>(await db.query('select private.scalable_demand_factor_v3($1,$2,$3,$4,$5,$6,$7) v',args)).rows[0].v;
  assert.equal(await factor(125,125,60,100,90,90,90),10000); // 500/hour
  assert.equal(await factor(500,500,60,450,450,450,450),10000);
  assert.equal(await factor(500,125,60,400,0,0,0),10000);
  assert.equal(await factor(500,125,500,400,300,300,300),10000);
  assert.equal(await factor(120,60,60,120,30,30,0),12500);
  assert.equal(await factor(120,60,60,60,30,30,0),10000);
  assert.equal(await factor(500,125,60,250,100,100,100),15000);
 });
 await t.test('capacity metrics count free and reservable but never double-booked drivers',async()=>{
  const a='00000000-0000-0000-0000-000000000011',b='00000000-0000-0000-0000-000000000012';
  await db.query("insert into public.profiles(id,role,avatar_path) values($1,'driver','photo'),($2,'driver','photo')",[a,b]);
  await db.query("insert into public.drivers select (jsonb_populate_record(null::public.drivers,to_jsonb(d)||jsonb_build_object('id',x.id))).* from public.drivers d cross join (values($1::uuid),($2::uuid))x(id) where d.id=$3",[a,b,driver]);
  await db.query('insert into public.driver_presence(driver_id) values($1),($2)',[a,b]);
  await db.query("insert into public.trips(id,driver_id,status) values(gen_random_uuid(),$1,'in_progress'),(gen_random_uuid(),$2,'in_progress'),(gen_random_uuid(),$2,'accepted')",[a,b]);
  const m=(await db.query('select private.scalable_demand_metrics_v3(28.185,-105.475) v')).rows[0].v;
  assert.equal(m.free_drivers,1);assert.equal(m.reservable_drivers,1);assert.equal(m.available_drivers,2);
  await db.query('delete from public.trips');await db.query('delete from public.driver_presence where driver_id<>$1',[driver]);await db.query('delete from public.drivers where id<>$1',[driver]);
 });
 await t.test('historical and recent baselines scale with sustained 500/hour and repeated requests count once',async()=>{
  await db.exec(`insert into public.trips(id,passenger_id,status,created_at)
   select gen_random_uuid(),gen_random_uuid(),'completed',now()-make_interval(weeks=>w)-interval '1 minute' from generate_series(1,8)w cross join generate_series(1,125)n;
   insert into public.trips(id,passenger_id,status,created_at) select gen_random_uuid(),gen_random_uuid(),'requested',now()-interval '10 minutes' from generate_series(1,125);`);
  const metrics=async()=>(await db.query('select private.scalable_demand_metrics_v3(28.185,-105.475) v')).rows[0].v;
  let m=await metrics();assert.equal(m.baseline,125);assert.equal(m.multiplier_bps,10000);
  await db.exec("delete from public.trips;insert into public.trips(id,passenger_id,status,created_at) select gen_random_uuid(),gen_random_uuid(),'completed',now()-interval '30 minutes' from generate_series(1,500)");
  m=await metrics();assert.equal(m.recent_baseline,125);
  await db.query("insert into public.trips(id,passenger_id,status) select gen_random_uuid(),$1,'requested' from generate_series(1,500)",[passenger]);
  m=await metrics();assert.equal(m.unique_passengers,1);assert.equal(m.pending_passengers,1);assert.equal(m.multiplier_bps,10000);
  await db.exec('delete from public.trips');
 });
 await t.test('two distinct five-minute checks required; same bucket cannot confirm; termination immediate',async()=>{
  const check=async(time,bps=12500)=>(await db.query("select private.confirm_demand_factor_v3('test-zone',$1,'{}',$2::timestamptz) v",[bps,time])).rows[0].v;
  assert.equal(await check('2026-12-30T10:00:00Z'),10000);
  assert.equal(await check('2026-12-30T10:04:00Z'),10000);
  assert.equal(await check('2026-12-30T10:05:00Z'),12500);
  assert.equal(await check('2026-12-30T10:10:00Z',10000),10000);
  assert.equal(await check('2026-12-30T10:15:00Z'),10000);
  assert.equal(await check('2026-12-30T10:25:00Z'),10000);
 });
 await t.test('operations override requires MFA, preserves authorisation, expires, and does not invent online devices',async()=>{
  await claims();await assert.rejects(db.query("select public.yavoi('operations_availability','{\"minutes\":60,\"note\":\"Refuerzo extraordinario\"}')"),/dos pasos/);
  await claims(driver,'admin','aal2',false);
  await db.exec("update public.drivers set online=false;update public.driver_presence set heartbeat_at=now()-interval '10 minutes'");
  const result=(await db.query("select public.yavoi('operations_availability','{\"minutes\":60,\"note\":\"Refuerzo extraordinario\"}') v")).rows[0].v;
  assert.equal(result.enabled_drivers,1);assert.equal(result.connected_with_recent_signal,0);assert.equal((await capacity()).status,'offline');
  await db.exec('update public.driver_presence set heartbeat_at=now()');
  await db.query("select public.yavoi('operations_availability','{\"minutes\":60,\"note\":\"Refuerzo extraordinario\"}')");
  assert.equal((await capacity()).status,'free');
  await db.exec("update private.driver_availability_overrides_v3 set starts_at=now()-interval '2 hours',expires_at=now()-interval '1 minute'");
  assert.equal((await capacity()).status,'outside_shift');
  await db.exec('update public.drivers set account_active=false');
  assert.equal((await capacity()).status,'not_authorized');
  assert.equal((await db.query("select public.yavoi('operations_availability','{\"minutes\":60,\"note\":\"Refuerzo extraordinario\"}') v")).rows[0].v.enabled_drivers,0);
 });
 }finally{await db.close();}
});
