import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const sql=fs.readFileSync(new URL('../supabase/migrations/20261230224935_driver_queue_readiness_welcome.sql',import.meta.url),'utf8');
const driver='00000000-0000-0000-0000-000000000001',passenger='00000000-0000-0000-0000-000000000002';
test('trip queue, truthful readiness and complete welcome guides',async t=>{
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
 const claims=async(sub,role='authenticated',aal='aal1')=>db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub,role,aal})]);
 await claims(driver);
 const accept=async()=>{
  const trip=(await db.query(`insert into public.trips(id,passenger_id,status) values(gen_random_uuid(),$1,'requested') returning id`,[passenger])).rows[0].id;
  const offer=(await db.query(`insert into public.trip_offers(driver_id,trip_id) values($1,$2) returning id`,[driver,trip])).rows[0].id;
  return (await db.query('select private.accept_offer_v5($1::jsonb) v',[JSON.stringify({offer_id:offer})])).rows[0].v;
 };
 let a,b,c,d;
 await t.test('can reserve in accepted, arrived and in_progress phases with FIFO capacity',async()=>{
  a=await accept();assert.equal(a.queued_after_trip_id,null);
  b=await accept();assert.equal(b.queued_after_trip_id,a.id);
  await db.query("update public.trips set status='arrived' where id=$1",[a.id]);
  c=await accept();assert.equal(c.queued_after_trip_id,b.id);
  await db.query("update public.trips set status='in_progress' where id=$1",[a.id]);
  d=await accept();assert.equal(d.queued_after_trip_id,c.id);
  await assert.rejects(accept(),/cola está completa/);
 });
 await t.test('queued trips cannot start early and promote when current service ends',async()=>{
  await assert.rejects(db.query("update public.trips set status='arrived' where id=$1",[b.id]),/está en cola/);
  await db.query("update public.trips set status='completed' where id=$1",[a.id]);
  assert.equal((await db.query('select queued_after_trip_id from public.trips where id=$1',[b.id])).rows[0].queued_after_trip_id,null);
  await db.query("update public.trips set status='arrived' where id=$1",[b.id]);
  await db.query("update public.trips set status='cancelled' where id=$1",[c.id]);
  assert.equal((await db.query('select queued_after_trip_id from public.trips where id=$1',[d.id])).rows[0].queued_after_trip_id,b.id);
 });
 await t.test('cash permission is separate from unverified fiscal/Stripe; missing documents stay blocked',async()=>{
  const r=(await db.query('select private.driver_readiness_v2($1) v',[driver])).rows[0].v;
  assert.equal(r.permission.allowed,true);assert.equal(r.fiscal_verified,false);assert.equal(r.stripe_ready,false);assert.ok(r.evidence_checks.some(x=>!x.ready));assert.ok(r.legal_missing.includes("Privacidad vigente aceptada"));
  await db.exec("update public.drivers set doc_ready=false");
  assert.equal((await db.query('select private.driver_readiness_v2($1) v',[driver])).rows[0].v.prerequisites.allowed,false);
  await db.exec("update public.drivers set doc_ready=true,vehicle_make=null");
  assert.equal((await db.query('select private.driver_permit_prerequisites_v1($1) v',[driver])).rows[0].v.allowed,false);
  await db.exec("update public.drivers set vehicle_make='Marca'");
 });
 await t.test('guides are numbered, under 2000 characters, inbox only, and not duplicated',async()=>{
  for(const [uid,steps] of [[driver,12],[passenger,11]]){
   await claims(uid);await db.exec("select public.yavoi('bootstrap','{}');select public.yavoi('bootstrap','{}')");
   const messages=(await db.query('select * from public.communication_messages where recipient_id=$1',[uid])).rows;
   assert.equal(messages.length,1);assert.equal(messages[0].send_push,false);
   assert.ok(messages[0].body.includes(`${steps}. `));assert.match(messages[0].body,/Stripe/);
  }
 });
 await t.test('readiness cannot expose another profile and dashboard keeps current trip first',async()=>{
  await claims(passenger);await assert.rejects(db.query('select private.driver_readiness_v2($1)',[driver]),/No autorizado/);
  await claims(driver);const dash=(await db.query("select public.yavoi('dashboard','{}') v")).rows[0].v;
  assert.ok(dash.trips.findIndex(x=>x.id===b.id)<dash.trips.findIndex(x=>x.id===d.id));
 });
 }finally{await db.close();}
});
