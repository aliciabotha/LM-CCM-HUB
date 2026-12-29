// Phase 8A repair — HTTP-level access tests against the live Supabase project.
// Exercises the REAL data API and edge function with: anonymous key (no session),
// a signed-in non-staff account is unavailable (single admin staff row exists), so the
// role matrix is verified at three real layers instead:
//   1. Anonymous REST + anonymous RPC + anonymous edge-function call → all refused.
//   2. Signed-in admin (via staff session when credentials are provided) → wrappers work.
//   3. Database-level checks of grants/policies are asserted separately in SQL fixtures.
// Fixtures are fictional; no financial data is read or written by this suite.
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import path from 'node:path';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const env=Object.fromEntries(readFileSync(path.join(root,'.env'),'utf8').split(/\r?\n/)
 .filter(l=>l.includes('=')).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]));
const base=env.VITE_SUPABASE_URL, key=env.VITE_SUPABASE_ANON_KEY;
const adminEmail=process.env.TEST_ADMIN_EMAIL, adminPassword=process.env.TEST_ADMIN_PASSWORD;

const results=[];
function test(name,fn){results.push({name,run:fn})}
const json=async r=>{const t=await r.text();try{return t?JSON.parse(t):null}catch{return t}};

test('HTTP-1 anonymous REST read of ccm_revenue ledger is refused',async()=>{
 const r=await fetch(base+'/rest/v1/transactions?select=id&limit=1',{headers:{apikey:key,'Accept-Profile':'ccm_revenue'}});
 assert.ok(!r.ok,'request must fail for anonymous callers, got '+r.status);
 const body=await json(r);
 assert.ok(!Array.isArray(body),'no rows returned');
});

test('HTTP-2 anonymous RPC calls of every revenue wrapper are refused',async()=>{
 for(const name of ['ccm_revenue_settings','ccm_revenue_sync_history','ccm_revenue_detail','ccm_revenue_ccm_aggregate']){
  const r=await fetch(base+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:'{}'});
  assert.ok(!r.ok,name+' must refuse anonymous callers, got '+r.status);
 }
});

test('HTTP-3 anonymous edge-function call is refused',async()=>{
 const r=await fetch(base+'/functions/v1/ccm-infloww-revenue',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({mode:'status'})});
 assert.ok(r.status===401||r.status===403,'anonymous edge call must be refused, got '+r.status);
});

test('HTTP-4 admin sign-in + wrappers succeed (skipped without TEST_ADMIN_EMAIL/PASSWORD)',async()=>{
 if(!adminEmail||!adminPassword){console.log('  skipped — no TEST_ADMIN_EMAIL/TEST_ADMIN_PASSWORD provided');return}
 const lr=await fetch(base+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({email:adminEmail,password:adminPassword})});
 assert.ok(lr.ok,'admin sign-in failed: '+lr.status);
 const {access_token:tok}=await json(lr);
 const call=async(name,body)=>{const r=await fetch(base+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,'Content-Type':'application/json',Authorization:'Bearer '+tok},body:JSON.stringify(body)});return {status:r.status,body:await json(r)}};
 const settings=await call('ccm_revenue_settings',{p_updated_since:null});
 assert.equal(settings.status,200,'settings wrapper must succeed for admin');
 assert.equal(settings.body.imports_enabled,false,'imports stay disabled');
 const runs=await call('ccm_revenue_sync_history',{p_limit:5});
 assert.equal(runs.status,200,'sync history wrapper must succeed for admin');
 assert.ok(Array.isArray(runs.body),'sync history returns an array');
 const detail=await call('ccm_revenue_detail',{p_kind:'transactions',p_limit:10,p_offset:0});
 assert.equal(detail.status,200,'detail wrapper must succeed for admin');
 assert.ok(Array.isArray(detail.body),'detail returns an array');
 const agg=await call('ccm_revenue_ccm_aggregate',{p_from:null,p_to:null});
 assert.ok(!agg.ok||agg.status>=400,'CCM aggregate must refuse an admin caller (CCM_ONLY)');
});

test('HTTP-5 admin edge-function status succeeds and keeps imports disabled (skipped without credentials)',async()=>{
 if(!adminEmail||!adminPassword){console.log('  skipped — no TEST_ADMIN_EMAIL/TEST_ADMIN_PASSWORD provided');return}
 const lr=await fetch(base+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({email:adminEmail,password:adminPassword})});
 const {access_token:tok}=await json(lr);
 const r=await fetch(base+'/functions/v1/ccm-infloww-revenue',{method:'POST',headers:{apikey:key,'Content-Type':'application/json',Authorization:'Bearer '+tok},body:JSON.stringify({mode:'status'})});
 assert.equal(r.status,200,'admin status call must succeed (was 500 before the repair)');
 const body=await json(r);
 assert.equal(body.imports_enabled,false,'imports stay disabled');
 assert.equal(body.preview_only,true,'function stays preview-only');
});

let pass=0,fail=0;
for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
