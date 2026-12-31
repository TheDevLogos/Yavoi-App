import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripeReturnLinks} from '../deploy/stripe-return-routing.mjs';
const source=fs.readFileSync(new URL('../supabase/functions/yavoi-stripe/index.ts',import.meta.url),'utf8');
function complete(overrides={}) {
 const session={mode:'setup',livemode:true,customer:'cus_owner',metadata:{platform:'yavoi',product:'yavoi-viajes',yavoi_user_id:'owner'},status:'complete',setup_intent:{status:'succeeded',livemode:true,customer:'cus_owner'},...overrides};
 let synced=0;
 let code=source.slice(source.indexOf('async function completeElectronicSetup('),source.indexOf('\nfunction canonicalFromSession'));
 code=code.replace('user: any, mode: "test" | "live", sessionId: string','user, mode, sessionId').replace('let session: any','let session');
 const fn=vm.runInNewContext('('+code+')',{service:async()=>({customer_id:'cus_owner'}),stripe:()=>({checkout:{sessions:{retrieve:async()=>session}}}),YAVOI_STRIPE_PLATFORM:'yavoi',YAVOI_STRIPE_PRODUCT:'yavoi-viajes',PublicError:Error,providerError:()=>new Error('provider'),publicWallet:w=>w,syncElectronicWallet:async()=>{synced++;return {methods:[{last4:'4242'}]};}});
 return {run:id=>fn({id:'owner'},'live',id||'cs_live_fixture'),synced:()=>synced};
}
test('only a confirmed SetupIntent for the signed-in owner synchronizes the wallet',async()=>{const c=complete();assert.equal((await c.run()).completed,true);assert.equal(c.synced(),1);});
for(const [name,change] of Object.entries({otherCustomer:{customer:'cus_other'},otherUser:{metadata:{platform:'yavoi',product:'yavoi-viajes',yavoi_user_id:'other'}},otherProduct:{metadata:{platform:'other'}},testMode:{livemode:false},paymentSession:{mode:'payment'},wrongIntentCustomer:{setup_intent:{status:'succeeded',livemode:true,customer:'cus_other'}},wrongIntentMode:{setup_intent:{status:'succeeded',livemode:false,customer:'cus_owner'}}})) {
 test('rejects '+name,async()=>{const c=complete(change);await assert.rejects(c.run());assert.equal(c.synced(),0);});
}
for(const [name,change] of Object.entries({open:{status:'open'},pending:{setup_intent:{status:'requires_action'}},expired:{status:'expired'},missing:{setup_intent:null}})) {
 test('does not claim completion for '+name,async()=>{const c=complete(change);assert.equal((await c.run()).completed,false);assert.equal(c.synced(),0);});
}
test('rejects invalid session before contacting Stripe',async()=>{await assert.rejects(complete().run('https://evil.example'));});
test('passenger and driver callbacks target separate installed packages',()=>{
 const p=stripeReturnLinks('?app=passenger&electronic_setup=success&setup_session_id=cs_live_fixture');
 assert.match(p.intent,/package=mx.yavoi.pasajero;/);assert.match(p.native,/^mx.yavoi.pasajero:\/\/stripe-return\/complete\?/);
 const d=stripeReturnLinks('?app=driver&redirect=https://evil.example');assert.match(d.intent,/package=mx.yavoi.conductor;/);assert.doesNotMatch(d.web,/evil/);assert.match(d.web,/stripe_connect_return=1#profile$/);
});
test('cancel returns without inventing an approved setup',()=>{assert.match(stripeReturnLinks('?app=passenger&electronic_setup=cancelled').native,/electronic_setup=cancelled$/);});
test('malformed callbacks cannot choose a package or redirect',()=>{
 for(const s of ['?app=evil','?app=passenger&electronic_setup=success&setup_session_id=javascript:alert(1)','?app=passenger']) assert.throws(()=>stripeReturnLinks(s));
});
test('automatic launch fallback suppresses redirect loops',()=>{const x=stripeReturnLinks('?app=driver');assert.match(decodeURIComponent(x.intent),/manual=1/);});
