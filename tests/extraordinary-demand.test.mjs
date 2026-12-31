import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {communicationAllowed,personalizeCommunication} from '../supabase/functions/push-communications/policy.js';
const migration=fs.readFileSync(new URL('../supabase/migrations/20261230191341_extraordinary_demand_five_minute_notices.sql',import.meta.url),'utf8');
test('extraordinary demand, expiry, shifts and passenger notifications',async(t)=>{
 const db=new PGlite();
 try {
 await db.exec(`create schema private;create schema auth;create schema cron;
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select nullif(auth.jwt()->>'sub','')::uuid$$;
 create role anon;create role authenticated;create role service_role;
 create table public.profiles(id uuid primary key,role text,suspended boolean default false);
 create table public.finance_settings(id boolean primary key,dynamic_enabled boolean,dynamic_schedule_enabled boolean,dynamic_max_bps integer);
 insert into public.finance_settings values(true,true,true,15000);
 create table public.service_shifts(code text primary key,active boolean,start_time time,end_time time);
 insert into public.service_shifts values('morning',true,'05:00','05:01');
 create table public.drivers(id uuid primary key,online boolean,approved boolean,account_active boolean,service_shift_code text);
 create table public.driver_presence(driver_id uuid,lat float8,lng float8,heartbeat_at timestamptz);
 create table public.trips(id uuid default gen_random_uuid(),passenger_id uuid,driver_id uuid,origin_lat float8,origin_lng float8,created_at timestamptz default now(),status text default 'requested',scheduled_at timestamptz);
 create table private.demand_periods(zone_id text primary key,lat_cell integer,lng_cell integer,active boolean,multiplier_bps integer,started_at timestamptz,normal_since timestamptz,ended_at timestamptz,updated_at timestamptz);
 create table public.communication_messages(id uuid primary key default gen_random_uuid(),recipient_id uuid,audience text,category text,title text,body text,send_push boolean,created_at timestamptz default now(),ends_at timestamptz,is_system boolean);
 create table public.communication_push_jobs(message_id uuid);
 create table cron.job(jobid bigint,jobname text);insert into cron.job values(5,'yavoi-demand-every-two-minutes');
 create table cron.audit(schedule text);create function cron.alter_job(bigint,schedule text) returns void language sql as $$insert into cron.audit values(schedule)$$;
 create function private.shift_active_v1(text,timestamptz default now()) returns boolean language sql stable as $$select true$$;
 create function private.driver_permission_status_v1(uuid) returns jsonb language sql stable as $$select jsonb_build_object('allowed',approved and account_active) from public.drivers where id=$1$$;
 create function private.haversine_km(float8,float8,float8,float8) returns numeric language sql immutable as $$select (6371*2*asin(sqrt(least(1,power(sin(radians($3-$1)/2),2)+cos(radians($1))*cos(radians($3))*power(sin(radians($4-$2)/2),2)))))::numeric$$;
 create function private.final_trip_fare_v1(jsonb) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function public.yavoi_before_android_auto_final_fare(text,jsonb) returns jsonb language sql as $$select '{}'::jsonb$$;
 insert into public.profiles values('00000000-0000-0000-0000-000000000001','passenger',false);`);
 await db.exec(migration);
 await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261230191920_refine_demand_notice_lifecycle.sql',import.meta.url),'utf8'));
 const metrics=async()=> (await db.query('select private.extraordinary_demand_metrics_v2(28.185,-105.475) v')).rows[0].v;
 const seed=async(n,duplicate=false)=>{await db.exec('delete from public.trips;delete from public.driver_presence;delete from public.drivers;delete from private.demand_periods;');await db.query(`insert into public.trips(passenger_id,origin_lat,origin_lng) select case when $2 then '00000000-0000-0000-0000-000000000001'::uuid else gen_random_uuid() end,28.185,-105.475 from generate_series(1,$1)`,[n,duplicate]);};
 await t.test('small and repeated requests cannot trigger a surcharge',async()=>{
  await seed(3);assert.equal((await metrics()).eligible,false);
  await seed(25,true);assert.equal((await metrics()).unique_passengers,1);assert.equal((await metrics()).eligible,false);
 });
 await t.test('15/25/50 percent need 8/12/20 unique passengers and backlog',async()=>{
  for(const [n,bps] of [[8,11500],[12,12500],[20,15000]]){await seed(n);assert.equal((await metrics()).multiplier_bps,bps);}
  await db.exec("update public.trips set status='cancelled'");assert.equal((await metrics()).eligible,false);
 });
 await t.test('historical average prevents treating a normal busy interval as extraordinary',async()=>{
  await seed(20);
  await db.exec(`insert into public.trips(passenger_id,origin_lat,origin_lng,created_at,status) select gen_random_uuid(),28.185,-105.475,now()-make_interval(weeks=>w)-interval '1 minute','completed' from generate_series(1,4)w cross join generate_series(1,20)n`);
  assert.equal((await metrics()).historical_average,20);assert.equal((await metrics()).eligible,false);
 });
 await t.test('available nearby supply suppresses surge; occupied drivers do not count',async()=>{
  await seed(20);await db.exec("update public.service_shifts set start_time='00:00',end_time='23:59:59'");
  await db.exec(`insert into public.profiles select gen_random_uuid(),'driver',false from generate_series(1,20);
   insert into public.drivers select id,true,true,true,'morning' from public.profiles where role='driver';
   insert into public.driver_presence select id,28.185,-105.475,now() from public.drivers;`);
  assert.equal((await metrics()).available_drivers,20);assert.equal((await metrics()).eligible,false);
  await db.exec(`insert into public.trips(passenger_id,driver_id,origin_lat,origin_lng,status) select gen_random_uuid(),id,28.3,-105.6,'in_progress' from public.drivers`);
  assert.equal((await metrics()).available_drivers,0);assert.equal((await metrics()).multiplier_bps,15000);
  await db.exec("update public.service_shifts set start_time='05:00',end_time='05:01'");
 });
 await t.test('cache, temporary shifts and once-per-period passenger inbox/push',async()=>{
  await seed(12);
  assert.equal((await db.query('select private.dynamic_quote_policy_v1(28.185,-105.475) v')).rows[0].v.multiplier_bps,10000);
  await db.exec('select private.refresh_demand_periods_v1()');
  assert.equal((await db.query('select private.dynamic_quote_policy_v1(28.185,-105.475) v')).rows[0].v.multiplier_bps,12500);
  assert.equal((await db.query("select private.shift_active_v1('morning') v")).rows[0].v,true);
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'00000000-0000-0000-0000-000000000001',role:'authenticated'})]);
  await db.exec("select public.yavoi('bootstrap','{}');select public.yavoi('demand_entry','{}');select public.yavoi('demand_entry','{}')");
  assert.equal(Number((await db.query("select count(*) n from public.communication_messages where audience='passenger'")).rows[0].n),1);
  const passenger=(await db.query("select * from public.communication_messages where audience='passenger'")).rows[0];
  await assert.rejects(db.query('select public.yavoi_demand_message_valid($1)',[passenger.id]),/Servicio requerido/);
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'service_role'})]);
  assert.equal((await db.query('select public.yavoi_demand_message_valid($1) v',[passenger.id])).rows[0].v,true);
  await db.exec("update public.trips set status='cancelled';select private.refresh_demand_periods_v1()");
  assert.equal((await db.query('select private.dynamic_quote_policy_v1(28.185,-105.475) v')).rows[0].v.multiplier_bps,10000);
  assert.equal((await db.query('select public.yavoi_demand_message_valid($1) v',[passenger.id])).rows[0].v,false);
  assert.equal((await db.query("select private.shift_active_v1('morning') v")).rows[0].v,false);
  assert.equal(Number((await db.query("select count(*) n from public.communication_messages where title='Demanda normalizada'")).rows[0].n),1);
  const ended=(await db.query("select id from public.communication_messages where title='Demanda normalizada'")).rows[0].id;
  assert.equal((await db.query('select public.yavoi_demand_message_valid($1) v',[ended])).rows[0].v,true);
  await db.exec("update public.trips set status='requested';select private.refresh_demand_periods_v1()");
  assert.equal((await db.query('select public.yavoi_demand_message_valid($1) v',[ended])).rows[0].v,false);
 });
 await t.test('stale demand fails closed even if scheduler stops',async()=>{
  await seed(20);await db.exec("select private.refresh_demand_periods_v1();update private.demand_periods set updated_at=now()-interval '7 minutes'");
  assert.equal((await db.query('select private.dynamic_quote_policy_v1(28.185,-105.475) v')).rows[0].v.multiplier_bps,10000);
  assert.equal((await db.query('select private.demand_active_v2() v')).rows[0].v,false);
  assert.equal((await db.query('select schedule from cron.audit')).rows[0].schedule,'*/5 * * * *');
 });
 await t.test('passenger demand preference and original driver body are preserved',async()=>{
  assert.equal(communicationAllowed({category:'service',demand_zone_id:'x'},{demand_enabled:false},'passenger'),false);
  const m={is_system:true,category:'service',title:'Demanda alta en Yavoi!',body:'Tarifa de 1.25×. Puedes conectarte fuera de tu turno.'};
  assert.equal(personalizeCommunication(m,{full_name:'Alonso',role:'driver'}).body,m.body);
 });
 }finally{await db.close();}
});
