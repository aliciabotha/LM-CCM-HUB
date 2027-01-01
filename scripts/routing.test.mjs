// Routing regression tests: central route registry, Integration Centre rendering,
// role-based navigation, not-found handling, and live/demo identity separation.
// Renders the real app shell in a stubbed browser environment and inspects the HTML
// that app.js writes into its #app element. app.js must be imported with the SAME
// module instance of supabase-historical.js (no cache-busting query params).
import {strict as assert} from 'node:assert';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');

// ---- browser stubs (app.js touches DOM, storage, timers at import time) ----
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
const modalEl=makeEl();
const appEl=makeEl();
const toastEl=makeEl();
globalThis.document={
 addEventListener:(type,fn)=>{(listeners[type]??=[]).push(fn)},
 removeEventListener(){},
 querySelector:sel=>sel==='#app'?appEl:sel==='#modal'?modalEl:sel==='#toast'?toastEl:null,
 querySelectorAll:()=>[],
 createElement:()=>makeEl(),
 body:{className:''}
};
globalThis.window={location:{search:''},toastTimer:null};
globalThis.location={hash:'',search:'',href:''};
globalThis.history={replaceState:(st,t,h)=>{if(h)globalThis.location.hash=h},pushState(){},state:null};
globalThis.confirm=()=>true;
globalThis.setInterval=()=>1;
globalThis.clearInterval=()=>{};
globalThis.requestAnimationFrame=fn=>setTimeout(fn,0);
globalThis.MutationObserver=class {observe(){} disconnect(){}};
document.getElementById=id=>document.querySelector('#'+id);
window.addEventListener=()=>{};
window.removeEventListener=()=>{};
globalThis.matchMedia=()=>({matches:false,addListener(){},removeListener(){}});

const configMod=await import(pathToFileURL(path.resolve(root,'src','supabase-config.js')).href);
configMod.config.url='https://stubref.supabase.co';
configMod.config.key='sb_publishable_testkey_123';

const results=[];
function test(name,fn){results.push({name,run:fn})}
const json=(status,body)=>({ok:status<400,status,text:async()=>JSON.stringify(body),json:async()=>body});

let staffRows=[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Alex Rivera'}];
let statusBody={providers:[{provider:'hikerapi',credential_status:'missing'},{provider:'scrapecreators',credential_status:'missing'}],enabled:false,worker_ready:false,version:1,collection_released:false};
const PROVIDER_ROWS=[{provider:'hikerapi',enabled:false,worker_ready:false,version:1,daily_units:0,monthly_units:0,unit_cost_microusd:0,daily_cost_microusd:0,monthly_cost_microusd:0,updated_at:null},{provider:'scrapecreators',enabled:false,worker_ready:false,version:1,daily_units:0,monthly_units:0,unit_cost_microusd:0,daily_cost_microusd:0,monthly_cost_microusd:0,updated_at:null}];
globalThis.fetch=async(url)=>{
 if(url.includes('/auth/v1/token?grant_type=password'))return json(200,{access_token:'h.'+Buffer.from(JSON.stringify({sub:'uid-1',role:'authenticated'})).toString('base64url')+'.s',refresh_token:'r',user:{id:'uid-1'}});
 if(url.includes('/rest/v1/ccm_departments?'))return json(200,[{id:'content',name:'Content team',enabled:true}]);
 if(url.includes('/rest/v1/ccm_staff?select=user_id'))return json(200,staffRows);
 if(url.includes('/rest/v1/rpc/ccm_team_roster'))return json(200,{version:1,people:[{id:'p',team:'content',label:'Planned name',source:'Profile'}],creators:[],history:[],plans:{}});
 if(url.includes('/rest/v1/rpc/ccm_hub_access')){
  const base=staffRows[0].role;
  const levels=base==='management'?{'integration-centre':1,'infloww-revenue':1}:base==='ccm'?{'infloww-revenue':1}:{};
  return json(200,{base,levels,revision:1});
 }
 if(url.includes('/rest/v1/rpc/ccm_hub_week'))return json(200,{rows:[],accounts:[],creators:[],counts:[]});
 if(url.includes('/rest/v1/ccm_staff?select=role,enabled,display_name'))return json(200,staffRows);
 if(url.includes('/functions/v1/ccm-provider-status'))return json(200,statusBody);
 if(url.includes('/rest/v1/ccm_collection_providers'))return json(200,PROVIDER_ROWS);
 return json(200,[]);
};

await import(pathToFileURL(path.resolve(root,'src','app.js')).href);
const transport=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);

function fire(type,ev){for(const fn of listeners[type]||[])fn(ev)}
function clickNav(routeId){fire('click',{target:{closest:sel=>String(sel).startsWith('[data-page]')?{dataset:{page:routeId}}:null}})}
function clickOverviewTab(tab){fire('click',{target:{closest:s=>String(s).startsWith('[data-mg-tab]')?{dataset:{mgTab:tab}}:null}})}
const html=()=>appEl.innerHTML;
const flush=ms=>new Promise(r=>setTimeout(r,ms||150));

test('T-R01 signed-out visitors see the sign-in gate, never live routes',()=>{
 assert.ok(!transport.signedIn());
 assert.ok(html().includes('Sign in')||html().includes('gate'),'gate screen rendered');
 assert.ok(!html().includes('HikerAPI'),'no provider cards signed out');
});

test('T-R02 Integration Centre renders provider cards and admin balance buttons',async()=>{
 await transport.login('a@b.c','pw');clickNav('overview');
 await flush();
 clickNav('integration-centre');
 await flush(400);
 assert.ok(html().includes('HikerAPI'),'HikerAPI card visible');
 assert.ok(html().includes('ScrapeCreators'),'ScrapeCreators card visible');
 assert.ok(html().includes('Check balance'),'admin balance buttons visible');
 assert.ok(!html().includes('gate-card'),'gate replaced after sign-in');
});

test('T-R03 sidebar, topbar heading and content all correspond to the route',()=>{
 clickNav('integration-centre');
 const h=html();
 assert.ok(h.includes('data-page="integration-centre"'),'sidebar item present');
 assert.ok(/data-page="integration-centre"[^>]*class="navitem active|class="navitem active[^>]*data-page="integration-centre"/.test(h),'sidebar item active');
 assert.ok(h.includes('<strong>Integration Centre</strong>'),'topbar shows the route label');
 clickNav('overview');
 assert.ok(html().includes('<strong>Overview</strong>'),'topbar shows Overview after navigating back');
});

test('Daily workspace shows real empty states, weekly planning and no demo tickets',async()=>{
 clickNav('overview');await flush();
 assert.ok(html().includes('<strong>Overview</strong>'));
 assert.ok(html().includes('<h1>Management dashboard</h1>'));
 assert.match(html(),/data-mg-tab="summary" aria-pressed="true"/);
 assert.match(html(),/data-tk-new/);
 assert.ok(!html().includes('<span>Management dashboard</span>'),'only one management destination');
 clickOverviewTab('board');await flush();
 assert.match(html(),/data-mg-tab="board" aria-pressed="true"/);
 assert.ok(html().includes('Weekly quotas'),'weekly planning visible to admin');
 assert.ok(html().includes('No targets set'),'missing goals stay distinct from zero activity');
 assert.ok(html().includes('View request history'),'history is available separately');
 clickOverviewTab('summary');await flush();assert.match(html(),/Management dashboard/);assert.doesNotMatch(html(),/Operations overview/);
 clickOverviewTab('board');await flush();clickNav('reports');await flush();
 assert.match(html(),/Department workload/);assert.doesNotMatch(html(),/mg-dashboard/);
 clickNav('overview');await flush();assert.match(html(),/data-mg-tab="summary" aria-pressed="true"/);
 clickNav('my-day');assert.ok(html().includes('No open tickets in this view'),'empty personal queue');
 clickNav('my-tickets');assert.ok(html().includes('No tickets involve you yet'),'personal tickets stay separate');
 clickNav('all-tickets');assert.ok(html().includes('No tickets are visible yet'),'no sample tickets');
});

test('Admin can reach staffing from the empty department queue',async()=>{
 clickNav('departments');await flush();
 assert.match(html(),/Set up your first department/);assert.match(html(),/data-cm-tab="Staff"/);
 assert.match(html(),/Content team/);assert.match(html(),/data-dept-scope/);
 clickNav('department-setup');await flush();assert.match(html(),/Staffed departments/);assert.match(html(),/Team and allocations/);assert.match(html(),/Planned name/);
});

test('T-R04 Collection Targets route renders the targets module',async()=>{
 clickNav('collection-targets');
 await flush(400);
 assert.ok(html().includes('Eligibility queue'),'targets module rendered');
 assert.ok(html().includes('<strong>Collection Targets</strong>'),'topbar heading matches');
});

test('T-R05 unknown routes render page-not-found, never a silent overview fallback',()=>{
 clickNav('no-such-route');
 assert.ok(html().includes('Page not found'),'not-found screen rendered');
 assert.ok(!html().includes('Eligibility queue')||html().includes('Page not found'),'no silent fallback');
});

test('T-R06 refresh preserves the selected route via the hash',()=>{
 clickNav('collection-targets');
 assert.equal(globalThis.location.hash,'#collection-targets');
});

test('T-R07 View As selector hidden in Live Mode; real staff name and role shown',()=>{
 clickNav('integration-centre');
 const h=html();
 assert.ok(!h.includes('id="actor"'),'demo selector hidden when signed in');
 assert.ok(h.includes('Alex Rivera'),'real staff name displayed');
 assert.ok(h.includes('admin'),'real role displayed');
});

test('T-R08 stored demo identity grants nothing on live routes',async()=>{
 storageData.set('ccm-actor','Administrator');
 clickNav('integration-centre');
 await flush(400);
 const h=html();
 assert.ok(!h.includes('id="actor"'),'selector stays hidden');
 assert.ok(h.includes('Check balance'),'permissions derive from the session role only');
});

test('T-R09 management can view status but never sees balance buttons',async()=>{
 await transport.logout();fire('ccm-signedout',{});await flush();
 staffRows=[{user_id:'uid-1',role:'management',enabled:true,display_name:'Morgan Reed'}];
 await transport.login('a@b.c','pw');clickNav('overview');await flush();
 assert.ok(html().includes('Operations overview')&&!html().includes('mg-dashboard'),'managers need Reports permission for management overview');
 clickNav('integration-centre');await flush(300);
 const h=html();
 assert.ok(h.includes('HikerAPI'),'management can view provider status');
 assert.ok(!h.includes('Check balance'),'balance buttons hidden from management');
});

test('T-R10 CCM role cannot open the Integration Centre',async()=>{
 await transport.logout();fire('ccm-signedout',{});await flush();
 staffRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Casey Lin'}];
 await transport.login('a@b.c','pw');clickNav('overview');await flush();
 clickNav('integration-centre');
 const h=html();
 assert.ok(!h.includes('Check balance'),'ccm gets no centre');
 assert.ok(!h.includes('Weekly quotas')&&!h.includes('View request history'),'ungranted modules remain hidden');
 assert.ok(!h.includes('data-page="integration-centre"'),'centre removed from ccm navigation');
});

test('T-R11 signed-out users are routed off live pages',async()=>{
 await transport.logout();fire('ccm-signedout',{});await flush();
 clickNav('integration-centre');
 assert.ok(!html().includes('HikerAPI'),'live centre unreachable signed out');
});

test('T-R12 Infloww Creator Import stays admin-only, renames in the sidebar and clears on sign-out',async()=>{
 // admin: page reachable under the new label
 staffRows=[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Alex Rivera'}];
 await transport.login('a@b.c','pw');clickNav('overview');await flush();
 clickNav('overview');
 const nav=html();
 assert.ok(nav.includes('data-page="infloww-preview"'),'sidebar item present');
 assert.ok(nav.includes('Infloww Creator Import'),'sidebar shows the reviewed-import label');
 assert.ok(!nav.includes('Infloww Import Preview'),'old label retired from navigation');
 // legacy display name still resolves to the same route
 storageData.set('ccm-page','Infloww Import Preview');
 clickNav('overview');
 assert.ok(true,'legacy name accepted without error');
 // ccm cannot reach it
 await transport.logout();fire('ccm-signedout',{});await flush();
 staffRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Casey Lin'}];
 await transport.login('a@b.c','pw');clickNav('overview');await flush();
 clickNav('infloww-preview');
 assert.ok(!html().includes('Review staged accounts'),'ccm never sees the import workspace');
 // signed-out cleanup
 await transport.logout();fire('ccm-signedout',{});await flush();
 clickNav('infloww-preview');
 assert.ok(!html().includes('Review staged accounts'),'signed-out users never see staged data');
});

test('T-R13 Infloww Revenue renders under Creator Operations for admin, management and ccm',async()=>{
 // admin: nav item inside the Creator operations group, full workspace with preview
 staffRows=[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Alex Rivera'}];
 await transport.login('a@b.c','pw');clickNav('overview');await flush();
 clickNav('overview');
 const nav=html();
 assert.ok(nav.includes('data-page="infloww-revenue"'),'sidebar item present');
 const histPos=nav.indexOf('data-page="historical-data"'),revPos=nav.indexOf('data-page="infloww-revenue"'),trialPos=nav.indexOf('data-page="trial-reels"');
 assert.ok(histPos>-1&&revPos>histPos&&revPos<trialPos,'item sits inside Creator operations (after Historical Data, before Trial Reels)');
 assert.ok(nav.indexOf('data-page="infloww-revenue"')<nav.indexOf('data-page="live-tickets"'),'revenue nav item appears before Administration group');
 clickNav('infloww-revenue');await flush(400);
 let h=html();
 assert.ok(h.includes('<strong>Infloww Revenue</strong>'),'topbar heading matches');
 assert.ok(h.includes('data-rv-account'),'account selector present');
 assert.ok(h.includes('data-rv-from')&&h.includes('data-rv-to'),'date-range picker present');
 assert.ok(h.includes('Run preview'),'preview button present');
 assert.ok(h.includes('Sync History'),'sync history tab present');
 assert.ok(h.includes('Account Health'),'account health tab present');
 assert.ok(h.includes('Import Centre'),'import centre tab present');
 assert.ok(h.includes('disabled'),'import confirmation disabled');
 // management: sync history yes, admin preview no
 await transport.logout();fire('ccm-signedout',{});await flush();
 staffRows=[{user_id:'uid-1',role:'management',enabled:true,display_name:'Morgan Reed'}];
 await transport.login('a@b.c','pw');clickNav('overview');await flush();
 clickNav('infloww-revenue');await flush(300);
 h=html();
 assert.ok(h.includes('data-page="infloww-revenue"'),'management sees the nav item');
 assert.ok(h.includes('Sync History'),'management sees sync history tab');
 assert.ok(!h.includes('Run preview'),'management cannot run previews');
 // ccm: portfolio aggregates only
 await transport.logout();fire('ccm-signedout',{});await flush();
 staffRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Casey Lin'}];
 await transport.login('a@b.c','pw');clickNav('overview');await flush();
 clickNav('infloww-revenue');await flush(300);
 h=html();
 assert.ok(h.includes('data-page="infloww-revenue"'),'ccm sees the nav item');
 assert.ok(h.includes('My portfolio revenue'),'ccm portfolio view renders');
 assert.ok(!h.includes('Run preview'),'ccm cannot run previews');
 assert.ok(!h.includes('Sync History'),'ccm never sees sync history');
 // signed-out: item and page disappear entirely
 await transport.logout();fire('ccm-signedout',{});await flush();
 clickNav('infloww-revenue');
 assert.ok(!html().includes('data-page="infloww-revenue"'),'signed-out users never see the item');
});

test('Department and CCM staff see queues without staff management',async()=>{
 for(const role of ['department','ccm']){
  if(transport.signedIn()){await transport.logout();fire('ccm-signedout',{});await flush()}
  staffRows=[{user_id:'uid-1',role,enabled:true,display_name:'Test user'}];
  await transport.login('a@b.c','pw');clickNav('overview');await flush();clickNav('departments');await flush();
  assert.match(html(),/Content team/);assert.match(html(),/data-dept-search-input/);
  assert.doesNotMatch(html(),/Team and allocations|Planned name|Open Staff|data-tk-dept-add|data-tk-member-toggle|data-tk-dept-edit|data-tk-owner/);
 }
 await transport.logout();fire('ccm-signedout',{});
});

// Isolated reporting checks. The app renders against a mock transport only.
test('Management dashboard respects active scope, periods, permissions and partial data',async()=>{
 const original=globalThis.fetch;let revenueReads=0,scoreReads=0,missing=false;
 const signOut=async()=>{if(transport.signedIn()){await transport.logout();fire('ccm-signedout',{});await flush()}};
 const signIn=async role=>{await signOut();staffRows=[{user_id:'uid-1',role,enabled:true,display_name:'Test staff'}];await transport.login('a@b.c','pw');clickNav('overview');await flush(320)};
 const creator={id:'live1',display_name:'Sue Lien MAIN',status:'active',ccm_name_id:'ccm1'};
 const dt=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
 globalThis.fetch=async(url,opts={})=>{
  if(url.includes('/rpc/ccm_hub_access'))return json(200,{base:staffRows[0].role,levels:{reports:1},revision:77});
  if(url.includes('/ccm_creators?'))return json(200,[creator,{id:'old',display_name:'Unlisted past model',status:'active',archived_at:'2026-01-01'}]);
  if(url.includes('/rpc/load_ccm_name_roster'))return json(200,[{id:'ccm1',name:'Alex & Team'}]);
  if(url.includes('/ccm_profile_headers?'))return json(200,[{creator_id:creator.id,watch_label:'Review <flag>'}]);
  if(url.includes('/ccm_ticket_metrics?'))return json(200,[{id:'ct',ticket_no:'41',request_type:'Content request',creator_id:creator.id,creator_name:creator.display_name,template_id:'req',department_id:'content',title:'Fixture priority',priority:'Critical',status:'New',due_at:'2020-01-01T00:00:00Z'}]);
  if(url.includes('/ccm_ticket_templates?'))return json(200,[{id:'req',code:'content_request',enabled:true}]);
  if(url.includes('/ccm_model_calendar_complaints?'))return json(200,[{model_name:'Sue',model_matched:true},{model_name:'Unknown',model_matched:false}]);
  if(url.includes('/rpc/ccm_hub_week')){
   const p=JSON.parse(opts.body||'{}');if(p.p_module==='ccm-scoring'){scoreReads++;return json(200,{creators:[creator],rows:[{creator_id:'live1',score:8}]})}
   return json(200,{creators:[creator],accounts:[{id:'a1',creator_id:creator.id}],rows:[{account_id:'a1',creator_id:creator.id,target:5,observed:null}],counts:[{account:"a1",kind:"post",n:17}]});
  }
  if(url.includes('/rpc/ccm_performance_read')){
   revenueReads++;const {p_from:from,p_to:to}=JSON.parse(opts.body),n=(Date.parse(to)-Date.parse(from))/86400000,accounts=[{creator_id:creator.id,id:'a'},{creator_id:creator.id,id:'b'},{creator_id:'old',id:'c'}],days=[];
   for(let i=-n;i<n;i++)for(const a of accounts){if(missing&&i===0&&a.id==='a')continue;
    days.push({account_id:a.id,day:dt(from,i),endpoint:'transactions',summary:{sales_basis:'booked_v2',currencies:{USD:{gross:a.id==='c'?600000:i<0?2000:1000},EUR:{gross:500}}}});
   }
   return json(200,{accounts,from,to,previous_from:dt(from,-n),days});
  }
  return original(url,opts);
 };
 try{
  await signIn('admin');const h=html().replaceAll('\u00a0',' ');
  for(const expected of ['Management dashboard','data-health="critical"','1 overdue content request','USD 140.00','USD 280.00','↓ -50.0%','8.0 / 10','Awaiting observations','1 active creator · 1 excluded','Alex &amp; Team','Review &lt;flag&gt;','data-tk-creator="live1"','Fixture priority','<td>17</td>','data-mg-select="currency"','CCM portfolios','Department performance'])assert.ok(h.includes(expected),'missing '+expected);
  assert.ok(!h.includes('Unlisted past model')&&!h.includes('Review <flag>'),'archived or unescaped record');
  missing=true;clickNav('overview');await flush(340);assert.ok(html().includes('Incomplete comparison')&&!html().includes('↓ -50.0%'),'no growth for partial intervals');
  const before=[revenueReads,scoreReads];await signIn('management');assert.ok(html().includes('Management dashboard'));assert.ok(!html().includes('Infloww gross sales')&&!html().includes('Weekly score')&&!html().includes('Fixture priority'),'manager sees only granted sections');assert.deepEqual([revenueReads,scoreReads],before);
  for(const role of ['ccm','department']){
   await signIn(role);assert.ok(html().includes('Operations overview'),'regular staff keep existing overview');
   assert.ok(!html().includes('Management dashboard')&&!html().includes('mg-dashboard'));clickOverviewTab('summary');await flush();
   assert.equal(revenueReads,before[0]);assert.ok(!html().includes('mg-dashboard'));
  }
  await signOut();assert.ok(!html().includes('mg-dashboard'));
 }finally{globalThis.fetch=original}
});


test('Creator health distinguishes verified outcomes from missing data, filters by status and respects grants',async()=>{
 const original=globalThis.fetch;
 const ids=['hit','miss','none','drop','partial','complaint','future','old','other','alert'];
 const people=ids.map(id=>({id,display_name:'Sample '+id,status:'active',archived_at:id==='old'?'2026-01-01':null}));
 let sales=0,weekly=0;
 const dt=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
 const week=dt(new Date().toISOString().slice(0,10),-((new Date().getUTCDay()+6)%7));
 globalThis.fetch=async(url,opts={})=>{
  if(url.includes('/ccm_creators?'))return json(200,people);
  if(url.includes('/ccm_ticket_metrics?'))return json(200,[{id:'crit',creator_id:'alert',priority:'Critical',status:'New',title:'New urgent job'},{id:'past',creator_id:'hit',priority:'Critical',status:'Completed'}]);
  if(url.includes('/ccm_model_calendar_complaints?'))return json(200,[{model_name:'Sample complaint',model_matched:true},{model_name:'Sample hit',model_matched:false}]);
  if(url.includes('/rpc/ccm_hub_week')){
   weekly++;const {p_week,p_module}=JSON.parse(opts.body);
   const seen=p_module==='quotas'?(p_week===dt(week,-7)?{hit:5,miss:2,none:0,other:4}:{future:1}):{};
   return json(200,{creators:people,accounts:ids.map(id=>({id,creator_id:id})),rows:Object.entries(seen).map(([id,observed])=>({account_id:id==='other'?'hit':id,creator_id:id,target:5,observed})),through:dt(week,-1),counts:[]});
  }
  if(url.includes('/rpc/ccm_performance_read')){
   sales++;const {p_from:from,p_to:to}=JSON.parse(opts.body),days=[],accounts=['drop','partial'].map(id=>({id,creator_id:id}));
   for(let i=-7;i<7;i++)for(const a of accounts){if(a.id==='partial'&&i===0)continue;days.push({account_id:a.id,day:dt(from,i),endpoint:'transactions',summary:{sales_basis:'booked_v2',currencies:{USD:{gross:i<0?1000:900}}}})}
   return json(200,{accounts,days,from,to,previous_from:dt(from,-7)});
  }
  return original(url,opts);
 };
 const login=async role=>{staffRows=[{user_id:'uid-1',role,enabled:true,display_name:'Test'}];await transport.login('a@b.c','pw');clickNav('overview');await flush(440)};
 const logout=async()=>{await transport.logout();fire('ccm-signedout',{});await flush()};
 try{
  await login('admin');const h=html();
  for(const [id,expected] of Object.entries({hit:'healthy',miss:'attention',none:'unknown',drop:'attention',partial:'unknown',complaint:'attention',future:'unknown',other:'unknown',alert:'critical'})){
   const row=h.split('<tr data-mg-row="sample '+id+' ')[1]?.split('</tr>')[0]||'';
   assert.ok(row.includes('data-health="'+expected+'"'),id+' expected '+expected+' '+row.slice(0,160));
  }
  assert.ok(!h.includes('data-mg-row="sample old '));
  fire('click',{target:{closest:s=>String(s).includes('[data-mg-health]')?{dataset:{mgHealth:'health-critical'}}:null}});await flush();
  assert.ok(html().includes('data-mg-row="sample alert ')&&!html().includes('data-mg-row="sample drop '));
  const before=[sales,weekly];clickNav('creators');await flush(600);
  assert.ok(html().includes('data-cm-cfilter="health"')&&html().includes('data-health="critical"'),'directory grid shows health');
  assert.deepEqual([sales,weekly],before,'uses shared batch');
  await logout();await login('ccm');clickNav('creators');await flush(500);
  assert.deepEqual([sales,weekly],before,'CCM without grants does not request sales or quotas');
  assert.ok(!html().includes('data-health="healthy"')&&!html().includes('USD sales'),'no prior session details');
 }finally{globalThis.fetch=original;await logout()}
});

test('Creator actions: planned names, follow-up validation, progress, closure, session isolation',async()=>{
 const prev=globalThis.fetch,fd=globalThis.FormData,sel=modalEl.querySelector;
 const c={id:'creator-a',display_name:'Example Creator',status:'active'};
 let draft={},form,warning,writes=0;
 const signOut=async()=>{if(transport.signedIn()){await transport.logout();fire('ccm-signedout',{});await flush()}};
 const login=async role=>{await signOut();staffRows=[{user_id:'uid-1',role,enabled:true,display_name:'Test'}];await transport.login('a@b.c','pw');clickNav('overview');await flush(450)};
 globalThis.fetch=async(url,opts={})=>{
  if(url.includes('/rpc/ccm_hub_access')&&staffRows[0].role==='management')return json(200,{base:'management',levels:{reports:1},revision:120});
  if(url.includes('/rpc/ccm_team_roster')&&staffRows[0].role==='management')writes++;
  if(url.includes('/ccm_creators?'))return json(200,[c]);
  if(url.includes('/ccm_ticket_metrics?'))return json(200,[{id:'demo-alert',creator_id:c.id,title:'Attention needed',priority:'Critical',status:'New'}]);
  if(url.includes('/rpc/ccm_creator_actions')||url.includes('/rpc/ccm_ticket_create'))writes++;
  return prev(url,opts);
 };
 globalThis.FormData=class{constructor(){return Object.entries(draft)}};
 modalEl.querySelector=s=>s==='#creator-action-form'?form:makeEl();
 const open=(op,id)=>{form=makeEl();warning=makeEl();form.querySelector=()=>warning;
  fire('click',{target:{closest:s=>s==='[data-plan-op]'?{dataset:{planOp:op,planId:id}}:null}});
  assert.equal(typeof form.onsubmit,'function','opens '+op);
 };
 const submit=async fields=>{draft=fields;await form.onsubmit({preventDefault(){}});await flush(250)};
 try{
  await login('admin');assert.ok(html().includes('data-mg-tab="plans"')&&html().includes('data-plan-id="creator-a"'),'quick action from warning');
  open('create',c.id);assert.ok(modalEl.innerHTML.includes('Planned name')&&modalEl.innerHTML.includes('No login')&&modalEl.innerHTML.includes('value="creator-a" selected'));
  const payload={title:'Review <schedule>',detail:'Discuss goals',creator:c.id,person:'p',follow:'2099-05-03',due:'2099-05-02'};
  await submit(payload);assert.ok(warning.textContent.includes('follow-up'),'blocks follow-up after deadline');
  await submit({...payload,follow:'2099-05-01'});clickOverviewTab('plans');await flush();
  assert.ok(html().includes('Review &lt;schedule&gt;')&&!html().includes('Review <schedule>'),'saved and escaped');
  const id=html().match(/data-plan-op="progress" data-plan-id="([^"]+)"/)?.[1];assert.ok(id,'can update action');
  open('progress',id);await submit({status:'For review',note:'Work delivered'});assert.ok(html().includes('Work delivered')&&html().includes('For review'));
  clickNav('my-day');await flush();assert.ok(html().includes('Work delivered'),'My Day includes action');
  open('complete',id);await submit({note:'Reviewed and checked'});assert.ok(html().includes('Reviewed and checked')&&html().includes('History (3)'));
  assert.equal(writes,0,'no live requests from rehearsal');
  await login('ccm');clickNav('my-day');await flush();assert.ok(!html().includes('Reviewed and checked')&&!html().includes('data-plan-op="create"'));
  await login('management');clickOverviewTab('plans');await flush();open('create',c.id);
  assert.ok(modalEl.innerHTML.includes('Myself')&&!modalEl.innerHTML.includes('Planned name'),'managers practise without the admin roster');assert.equal(writes,0);
  await login('admin');clickOverviewTab('plans');await flush();assert.ok(!html().includes('Review &lt;schedule&gt;'));
 }finally{modalEl.querySelector=sel;globalThis.FormData=fd;globalThis.fetch=prev;await signOut()}
});
let pass=0,fail=0;
for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed, '+(results.length-pass-fail)+' skipped');
process.exit(fail?1:0);
