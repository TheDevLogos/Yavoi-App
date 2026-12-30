import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {communicationAllowed, personalizeCommunication} from '../supabase/functions/push-communications/policy.js';
const rows=JSON.parse(fs.readFileSync(new URL('../docs/informational-push-catalog.json',import.meta.url)));
test('25 concise informative messages per role',()=>{
 for(const role of ['driver','passenger']) {
  const items=rows.filter(r=>r.audience===role);
  assert.equal(items.length,25);assert.equal(new Set(items.map(r=>r.id)).size,25);
  for(const r of items){assert.ok([...r.title].length<=120);assert.ok([...r.body].length<=300);}
 }
});
test('news requires explicit opt in and demand respects its own preference',()=>{
 assert.equal(communicationAllowed({category:'news'},undefined,'passenger'),false);
 assert.equal(communicationAllowed({category:'news'},{marketing_enabled:true},'passenger'),true);
 assert.equal(communicationAllowed({category:'service',is_system:true},{demand_enabled:false},'driver'),false);
 assert.equal(communicationAllowed({category:'service',is_system:true},{demand_enabled:true},'driver'),true);
});
test('demand copy preserves real multiplier without promising net income',()=>{
 const r=personalizeCommunication({is_system:true,category:'service',title:'Demanda alta en Yavoi!',body:'Los nuevos viajes pueden mostrar 1.25× antes de aceptarlos.'},{full_name:'Alonso Villalobos',role:'driver'});
 assert.ok(r.title.startsWith('Alonso, ¡es momento'));
 assert.match(r.body,/1\.25×/);assert.equal(r.body,'Los nuevos viajes pueden mostrar 1.25× antes de aceptarlos.');
});
test('legacy Android reminders cannot show four-hour tips',()=>{
 for(const [role,pkg] of [['driver','conductor'],['passenger','pasajero']]) {
  const base=new URL(`../mobile/${role}/android/app/src/main/java/mx/yavoi/${pkg}/`,import.meta.url);
  assert.doesNotMatch(fs.readFileSync(new URL('YavoiReminderReceiver.java',base),'utf8'),/\.notify\(/);
  assert.doesNotMatch(fs.readFileSync(new URL('YavoiReminderPlugin.java',base),'utf8'),/setInexactRepeating/);
 }
});
