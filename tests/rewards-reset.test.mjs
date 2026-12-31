import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const sql=fs.readFileSync(new URL('../supabase/migrations/20261231070636_reset_test_rewards_and_raise_requirements.sql',import.meta.url),'utf8');
const passenger='00000000-0000-0000-0000-000000000001',driver='00000000-0000-0000-0000-000000000002';
test('reward launch reset backs up trial data, protects three-invite offer and awards the new 20-trip milestone',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`create schema private;
 create table public.profiles(id uuid primary key,role text);
 create table public.trips(id uuid primary key default gen_random_uuid(),passenger_id uuid,driver_id uuid,status text,reward_redemption_id uuid,fare_cents int default 10000);
 create table public.ratings(recipient_id uuid,stars int);
 create table public.complaints(trip_id uuid,owner_id uuid,created_at timestamptz);
 create table public.reward_catalog(id text primary key,points_cost int,min_trips int,min_income_cents int,milestone_every int,active boolean default true,automatic boolean default false,description text,updated_at timestamptz);
 create table public.reward_redemptions(id uuid primary key default gen_random_uuid(),user_id uuid,reward_id text,code text,status text,points_spent int,source_key text unique,expires_at timestamptz,trip_id uuid,applied_at timestamptz,updated_at timestamptz);
 create table public.reward_entries(id uuid primary key default gen_random_uuid(),user_id uuid,trip_id uuid,points int,entry_type text,description text,redemption_id uuid references public.reward_redemptions(id));
 create table private.test_reset_batches(id uuid primary key default gen_random_uuid(),reason text,counts jsonb);
 create table private.test_reset_archive(batch_id uuid,relation text,records jsonb,primary key(batch_id,relation));
 create function private.transition_v3(jsonb) returns jsonb language sql as $$select '{}'::jsonb$$;
 insert into public.profiles values('${passenger}','passenger'),('${driver}','driver');
 insert into public.reward_catalog(id,points_cost,min_trips,min_income_cents,milestone_every,automatic) values
 ('passenger_refreshment',45,2,0,null,false),('passenger_free_local_15',0,15,0,15,true),('passenger_referral_free_local',300,0,0,null,false),('driver_cap',910,78,2340000,null,false);
 insert into public.reward_redemptions(user_id,reward_id,status) values('${passenger}','passenger_refreshment','available');
 insert into public.reward_entries(user_id,points,entry_type) values('${passenger}',700,'trial');`);
 await db.exec('begin;'+sql+'commit;');
 assert.equal((await db.query('select count(*)::int n from public.reward_entries')).rows[0].n,0);
 assert.equal((await db.query('select count(*)::int n from public.reward_redemptions')).rows[0].n,0);
 assert.equal((await db.query('select sum(jsonb_array_length(records))::int n from private.test_reset_archive')).rows[0].n,6);
 const catalog=(await db.query('select * from public.reward_catalog')).rows;
 assert.equal(catalog.find(x=>x.id==='passenger_refreshment').points_cost,59);
 assert.equal(catalog.find(x=>x.id==='driver_cap').points_cost,1183);
 assert.equal(catalog.find(x=>x.id==='passenger_referral_free_local').points_cost,300);
 assert.equal(catalog.find(x=>x.id==='passenger_free_local_15').milestone_every,20);
 let wallet=(await db.query(`select private.reward_metrics('${passenger}') w`)).rows[0].w;
 assert.equal(wallet.available_points,0);assert.equal(wallet.level,'Explorador');assert.equal(wallet.next_level_points,195);assert.equal(wallet.trips_to_free_ride,20);
 await db.exec(`insert into public.reward_entries(user_id,points,entry_type) values('${driver}',507,'earned');`);
 wallet=(await db.query(`select private.reward_metrics('${driver}') w`)).rows[0].w;
 assert.equal(wallet.level,'Destacado');assert.equal(wallet.level_start_points,507);assert.equal(wallet.next_level_points,1352);
 for(let i=1;i<=20;i++) {
  const trip=(await db.query(`insert into public.trips(passenger_id,driver_id,status) values('${passenger}','${driver}','completed') returning id`)).rows[0];
  await db.query('select private.transition_v4($1::jsonb)',[JSON.stringify({trip_id:trip.id,status:'completed'})]);
  assert.equal((await db.query('select count(*)::int n from public.reward_redemptions')).rows[0].n,i<20?0:1);
 }
 await db.exec('begin;');await assert.rejects(db.exec(sql),/already applied/);await db.exec('rollback;');
 assert.equal((await db.query("select points_cost from public.reward_catalog where id='passenger_refreshment'")).rows[0].points_cost,59);
 } finally {await db.close();}
});
