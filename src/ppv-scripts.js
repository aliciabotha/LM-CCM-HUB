// Scripts section (under PPV): Infloww API explorer + Scripts/Sequences analytics.
// Open to ALL signed-in staff. "Refresh now" is administrator-only, enforced server-side
// (ccm_scripts_is_super_user). Daily snapshots refresh automatically at 00:00 UK time via
// pg_cron; this module shows the last refresh from the server log. Mock mode: when the
// provider is unreachable (missing credentials) the section stays fully explorable with
// clearly-labelled sample data — never silently mixed with live results.
import * as t from './supabase-historical.js';
import {CATALOG,NOTES,CATALOG_GROUPS,CATALOG_GROUP_LABELS} from './ppv-scripts-catalog.js';
import {PPV_TS_CLIENT} from './ppv-scripts-ts-client.js';

function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function kpi(label,value,sub,i=''){
 return '<div class="kpi"><div class="cap">'+esc(label)+'<span>'+(i||'')+'</span></div><div class="value">'+value+'</div><small>'+esc(sub)+'</small></div>';
}
function download(name,data,type){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function stamp(){return new Date().toISOString().replace(/[:.]/g,'-').slice(0,19)}
function moneyCents(v){const n=Number(v);return Number.isFinite(n)?(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'}
function int(v){const n=Number(v);return Number.isFinite(n)?n.toLocaleString('en-US'):'—'}
function whenIso(iso){try{return new Date(iso).toLocaleString('en-GB',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'short'})}catch{return '—'}}

// Row encoding mirrors the generated catalog module.
const F_ID=0,F_FAMILY=1,F_GROUP=2,F_GLABEL=3,F_METHOD=4,F_PATH=5,F_SUMMARY=6,F_BETA=7,F_NOTE=8,F_DOCS=9,F_PARAMS=10,F_RESP=11,F_FMODEL=12,F_FDATE=13,F_FPPIV=14;
const F_GROUP_LABEL=F_GLABEL;
const TABS=[['analytics','Scripts & tags'],['catalog','API explorer'],['tester','API tester'],['client','TypeScript client'],['notes','How the API works']];
const PRO_SUBS=[
 ['direct-messages','Direct message statistics'],
 ['mass-messages','Mass message statistics'],
 ['top-message','Top-selling message'],
 ['direct-messages-chart','Direct message chart'],
 ['mass-messages-chart','Mass message chart'],
];

export function createPpvScripts({render,toast}){
 const state={
  tab:'analytics',
  // analytics
  creatorId:'',creatorName:'',
  tags:null,tagsError:null,tagsSource:null,
  sequences:null,sequencesError:null,sequencesSource:null,
  activeFilterType:'TAG',activeFilterId:'',activeFilterLabel:'',
  scripts:null,scriptsError:null,scriptsSource:null,
  stats:{},// refId -> {kind,state,data}
  snapshots:null,snapshotsError:null,
  lastRefresh:null,lastRefreshError:null,
  refreshing:false,
  // catalog
  catSearch:'',catFamily:'',catGroup:'',catCap:'',catOpen:null,
  // tester
  testerKind:'scripts_stats',testerEndpoint:'direct-messages',testerCreator:'',testerAccount:'',
  testerFilterType:'TAG',testerFilterId:'',testerRefId:'',testerStatsKind:'script',
  testerStart:'',testerEnd:'',testerLimit:'10',
  testerBusy:false,testerResult:null,testerError:null,testerMock:false,
  // client
  clientDownloaded:false,
  // directory
  dirAccounts:[],dirCreators:[],dirError:null,
 };
 function R(){render()}

 // ---------- mock data (clearly labelled; used only when the provider is unreachable) ----------
 const MOCK_LABEL='Sample data — Infloww not connected';
 const MOCK={
  tags:[{id:10001,tagName:'Welcome'},{id:10002,tagName:'Re-engagement'},{id:10003,tagName:'VIP upsell'}],
  sequences:[{id:20001,name:'Welcome sequence',description:'Welcome messages for new fans.'},{id:20002,name:'Winback sequence'}],
  scripts:[{id:30001,name:'Welcome message'},{id:30002,name:'Day 2 follow-up'},{id:30003,name:'VIP offer'}],
  stats:{sendCount:120,payUsedCount:80,purchaseCount:40,revenueAmount:20000},
 };

 let dirLoaded=false;
 async function loadDirectory(){
  if(dirLoaded)return;
  dirLoaded=true;
  if(window.__ccmPpvDirectory&&Array.isArray(window.__ccmPpvDirectory.accounts)){state.dirAccounts=window.__ccmPpvDirectory.accounts;state.dirCreators=window.__ccmPpvDirectory.creators||[];R();return}
  try{
   const d=await t.ppvDirectory();
   state.dirAccounts=(d&&Array.isArray(d.accounts)?d.accounts:[]);
   state.dirCreators=(d&&Array.isArray(d.creators)?d.creators:[]);
  }catch(err){state.dirError=err.message||'The linked creator directory could not be read.'}
  R();
 }
 function creatorChoices(){
  const accounts=state.dirAccounts||[],creators=state.dirCreators||[];
  const byId=new Map((creators||[]).map(c=>[c.id,c]));
  const seen=new Set();const out=[];
  for(const a of (accounts||[])){
   if(a.archived_at||!a.external_account_id)continue;
   const key=String(a.creator_id||a.external_account_id);
   if(seen.has(key))continue;seen.add(key);
   const c=a.creator_id?byId.get(a.creator_id):null;
   out.push({value:String(a.external_account_id),label:(c&&c.display_name)||a.source_name||a.source_username||('Creator '+a.external_account_id)});
  }
  return out.sort((x,y)=>x.label.localeCompare(y.label));
 }

 // ---------- loaders ----------
 async function loadRoster(){
  state.lastRefreshError=null;
  try{
   const log=await t.ppvScriptsSnapshots('log');
   state.lastRefresh=Array.isArray(log&&log.rows)&&log.rows.length?log.rows[0]:null;
  }catch(err){state.lastRefreshError=err.message||'Refresh log could not be read.'}
  R();
 }
 async function loadTags(){
  state.tagsError=null;state.tags=null;state.tagsSource=null;
  if(!state.creatorId){state.tagsError='Choose a creator first.';R();return}
  try{
   const body=await t.ppvScriptsTags(state.creatorId);
   state.tags=(body&&Array.isArray(body.rows)?body.rows:[]);
   state.tagsSource=mockNote(body);
  }catch(err){
   if(isMissingConfig(err)){state.tags=MOCK.tags;state.tagsSource=MOCK_LABEL}
   else{state.tagsError=err.message||'Script tags could not be loaded.';state.tags=[]}
  }
  R();
 }
 async function loadSequences(){
  state.sequencesError=null;state.sequences=null;state.sequencesSource=null;
  if(!state.creatorId){state.sequencesError='Choose a creator first.';R();return}
  try{
   const body=await t.ppvScriptsSequences(state.creatorId);
   state.sequences=(body&&Array.isArray(body.rows)?body.rows:[]);
   state.sequencesSource=mockNote(body);
  }catch(err){
   if(isMissingConfig(err)){state.sequences=MOCK.sequences;state.sequencesSource=MOCK_LABEL}
   else{state.sequencesError=err.message||'Sequences could not be loaded.';state.sequences=[]}
  }
  R();
 }
 async function loadScripts(){
  state.scriptsError=null;state.scripts=null;state.scriptsSource=null;
  if(!state.creatorId||!state.activeFilterId){state.scriptsError='Choose a tag or sequence first.';R();return}
  try{
   const body=await t.ppvScriptsList(state.creatorId,state.activeFilterType,state.activeFilterId);
   state.scripts=(body&&Array.isArray(body.rows)?body.rows:[]);
   state.scriptsSource=mockNote(body);
  }catch(err){
   if(isMissingConfig(err)){state.scripts=MOCK.scripts;state.scriptsSource=MOCK_LABEL}
   else{state.scriptsError=err.message||'Scripts could not be loaded.';state.scripts=[]}
  }
  R();
 }
 async function loadStats(refId,kind){
  if(!state.creatorId||!refId)return;
  state.stats[refId]={kind,state:'loading'};
  R();
  try{
   const body=await t.ppvScriptsStats(state.creatorId,kind,refId);
   state.stats[refId]={kind,state:'ok',data:(body&&body.data)||body};
  }catch(err){
   if(isMissingConfig(err))state.stats[refId]={kind,state:'ok',data:MOCK.stats,mock:true};
   else state.stats[refId]={kind,state:'error',error:err.message||'Statistics could not be loaded.'};
  }
  R();
 }
 async function refreshNow(){
  if(state.refreshing)return;
  state.refreshing=true;R();
  try{
   const body=await t.ppvScriptsRefresh();
   toast('Refresh finished: '+((body&&body.creators_ok)||0)+' creator(s) ok'+(((body&&body.creators_failed)||0)?', '+body.creators_failed+' failed':'')+'.');
   state.lastRefresh={started_at:body&&body.started_at,finished_at:body&&body.finished_at,trigger:'manual',creators_total:body&&body.creators_total,creators_ok:body&&body.creators_ok,creators_failed:body&&body.creators_failed};
   state.snapshots=null;
  }catch(err){
   const msg=String(err&&err.message||'');
   toast(/admin/i.test(msg)?'Only administrators can refresh Scripts data.':(msg||'Refresh failed.'));
  }
  state.refreshing=false;
  loadRoster();R();
 }
 async function loadSnapshots(){
  state.snapshotsError=null;
  try{
   const body=await t.ppvScriptsSnapshots('lists',state.creatorId||null,null);
   state.snapshots=(body&&Array.isArray(body.rows)?body.rows:[]);
  }catch(err){state.snapshotsError=err.message||'Snapshots could not be read.'}
  R();
 }
 function isMissingConfig(err){return err&&err.kind==='missing_config'||/not fully configured/i.test(String(err&&err.message||''))}
 function mockNote(body){return body&&body.note?String(body.note):null}

 // ---------- catalog ----------
 function catalogFiltered(){
  const q=state.catSearch.trim().toLowerCase();
  return CATALOG.filter(c=>{
   if(state.catFamily&&c[F_FAMILY]!==state.catFamily)return false;
   if(state.catGroup&&c[F_GROUP]!==state.catGroup)return false;
   if(state.catCap==='model'&&!c[F_FMODEL])return false;
   if(state.catCap==='date'&&!c[F_FDATE])return false;
   if(state.catCap==='ppv'&&!c[F_FPPIV])return false;
   if(!q)return true;
   return (c[F_PATH]+' '+(c[F_SUMMARY]||'')+' '+c[F_GROUP]+' '+c[F_GROUP_LABEL]).toLowerCase().includes(q);
  });
 }
 function catalogRow(c){
  const open=state.catOpen===c[F_ID]+':'+c[F_PATH];
  const params=c[F_PARAMS]||[];
  let detail='';
  if(open){
   detail='<div class="ppv-endpoint-detail">'
    +(c[F_NOTE]?'<p class="muted"><strong>Notes:</strong> '+esc(c[F_NOTE])+'</p>':'')
    +(params.length?'<h4>Parameters</h4><div class="tablewrap"><table><thead><tr><th>Parameter</th><th>In</th><th>Required</th><th>Description</th></tr></thead><tbody>'
      +params.map(p=>'<tr><td><code>'+esc(p[0])+'</code></td><td>'+esc(p[1])+'</td><td>'+(p[2]?'<span class="badge red">required</span>':'optional')+'</td><td>'+esc(p[3]||'—')+'</td></tr>').join('')
      +'</tbody></table></div>':'<p class="muted">No documented parameters beyond the two headers every request needs (Authorization with the raw API key, x-oid with the Agency OID).</p>')
    +(c[F_RESP]&&c[F_RESP].length?'<h4>Key response fields</h4><p>'+c[F_RESP].map(f=>'<code>'+esc(f)+'</code>').join(' ')+'</p>':'')
    +'<p>'+btn('View documentation','data-ps-docs="'+esc(c[F_DOCS])+'"','small')+'</p></div>';
  }
  return '<tr class="ppv-endpoint-row" data-ps-endpoint="'+esc(c[F_ID]+':'+c[F_PATH])+'" role="button" tabindex="0">'
   +'<td><span class="badge '+(c[F_METHOD]==='GET'?'green':c[F_METHOD]==='POST'?'amber':'gray')+'">'+esc(c[F_METHOD])+'</span> <code>'+esc(c[F_PATH])+'</code></td>'
   +'<td>'+esc(c[F_SUMMARY]||'—')+(c[F_BETA]?' <span class="badge amber">Pro beta</span>':'')+(c[F_FPPIV]?' <span class="badge green">PPV data</span>':'')+'</td>'
   +'<td>'+esc(c[F_GROUP_LABEL])+'</td>'
   +'<td>'+(c[F_FMODEL]?'<span class="badge gray">model</span> ':'')+(c[F_FDATE]?'<span class="badge gray">dates</span>':'')+'</td></tr>'
   +(open?'<tr><td colspan="4">'+detail+'</td></tr>':'');
 }

 // ---------- tester ----------
 async function testerRun(){
  if(state.testerBusy)return;
  state.testerBusy=true;state.testerError=null;state.testerResult=null;state.testerMock=false;R();
  try{
   let body;
   if(state.testerKind==='pro'){
    if(!state.testerAccount.trim()){throw new Error('A numeric OnlyFans account id is required for Pro endpoints (not the Infloww creator id).')}
    const params={};
    if(state.testerStart)params.startDate=state.testerStart;
    if(state.testerEnd)params.endDate=state.testerEnd;
    if(state.testerLimit)params.limit=state.testerLimit;
    body=await t.ppvProTest(state.testerAccount.trim(),state.testerEndpoint,params);
   }else{
    const creatorId=state.testerCreator.trim();
    if(!/^\d{1,20}$/.test(creatorId))throw new Error('A numeric Infloww creator id is required.');
    if(state.testerKind==='scripts_stats'){
     const refId=state.testerRefId.trim();
     if(!/^\d{1,20}$/.test(refId))throw new Error('A numeric script or tag id is required.');
     body=await t.ppvScriptsStats(creatorId,state.testerStatsKind,refId);
    }else{
     const refId=state.testerFilterId.trim();
     if(!/^\d{1,20}$/.test(refId))throw new Error('A numeric tag or sequence id is required.');
     body=await t.ppvScriptsList(creatorId,state.testerFilterType,refId,Number(state.testerLimit)||100,null);
    }
   }
   state.testerResult=body;
  }catch(err){
   if(isMissingConfig(err)){state.testerResult={mock:true,data:MOCK.stats};state.testerMock=true}
   else state.testerError=err.message||'The request failed.';
  }
  state.testerBusy=false;R();
 }
 function testerSummary(){
  const b=state.testerResult;
  if(!b)return '';
  if(b.mock)return '<div class="note"><small>Sample response shown — the Infloww connection is not configured on the server, so no live request was sent.</small></div>';
  const d=(b.data!==undefined?b.data:b.response)||b;
  const rows=[];
  if(d&&typeof d==='object'&&'sendCount' in d){
   rows.push(['Sends',int(d.sendCount)],['Paid sends',int(d.payUsedCount)],['Purchases',int(d.purchaseCount)],['Revenue',moneyCents(d.revenueAmount)]);
  }else if(d&&typeof d==='object'&&Array.isArray(d.list)){
   rows.push(['Rows in page',int(d.list.length)]);
   if(d.hasMore!==undefined)rows.push(['Has more',String(d.hasMore)]);
  }
  if(!rows.length)return '';
  return '<section class="panel" style="margin-top:12px"><h3>Summary</h3>'+rows.map(r=>'<div class="listitem"><span>'+esc(r[0])+'</span><strong>'+esc(r[1])+'</strong></div>').join('')+'</section>';
 }

 // ---------- exports ----------
 function catalogExport(fmt){
  const rows=catalogFiltered();
  const items=rows.map(c=>({id:c[F_ID],family:c[F_FAMILY],group:c[F_GROUP],method:c[F_METHOD],path:c[F_PATH],summary:c[F_SUMMARY],beta:!!c[F_BETA],note:c[F_NOTE]||null,docs:c[F_DOCS],params:(c[F_PARAMS]||[]).map(p=>({name:p[0],in:p[1],required:!!p[2],description:p[3]||null})),response_fields:c[F_RESP]||[]}));
  if(fmt==='json'){download('infloww-catalog-'+stamp()+'.json',JSON.stringify({source:'docs.infloww.com',exported_at:new Date().toISOString(),count:items.length,endpoints:items},null,2),'application/json')}
  else{
   let md='# Infloww API catalog\n\nSource: docs.infloww.com · '+items.length+' endpoints · exported '+new Date().toISOString()+'\n';
   let group='';
   for(const it of items){
    const g=it.group;
    if(g!==group){md+='\n## '+CATALOG_GROUP_LABELS[g]+'\n';group=g}
    md+='\n### '+it.method+' '+it.path+(it.beta?' (Pro beta)':'')+'\n\n'+(it.summary||'')+'\n\n';
    if(it.note)md+='> '+it.note+'\n\n';
    if(it.params&&it.params.length){md+='| Parameter | In | Required | Description |\n|---|---|---|---|\n';for(const p of it.params)md+='| `'+p.name+'` | '+p.in+' | '+(p.required?'yes':'no')+' | '+(p.description||'').replace(/\|/g,'\\|')+' |\n'}
    if(it.response_fields&&it.response_fields.length)md+='\nKey response fields: '+it.response_fields.map(f=>'`'+f+'`').join(', ')+'\n';
    md+='\nDocs: '+it.docs+'\n';
   }
   download('infloww-catalog-'+stamp()+'.md',md,'text/markdown');
  }
  toast('Catalog downloaded ('+items.length+' endpoints).');
 }

 // ---------- rendering ----------
 function btn(txt,attr,cls=''){return '<button class="'+cls+'" '+attr+'>'+txt+'</button>'}
 function tabBar(){
  return '<div class="tabs">'+TABS.map(([id,label])=>'<button data-ps-tab="'+id+'" class="'+(state.tab===id?'active':'')+'">'+label+'</button>').join('')+'</div>';
 }
 function sourceBadge(src){
  if(!src)return '';
  return '<span class="badge amber">'+esc(src)+'</span>';
 }
 function lastRefreshLine(){
  if(state.lastRefreshError)return '<small class="muted">Refresh log unavailable: '+esc(state.lastRefreshError)+'</small>';
  const lr=state.lastRefresh;
  if(!lr)return '<small class="muted">No daily refresh has run yet — snapshots appear after the first 00:00 UK run.</small>';
  return '<small class="muted">Last refresh: '+whenIso(lr.finished_at||lr.started_at)+' · '+esc(lr.trigger==='cron'?'automatic (00:00 UK)':'manual')+' · '+int(lr.creators_ok)+' creator(s) ok'+(lr.creators_failed?', '+int(lr.creators_failed)+' failed':'')+'</small>';
 }
 function creatorSelect(attr){
  const choices=creatorChoices();
  if(!choices.length)return '<p class="muted">The linked creator directory is still loading — open the PPV section once so it can load, then come back.</p>';
  return '<label>Creator<select data-ps-creator="'+attr+'"><option value="">Choose a creator…</option>'
   +choices.map(c=>'<option value="'+esc(c.value)+'" '+(state.creatorId===c.value?'selected':'')+'>'+esc(c.label)+' ('+esc(c.value)+')</option>').join('')
   +'</select></label>';
 }
 function analyticsTab(){
  let body='';
  // creator + refresh header
  body+='<section class="panel">'+creatorSelect('main')
   +'<div class="inline" style="margin-top:8px">'+btn('Load tags & sequences','data-ps-load="both"','primary small')
   +btn(state.refreshing?'Refreshing…':'Refresh now','data-ps-refresh','small')
   +'<span class="muted small">Daily automatic refresh at 00:00 UK time · manual refresh for administrators</span></div>'
   +lastRefreshLine()+'</section>';
  if(state.creatorId){
   const tagsOk=state.tags!==null,seqsOk=state.sequences!==null;
   const filterList=(state.activeFilterType==='TAG'?(state.tags||[]):(state.sequences||[]));
   body+='<section class="panel" style="margin-top:16px"><h2>Filter by '+(state.activeFilterType==='TAG'?'tag':'sequence')+'</h2>';
   if(state.tagsError)body+='<div class="note warning"><p>'+esc(state.tagsError)+'</p>'+btn('Retry','data-ps-load="both"','small')+'</div>';
   else if(!tagsOk)body+='<p class="muted">Loading…</p>';
   else if(!state.tags.length)body+='<p class="empty compact">No tags found for this creator.</p>';
   else body+='<div class="inline">'+filterList.slice(0,40).map(f=>{
     const id=String(f.id);const label=f.tagName||f.name||('id '+id);
     return btn(label,'data-ps-filter="'+state.activeFilterType+':'+esc(id)+':'+esc(label)+'"','small'+(state.activeFilterId===id?' primary':''));
    }).join('')+'</div>';
   if(seqsOk&&state.sequences.length)body+='<p class="muted small">'+state.sequences.length+' sequence(s) available — switch the filter kind to browse them.</p>';
   body+=sourceBadge(state.tagsSource);
   body+='</section>';
   // scripts in the selected tag/sequence
   body+='<section class="panel" style="margin-top:16px"><h2>Scripts in '+(state.activeFilterId?esc(state.activeFilterLabel||state.activeFilterId):'—')+'</h2>';
   if(!state.activeFilterId)body+='<p class="muted">Pick a tag or sequence above.</p>';
   else if(state.scriptsError)body+='<div class="note warning"><p>'+esc(state.scriptsError)+'</p>'+btn('Retry','data-ps-load="scripts"','small')+'</div>';
   else if(state.scripts===null)body+='<p class="muted">Loading scripts…</p>';
   else if(!state.scripts.length)body+='<p class="empty compact">No scripts found inside this '+(state.activeFilterType==='TAG'?'tag':'sequence')+'.</p>';
   else{
    body+='<div class="tablewrap"><table><thead><tr><th>Script</th><th>Id</th><th>Sends</th><th>Paid sends</th><th>Purchases</th><th>Revenue</th><th></th></tr></thead><tbody>'
     +state.scripts.map(s=>{
      const st=state.stats[String(s.id)];
      return '<tr><td><strong>'+esc(s.name||('Script '+s.id))+'</strong></td><td><code>'+esc(String(s.id))+'</code></td><td>'+(st&&st.state==='ok'?int(st.data&&st.data.sendCount):'—')+'</td><td>'+(st&&st.state==='ok'?int(st.data&&st.data.payUsedCount):'—')+'</td><td>'+(st&&st.state==='ok'?int(st.data&&st.data.purchaseCount):'—')+'</td><td>'+(st&&st.state==='ok'?moneyCents(st.data&&st.data.revenueAmount):'—')+'</td><td>'+btn('Load stats','data-ps-stats="'+esc(String(s.id))+':script"','small')+'</td></tr>';
     }).join('')
     +'</tbody></table></div>';
   }
   body+=sourceBadge(state.scriptsSource)+'</section>';
   // tag stats
   if(state.activeFilterType==='TAG'&&state.activeFilterId){
    const st=state.stats[state.activeFilterId];
    body+='<section class="panel" style="margin-top:16px"><h2>Tag statistics — '+esc(state.activeFilterLabel||state.activeFilterId)+'</h2>'
     +(st&&st.state==='ok'
       ?'<div class="kpis">'+kpi('Sends',int(st.data&&st.data.sendCount),'Total times sent','◈')+kpi('Paid sends',int(st.data&&st.data.payUsedCount),'','◈')+kpi('Purchases',int(st.data&&st.data.purchaseCount),'','◈')+kpi('Revenue',moneyCents(st.data&&st.data.revenueAmount),'Converted from cents','◈')+'</div>'
       :btn('Load tag statistics','data-ps-stats="'+esc(state.activeFilterId)+':tag"','small'))
     +'</section>';
   }
  }
  return body;
 }
 function catalogTab(){
  const rows=catalogFiltered();
  const groups=[...new Set(CATALOG.filter(c=>(!state.catFamily||c[F_FAMILY]===state.catFamily)).map(c=>c[F_GROUP]))].sort();
  return '<section class="panel">'
   +'<div class="filters">'
   +'<label>Search<input class="search" placeholder="Path, summary, group…" data-ps-cat-search value="'+esc(state.catSearch)+'"></label>'
   +'<label>Family<select data-ps-cat-family><option value="">Both families</option><option value="pro" '+(state.catFamily==='pro'?'selected':'')+'>API Pro (beta)</option><option value="regular" '+(state.catFamily==='regular'?'selected':'')+'>Regular API</option></select></label>'
   +'<label>Group<select data-ps-cat-group><option value="">All groups</option>'+groups.map(g=>'<option value="'+esc(g)+'" '+(state.catGroup===g?'selected':'')+'>'+esc(CATALOG_GROUP_LABELS[g]||g)+'</option>').join('')+'</select></label>'
   +'<label>Capability<select data-ps-cat-cap><option value="">Any</option><option value="model" '+(state.catCap==='model'?'selected':'')+'>Model/creator filter</option><option value="date" '+(state.catCap==='date'?'selected':'')+'>Date range</option><option value="ppv" '+(state.catCap==='ppv'?'selected':'')+'>PPV purchase data</option></select></label>'
   +'<span class="muted small">'+rows.length+' of '+CATALOG.length+' endpoints</span>'
   +'</div>'
   +'<div class="inline" style="margin-top:8px">'+btn('Download JSON','data-ps-cat-export="json"','small')+btn('Download Markdown','data-ps-cat-export="md"','small')+'</div>'
   +'</section>'
   +'<section class="panel" style="margin-top:16px"><div class="tablewrap"><table><thead><tr><th>Endpoint</th><th>Summary</th><th>Group</th><th>Filters</th></tr></thead><tbody>'
   +rows.slice(0,300).map(catalogRow).join('')
   +'</tbody></table></div>'+(rows.length>300?'<small class="muted">Showing the first 300 of '+rows.length+' matching endpoints — narrow the filters or export the full catalog.</small>':'')+'</section>';
 }
 function testerTab(){
  let form='';
  form+='<label>Request<select data-ps-test-kind><option value="scripts_stats" '+(state.testerKind==='scripts_stats'?'selected':'')+'>Script/Tag statistics (regular API)</option><option value="scripts_list" '+(state.testerKind==='scripts_list'?'selected':'')+'>Scripts list (regular API)</option><option value="pro" '+(state.testerKind==='pro'?'selected':'')+'>Pro engagement (beta)</option></select></label>';
  if(state.testerKind==='pro'){
   form+='<label>OnlyFans account id<input data-ps-test-account placeholder="OnlyFans accountId (numeric)" value="'+esc(state.testerAccount)+'"></label>'
    +'<label>Endpoint<select data-ps-test-endpoint>'+PRO_SUBS.map(([v,l])=>'<option value="'+v+'" '+(state.testerEndpoint===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label>'
    +'<label>Start date (UTC, optional)<input type="date" data-ps-test-start value="'+esc(state.testerStart)+'"></label>'
    +'<label>End date (UTC, optional)<input type="date" data-ps-test-end value="'+esc(state.testerEnd)+'"></label>'
    +'<label>Limit<input type="number" min="1" max="100" data-ps-test-limit value="'+esc(state.testerLimit)+'"></label>';
  }else{
   form+='<label>Infloww creator id<input data-ps-test-creator placeholder="Infloww creatorId (numeric)" value="'+esc(state.testerCreator)+'"></label>';
   if(state.testerKind==='scripts_stats'){
    form+='<label>Kind<select data-ps-test-statskind><option value="script" '+(state.testerStatsKind==='script'?'selected':'')+'>Script statistics</option><option value="tag" '+(state.testerStatsKind==='tag'?'selected':'')+'>Tag statistics</option></select></label>'
     +'<label>Id<input data-ps-test-refid placeholder="scriptId or tagId" value="'+esc(state.testerRefId)+'"></label>';
   }else{
    form+='<label>Filter type<select data-ps-test-filtertype><option value="TAG" '+(state.testerFilterType==='TAG'?'selected':'')+'>TAG</option><option value="SEQUENCE" '+(state.testerFilterType==='SEQUENCE'?'selected':'')+'>SEQUENCE</option></select></label>'
     +'<label>Filter id<input data-ps-test-filterid placeholder="tag id or sequence id" value="'+esc(state.testerFilterId)+'"></label>'
     +'<label>Limit<input type="number" min="1" max="100" data-ps-test-limit value="'+esc(state.testerLimit)+'"></label>';
   }
  }
  let result='';
  if(state.testerBusy)result='<p class="muted">Sending request…</p>';
  else if(state.testerError)result='<div class="note warning"><strong>The request was refused.</strong><p>'+esc(state.testerError)+'</p></div>';
  else if(state.testerResult)result=testerSummary()
   +'<section class="panel" style="margin-top:12px"><h3>Raw response</h3><pre class="ppv-json">'+esc(JSON.stringify(state.testerResult,null,2).slice(0,20000))+'</pre></section>';
  return '<section class="panel"><h2>Interactive tester</h2><p class="muted">Requests run through the hub server with the shared Infloww key; the browser never sees credentials. Errors are explained in plain words.</p>'
   +'<div class="filters">'+form+btn(state.testerBusy?'Sending…':'Send request','data-ps-test-run','primary small')+'</div></section>'
   +result;
 }
 function clientTab(){
  return '<section class="panel"><h2>TypeScript client skeleton</h2><p class="muted">A commented, typed client covering both base URLs, the header requirements, both id types and every catalogued endpoint group. Download it and drop it into your own tooling.</p>'
   +btn('Download TypeScript client','data-ps-client','primary')+'</section>';
 }
 function notesTab(){
  return '<section class="panel"><h2>How the Infloww API works</h2>'
   +NOTES.map(n=>'<div class="listitem"><span>'+esc(n[0])+'</span><strong>'+esc(n[1])+'</strong></div>').join('')
   +'</section>';
 }
 function view(){
  if(!t.signedIn())return '';
  const body={analytics:analyticsTab,catalog:catalogTab,tester:testerTab,client:clientTab,notes:notesTab}[state.tab]||analyticsTab;
  return '<div class="header"><div><h1>Scripts</h1><p>Infloww API explorer and Scripts/Sequences analytics — the full endpoint catalog, live statistics and an interactive tester.</p></div></div>'
   +tabBar()
   +body();
 }

 // ---------- events ----------
 document.addEventListener('click',e=>{
  const el=e.target.closest('[data-ps-tab],[data-ps-load],[data-ps-refresh],[data-ps-filter],[data-ps-stats],[data-ps-cat-export],[data-ps-cat-search],[data-ps-docs],[data-ps-test-run],[data-ps-client],[data-ps-endpoint]');
  if(!el)return;
  const d=el.dataset;
  if(d.psTab!==undefined){state.tab=d.psTab;R();return}
  if(d.psEndpoint!==undefined){const key=d.psEndpoint;state.catOpen=state.catOpen===key?null:key;R();return}
  if(d.psDocs!==undefined){window.open(d.psDocs,'_blank','noopener');return}
  if(d.psLoad!==undefined){
   if(d.psLoad==='both'){loadTags();loadSequences()}
   else if(d.psLoad==='scripts')loadScripts();
   else if(d.psLoad==='snapshots')loadSnapshots();
   return;
  }
  if(d.psRefresh!==undefined){refreshNow();return}
  if(d.psFilter!==undefined){
   const [type,id,...rest]=d.psFilter.split(':');
   state.activeFilterType=type;state.activeFilterId=id;state.activeFilterLabel=rest.join(':');
   state.scripts=null;state.scriptsError=null;state.scriptsSource=null;
   loadScripts();R();return;
  }
  if(d.psStats!==undefined){const [id,kind]=d.psStats.split(':');loadStats(id,kind);return}
  if(d.psCatExport!==undefined){catalogExport(d.psCatExport);return}
  if(d.psTestRun!==undefined){testerRun();return}
  if(d.psClient!==undefined){download('infloww-client-'+stamp()+'.ts',PPV_TS_CLIENT,'text/plain');toast('TypeScript client downloaded.');return}
 });
 document.addEventListener('change',e=>{
  const d=e.target.dataset;
  if(d.psCreator==='main'){
   state.creatorId=e.target.value;
   const c=creatorChoices().find(c=>c.value===state.creatorId);
   state.creatorName=c?c.label:'';
   state.tags=null;state.sequences=null;state.scripts=null;state.stats={};state.activeFilterId='';state.activeFilterLabel='';
   if(state.creatorId){loadTags();loadSequences()}
   R();return;
  }
  if(d.psCatFamily!==undefined){state.catFamily=e.target.value;R();return}
  if(d.psCatGroup!==undefined){state.catGroup=e.target.value;R();return}
  if(d.psCatCap!==undefined){state.catCap=e.target.value;R();return}
  if(d.psTestKind!==undefined){state.testerKind=e.target.value;R();return}
  if(d.psTestEndpoint!==undefined){state.testerEndpoint=e.target.value;R();return}
  if(d.psTestStatskind!==undefined){state.testerStatsKind=e.target.value;R();return}
  if(d.psTestFiltertype!==undefined){state.testerFilterType=e.target.value;R();return}
  if(d.psTestStart!==undefined){state.testerStart=e.target.value;R();return}
  if(d.psTestEnd!==undefined){state.testerEnd=e.target.value;R();return}
 });
 document.addEventListener('input',e=>{
  const d=e.target.dataset;
  if(d.psCatSearch!==undefined){state.catSearch=e.target.value;refreshCatalogTable();return}
  if(d.psTestAccount!==undefined){state.testerAccount=e.target.value;return}
  if(d.psTestCreator!==undefined){state.testerCreator=e.target.value;return}
  if(d.psTestRefid!==undefined){state.testerRefId=e.target.value;return}
  if(d.psTestFilterid!==undefined){state.testerFilterId=e.target.value;return}
  if(d.psTestLimit!==undefined){state.testerLimit=e.target.value;return}
 });
 function refreshCatalogTable(){
  // Light in-place refresh of the catalog rows to keep typing responsive.
  const wrap=document.querySelector('.content .tablewrap table');
  if(!wrap)return;
  const rows=catalogFiltered();
  const tb=wrap.querySelector('tbody');
  if(tb)tb.innerHTML=rows.slice(0,300).map(catalogRow).join('');
  const counter=document.querySelector('.content .filters .muted.small');
  if(counter)counter.textContent=rows.length+' of '+CATALOG.length+' endpoints';
 }

 // ---------- public api ----------
 return {
  view,
  ensure(){loadDirectory();const p=[];if(!state.lastRefresh&&!state.lastRefreshError&&!state._rosterLoaded){state._rosterLoaded=true;p.push(loadRoster())}return Promise.all(p)},
  reset(){state.tab='analytics';state.creatorId='';state.creatorName='';state.tags=null;state.tagsError=null;state.sequences=null;state.sequencesError=null;state.activeFilter='TAG';state.activeFilterId='';state.activeFilterLabel='';state.scripts=null;state.scriptsError=null;state.stats={};state.lastRefresh=null;state.lastRefreshError=null;state.refreshing=false;state.catOpen=null;state._rosterLoaded=false;state.testerResult=null;state.testerError=null;state.testerBusy=false;state.dirAccounts=[];state.dirCreators=[];state.dirError=null;dirLoaded=false},
  __state:()=>state,
  __set(){},
 };
}
