import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const sql=fs.readFileSync(new URL('../supabase/migrations/20261230224935_driver_queue_readiness_welcome.sql',import.meta.url),'utf8');
const driver='00000000-0000-0000-0000-000000000001',passenger='00000000-0000-0000-0000-000000000002';
test('gentle surge and auditable Operations attribution',async t=>{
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

 await db.exec(`alter table public.finance_settings add column updated_at timestamptz;
 alter table public.trips add column financial_terms jsonb default '{}',add column financial_breakdown jsonb default '{}',add column payment_status text default 'paid',add column reward_discount_cents integer default 0,add column tip_cents integer default 0,add column cancelled_at timestamptz,add column origin text,add column destination text;
 create function private.operations_report_v5(jsonb) returns jsonb language plpgsql as $$begin
 if not private.is_admin() or auth.jwt()->>'aal'<>'aal2' then raise exception 'Solo Operaciones con MFA';end if;
 return jsonb_build_object('meta',jsonb_build_object('from',now()-interval '1 year','to',now()+interval '1 day'));end$$;`);
 await db.exec(fs.readFileSync(new URL('./fixtures/surge-finance-split-v1.sql',import.meta.url),'utf8'));
 await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261231003443_gentle_surge_operations_analytics.sql',import.meta.url),'utf8'));
 const factor=async(...args)=>(await db.query('select private.regional_demand_factor_v4($1,$2,$3,$4,$5,$6,$7,$8)v',args)).rows[0].v;
 await t.test('small steps, max15%, hourly scenarios 50/100/200 and normal adequate supply',async()=>{
  assert.equal((await db.query('select dynamic_max_bps from public.finance_settings')).rows[0].dynamic_max_bps,11500);
  assert.deepEqual((await db.query('select multiplier_bps from private.regional_demand_rules_v4 order by 1')).rows.map(x=>x.multiplier_bps),[10500,10800,11000,11200,11500]);
  assert.equal(await factor(50,30,20,10,10,3,0,0),10500);
  assert.equal(await factor(100,50,40,20,30,8,8,0),11000);
  assert.equal(await factor(200,80,50,25,60,15,15,15),11500);
  for(const n of [50,100,200]) assert.equal(await factor(n,20,n,n/2,Math.ceil(n/2),100,100,100),10000);
 });
 await t.test('activation requires confirmation and rises one tier per five minutes, never per manual refresh',async()=>{
  await db.exec('delete from private.demand_periods;delete from private.demand_observations_v3');
  const check=async(min,raw=11500)=>(await db.query("select private.confirm_gentle_demand_factor_v5('regional:main',$1,'{}',$2::timestamptz)v",[raw,`2026-12-30T10:${String(min).padStart(2,'0')}:00Z`])).rows[0].v;
  assert.equal(await check(0),10000);
  for(const [m,expected] of [[5,10500],[10,10800],[15,11000],[20,11200],[25,11500]]){
   assert.equal(await check(m),expected);
   await db.query(`insert into private.demand_periods values('regional:main',0,0,true,$1,$2,null,null,$2)
    on conflict(zone_id)do update set multiplier_bps=excluded.multiplier_bps,updated_at=excluded.updated_at`,[expected,`2026-12-30T10:${m}:00Z`]);
   assert.equal(await check(m),expected);
  }
  assert.equal(await check(25,10800),10800);assert.equal(await check(25,10000),10000);
 });
 const make=async({method='cash',rate=1500,status='completed',payment='paid',terms=true}={})=>{
  return(await db.query(`insert into public.trips(id,passenger_id,driver_id,status,payment_method,fare_cents,commission_cents,commission_bps_applied,financial_terms,payment_status,completed_at)
   values(gen_random_uuid(),$1,$2,$3,$4,10500,round(10500*$5/10000.0),$5,$6::jsonb,$7,now()) returning id`,[passenger,driver,status,method,rate,JSON.stringify(terms?{dynamic_bps:10500,dynamic_cents:500,entity:'individual',rfc_provided:true}:{}),payment])).rows[0].id;
 };
 const impact=async(id)=>(await db.query('select private.trip_dynamic_impact_v5(t)v from public.trips t where id=$1',[id])).rows[0].v;
 await t.test('locked fare attribution: cash/weekly/electronic, taxes separate, no wallet writes',async()=>{
  await db.exec('delete from public.trips');
  let id=await make(),r=await impact(id);assert.equal(r.extra_fare_cents,500);assert.equal(r.commission_extra_cents,75);assert.equal(r.driver_contractual_extra_cents,425);
  assert.equal(r.commission_base_extra_cents,65);assert.equal(r.state_extra_cents,8);assert.equal(r.platform_contribution_extra_cents,57);
  id=await make({rate:0});r=await impact(id);assert.equal(r.commission_extra_cents,0);assert.equal(r.driver_contractual_extra_cents,500);
  id=await make({method:'card'});r=await impact(id);assert.ok(r.driver_contractual_extra_cents>0&&r.driver_contractual_extra_cents<425);
  assert.equal(r.basis,'locked_fare_counterfactual_before_provider_costs');
  const before=(await db.query('select fare_cents,commission_cents,financial_terms from public.trips order by id')).rows;
  await db.exec("select private.operations_dynamic_report_v5(now()-interval '1 day',now()+interval '1 day')");
  assert.deepEqual((await db.query('select fare_cents,commission_cents,financial_terms from public.trips order by id')).rows,before);
 });
 await t.test('Operations aggregates only completed nonrefunded accrual; historical rates remain identifiable',async()=>{
  await db.exec('delete from public.trips');
  const good=await make();const refund=await make({payment:'refunded'});const cancelled=await make({status:'cancelled'});
  await db.query("update public.trips set financial_terms=financial_terms||'{\"dynamic_bps\":15000}'::jsonb where id=$1",[refund]);
  let r=(await db.query("select private.operations_dynamic_report_v5(now()-interval '1 day',now()+interval '1 day')v")).rows[0].v;
  assert.equal(r.summary.dynamic_trips,3);assert.equal(r.summary.completed_dynamic_trips,1);assert.equal(r.summary.extra_fare_cents,500);assert.equal(r.summary.commission_extra_cents,75);assert.equal(r.summary.refunded_trips,1);
  assert.equal(r.drivers.length,1);assert.equal(r.trips.length,3);assert.ok(r.multipliers.some(x=>x.multiplier_bps===15000));
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:driver,role:'authenticated',aal:'aal1'})]);
  await assert.rejects(db.query("select public.yavoi('operations_report','{}')"),/MFA/);
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:driver,role:'admin',aal:'aal2'})]);
  // Fixture profile role must match the administrative dashboard scope.
  await db.query("update public.profiles set role='admin' where id=$1",[driver]);
  r=(await db.query("select public.yavoi('operations_report','{}')v")).rows[0].v;assert.equal(r.dynamic_pricing.summary.extra_fare_cents,500);
  const dash=(await db.query("select public.yavoi('dashboard','{}')v")).rows[0].v;assert.equal(dash.trips.find(x=>x.id===good).dynamic_impact.commission_extra_cents,75);
 });
 }finally{await db.close();}
});
