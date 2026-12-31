import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const sql=fs.readFileSync(new URL('../supabase/migrations/20261230224935_driver_queue_readiness_welcome.sql',import.meta.url),'utf8');
const driver='00000000-0000-0000-0000-000000000001',passenger='00000000-0000-0000-0000-000000000002';
test('regional hourly demand and expanding proximity waves',async t=>{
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

 await db.exec(`create schema cron;create table cron.audit(name text,schedule text,command text);
 create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.audit values($1,$2,$3);return 1;end$$;
 alter table public.trips add column completed_at timestamptz,add column pickup_eta_minutes integer,add column trip_eta_minutes integer,add column preferred_driver_id uuid;
 alter table public.drivers add column driver_type text default 'yavoi';
 alter table public.trip_events add column created_at timestamptz default now();
 alter table public.trip_offers add column offered_at timestamptz default now();
 alter table public.trip_offers add constraint trip_offers_trip_id_driver_id_key unique(trip_id,driver_id);
 create unique index one_open_offer_per_trip on public.trip_offers(trip_id) where status='offered';
 create unique index one_active_trip_per_driver on public.trips(driver_id) where driver_id is not null and status in ('accepted','arrived','in_progress');
 create function private.expire_idle_drivers_v1() returns integer language sql as $$select 0$$;
 create function private.trip_v12(jsonb) returns jsonb language sql as $$select '{}'::jsonb$$;`);
 await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261231001518_regional_hourly_demand_proximity_waves.sql',import.meta.url),'utf8'));
 await db.exec(`create or replace function private.haversine_km(float8,float8,float8,float8) returns numeric language sql immutable as $$select (6371*2*asin(sqrt(least(1,power(sin(radians($3-$1)/2),2)+cos(radians($1))*cos(radians($3))*power(sin(radians($4-$2)/2),2)))))::numeric$$;`);
 const claims=async(sub=driver)=>db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub,role:'authenticated',aal:'aal1'})]);
 await claims();
 const metric=async()=> (await db.query('select private.regional_demand_metrics_v4() v')).rows[0].v;
 const factor=async(...args)=> (await db.query('select private.regional_demand_factor_v4($1,$2,$3,$4,$5,$6,$7,$8) v',args)).rows[0].v;
 const clear=async()=>{await db.exec('delete from public.trip_offers;delete from private.dispatch_search_v4;delete from public.trips;delete from public.trip_events;delete from private.demand_observations_v3;delete from private.demand_periods;delete from public.communication_messages;delete from public.communication_push_jobs;');};
 await t.test('percentages scale across stages and hourly volume alone never activates surge',async()=>{
  for(const n of [20,50,120,500,2000]){
   assert.equal(await factor(n,n,n,n/2,Math.ceil(n*.4),1000,1000,1000),10000);
   assert.equal(await factor(n,n/2,n,n/2,Math.ceil(n*.4),1000,1000,1000),10000);
  }
  assert.equal(await factor(120,60,120,60,60,60,60,60),10000);
  assert.equal(await factor(120,60,60,30,45,12,12,0),12500);
  assert.equal(await factor(500,200,200,50,125,40,40,40),15000);
  assert.equal(await factor(500,200,200,50,125,0,0,0),10000);
 });
 await t.test('hourly totals include different quadrants and valid repeat journeys, with history shared regionally',async()=>{
  await clear();
  await db.exec(`insert into public.trips(id,passenger_id,status,origin_lat,origin_lng,created_at) select gen_random_uuid(),gen_random_uuid(),'completed',28+n*.01,-105.4,now()-make_interval(weeks=>w)-interval '30 minutes' from generate_series(1,8)w cross join generate_series(1,100)n;
  insert into public.trips(id,passenger_id,status,origin_lat,origin_lng,created_at) select gen_random_uuid(),gen_random_uuid(),'completed',28+n*.01,-105.4,now()-interval '30 minutes' from generate_series(1,120)n;`);
  let m=await metric();assert.equal(m.hourly_requests,120);assert.equal(m.baseline_hourly,100);assert.equal(m.multiplier_bps,10000);assert.equal(m.scope,'entire_operating_region');
  await db.query("insert into public.trips(id,passenger_id,status,created_at) select gen_random_uuid(),$1,'completed',now()-interval '20 minutes' from generate_series(1,2)",[passenger]);
  m=await metric();assert.equal(m.hourly_requests,122);
  await db.exec("insert into public.trips(id,status,created_at) values(gen_random_uuid(),'cancelled',now()),(gen_random_uuid(),'payment_pending',now()),(gen_random_uuid(),'scheduled',now())");
  assert.equal((await metric()).hourly_requests,122);
 });
 await t.test('actual service cycles and free plus reservable drivers produce hourly capacity',async()=>{
  await clear();
  const trip=(await db.query("insert into public.trips(id,status,completed_at,created_at) values(gen_random_uuid(),'completed',now()-interval '5 minutes',now()-interval '1 hour') returning id")).rows[0].id;
  await db.query("insert into public.trip_events(trip_id,event,created_at) values($1,'accepted',now()-interval '25 minutes')",[trip]);
  let m=await metric();assert.ok(Math.abs(m.estimated_cycle_minutes-20)<.01);assert.equal(m.estimated_hourly_capacity,3);
  await db.query("insert into public.trips(id,driver_id,status) values(gen_random_uuid(),$1,'in_progress')",[driver]);
  m=await metric();assert.equal(m.reservable_drivers,1);assert.equal(m.estimated_hourly_capacity,3);
 });
 await t.test('legacy unique constraint replaced: exactly one reservation, then promotion',async()=>{
  await clear();
  const accept=async()=>{
   const trip=(await db.query("insert into public.trips(id,passenger_id,status) values(gen_random_uuid(),$1,'requested') returning id",[passenger])).rows[0].id;
   const offer=(await db.query('insert into public.trip_offers(trip_id,driver_id) values($1,$2) returning id',[trip,driver])).rows[0].id;
   return (await db.query('select private.accept_offer_v5($1::jsonb)v',[JSON.stringify({offer_id:offer})])).rows[0].v;
  };
  const a=await accept(),b=await accept();assert.equal(b.queued_after_trip_id,a.id);
  await assert.rejects(accept(),/cola está completa/);
  await assert.rejects(db.query("insert into public.trips(id,driver_id,status,queued_after_trip_id) values(gen_random_uuid(),$1,'accepted',$2)",[driver,a.id]),/one_reserved_trip/);
  await db.query("update public.trips set status='completed' where id=$1",[a.id]);
  assert.equal((await db.query('select queued_after_trip_id from public.trips where id=$1',[b.id])).rows[0].queued_after_trip_id,null);
 });
 await t.test('first radius 500m, then 1km, later proximity beats preferred driver and type',async()=>{
  await clear();
  assert.equal(Number((await db.query('select private.dispatch_radius_v4(0) v')).rows[0].v),.5);
  assert.equal(Number((await db.query('select private.dispatch_radius_v4(7) v')).rows[0].v),1);
  // Actual haversine: approximately 334m and 778m from passenger origin.
  const other='00000000-0000-0000-0000-000000000031';
  await db.query("insert into public.profiles(id,role,avatar_path) values($1,'driver','photo')",[other]);
  await db.query("insert into public.drivers select (jsonb_populate_record(null::public.drivers,to_jsonb(d)||jsonb_build_object('id',$1::uuid,'driver_type','yavoi'))).* from public.drivers d where id=$2",[other,driver]);
  await db.query('insert into public.driver_presence(driver_id,lat,lng) values($1,28.192,-105.475)',[other]);
  await db.query('update public.driver_presence set lat=28.188,lng=-105.475 where driver_id=$1',[driver]);
  await db.query("update public.drivers set driver_type='support' where id=$1",[driver]);
  let trip=(await db.query("insert into public.trips(id,status) values(gen_random_uuid(),'requested') returning id")).rows[0].id;
  assert.equal((await db.query('select private.auto_assign_trip_v4($1,$2)v',[trip,other])).rows[0].v,driver);
  await db.exec("update public.trip_offers set status='rejected';delete from private.dispatch_search_v4");
  assert.equal((await db.query('select private.auto_assign_trip_v4($1)v',[trip])).rows[0].v,null);
  await db.query("update public.trips set demand_requested_at=now()-interval '8 seconds' where id=$1",[trip]);await db.exec('delete from private.dispatch_search_v4');
  assert.equal((await db.query('select private.auto_assign_trip_v4($1)v',[trip])).rows[0].v,other);
  await clear();
  trip=(await db.query("insert into public.trips(id,status) values(gen_random_uuid(),'requested') returning id")).rows[0].id;
  await db.query("update public.trips set demand_requested_at=now()-interval '8 seconds' where id=$1",[trip]);
  assert.equal((await db.query('select private.auto_assign_trip_v4($1,$2)v',[trip,other])).rows[0].v,driver);
  await clear();await db.query('delete from public.driver_presence where driver_id=$1',[other]);await db.query('delete from public.drivers where id=$1',[other]);
 });
 await t.test('fair due queue reaches 500 waiting requests instead of repeating first 50',async()=>{
  await clear();await db.exec('update public.drivers set online=false');
  await db.exec("insert into public.trips(id,status) select gen_random_uuid(),'requested' from generate_series(1,500)");
  for(let i=0;i<5;i++) assert.equal((await db.query('select private.process_dispatch_queue_v4(100)v')).rows[0].v,100);
  assert.equal(Number((await db.query('select count(*)n from private.dispatch_search_v4')).rows[0].n),500);
  assert.equal((await db.query('select private.process_dispatch_queue_v4(100)v')).rows[0].v,0);
  assert.equal((await db.query("select schedule from cron.audit where name='yavoi-dispatch-proximity-waves'")).rows[0].schedule,'10 seconds');
 });
 await t.test('all quotes share one regional decision and two-check confirmation still required',async()=>{
  await clear();await db.exec(`insert into private.demand_periods values('regional:main',0,0,true,12500,now(),null,null,now())`);
  for(const [lat,lng] of [[28.1,-105.4],[28.6,-105.8]]) assert.equal((await db.query('select private.dynamic_quote_policy_v1($1,$2)v',[lat,lng])).rows[0].v.multiplier_bps,12500);
  await db.exec("select private.refresh_demand_periods_v1()");
  assert.equal((await db.query('select private.dynamic_quote_policy_v1(28.1,-105.4)v')).rows[0].v.multiplier_bps,10000);
  assert.equal(Number((await db.query("select count(*)n from public.communication_messages where title='Demanda normalizada'")).rows[0].n),1);
  assert.equal((await db.query("select private.confirm_demand_factor_v3('regional:main',12500,'{}','2026-12-30T10:00:00Z')v")).rows[0].v,10000);
  assert.equal((await db.query("select private.confirm_demand_factor_v3('regional:main',12500,'{}','2026-12-30T10:05:00Z')v")).rows[0].v,12500);
 });
 }finally{await db.close();}
});
