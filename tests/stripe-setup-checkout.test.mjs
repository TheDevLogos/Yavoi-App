import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../supabase/functions/yavoi-stripe/index.ts',import.meta.url),'utf8');
function setupFunction(context){
 let code=source.slice(source.indexOf('async function beginElectronicSetup('),source.indexOf('\nasync function completeElectronicSetup'));
 code=code.replace('user: any, mode: "test" | "live", requestKey: string','user, mode, requestKey').replaceAll('let setup: any','let setup').replaceAll('let session: any','let session').replaceAll('} as any','}');
 return vm.runInNewContext('('+code+')',context);
}
test('card setup uses current Stripe Checkout parameters and persists a reusable hosted session',async()=>{
 const calls=[];let saved=false;
 const context={ensurePlatformCustomer:async()=>({customer_id:'cus_fixture'}),service:async(action,payload)=>{
  calls.push({action,payload});if(action==='setup_begin')return saved?{id:'fixture',provider_session_id:'cs_live_fixture',checkout_url:'https://checkout.stripe.com/c/setup/fixture',expires_at:new Date(Date.now()+3600000).toISOString()}:{id:'fixture'};
  if(action==='setup_saved')saved=true;
 },stripe:()=>({checkout:{sessions:{create:async(params,options)=>{calls.push({params,options});assert.equal(params.mode,'setup');assert.equal(options.idempotencyKey,'yavoi-setup-fixture-checkout-v3');assert.deepEqual([...params.allowed_payment_method_types],['card']);assert.equal('payment_method_types'in params,false);return{livemode:true,id:'cs_live_fixture',url:'https://checkout.stripe.com/c/setup/fixture',expires_at:Math.floor(Date.now()/1000)+3600};}}}}),
 YAVOI_STRIPE_PLATFORM:'yavoi',YAVOI_STRIPE_PRODUCT:'yavoi-viajes',appOrigin:'https://yavoi-app.vercel.app',PublicError:Error,providerError:()=>new Error('provider'),Date};
 const begin=setupFunction(context);const key='00000000-0000-0000-0000-000000000001';
 assert.equal((await begin({id:'passenger'},'live',key)).url,'https://checkout.stripe.com/c/setup/fixture');
 assert.ok(calls.some(x=>x.action==='setup_saved'));
 await begin({id:'passenger'},'live',key);assert.equal(calls.filter(x=>x.params).length,1);
});
test('ride Checkout also migrated while direct PaymentIntent payment methods remain intact',()=>{
 assert.match(source,/mode: "payment", allowed_payment_method_types: \["card"\]/);
 assert.match(source,/payment_method: cloned\.id, payment_method_types: \["card"\]/);
 assert.doesNotMatch(source,/setup-check/);
 assert.match(source,/StripeInvalidRequestError/);
 assert.match(source,/idempotencyKey: `\$\{begun.attempt.idempotency_key\}-checkout-v2`/);
});
