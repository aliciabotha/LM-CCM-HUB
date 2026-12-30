// Model Calendar tests: rendered page states, filters, month navigation, complaint
// local-date placement, unmatched labelling, refresh flow (ok / already_running /
// error), signed-out gating, and Ticket Calendar preservation. Uses the same browser
// stubs as routing.test.mjs and a mocked fetch.
import {strict as assert} from 'node:assert';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');

const storageData=new Map();
globalThis.localStorage={
 getItem:k=>storageData.has(k)?storageData.get(k):null,
 setItem:(k,v)=>storageData.set(k,String(v)),
 removeItem:k=>storageData.delete(k)
};
const listeners={};
const makeEl=()=>({
 innerHTML:'',textContent:'',style:{},value:'',dataset:{},
 classList:{toggle(){},add(){},remove(){},contains:()=>false},
 addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[],
 focus(){},remove(){},closest:()=>null,open:false,showModal(){},close(){}
});
const modalEl=makeEl();const appEl=makeEl();const toastEl=makeEl();
globalThis.document={
 addEventListener:(type,fn)=>{(listeners[type]??=[]).push(fn)},
 removeEventListener(){},
 querySelector:sel=>sel==='#app'?appEl:sel==='#modal'?modalEl:sel==='#toast'?toastEl:null,
 querySelectorAll:()=>[],createElement:()=>makeEl(),body:{className:''}
};
globalThis.window={location:{search:''},toastTimer:null};
globalThis.location={hash:'',search:'',href:''};
globalThis.history={replaceState:(st,t,h)=>{if(h)globalThis.location.hash=h},pushState(){},state:null};
globalThis.confirm=()=>true;
globalThis.setInterval=()=>1;globalThis.clearInterval=()=>{};
globalThis.requestAnimationFrame=fn=>fn();
globalThis.matchMedia=()=>({matches:false,addListener(){},removeListener(){}});

const configMod=await import(pathToFileURL(path.resolve(root,'src','supabase-config.js')).href);
configMod.config.url='https://stubref.supabase.co';
configMod.config.key='sb_publishable_testkey_123';

const results=[];
function test(name,fn){results.push({name,run:fn})}
const json=(status,body)=>({ok:status<400,status,text:async()=>JSON.stringify(body),json:async()=>body});

// ---- fixtures: December 2026 acceptance targets ----
const TODAY=new Date();
const DECEMBER_EVENTS=Array.from({length:44},(_,i)=>({id:'ev-'+i,model_id:'m'+(i%30),model_name:'Model '+(i%30),model_matched:i%15!==0,content_manager:'CM '+i%5,ppv_tech:'PPV '+i%3,event_name:'Event '+i,event_date:'2026-12-'+String((i%31)+1).padStart(2,'0'),is_confirmed:i%2===0,month_label:'December 2026',source:'sheet',updated_at:'2026-12-20T10:00:00Z'}));
const DECEMBER_COMPLAINTS=Array.from({length:49},(_,i)=>({id:'co-'+i,model_id:'m'+(i%25),model_name:'Model '+(i%25),model_matched:i%12!==0,complaint_type:'Late post',complaint_at:'2026-12-'+String((i%31)+1).padStart(2,'0')+'T14:30:00Z',complaint_text:'Complaint '+i,personnel_name:'P'+i%4,shift_number:'S'+i%2,chatter_name:'C'+i%6,manager_name:'Mgr',resolution:i%3===0?'Resolved':'',category:'content'}));
const DECEMBER_NOTES=Array.from({length:23},(_,i)=>({id:'no-'+i,model_id:'m'+(i%20),model_name:'Model '+(i%20),note_date:'2026-12-'+String((i%31)+1).padStart(2,'0'),note:'Note '+i,created_by:'staff'}));
const SYNC_LOG=[{id:'log-1',started_at:new Date().toISOString(),finished_at:new Date().toISOString(),trigger:'cron',status:'ok',message:'Calendar refreshed from the V2 feed.',received:116,upserted:116,skipped:0,removed:0,window_start:'2026-11-15',window_end:'2027-01-29',unmatched_model_names:['Alpha Missing','Beta Missing'],source_last_sync:'2026-12-30T08:00:00Z'}];

let staffRows=[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Alex Rivera'}];
let syncResponseBody={mode:'staff',result:'ok',counts:{received:116,upserted:116,skipped:0,removed:0}};
let syncStatus=200;
let fetchLog=[];
globalThis.fetch=async(url,opts)=>{
 fetchLog.push({url,opts});
 if(url.includes('/auth/v1/token?grant_type=password'))return json(200,{access_token:'h.'+Buffer.from(JSON.stringify({sub:'uid-1',role:'authenticated'})).toString('base64url')+'.s',refresh_token:'r'});
 if(url.includes('/rest/v1/ccm_staff?select=role,enabled,display_name'))return json(200,staffRows);
 if(url.includes('/functions/v1/ccm-calendar-sync'))return json(syncStatus,syncResponseBody);
 if(url.includes('/rest/v1/ccm_model_calendar_events'))return json(200,DECEMBER_EVENTS);
 if(url.includes('/rest/v1/ccm_model_calendar_complaints'))return json(200,DECEMBER_COMPLAINTS);
 if(url.includes('/rest/v1/ccm_model_calendar_notes'))return json(200,DECEMBER_NOTES);
 if(url.includes('/rest/v1/ccm_model_calendar_sync_log'))return json(200,SYNC_LOG);
 if(url.includes('/rest/v1/ccm_model_calendar_state'))return json(200,[{id:1,last_ok_sync_at:new Date().toISOString()}]);
 return json(200,[]);
};

await import(pathToFileURL(path.resolve(root,'src','app.js')).href);
const transport=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);

function fire(type,ev){for(const fn of listeners[type]||[])fn(ev)}
function clickNav(routeId){fire('click',{target:{closest:sel=>String(sel).startsWith('[data-page]')?{dataset:{page:routeId}}:null}})}
// Combined attribute selectors must be matched by substring, not prefix.
function attrClick(attr,dataset){fire('click',{target:{closest:sel=>String(sel).includes('['+attr+']')?{dataset}:null}})}
function attrChange(dataset,extra={}){fire('change',{target:{dataset,...extra,hasAttribute:()=>false}})}
function attrInput(dataset,extra={}){fire('input',{target:{dataset,...extra,hasAttribute:()=>false}})}
const html=()=>appEl.innerHTML;
const flush=ms=>new Promise(r=>setTimeout(r,ms||150));

async function signInAs(role){
 await transport.logout().catch(()=>{});await flush();
 staffRows=[{user_id:'uid-1',role,enabled:true,display_name:'Alex Rivera'}];
 await transport.login('a@b.c','pw');await flush();
 clickNav('model-calendar');
 await flush(400);
}

test('T-MC01 signed-out visitors never see the model calendar',async()=>{
 await transport.logout().catch(()=>{});await flush();
 clickNav('model-calendar');
 assert.ok(!html().includes('Refresh now'),'no refresh button signed out');
 assert.ok(!html().includes('Model Calendar')||html().includes('Sign in'),'gate only');
});

test('T-MC02 admin sees the page with KPI cards, filters, grid and sync bar',async()=>{
 await signInAs('admin');
 const h=html();
 assert.ok(h.includes('data-mc-refresh'),'refresh button present');
 assert.ok(h.includes('Last synced'),'sync bar present');
 assert.ok(h.includes('data-mc-toggle="events"'),'events filter present');
 assert.ok(h.includes('mc-day'),'calendar grid rendered');
 assert.ok(h.includes('automatic'),'sync trigger chip shown');
});

test('T-MC03 KPI cards show the mirrored December record counts',async()=>{
 await signInAs('admin');
 const h=html();
 // Expected counts use the app's own local-date logic (complaint timestamps convert
 // to the viewer's local date; events/notes use their date columns directly).
 const localKey=d=>{const x=new Date(d);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')};
 const ym=TODAY.getFullYear()+'-'+String(TODAY.getMonth()+1).padStart(2,'0');
 const inMonth=k=>String(k).startsWith(ym);
 const nE=DECEMBER_EVENTS.filter(r=>inMonth(r.event_date)).length;
 const nC=DECEMBER_COMPLAINTS.filter(r=>inMonth(localKey(r.complaint_at))).length;
 const nN=DECEMBER_NOTES.filter(r=>inMonth(r.note_date)).length;
 assert.ok(h.includes('>'+nE+'<'),'KPI events = '+nE);
 assert.ok(h.includes('>'+nC+'<'),'KPI complaints = '+nC);
 assert.ok(h.includes('>'+nN+'<'),'KPI notes = '+nN);
});

test('T-MC04 unmatched items carry the Model not matched chip and list',async()=>{
 await signInAs('admin');
 const h=html();
 assert.ok(h.includes('Model not matched'),'unmatched chip rendered');
 assert.ok(h.includes('2 model name(s) not matched'),'unmatched names summary from sync log');
 assert.ok(h.includes('Alpha Missing'),'unmatched name listed for sheet fixes');
});

test('T-MC05 month navigation and Today work',async()=>{
 await signInAs('admin');
 attrClick('data-mc-next',{mcNext:'1'});
 await flush(50);
 const next=new Date(TODAY.getFullYear(),TODAY.getMonth()+1,1);
 assert.ok(html().includes(next.toLocaleDateString("en-GB",{month:"long"})),'next month rendered');
 attrClick('data-mc-today',{mcToday:'1'});
 await flush(50);
 assert.ok(html().includes('item(s)'),'day detail rendered after Today');
});

test('T-MC06 filters: hiding events removes event chips from the grid',async()=>{
 await signInAs('admin');
 const before=html();
 assert.ok(before.includes('mc-chip events'),'event chips shown initially');
 attrChange({mcToggle:'events'},{type:'checkbox',checked:false});
 await flush(50);
 const after=html();
 assert.ok(!after.includes('mc-chip events'),'event chips removed when the filter is off');
 assert.ok(after.includes('mc-chip complaints'),'other categories unaffected');
 attrChange({mcToggle:'events'},{type:'checkbox',checked:true});
 await flush(50);
});

test('T-MC07 refresh-now happy path calls the sync function and toasts',async()=>{
 await signInAs('admin');
 fetchLog.length=0;
 attrClick('data-mc-refresh',{mcRefresh:'1'});
 await flush(300);
 const calls=fetchLog.filter(f=>f.url.includes('/functions/v1/ccm-calendar-sync'));
 assert.ok(calls.length>=1,'sync function called');
 assert.ok(html().includes('Last synced'),'page still rendered after refresh');
});

test('T-MC08 refresh already_running surfaces a visible busy message',async()=>{
 await signInAs('admin');
 syncResponseBody={mode:'staff',result:'already_running'};
 attrClick('data-mc-refresh',{mcRefresh:'1'});
 await flush(300);
 assert.ok(html().includes('already running')||html().includes('already in progress'),'busy message shown');
 syncResponseBody={mode:'staff',result:'ok',counts:{received:116,upserted:116,skipped:0,removed:0}};
});

test('T-MC09 refresh failure shows an error state, never a silent success',async()=>{
 await signInAs('admin');
 syncStatus=502;
 syncResponseBody={error:'The V2 calendar feed could not be reached.'};
 attrClick('data-mc-refresh',{mcRefresh:'1'});
 await flush(300);
 assert.ok(html().includes('could not be reached'),'error surfaced');
 syncStatus=200;
 syncResponseBody={mode:'staff',result:'ok',counts:{received:116,upserted:116,skipped:0,removed:0}};
});

test('T-MC10 complaint timestamps render with a readable local date string',async()=>{
 await signInAs('admin');
 // Pick a day that definitely has a complaint, using the app's local-date logic.
 const localKey=d=>{const x=new Date(d);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')};
 const target=DECEMBER_COMPLAINTS[0];
 const key=localKey(target.complaint_at);
 // data-mc-date is handled by the shared ops handler; match by substring.
 fire('click',{target:{closest:sel=>String(sel).includes('[data-cal-date],[data-mc-date]')||String(sel).includes('[data-mc-date]')?{dataset:{mcDate:key}}:null}});
 await flush(50);
 const h=html();
 assert.ok(h.includes('Complaint '+0),'complaint body rendered on its local date');
 assert.ok(h.includes('item(s)'),'day detail rendered');
});

test('T-MC11 Ticket Calendar remains fully intact alongside the new page',async()=>{
 await signInAs('admin');
 clickNav('calendar');
 await flush(50);
 const h=html();
 assert.ok(h.includes('Ticket calendar'),'ticket calendar page intact');
 assert.ok(h.includes('cal-day'),'ticket calendar grid intact');
 assert.ok(!h.includes('data-mc-refresh'),'no model-calendar controls leaked onto the ticket calendar');
 clickNav('model-calendar');
 await flush(200);
 assert.ok(html().includes('data-mc-refresh'),'model calendar still reachable');
});

test('T-MC12 stale warning appears when the last sync is older than 80 minutes',async()=>{
 await signInAs('admin');
 const old=SYNC_LOG[0];SYNC_LOG[0]={...old,finished_at:new Date(Date.now()-3*3600000).toISOString(),last_ok_sync_at:null};
 attrClick('data-mc-retry',{mcRetry:'1'});
 await flush(300);
 assert.ok(html().includes('80 minutes'),'stale banner shown for an old sync');
 SYNC_LOG[0]=old;
});

let pass=0,fail=0;
for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed, '+(results.length-pass-fail)+' skipped');
process.exit(fail?1:0);
