import test from 'node:test';
import assert from 'node:assert/strict';
import {tripDynamicBadge,dynamicReportMarkup,dynamicReportSections} from '../src/dynamic-pricing-report.js';
test('history keeps original multipliers and scopes income details to admin completed trips',()=>{
 const t={status:'completed',dynamic_impact:{has_dynamic:true,multiplier_bps:15000,extra_fare_cents:500,commission_extra_cents:75,driver_contractual_extra_cents:425}};
 assert.match(tripDynamicBadge(t,true),/1\.50×/);assert.match(tripDynamicBadge(t,true),/Comisión adicional/);
 assert.doesNotMatch(tripDynamicBadge(t,false),/Comisión adicional/);
 assert.doesNotMatch(tripDynamicBadge({...t,status:'cancelled'},true),/Comisión adicional/);
 assert.equal(tripDynamicBadge({financial_terms:{dynamic_bps:10000}}),'');
});
test('Operations printable sections preserve unknown attribution and escape names',()=>{
 const r={dynamic_pricing:{summary:{dynamic_trips:1,unknown_attribution_trips:1},drivers:[{driver_name:'<script>bad</script>',trips:1}],trips:[],days:[],multipliers:[]}};
 assert.equal(dynamicReportSections(r).length,3);
 const html=dynamicReportMarkup(r);assert.doesNotMatch(html,/<script>/);assert.match(html,/&lt;script&gt;/);assert.match(html,/Por revisar/);assert.match(html,/no acredita|se concilia/);
});
test('production compatibility hook preserves payment RPC arguments, results and errors',async()=>{
 const fs=await import('node:fs');const vm=await import('node:vm');
 const source=fs.readFileSync(new URL('../deploy/operations-enhancement-v5.js',import.meta.url),'utf8');
 const hook=source.slice(source.indexOf('const rawRpc='),source.indexOf('db.auth.onAuthStateChange'));
 const calls=[];const approved={data:{state:'paid',amount:10000},error:null};const rejected={data:null,error:{message:'Rejected'}};
 const db={rpc:async(...args)=>{calls.push(args);return args[0]==='reject'?rejected:approved;}};
 const context={db,profile:null,dashboard:null,report:null,trip:null,reportVersion:0,schedule:()=>{}};
 vm.runInNewContext(hook,context);
 const body={command:'charge',payload:{payment_id:'synthetic'}};const options={head:false};
 assert.equal(await db.rpc('yavoi_stripe',body,options),approved);assert.equal(calls[0][1],body);assert.equal(calls[0][2],options);
 assert.equal(await db.rpc('reject',body),rejected);
});
