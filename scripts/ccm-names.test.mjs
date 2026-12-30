// CCM name display tests: the assigned named CCM appears in the creator list column,
// the profile KPI, the assignments panel and the banner for non-admin staff; the
// "no account yet" badge shows only while the roster name has no linked login; a
// linked roster name renders the linked email in its place. Mocked transport.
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
const modalEl=makeEl();const appEl=makeEl();const toastEl=makeEl();const contentEl=makeEl();
globalThis.document={
 addEventListener:(type,fn)=>{(listeners[type]??=[]).push(fn)},
 removeEventListener(){},
 querySelector:sel=>sel==='#app'?appEl:sel==='#modal'?modalEl:sel==='#toast'?toastEl:String(sel)==='.content'?contentEl:null,
 querySelectorAll:()=>[],createElement:()=>makeEl(),body:{className:''}
};
globalThis.window={location:{search:''},toastTimer:null,prompt:()=>'x'};
globalThis.location={hash:'',search:'',href:''};
globalThis.history={replaceState(){},pushState(){},state:null};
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

// ---- fixtures: Khaleel unlinked, Maria linked to a staff login ----
const NAME_KHALEEL='n-khaleel',NAME_MARIA='n-maria';
const CREATOR_A='c-aaaa',CREATOR_B='c-bbbb';
let staffDirRows=[{user_id:'uid-admin',role:'admin',enabled:true,display_name:'Alex Rivera'},{user_id:'uid-maria',role:'ccm',enabled:true,display_name:'Maria Linked'}];
let creatorsRows=[
 {id:CREATOR_A,display_name:'Avery Brooks',fin_creator_id:'F1',infloww_creator_id:null,status:'active',archived_at:null,created_at:'2026-12-01T00:00:00Z',updated_at:'2026-12-01T00:00:00Z',ccm_name_id:NAME_KHALEEL,ccm_name_assigned_at:'2026-12-02T00:00:00Z'},
 {id:CREATOR_B,display_name:'Sienna Vale',fin_creator_id:'F2',infloww_creator_id:null,status:'active',archived_at:null,created_at:'2026-12-01T00:00:00Z',updated_at:'2026-12-01T00:00:00Z',ccm_name_id:NAME_MARIA,ccm_name_assigned_at:'2026-12-03T00:00:00Z'},
];
let rosterRows=[
 {id:NAME_KHALEEL,name:'Khaleel',user_id:null,linked_display_name:null,linked_email:null,assigned_creators:1,created_at:'2026-12-01T00:00:00Z'},
 {id:NAME_MARIA,name:'Maria',user_id:'uid-maria',linked_display_name:'Maria Linked',linked_email:'maria@example.com',assigned_creators:1,created_at:'2026-12-01T00:00:00Z'},
];
let membershipsRows=[];let accountsRows=[];let auditRows=[];let rejectionsRows=[];let obsRows=[];let reportRows=[];let iwRows=[];
let staffSessionRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Maria Linked'}];

globalThis.fetch=async(url,opts)=>{
 if(url.includes('/auth/v1/token?grant_type=password'))return json(200,{access_token:'h.'+Buffer.from(JSON.stringify({sub:'uid-1',role:'authenticated'})).toString('base64url')+'.s',refresh_token:'r'});
 if(url.includes('/rest/v1/ccm_staff?select=role,enabled,display_name'))return json(200,staffSessionRows);
 if(url.includes('/rest/v1/ccm_staff?'))return json(200,staffDirRows);
 if(url.includes('/rest/v1/rpc/load_ccm_name_roster'))return json(200,rosterRows);
 if(url.includes('/rest/v1/ccm_creators?'))return json(200,creatorsRows);
 if(url.includes('/rest/v1/ccm_creator_memberships?'))return json(200,membershipsRows);
 if(url.includes('/rest/v1/ccm_social_accounts?'))return json(200,accountsRows);
 if(url.includes('/rest/v1/ccm_social_mapping_rejections?'))return json(200,rejectionsRows);
 if(url.includes('/rest/v1/ccm_audit_events?'))return json(200,auditRows);
 if(url.includes('/rest/v1/ccm_account_observations?'))return json(200,obsRows);
 if(url.includes('/rest/v1/ccm_import_reports?'))return json(200,reportRows);
 if(url.includes('/rest/v1/ccm_infloww_accounts?'))return json(200,iwRows);
 if(url.includes('/functions/v1/staff-invite'))return json(200,{staff:staffDirRows.map(s=>({...s,email:(s.display_name||'staff').toLowerCase().replace(/\s+/g,'.')+'@example.com',invite_status:'active'}))});
 return json(200,[]);
};

await import(pathToFileURL(path.resolve(root,'src','app.js')).href);
const transport=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);

const flush=ms=>new Promise(r=>setTimeout(r,ms||200));
const html=()=>appEl.innerHTML+contentEl.innerHTML;
function fireClick(attr,value){const key=attr.replace(/^\[data-/,'').replace(/\]$/,'').replace(/-([a-z])/g,(m,c)=>c.toUpperCase());for(const fn of listeners.click||[])fn({target:{closest:sel=>String(sel).includes('['+attr.replace(/^\[|\]$/g,'')+']')?{dataset:{[key]:value}}:null}})}

async function signIn(){
 await transport.logout().catch(()=>{});await flush();
 await transport.login('maria@example.com','pw');await flush();
 for(const fn of listeners.click||[])fn({target:{closest:sel=>String(sel).startsWith('[data-page]')?{dataset:{page:'creators'}}:null}});
 await flush(600);
}

test('T-CN01 creator list shows the assigned CCM name for both models',async()=>{
 await signIn();
 const h=html();
 assert.ok(h.includes('Khaleel'),'Khaleel shown on his model row');
 assert.ok(h.includes('Maria'),'Maria shown on her model row');
 assert.ok(h.includes('no account yet'),'unlinked placeholder badge present');
});

test('T-CN02 unlinked name shows the amber badge with no email line',async()=>{
 await signIn();
 const h=html();
 const row=rowFor(h,CREATOR_A);
 assert.ok(row.includes('no account yet'),'Khaleel row carries the unlinked badge');
 assert.ok(!row.includes('maria@example.com'),'no email leaked onto an unlinked row');
});

function rowFor(h,creatorId){
 const start=h.indexOf('data-cm-expand="'+creatorId+'"');
 if(start<0)return '';
 const end=h.indexOf('</tr>',start);
 return h.slice(start,end);
}

test('T-CN03 linked name replaces the placeholder with the linked email',async()=>{
 await signIn();
 const h=html();
 const row=rowFor(h,CREATOR_B);
 assert.ok(row.includes('linked'),'linked badge shown');
 assert.ok(row.includes('maria@example.com'),'linked email replaces the placeholder');
 assert.ok(!row.includes('no account yet'),'no unlinked badge on the linked row');
});

test('T-CN04 profile banner and assignments panel show the named CCM to non-admin staff',async()=>{
 await signIn();
 // Open Avery's profile (Khaleel, unlinked) — expand row click opens the profile.
 const h=html();
 fireClick('[data-cm-open]',CREATOR_A);
 await flush(100);
 const p=html();
 assert.ok(p.includes('Named CCM:'),'profile banner rendered for a non-admin');
 assert.ok(p.includes('Khaleel'),'banner names Khaleel');
 assert.ok(p.includes('no account yet'),'banner shows the awaiting-login badge');
 assert.ok(p.includes('CCM assignments'),'assignments panel present');
 assert.ok(p.includes('named'),'named role row present in assignments');
});

test('T-CN05 profile KPI names the assigned CCM',async()=>{
 await signIn();
 const p=html();
 assert.ok(p.includes('Assigned CCMs'),'KPI card present');
 const kpiSeg=p.slice(p.indexOf('Assigned CCMs'),p.indexOf('Assigned CCMs')+400);
 assert.ok(kpiSeg.includes('Khaleel'),'KPI shows the assigned person, not just a count');
});

test('T-CN06 roster table still lists names with assigned-model counts',async()=>{
 await signIn();
 // Staff tab is admin-only; use the admin session rows for the roster check.
 staffSessionRows=[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Alex Rivera'}];
 await transport.logout().catch(()=>{});await flush();
 await transport.login('a@b.c','pw');await flush();
 await flush(600);
 for(const fn of listeners.click||[]){
  fn({target:{closest:sel=>String(sel).includes('[data-cm-tab]')?{dataset:{cmTab:'Staff'}}:null}});
 }
 await flush(100);
 const h=html();
 assert.ok(h.includes('CCM names'),'roster panel present');
 assert.ok(h.includes('Khaleel')&&h.includes('Maria'),'both names listed');
 assert.ok(h.includes('No account yet'),'roster marks unlinked names');
 staffSessionRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Maria Linked'}];
});

let pass=0,fail=0;
for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed, '+(results.length-pass-fail)+' skipped');
process.exit(fail?1:0);
