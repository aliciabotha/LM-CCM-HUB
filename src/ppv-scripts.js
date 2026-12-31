// Scripts section (under PPV): Infloww API explorer + Scripts/Sequences analytics.
// Open to ALL signed-in staff. "Refresh now" is administrator-only, enforced server-side
// (ccm_scripts_is_super_user). Daily snapshots refresh automatically at 00:00 UK time via
// pg_cron; this module shows the last refresh from the server log. The default view loads
// creator statistics automatically on open (stored snapshots first, live per-creator calls
// as fallback) and never fabricates numbers when the provider fails.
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
  models:[],selectedModels:[],modelSearch:'',modelSort:'name',modelSortAsc:true,
  overviewRows:[],overviewLoading:false,overviewError:null,overviewErrors:{},
  expandedModels:[],modelDetails:{},
  lastRefresh:null,lastRefreshError:null,
  refreshing:false,
  // catalog
  catSearch:'',catFamily:'',catGroup:'',catCap:'',catOpen:null,
  // tester
  testerKind:'scripts_stats',testerEndpoint:'direct-messages',testerCreator:'',testerAccount:'',
  testerFilterType:'TAG',testerFilterId:'',testerRefId:'',testerStatsKind:'script',
  testerStart:'',testerEnd:'',testerLimit:'10',
  testerBusy:false,testerResult:null,testerError:null,
  // client
  clientDownloaded:false,
  // directory
  dirAccounts:[],dirCreators:[],dirError:null,
 };
 function R(){render()}

 let dirLoaded=false;
 async function loadDirectory(){
  if(dirLoaded)return;
  dirLoaded=true;
  try{
   const d=window.__ccmPpvDirectory&&Array.isArray(window.__ccmPpvDirectory.accounts)
    ?window.__ccmPpvDirectory:await t.ppvDirectory();
   state.dirAccounts=(d&&Array.isArray(d.accounts)?d.accounts:[]);
   state.dirCreators=(d&&Array.isArray(d.creators)?d.creators:[]);
   state.models=modelChoices();
   state.selectedModels=state.models.map(m=>m.key);
  }catch(err){state.dirError=err.message||'The linked creator directory could not be read.'}
  R();
 }
 function modelChoices(){
  const byId=new Map((state.dirCreators||[]).map(c=>[String(c.id),c]));
  const groups=new Map();
  for(const account of state.dirAccounts||[]){
   if(account.archived_at||!account.external_account_id)continue;
   const key=String(account.creator_id||account.external_account_id);
   const creator=account.creator_id?byId.get(String(account.creator_id)):null;
   const model=groups.get(key)||{key,name:(creator&&creator.display_name)||account.source_name||account.source_username||'Unnamed creator',accountIds:[]};
   const id=String(account.external_account_id);
   if(!model.accountIds.includes(id))model.accountIds.push(id);
   groups.set(key,model);
  }
  return [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name));
 }
 function modelStats(model){
  const rows=(state.overviewRows||[]).filter(r=>model.accountIds.includes(String(r.infloww_creator_id)));
  const scripts=rows.filter(r=>r.kind==='script');
  const source=scripts.length?scripts:rows.filter(r=>r.kind==='tag');
  if(!source.length)return {available:false,send_count:null,pay_used_count:null,purchase_count:null,revenue_cents:null};
  return {available:true,send_count:source.reduce((n,r)=>n+Number(r.send_count||0),0),pay_used_count:source.reduce((n,r)=>n+Number(r.pay_used_count||0),0),purchase_count:source.reduce((n,r)=>n+Number(r.purchase_count||0),0),revenue_cents:source.reduce((n,r)=>n+Number(r.revenue_cents||0),0)};
 }
 function sumStats(rows){
  const available=rows.filter(r=>r.available);
  return {available:available.length>0,send_count:available.reduce((n,r)=>n+Number(r.send_count||0),0),pay_used_count:available.reduce((n,r)=>n+Number(r.pay_used_count||0),0),purchase_count:available.reduce((n,r)=>n+Number(r.purchase_count||0),0),revenue_cents:available.reduce((n,r)=>n+Number(r.revenue_cents||0),0)};
 }
 function metric(v,format='number'){return v===null||v===undefined?'—':format==='money'?moneyCents(v):int(v)}

 // ---------- loaders ----------
 async function loadRoster(){
  state.lastRefreshError=null;
  try{
   const log=await t.ppvScriptsSnapshots('log');
   state.lastRefresh=Array.isArray(log&&log.rows)&&log.rows.length?log.rows[0]:null;
  }catch(err){state.lastRefreshError=err.message||'Refresh log could not be read.'}
  R();
 }
 async function refreshNow(){
  if(state.refreshing)return;
  state.refreshing=true;R();
  try{
   const body=await t.ppvScriptsRefresh();
   toast('Refresh finished: '+((body&&body.creators_ok)||0)+' creator(s) ok'+(((body&&body.creators_failed)||0)?', '+body.creators_failed+' failed':'')+'.');
   state.lastRefresh={started_at:body&&body.started_at,finished_at:body&&body.finished_at,trigger:'manual',creators_total:body&&body.creators_total,creators_ok:body&&body.creators_ok,creators_failed:body&&body.creators_failed};
  }catch(err){
   const msg=String(err&&err.message||'');
   toast(/admin/i.test(msg)?'Only administrators can refresh Scripts data.':(msg||'Refresh failed.'));
  }
  state.refreshing=false;
  loadRoster();loadOverview();R();
 }
 async function loadLiveModelStats(model){
  try{
   const results=await Promise.all(model.accountIds.map(async accountId=>{
    const body=await t.ppvScriptsTags(accountId);
    const tags=Array.isArray(body&&body.rows)?body.rows:[];
    const stats=await Promise.all(tags.map(tag=>t.ppvScriptsStats(accountId,'tag',String(tag.id))));
    return {accountId,stats};
   }));
   for(const result of results)for(const body of result.stats){
    const data=(body&&body.data)||body||{};
    if(data&&typeof data==='object')state.overviewRows.push({infloww_creator_id:result.accountId,kind:'tag',send_count:data.sendCount,pay_used_count:data.payUsedCount,purchase_count:data.purchaseCount,revenue_cents:data.revenueAmount});
   }
  }catch(err){state.overviewErrors[model.key]=err.message||'Live creator data could not be loaded.'}
 }
 async function loadOverview(){
  state.overviewLoading=true;state.overviewError=null;state.overviewErrors={};state.overviewRows=[];R();
  try{
   const body=await t.ppvScriptsSnapshots('stats',null,null);
   state.overviewRows=Array.isArray(body&&body.rows)?body.rows:[];
  }catch(err){state.overviewError=err.message||'Creator statistics could not be read.'}
  const missing=state.models.filter(model=>!modelStats(model).available);
  await Promise.all(missing.map(loadLiveModelStats));
  state.overviewLoading=false;
  if(!state.overviewRows.length&&!state.overviewError)state.overviewError='No creator statistics are available yet.';
  R();
 }
 function detailStat(model,scriptId){
  const rows=state.overviewRows.filter(r=>r.kind==='script'&&String(r.ref_id)===String(scriptId)&&model.accountIds.includes(String(r.infloww_creator_id)));
  if(!rows.length)return null;
  return sumStats(rows);
 }
 async function loadModelDetails(model){
  const previous=state.modelDetails[model.key]||{};
  state.modelDetails[model.key]={...previous,loading:true,error:null,tags:[],sequences:[],scripts:[]};R();
  const errors=[];const tags=[];const sequences=[];const scripts=[];
  const directory=await Promise.allSettled(model.accountIds.map(async accountId=>{
   const [tagBody,sequenceBody]=await Promise.all([t.ppvScriptsTags(accountId),t.ppvScriptsSequences(accountId)]);
   const accountTags=Array.isArray(tagBody&&tagBody.rows)?tagBody.rows:[];
   const accountSequences=Array.isArray(sequenceBody&&sequenceBody.rows)?sequenceBody.rows:[];
   tags.push(...accountTags);sequences.push(...accountSequences);
   const filters=[...accountTags.map(row=>['TAG',row.id,row.tagName||row.name||('Tag '+row.id)]),...accountSequences.map(row=>['SEQUENCE',row.id,row.name||('Sequence '+row.id)])];
   const lists=await Promise.allSettled(filters.map(filter=>t.ppvScriptsList(accountId,filter[0],filter[1])));
   lists.forEach((result,index)=>{if(result.status==='fulfilled'){const rows=Array.isArray(result.value&&result.value.rows)?result.value.rows:[];rows.forEach(row=>scripts.push({...row,filterLabel:filters[index][2]}))}else errors.push(result.reason)});
  }));
  directory.forEach(result=>{if(result.status==='rejected')errors.push(result.reason)});
  const uniqueTags=[...new Map(tags.map(row=>[String(row.id),row])).values()];
  const uniqueSequences=[...new Map(sequences.map(row=>[String(row.id),row])).values()];
  const uniqueScripts=[...new Map(scripts.map(row=>[String(row.id),row])).values()];
  state.modelDetails[model.key]={loading:false,error:errors.length&&!uniqueTags.length&&!uniqueSequences.length?'Creator details could not be loaded.':errors.length?'Some creator details could not be loaded.':null,tags:uniqueTags,sequences:uniqueSequences,scripts:uniqueScripts};
  R();
 }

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
  state.testerBusy=true;state.testerError=null;state.testerResult=null;R();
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
  }catch(err){state.testerError=err.message||'The request failed.'}
  state.testerBusy=false;R();
 }
 function testerSummary(){
  const b=state.testerResult;
  if(!b)return '';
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
 function lastRefreshLine(){
  if(state.lastRefreshError)return '<small class="muted">Refresh log unavailable: '+esc(state.lastRefreshError)+'</small>';
  const lr=state.lastRefresh;
  if(!lr)return '<small class="muted">No daily refresh has run yet — snapshots appear after the first 00:00 UK run.</small>';
  return '<small class="muted">Last refresh: '+whenIso(lr.finished_at||lr.started_at)+' · '+esc(lr.trigger==='cron'?'automatic (00:00 UK)':'manual')+' · '+int(lr.creators_ok)+' creator(s) ok'+(lr.creators_failed?', '+int(lr.creators_failed)+' failed':'')+'</small>';
 }
 function detailPanel(model){
  const d=state.modelDetails[model.key];
  if(!d||d.loading)return '<p class="muted">Loading '+esc(model.name)+' details…</p>';
  let out='';
  if(d.error)out+='<div class="note warning"><p>'+esc(d.error)+'</p>'+btn('Retry details','data-ps-detail-retry="'+esc(model.key)+'"','small')+'</div>';
  out+='<div class="inline"><span class="badge gray">'+d.tags.length+' tags</span><span class="badge gray">'+d.sequences.length+' sequences</span><span class="badge gray">'+d.scripts.length+' scripts</span></div>';
  if(d.tags.length)out+='<h3>Tags</h3><p>'+d.tags.map(row=>'<span class="badge">'+esc(row.tagName||row.name||row.id)+'</span>').join(' ')+'</p>';
  if(d.sequences.length)out+='<h3>Sequences</h3><p>'+d.sequences.map(row=>'<span class="badge">'+esc(row.name||row.id)+'</span>').join(' ')+'</p>';
  if(d.scripts.length)out+='<h3>Scripts</h3><div class="tablewrap"><table><thead><tr><th>Script</th><th>Group</th><th>Sends</th><th>Paid sends</th><th>Purchases</th><th>Revenue</th></tr></thead><tbody>'+d.scripts.map(script=>{const st=detailStat(model,script.id);return '<tr><td><strong>'+esc(script.name||('Script '+script.id))+'</strong></td><td>'+esc(script.filterLabel||'—')+'</td><td>'+metric(st&&st.send_count)+'</td><td>'+metric(st&&st.pay_used_count)+'</td><td>'+metric(st&&st.purchase_count)+'</td><td>'+metric(st&&st.revenue_cents,'money')+'</td></tr>'}).join('')+'</tbody></table></div>';
  if(!d.tags.length&&!d.sequences.length&&!d.scripts.length&&!d.error)out+='<p class="empty compact">No tag, sequence, or script details were returned for this creator.</p>';
  return out;
 }
 function toggleModel(key){
  if(state.expandedModels.includes(key)){state.expandedModels=state.expandedModels.filter(id=>id!==key);R();return}
  state.expandedModels=[...state.expandedModels,key];
  const model=state.models.find(row=>row.key===key);
  if(model&&!state.modelDetails[key])loadModelDetails(model);else R();
 }
 function analyticsTab(){
  const selected=state.models.filter(model=>state.selectedModels.includes(model.key));
  const totals=sumStats(selected.map(modelStats));
  const query=state.modelSearch.trim().toLowerCase();
  const rows=state.models.filter(model=>!query||model.name.toLowerCase().includes(query)).sort((a,b)=>{
   const av=state.modelSort==='name'?a.name.toLowerCase():Number(modelStats(a)[state.modelSort]||0);
   const bv=state.modelSort==='name'?b.name.toLowerCase():Number(modelStats(b)[state.modelSort]||0);
   const result=av<bv?-1:av>bv?1:0;return state.modelSortAsc?result:-result;
  });
  let body='<section class="panel"><div class="inline"><strong>Creator performance</strong><span class="muted">All creators load automatically. Select creators to focus the totals.</span></div><div class="inline" style="margin-top:12px"><label class="search-label">Search creators<input class="search" data-ps-model-search placeholder="Search by name…" value="'+esc(state.modelSearch)+'"></label><label>Sort by<select data-ps-model-sort><option value="name" '+(state.modelSort==='name'?'selected':'')+'>Name</option><option value="send_count" '+(state.modelSort==='send_count'?'selected':'')+'>Sends</option><option value="pay_used_count" '+(state.modelSort==='pay_used_count'?'selected':'')+'>Paid sends</option><option value="purchase_count" '+(state.modelSort==='purchase_count'?'selected':'')+'>Purchases</option><option value="revenue_cents" '+(state.modelSort==='revenue_cents'?'selected':'')+'>Revenue</option></select></label>'+btn(state.modelSortAsc?'Ascending':'Descending','data-ps-model-sort-direction','small')+btn(state.refreshing?'Refreshing…':'Refresh now','data-ps-refresh','small')+'</div>'+lastRefreshLine()+'</section>';
  const perModelErrors=Object.entries(state.overviewErrors||{});
  if(state.overviewError)body+='<section class="panel" style="margin-top:16px"><div class="note warning"><p>'+esc(state.overviewError)+'</p>'+btn('Retry data','data-ps-overview-retry','small')+'</div></section>';
  else if(perModelErrors.length)body+='<section class="panel" style="margin-top:16px"><div class="note warning"><p>'+perModelErrors.map(([key,msg])=>esc(((state.models.find(m=>m.key===key)||{name:key}).name)+': '+msg)).join('<br>')+'</p>'+btn('Retry data','data-ps-overview-retry','small')+'</div></section>';
  body+='<section class="panel" style="margin-top:16px"><div class="kpis">'+kpi('Sends',totals.available?int(totals.send_count):'—','Selected creators','◈')+kpi('Paid sends',totals.available?int(totals.pay_used_count):'—','Selected creators','◈')+kpi('Purchases',totals.available?int(totals.purchase_count):'—','Selected creators','◈')+kpi('Revenue',totals.available?moneyCents(totals.revenue_cents):'—','Selected creators','◈')+'</div></section>';
  body+='<section class="panel" style="margin-top:16px"><div class="inline"><label><input type="checkbox" data-ps-model-all '+(state.selectedModels.length===state.models.length&&state.models.length?'checked':'')+'> Select all creators</label><span class="muted">'+selected.length+' of '+state.models.length+' selected</span></div>';
  if(state.overviewLoading&&!state.models.length)body+='<p class="muted">Loading creators…</p>';
  else if(!rows.length)body+='<p class="empty compact">No creators match this search.</p>';
  else body+='<div class="tablewrap"><table><thead><tr><th></th><th>Creator</th><th>Sends</th><th>Paid sends</th><th>Purchases</th><th>Revenue</th><th></th></tr></thead><tbody>'+rows.map(model=>{const st=modelStats(model);const open=state.expandedModels.includes(model.key);return '<tr data-ps-model-expand="'+esc(model.key)+'" class="'+(open?'active':'')+'"><td><input type="checkbox" data-ps-model-toggle="'+esc(model.key)+'" '+(state.selectedModels.includes(model.key)?'checked':'')+'></td><td><strong>'+esc(model.name)+'</strong></td><td>'+metric(st.send_count)+'</td><td>'+metric(st.pay_used_count)+'</td><td>'+metric(st.purchase_count)+'</td><td>'+metric(st.revenue_cents,'money')+'</td><td><button class="small" data-ps-model-expand="'+esc(model.key)+'">'+(open?'Collapse':'View details')+'</button></td></tr>'+(open?'<tr><td colspan="7"><div class="ppv-endpoint-detail">'+detailPanel(model)+'</div></td></tr>':'')}).join('')+'</tbody></table></div>';
  body+='</section>';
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
  if(e.target&&e.target.dataset&&e.target.dataset.psModelToggle!==undefined)return;
  const el=e.target.closest('[data-ps-tab],[data-ps-refresh],[data-ps-cat-export],[data-ps-cat-search],[data-ps-docs],[data-ps-test-run],[data-ps-client],[data-ps-endpoint],[data-ps-model-expand],[data-ps-model-sort-direction],[data-ps-overview-retry],[data-ps-detail-retry]');
  if(!el)return;
  const d=el.dataset;
  if(d.psModelExpand!==undefined){toggleModel(d.psModelExpand);return}
  if(d.psModelSortDirection!==undefined){state.modelSortAsc=!state.modelSortAsc;R();return}
  if(d.psOverviewRetry!==undefined){loadOverview();return}
  if(d.psDetailRetry!==undefined){const model=state.models.find(row=>row.key===d.psDetailRetry);if(model)loadModelDetails(model);return}
  if(d.psTab!==undefined){state.tab=d.psTab;R();return}
  if(d.psEndpoint!==undefined){const key=d.psEndpoint;state.catOpen=state.catOpen===key?null:key;R();return}
  if(d.psDocs!==undefined){window.open(d.psDocs,'_blank','noopener');return}
  if(d.psRefresh!==undefined){refreshNow();return}
  if(d.psCatExport!==undefined){catalogExport(d.psCatExport);return}
  if(d.psTestRun!==undefined){testerRun();return}
  if(d.psClient!==undefined){download('infloww-client-'+stamp()+'.ts',PPV_TS_CLIENT,'text/plain');toast('TypeScript client downloaded.');return}
 });
 document.addEventListener('change',e=>{
  const d=e.target.dataset;
  if(d.psModelAll!==undefined){state.selectedModels=e.target.checked?state.models.map(model=>model.key):[];R();return}
  if(d.psModelToggle!==undefined){state.selectedModels=e.target.checked?[...new Set([...state.selectedModels,d.psModelToggle])]:state.selectedModels.filter(key=>key!==d.psModelToggle);R();return}
  if(d.psModelSort!==undefined){state.modelSort=e.target.value;R();return}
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
  if(d.psModelSearch!==undefined){state.modelSearch=e.target.value;R();return}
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
  ensure(){const p=[loadDirectory()];if(!state.lastRefresh&&!state.lastRefreshError&&!state._rosterLoaded){state._rosterLoaded=true;p.push(loadRoster())}return Promise.all(p).then(()=>loadOverview())},
  reset(){state.tab='analytics';state.models=[];state.selectedModels=[];state.modelSearch='';state.modelSort='name';state.modelSortAsc=true;state.overviewRows=[];state.overviewLoading=false;state.overviewError=null;state.overviewErrors={};state.expandedModels=[];state.modelDetails={};state.lastRefresh=null;state.lastRefreshError=null;state.refreshing=false;state.catOpen=null;state._rosterLoaded=false;state.testerResult=null;state.testerError=null;state.testerBusy=false;state.dirAccounts=[];state.dirCreators=[];state.dirError=null;dirLoaded=false},
  __state:()=>state,
  __set(){},
 };
}
