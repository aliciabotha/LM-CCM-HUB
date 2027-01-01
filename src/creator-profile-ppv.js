import {ppvMonthly} from './revenue-performance.js';
// Creator profile sections: Scripts (grouped by tags) and PPV (last 12 completed
// months, fetched month by month), plus the PPV Tech panel (per-creator tech person).
// Rendered inside the Creator Master profile page. All provider reads go through the
// staff-authenticated ccm-ppv-analytics edge function; snapshot-first for Scripts
// (live fallback per account), live monthly windows for PPV. No dummy data anywhere:
// loading, empty, error and "Waiting for PRO" states are always explicit.
import * as t from './supabase-historical.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const int=v=>{if(v===null||v===undefined||v==='')return '—';const n=Number(v);return Number.isFinite(n)?n.toLocaleString('en-US'):'—'};
function money(v){const n=Number(v);return Number.isFinite(n)?(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'}
function moneyMaybe(v){return v===null||v===undefined||v===''?'—':money(v)}
const PRO_NOTE='Waiting for PRO';

function sleep(ms){return new Promise(r=>setTimeout(r,ms))}

export function createCreatorProfilePpv({render,toast,showModal,openForm,label,input,area,btn}){
 const tracking=createSocialTracking();
 const state={
  creatorId:null,accounts:[],generation:0,
  scripts:null,scriptsState:'idle',scriptsError:null,
  ppvMonths:[],ppvState:'idle',ppvError:null,ppvLoadingMonth:null,ppvComplete:false,ppvPage:{mass:0,unlock:0},
  tech:null,techState:'idle',techError:null,
  month:'all',search:'',employee:'',purchase:'',priceMin:'',priceMax:'',from:'',to:'',
 };
 const MONTHS_BACK=12;
 const MAX_PAGES_TX=40,MAX_PAGES_MASS=20;

 function R(){render()}
 function el(sel){return document.querySelector(sel)}
 function bodySel(){return el('[data-cpp-scripts-body]')}
 function ppvBody(){return el('[data-cpp-ppv-body]')}
 function techBody(){return el('[data-cpp-tech-body]')}

 // ---------- month windows: the last 12 COMPLETED calendar months ----------
 function monthWindows(){
  const out=[];
  const now=new Date();
  for(let i=0;i<=(state.extendedHistory?MONTHS_BACK:1);i++){
   const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-i,1));
   const startMs=Math.max(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1),Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())-366*86400000);
   const endMs=Math.min(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1),Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()))-1;
   if(startMs>=endMs)continue;
   out.push({key:d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0'),
    label:d.toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}),
    startMs,endMs});
  }
  return out.reverse(); // oldest first; loads happen newest first
 }

 // ---------- paged fetch with retry (same contract as the PPV page) ----------
 function paceMs(){return globalThis.CCM_CPP_PACE_MS===0?0:Math.max(250,Number(globalThis.CCM_CPP_PACE_MS)||350)}
 let nextRequest=0;
 async function request(call,generation){
  for(let attempt=0;attempt<3;attempt++){
   if(state.generation!==generation)throw Error('Profile changed.');
   const at=Math.max(nextRequest,Date.now());nextRequest=at+paceMs();await sleep(Math.max(0,at-Date.now())+(attempt?1200*attempt:0));
   if(state.generation!==generation)throw Error('Profile changed.');
   try{return await call()}catch(err){if(attempt===2||!(/rate limit|temporarily unavailable/i.test(String(err?.message||''))||['rate_limited','unavailable'].includes(err?.kind)))throw err;}
  }
 }
 async function paged(call,maxPages,generation=state.generation,onPage=null){
  const out=[],seen=new Set(),cursors=new Set();let cursor=null,pages=0,complete=false,note=null;
  while(pages<maxPages){
   let body;try{body=await request(()=>call(cursor),generation)}catch(err){if(!pages)throw err;note=err.message;break}
   if(!body||!Array.isArray(body.rows)){note='The provider response did not contain a row list.';break}
   if(state.generation!==generation)return {rows:[],complete:false,note:"Profile changed"};const offset=out.length;
   for(const r of body.rows){const ref=String(r.transactionId||r.automatedMessageId||r.priorityMassMessageId||r.id||'');if(ref){if(seen.has(ref))continue;seen.add(ref)}out.push(r)}
   pages++;if(onPage)onPage(out.slice(offset),pages);
   if(body.pagination_state==='indeterminate'||typeof body.has_more!=='boolean'){note='Pagination could not be verified; results may be partial.';break;}
   if(body.errors?.length){note=body.errors.length+' records refused by provider.';break;}
   if(body.has_more===false){complete=true;break}
   if(typeof body.next_cursor!=='string'||!body.next_cursor.trim()||cursors.has(body.next_cursor)){note='Missing or repeated continuation cursor.';break}
   cursor=body.next_cursor;cursors.add(cursor);
  }
  if(!complete&&!note)note='Page guard reached; results may be partial.';
  return {rows:out,complete,note};
 }

 // ---------- Scripts: snapshot-first, live fallback ----------
 async function loadScripts(){
  state.waitingForScriptAccounts=!state.accounts.length;
  const generation=state.generation,accounts=state.accounts;const groups=[],issues=[];const liveCache=new Map();let source='snapshot';
  state.scriptsState='loading';state.scriptsError=null;state.scripts={groups,source};renderScriptsBody();
  const active=()=>state.generation===generation;
  const update=()=>{if(active()){state.scripts={groups,source};state.scriptsError=issues.length?issues.length+' incomplete request(s). '+issues[0]:null;renderScriptsBody()}};
  for(const acc of accounts){
   if(!active())return;
   const cid=String(acc.external_account_id),accountName=acc.source_name||acc.account_type||'Linked account';
   try{
    let l=null,s=null;
    try{[l,s]=await Promise.all([request(()=>t.ppvScriptsSnapshots('lists',cid,null),generation),request(()=>t.ppvScriptsSnapshots('stats',cid,null),generation)])}catch(err){issues.push(accountName+' snapshot: '+err.message)}
    if(!active())return;
    const lists=(l?.rows||[]).filter(row=>row.filter_type==='TAG'&&row.complete!==false),stats=s?.rows||[];
    const hasMetrics=stats.some(row=>['send_count','pay_used_count','purchase_count','revenue_cents'].some(k=>row[k]!=null));
    const statsFor=(kind,id)=>stats.some(row=>row.kind===kind&&String(row.ref_id)===String(id)&&['send_count','pay_used_count','purchase_count','revenue_cents'].some(k=>row[k]!=null));
    const completeSnapshot=lists.length&&hasMetrics&&lists.every(row=>statsFor('tag',row.filter_id)&&(row.items||[]).every(item=>statsFor('script',item.id)));
    if(completeSnapshot){for(const g of groupsFrom(lists,stats)){g.accountName=accountName;g.accountId=cid;groups.push(g)}update();continue}
    source=groups.length?'mixed':'live';
    const tags=await paged(c=>t.ppvScriptsTags(cid,100,c),5,generation);
    if(!active())return;if(!tags.complete)issues.push(accountName+' tags: '+tags.note);
    for(const tag of tags.rows){
     if(!active())return;const tagId=String(tag.id),g={accountId:cid,incomplete:true,id:tagId,name:tag.tagName||tag.name||('Tag '+tagId),accountName,description:tag.description||tag.tagDescription||'',scripts:new Map(),totals:null,spentSeen:false};
     groups.push(g);update();
     try{const list=await paged(c=>t.ppvScriptsList(cid,'TAG',tagId,100,c),3,generation);g.incomplete=!list.complete;if(!list.complete)issues.push(accountName+' scripts: '+list.note);for(const item of list.rows){const sid=String(item.id);if(!g.scripts.has(sid))g.scripts.set(sid,{id:sid,name:item.name||('Script '+sid),stats:null,spent:null})}}catch(err){issues.push(accountName+' list: '+err.message)}
     const metrics=d=>({send_count:d.sendCount,pay_used_count:d.payUsedCount,purchase_count:d.purchaseCount,revenue_cents:d.revenueAmount,spent_cents:d.spentAmount??d.spent});
     try{const st=await request(()=>t.ppvScriptsStats(cid,'tag',tagId),generation);if(!st?.data)throw Error('Statistics unavailable');g.totals=metrics(st.data);g.spentSeen=g.totals.spent_cents!=null}catch(err){issues.push(accountName+' tag metrics: '+err.message)}
     update();
     for(const [sid,row] of g.scripts){if(!active())return;try{const key=cid+'|'+sid;let ss=liveCache.get(key);if(!ss){ss=await request(()=>t.ppvScriptsStats(cid,'script',sid),generation);if(!ss?.data)throw Error('Statistics unavailable');liveCache.set(key,ss)}row.stats=metrics(ss.data);row.spent=row.stats.spent_cents;if(row.spent!=null)g.spentSeen=true}catch(err){issues.push(accountName+' script metrics: '+err.message)}}
     update();
    }
   }catch(err){if(!active())return;issues.push(accountName+': '+err.message);update()}
  }
  if(!active())return;state.scriptsState=groups.length?'ok':issues.length?'error':'empty';update();
 }
 function statCell(v,kind){return kind==='money'?moneyMaybe(v):int(v)}
 function groupsFrom(lists,stats){
  const groups=new Map();
  for(const l of lists){
   const tagId=String(l.filter_id);
   const g=groups.get(tagId)||{id:tagId,name:l.filter_name||('Tag '+tagId),description:l.filter_description||'',scripts:new Map(),totals:null,spentSeen:false};
   for(const item of (Array.isArray(l.items)?l.items:[])){
    const sid=String(item.id);
    if(!g.scripts.has(sid))g.scripts.set(sid,{id:sid,name:item.name||item.tagName||('Script '+sid),stats:null,spent:null});
   }
   groups.set(tagId,g);
  }
  for(const s of stats){
   if(s.kind==='tag'){
    const g=groups.get(String(s.ref_id));
    if(g)g.totals={send_count:s.send_count,pay_used_count:s.pay_used_count,purchase_count:s.purchase_count,revenue_cents:s.revenue_cents};
   }else{
    for(const g of groups.values()){
     const row=g.scripts.get(String(s.ref_id));
     if(row)row.stats={send_count:s.send_count,pay_used_count:s.pay_used_count,purchase_count:s.purchase_count,revenue_cents:s.revenue_cents};
    }
   }
  }
  return [...groups.values()];
 }
 function renderScriptsBody(){
  const node=bodySel();if(!node)return;
  if(state.scriptsState==='loading'&&!state.scripts?.groups.length){node.innerHTML='<p class="muted">Loading scripts by tag…</p>';return}
  if(state.scriptsState==='error'){node.innerHTML='<div class="note warning"><strong>Scripts could not be loaded.</strong><p>'+esc(state.scriptsError)+'</p></div>'+btn('Retry','data-cpp-retry-scripts="1"','small');return}
  if(!state.scripts||!state.scripts.groups.length){node.innerHTML='<p class="muted">No scripts found for this creator yet. Data appears here after the first Scripts snapshot (nightly at 00:00 UK) or the first live read.</p>';return}
  node.innerHTML=(state.scriptsState==='loading'?'<p class="muted">Loading remaining script metrics…</p>':'')+(state.scriptsError?'<div class="note warning"><strong>Partial script data — unavailable metrics are not zero.</strong><p>'+esc(state.scriptsError)+'</p></div>'+(state.scriptsState!=='loading'?btn('Retry','data-cpp-retry-scripts="1"','small'):''):'')+compactScripts('profile-'+state.creatorId,state.scripts.groups,state.accounts)+'<p class="muted" style="margin-top:8px">Source: '+(state.scripts.source==='snapshot'?'latest daily snapshot':state.scripts.source==='mixed'?'snapshot and live Infloww reads':'live Infloww read')+'.</p>';
 }

 // ---------- PPV: monthly progressive loads ----------
 async function loadPpv(older=false){
  const generation=state.generation,accounts=state.accounts,issues=[],unavailable=new Set();
  state.ppvAccountKey=accounts.map(a=>String(a.external_account_id)).sort().join('|');
  if(!accounts.length){state.ppvState='waiting';state.ppvMonths=[];state.ppvLoadingMonth=null;renderPpvBody();return}
  state.ppvState='loading';if(!older){state.ppvError=null;state.ppvMonths=[]}else if(state.ppvError)issues.push(state.ppvError);state.ppvComplete=false;state.ppvPage={mass:0,unlock:0};renderPpvBody();
  const active=()=>state.generation===generation;
  for(const w of monthWindows().reverse()){
   if(older&&state.ppvMonths.some(m=>m.win.key===w.key))continue;
   if(!active())return;state.ppvLoadingMonth=w.label;const rows=[];const month={win:w,rows,loadedAt:new Date().toISOString()};state.ppvMonths.push(month);renderPpvBody();
   for(const acc of accounts){
    if(!active())return;const pid=String(acc.external_account_id);
    for(const [method,kind] of [[t.ppvTransactions,'unlock'],[t.ppvTriggered,'triggered'],[t.ppvPriorityMass,'mass']]){
     if(!active())return;const key=pid+'|'+kind;if(unavailable.has(key)){issues.push(w.label+' '+kind+': endpoint previously refused');continue}
     try{
      const res=await paged(c=>method(pid,w.startMs,w.endMs,100,c,null),kind==='unlock'?MAX_PAGES_TX:MAX_PAGES_MASS,generation,(batch,page)=>{
       if(!active())return;const first=!rows.length;
       for(const r of batch){if(kind==='unlock'&&String(r.type||'').trim().toLowerCase()!=='messages')continue;rows.push({...r,__kind:kind==='unlock'?'unlock':'mass',__sub:kind,__account:acc,__month:w})}
       if(first||page%5===0)renderPpvBody();
      });
      if(!active())return;
      if(!res.complete)issues.push(w.label+' '+kind+': '+res.note);
     }catch(err){if(!active())return;issues.push(w.label+' '+kind+': '+err.message);if(/rejected the request parameters|refused this creator|permission/i.test(err.message))unavailable.add(key)}
     if(active())renderPpvBody();
    }
   }
  }
  if(!active())return;state.ppvComplete=issues.length===0;state.ppvLoadingMonth=null;state.ppvError=issues.length?issues.length+' incomplete endpoint/month request(s). '+issues[0]:null;
  state.ppvState=state.ppvMonths.some(m=>m.rows.length)?'ok':issues.length?'error':'empty';renderPpvBody();
 }
 function ppvAllRows(){return state.ppvMonths.flatMap(m=>m.rows.map(r=>({...r,__monthKey:m.win.key,__monthLabel:m.win.label})))}
 function hasMedia(r){for(const k of ['mediaCount','media_count','numberOfMedia','mediaFiles','media']){const v=r[k];if(v===true||Number(v)>0||(Array.isArray(v)&&v.length))return true}return false}
 function canceled(r){for(const k of ['isCanceled','is_canceled','canceled','cancelled']){if(r[k]===true)return true}return false}
 function employeeOf(r){return r.employeeId||r.employee_id||r.employeeName||r.trigger||''}
 function ppvFiltered(){
  const q=state.search.toLowerCase();
  const min=state.priceMin===''?null:Number(state.priceMin);
  const max=state.priceMax===''?null:Number(state.priceMax);
  return ppvAllRows().filter(r=>{
   if(state.month!=='all'&&r.__monthKey!==state.month)return false;
   if(state.purchase==='purchased'&&!(r.__kind==='unlock'||Number(r.numberOfPurchases)>0))return false;
   if(state.purchase==='not_purchased'&&!((r.__kind==='mass')&&Number(r.numberOfPurchases||0)===0))return false;
   if(state.purchase==='canceled'&&!canceled(r))return false;
   const price=Number(r.__kind==='unlock'?r.amount:r.price);
   if(min!==null&&Number.isFinite(min)&&!(Number.isFinite(price)&&price/100>=min))return false;
   if(max!==null&&Number.isFinite(max)&&!(Number.isFinite(price)&&price/100<=max))return false;
   if(state.from||state.to){
    const ts=Number(r.createdTime)||Date.parse(r.createdTime||'')||0;
    const d=ts?new Date(ts).toISOString().slice(0,10):'';
    if(state.from&&(!d||d<state.from))return false;
    if(state.to&&(!d||d>state.to))return false;
   }
   if(q){
    const hay=[r.messageContent,r.content,r.fanName,r.fanId,r.trigger,r.status,r.__monthLabel].join(' ').toLowerCase();
    if(!hay.includes(q))return false;
   }
   return true;
  });
 }
 function monthOptions(){
  return ['<option value="all" '+(state.month==='all'?'selected':'')+'>All loaded months</option>',
   ...state.ppvMonths.slice().sort((a,b)=>b.win.key.localeCompare(a.win.key))
    .map(m=>'<option value="'+m.win.key+'" '+(state.month===m.win.key?'selected':'')+'>'+esc(m.win.label)+'</option>')];
 }
 function ppvKpis(rows=ppvFiltered()){
  const unlocks=rows.filter(r=>r.__kind==='unlock');
  const mass=rows.filter(r=>r.__kind==='mass');
  let revenue=0,revMissing=0,purchases=unlocks.length,sent=0,messages=mass.length;
  for(const r of unlocks){const amt=Number(r.amount);if(r.amount!=null&&r.amount!==''&&Number.isFinite(amt))revenue+=amt;else revMissing++}
  for(const r of mass)sent+=Number(r.numberOfTimesSent)||0;
  return {count:rows.length,revenue,revMissing,purchases,sent,messages};
 }
 const PPV_DISPLAY_PAGE=15;
 function pageRows(kind,rows){
  const last=Math.max(0,Math.ceil(rows.length/PPV_DISPLAY_PAGE)-1);
  const page=state.ppvPage[kind]=Math.min(last,Math.max(0,state.ppvPage[kind]||0));
  const start=page*PPV_DISPLAY_PAGE;
  const controls=rows.length>PPV_DISPLAY_PAGE?'<div class="inline"><button class="btn small" data-cpp-page="'+kind+':-1" '+(page===0?'disabled':'')+'>Previous</button><span class="muted">'+int(start+1)+'–'+int(Math.min(start+PPV_DISPLAY_PAGE,rows.length))+' of '+int(rows.length)+'</span><button class="btn small" data-cpp-page="'+kind+':1" '+(page===last?'disabled':'')+'>Next</button></div>':'';
  return {rows:rows.slice(start,start+PPV_DISPLAY_PAGE),controls};
 }
 function historyCards(k){
  const partial=state.ppvState!=='ok'&&state.ppvState!=='empty'||!!state.ppvError;
  const qty=(value,ready)=>!k||(!ready&&partial)?'—':int(value);
  const filters=[state.month==='all'?'':state.month,state.search,state.purchase,state.priceMin!==''?'Min '+state.priceMin:'',state.priceMax!==''?'Max '+state.priceMax:'',state.from,state.to].filter(Boolean);
  const range=filters.length?'Filtered · '+filters.map(esc).join(' · '):state.extendedHistory?'All loaded months':'Current and previous month';
  return '<p class="muted">'+range+'</p><div class="kpis" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,185px),1fr));gap:12px">'
   +kpiCard('Revenue (unlock events)',!k||(!k.purchases&&partial)||(k.revMissing&&k.revMissing===k.purchases)?'—':money(k.revenue),k?.revMissing?'+'+k.revMissing+' without amount':'from transactions · type=messages','◈')
   +kpiCard('Purchases',qty(k?.purchases,k?.purchases),'unlock events in range','◈')
   +kpiCard('Mass messages',qty(k?.messages,k?.messages),'triggered + priority','◈')
   +kpiCard('Sends',qty(k?.sent,k?.messages),'times mass messages were sent','◈')+'</div>';
 }
 function renderPpvBody(){
  const node=ppvBody();if(!node)return;
  const summary=el('[data-cpp-visible]');
  function publish(html){summary.innerHTML=html;const quick=summary.closest?.('[data-v360]')?.querySelector('[data-v360-ppv]');if(quick)quick.innerHTML=html}
  function pending(message){if(summary)publish(historyCards(null)+message);node.innerHTML=summary?'':message}
  if(state.ppvState==='idle'){pending('<p class="muted">Loading PPV data…</p>');return}
  if(state.ppvState==='waiting'){pending('<p class="muted">Waiting for linked Infloww accounts. No sales history loaded.</p>');return}
  if(state.ppvState==='loading'&&!state.ppvMonths.some(m=>m.rows.length)){
   pending('<p class="muted">Loading PPV transactions'+(state.ppvLoadingMonth?' — '+esc(state.ppvLoadingMonth):'')+'…</p>');return}
  const monthBar='<div class="filters">'+
   '<label>Month<select data-cpp-month>'+monthOptions().join('')+'</select></label>'+
   '<label>Find<input class="search" data-cpp-search placeholder="Message, fan, trigger…" value="'+esc(state.search)+'"></label>'+
   '<label>Purchases<select data-cpp-purchase>'+[['','All'],['purchased','Purchased'],['not_purchased','No purchases yet'],['canceled','Canceled']].map(([v,l])=>'<option value="'+v+'" '+(state.purchase===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label>'+
   '<label>Min price<input type="number" min="0" step="0.01" data-cpp-pricemin value="'+esc(state.priceMin)+'" placeholder="0.00"></label>'+
   '<label>Max price<input type="number" min="0" step="0.01" data-cpp-pricemax value="'+esc(state.priceMax)+'" placeholder="99.99"></label>'+
   '<label>From<input type="date" data-cpp-from value="'+esc(state.from)+'"></label>'+
   '<label>To<input type="date" data-cpp-to value="'+esc(state.to)+'"></label>'+
   '</div>';
  if(state.ppvState==='error'&&!state.ppvMonths.some(m=>m.rows.length)){
   pending('<div class="note warning"><strong>PPV data could not be loaded.</strong><p>'+esc(state.ppvError||'')+'</p></div>'+btn('Retry','data-cpp-retry-ppv="1"','small'));return}
  const rows=ppvFiltered();const k=ppvKpis(rows);
  let h=monthBar+(state.ppvState!=='loading'&&!state.extendedHistory?'<button class="small" data-cpp-older>Load older months</button>':'');
  let status='';
  if(state.ppvLoadingMonth)status+='<p class="muted">Loading '+esc(state.ppvLoadingMonth)+' ('+state.ppvMonths.length+'/'+monthWindows().length+' months) — totals are provisional.</p>';
  if(state.ppvError&&state.ppvMonths.length)status+='<div class="note warning"><strong>Partial PPV coverage — totals reflect retrieved records only.</strong><p>'+esc(state.ppvError)+'</p></div>'+btn('Retry PPV','data-cpp-retry-ppv="1"','small');
  if(summary)publish(historyCards(k)+status);else h=historyCards(k)+status+h;
  if(!rows.length){
   h+='<p class="muted">No PPV records match these filters'+(state.ppvState==='loading'?' (more months still loading)':'')+'.</p>';
  }else{
   const unlocks=rows.filter(r=>r.__kind==='unlock');
   const mass=rows.filter(r=>r.__kind==='mass');
   const massPage=pageRows('mass',mass),unlockPage=pageRows('unlock',unlocks);
   h+='<h3>Paid message sends <small class="muted">("Viewed" counts: '+PRO_NOTE+')</small></h3>';
   h+=table(['Message','Type','Sent','Purchased','Revenue','Viewed','Canceled','Media','Month'],massPage.rows.map(r=>'<tr>'
    +'<td>'+(r.messageContent||r.content?'<small>'+esc(String(r.messageContent||r.content).slice(0,120))+'</small>':'<span class="muted">—</span>')+'</td>'
    +'<td>'+esc(r.__sub==='triggered'?'Triggered':'Mass')+'</td>'
    +'<td>'+int(r.numberOfTimesSent)+'</td><td>'+int(r.numberOfPurchases)+'</td>'
    +'<td>'+moneyMaybe(r.revenue)+'</td>'
    +'<td><span class="badge amber">'+PRO_NOTE+'</span></td>'
    +'<td>'+(canceled(r)?'<span class="badge red">Canceled</span>':'—')+'</td>'
    +'<td>'+(hasMedia(r)?'<span class="badge gray">Media</span>':'—')+'</td>'
    +'<td><small>'+esc(r.__monthLabel)+'</small></td></tr>'));
   h+=massPage.controls;
   h+='<h3>Purchase events (transactions · type=messages)</h3>';
   h+=table(['When','Fan','Amount','Currency','Month'],unlockPage.rows.map(r=>'<tr>'
    +'<td><small>'+esc(whenIso(typeof r.createdTime==='string'&&/^\d+$/.test(r.createdTime)?Number(r.createdTime):r.createdTime))+'</small></td>'
    +'<td>'+esc(r.fanName||r.fanId||'—')+'</td>'
    +'<td>'+moneyMaybe(r.amount)+'</td><td>'+esc(r.currency||'—')+'</td>'
    +'<td><small>'+esc(r.__monthLabel)+'</small></td></tr>'));
   h+=unlockPage.controls;
  }
  node.innerHTML=h;
 }
 function whenIso(v){try{return new Date(v).toLocaleString('en-GB',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'short'})}catch{return '—'}}

 // ---------- PPV Tech panel ----------
 async function loadTech(){
  if(state.techState==='loading')return;
  state.techState='loading';state.techError=null;renderTechBody();
  try{state.tech=await t.loadPpvTech()||[];state.techState='ok'}
  catch(err){state.techState='error';state.techError=err.message||'PPV Tech could not be loaded.'}
  renderTechBody();
 }
 function techRow(){
  return (state.tech||[]).find(x=>String(x.creator_id)===String(state.creatorId))||null;
 }
 function renderTechBody(){
  const node=techBody();if(!node)return;
  if(state.techState==='loading'){node.innerHTML='<p class="muted">Loading PPV Tech…</p>';return}
  if(state.techState==='error'){node.innerHTML='<div class="note warning"><strong>PPV Tech could not be loaded.</strong><p>'+esc(state.techError)+'</p></div>'+btn('Retry','data-cpp-retry-tech="1"','small');return}
  const row=techRow();
  node.innerHTML=(row&&row.tech_name
   ?'<div class="inline"><strong>'+esc(row.tech_name)+'</strong>'+(row.note?'<br><small class="muted">'+esc(row.note)+'</small>':'')+(row.updated_at?'<br><small class="muted">Updated '+esc(whenIso(row.updated_at))+'</small>':'')+'</div>'
   :'<p class="muted">No PPV Tech name recorded for this creator yet.'+(isAdmin()?' Use “Edit PPV Tech” to link this creator to a person.':'')+'</p>')
   +(isAdmin()?'<div style="margin-top:8px">'+btn('Edit PPV Tech','data-cpp-tech-edit="1"','small')+'</div>':'');
 }
 function isAdmin(){return t.signedIn()&&t.currentRole()==='admin'}
 function techEditForm(){
  if(!isAdmin())return toast('Administrator role required to edit PPV Tech.');
  if(!openForm)return toast('The form could not be opened. Refresh and try again.');
  const row=techRow()||{};
  openForm('PPV Tech · '+(state.creatorId||'creator'),
   '<div class="note">Record the person responsible for this creator’s PPV tech. The name is visible to all staff and every change is recorded in the audit trail.</div>'+
   label('Person (name)',input('tech_name',row.tech_name||'','text',"maxlength='120'"))+
   label('Note (optional)',area('tech_note',row.note||''),"full"),
   async d=>{
    try{
     await t.ppvTechWrite(state.creatorId,d.tech_name.trim(),d.tech_note.trim());
     await loadTech();toast('PPV Tech saved.');
    }catch(err){
     const msg=String(err&&err.message||'');
     if(/ADMIN_ONLY/.test(msg))toast('Administrator role required.');
     else if(/NAME_TOO_LONG/.test(msg))toast('The name is too long (120 characters max).');
     else toast(err.message||'PPV Tech could not be saved.');
    }
   });
 }

 // ---------- public surface ----------
 
 let active360='overview';
 function dashboard(id,accounts,{header,calendar='',weekly='',requests='',tickets='',revenue='',team=''}){
  if(state.creatorId!==id)resetFor(id);
  const parts=panels(id,accounts,false,true);
  const jump=(key,label)=>'<button type="button" class="v360-link" data-v360-tab="'+key+'">'+label+' <span aria-hidden="true">→</span></button>';
  const card=(title,action,content)=>'<section class="panel v360-card"><div class="v360-title"><h2>'+title+'</h2>'+action+'</div>'+content+'</section>';
  const sales=revenue?card('Combined revenue',jump('sales','By account'),'<div data-v360-revenue>Loading revenue…</div>'):'';
  const ppv=card('PPV at a glance',jump('sales','View details'),'<div data-v360-ppv>'+historyCards(null)+'</div>');
  const social=card('Social performance',jump('social','View history'),'<div data-v360-social>Loading weekly results…</div>');
  const pair=(a,b)=>a&&b?'<div class="v360-pair">'+a+b+'</div>':a||b;
  const overview=pair(sales,calendar?'<div class="v360-day">'+calendar+'</div>':'')+ppv+pair(weekly,social);
  const pages=[['overview','Overview',overview],['sales','Revenue &amp; PPV',revenue+parts.months+parts.history],['social','Socials &amp; links',parts.social],['scripts','Scripts',parts.scripts],['requests','Requests &amp; tickets',requests+tickets],['team','Team &amp; history',team]].filter(p=>p[2]);
  if(!pages.some(([key])=>key===active360))active360='overview';
  const nav=pages.map(([key,label])=>'<button type="button" data-v360-tab="'+key+'" aria-pressed="'+(key===active360)+'">'+label+'</button>').join('');
  const panes=pages.map(([key,label,html])=>'<section data-v360-pane="'+key+'" aria-label="'+label+'"'+(key===active360?'':' hidden')+'>'+html+'</section>').join('');
  queueMicrotask(()=>{if(state.creatorId===id&&ppvBody()){renderAll();mount(id)}});
  return '<div class="creator360" data-v360="'+esc(id)+'"><div class="panel v360-mast">'+header+'<nav class="v360-nav" aria-label="Creator profile">'+nav+'</nav></div>'+panes+'</div>';
 }
 function selectProfileTab(button){
  const root=button.closest('[data-v360]');if(!root||root.dataset.v360!==String(state.creatorId))return;
  active360=button.dataset.v360Tab;
  root.querySelectorAll('[data-v360-pane]').forEach(p=>p.hidden=p.dataset.v360Pane!==active360);
  root.querySelectorAll('.v360-nav [data-v360-tab]').forEach(b=>{
   const on=b.dataset.v360Tab===active360;b.setAttribute('aria-pressed',String(on));
   if(on&&button!==b){b.focus({preventScroll:true});b.scrollIntoView({block:'nearest'})}
  });
 }
 function panels(creatorId,accounts,monthlyShown=false,split=false){
  state.creatorId=creatorId;state.accounts=(accounts||[]).filter(a=>a.external_account_id);
  queueMicrotask(()=>{if(state.creatorId!==creatorId||!ppvBody())return;
   if(state.ppvState==='waiting'&&state.accounts.length)loadPpv();
   else if(state.ppvState!=='idle')renderPpvBody();
   if(state.scriptsState!=='idle'&&bodySel()&&!bodySel().querySelector('[data-sg]'))renderScriptsBody();
  });
  let h='<section class="panel"><h2>Scripts (by tag)</h2><div data-cpp-scripts-body><p class="muted">Loading scripts by tag…</p></div></section>';
  h+='<section class="panel"><h2>PPV Tech</h2><div data-cpp-tech-body><p class="muted">Loading PPV Tech…</p></div></section>';
  const social=tracking.panel(creatorId)+'<ccm-social-weeks data-creator="'+esc(creatorId)+'"></ccm-social-weeks>';
  const months=monthlyShown?'':ppvMonthly(creatorId);
  const history='<section class="panel"><h2>PPV history</h2><div data-cpp-visible>'+historyCards(null)+'</div><details class="cpp-history"><summary style="font-size:14px;font-weight:650;cursor:pointer;padding:12px 0">Filters, purchases and sends</summary><div data-cpp-ppv-body></div></details></section>';
  return split?{social,months,history,scripts:h}:months+social+h+history;
 }
 function mount(creatorId){
  if(state.creatorId!==creatorId)return;
  if(state.scriptsState==='idle')loadScripts();
  if(state.techState==='idle')loadTech();
  if(state.ppvState==='idle')loadPpv();
 }
 // Re-renders all three bodies into freshly mounted DOM (e.g. after the history panel
 // re-renders the whole profile) without refetching anything.
 function renderAll(){
  if(state.waitingForScriptAccounts&&state.accounts.length&&bodySel())loadScripts();
  else renderScriptsBody();
  renderTechBody();if(state.ppvState==='waiting'&&state.accounts.length)loadPpv();else renderPpvBody()
 }
 function resetFor(creatorId){
  active360='overview';
  tracking.reset();
  state.waitingForScriptAccounts=false;scriptViews.delete('profile-'+state.creatorId);state.generation++;state.creatorId=creatorId;state.accounts=[];
  state.scripts=null;state.scriptsState='idle';state.scriptsError=null;
  state.extendedHistory=false;state.ppvMonths=[];state.ppvState='idle';state.ppvError=null;state.ppvLoadingMonth=null;state.ppvComplete=false;state.ppvPage={mass:0,unlock:0};
  state.month='all';state.search='';state.employee='';state.purchase='';state.priceMin='';state.priceMax='';state.from='';state.to='';
  state.tech=null;state.techState='idle';state.techError=null;
 }

 // ---------- delegated events ----------
 document.addEventListener('click',e=>{
  const tab=e.target.closest?.('[data-v360-tab]');if(tab){selectProfileTab(tab);return}
  const pg=e.target.closest('[data-cpp-page]');
  if(pg){const [kind,delta]=String(pg.dataset.cppPage).split(':');if(kind==='mass'||kind==='unlock'){state.ppvPage[kind]+=Number(delta);renderPpvBody()}return}
  const retryS=e.target.closest('[data-cpp-retry-scripts]');
  if(retryS){if(state.scriptsState!=='loading')loadScripts();return}
  if(e.target.closest('[data-cpp-older]')&&!state.extendedHistory&&state.ppvState!=='loading'){state.extendedHistory=true;loadPpv(true);return}
  const retryP=e.target.closest('[data-cpp-retry-ppv]');
  if(retryP){if(state.ppvState!=='loading')loadPpv();return}
  const retryT=e.target.closest('[data-cpp-retry-tech]');
  if(retryT){state.techState='idle';loadTech();return}
  if(e.target.closest('[data-cpp-tech-edit]')){techEditForm();return}
 });
 document.addEventListener('input',e=>{
  const d=e.target.dataset;
  if(d.cppSearch!==undefined){state.search=e.target.value;state.ppvPage={mass:0,unlock:0};renderPpvBody()}
  else if(d.cppPricemin!==undefined){state.priceMin=e.target.value;state.ppvPage={mass:0,unlock:0};renderPpvBody()}
  else if(d.cppPricemax!==undefined){state.priceMax=e.target.value;state.ppvPage={mass:0,unlock:0};renderPpvBody()}
 });
 document.addEventListener('change',e=>{
  const d=e.target.dataset;
  if(d.cppMonth!==undefined){state.month=e.target.value;state.ppvPage={mass:0,unlock:0};renderPpvBody()}
  else if(d.cppPurchase!==undefined){state.purchase=e.target.value;state.ppvPage={mass:0,unlock:0};renderPpvBody()}
  else if(d.cppFrom!==undefined){state.from=e.target.value;state.ppvPage={mass:0,unlock:0};renderPpvBody()}
  else if(d.cppTo!==undefined){state.to=e.target.value;state.ppvPage={mass:0,unlock:0};renderPpvBody()}
 });

 // kpi/table come from the host module's shared helpers via a setter to avoid import cycles.
 // The local kpi wrapper keeps omitted subtitles from rendering as the text "undefined".
 let kpi=()=>'' ,table=()=>'' ;
 const kpiCard=(l,v,s,i)=>kpi(l,v,s||'',i||'');
 function setHelpers({kpi:kk,table:tt}){kpi=kk;table=tt}

 return {dashboard,panels,mount,resetFor,renderAll,setHelpers,state};
}
// Shared by profile and creator analytics. Only UI preferences survive a redraw.
const scriptViews=new Map();
export function scriptConversion(stats){
 const p=stats?.purchase_count,n=stats?.pay_used_count;
 return p!=null&&p!==''&&Number.isFinite(+p)&&Number.isFinite(+n)&&+n>0?(100*p/n).toFixed(1)+'%':'—';
}
export function compactScripts(scope,groups,accounts=[]){
 const v=scriptViews.get(scope)||{q:'',account:'',sort:'revenue_cents',empty:false,open:new Set(),closed:new Set()};
 scriptViews.set(scope,v);v.groups=groups;v.accounts=accounts;
 const names=new Map(accounts.map(a=>[String(a.external_account_id),a.source_name||a.account_type||'Linked account']));
 const rows=groups.map(g=>{const aid=String(g.accountId||g.accountName),kind=g.kind||'TAG';names.set(aid,g.accountName||names.get(aid));return {...g,aid,kind,key:JSON.stringify([aid,kind,g.id]),items:[...g.scripts.values()]}});
 const query=v.q.toLowerCase().trim(),hasSpent=groups.some(g=>g.spentSeen),width=7+Number(hasSpent);
 const subset=rows.filter(g=>!v.account||g.aid===v.account);
 const isEmpty=g=>!g.items.length&&!g.incomplete&&!['send_count','pay_used_count','purchase_count','revenue_cents','spent_cents'].some(k=>Number(g.totals?.[k])>0);
 const visible=subset.filter(g=>{g.matches=query&&!g.name.toLowerCase().includes(query);g.children=g.matches?g.items.filter(r=>r.name.toLowerCase().includes(query)):g.items;return query?!g.matches||g.children.length:v.empty||!isEmpty(g)});
 visible.sort((a,b)=>v.sort==='name'?a.name.localeCompare(b.name,undefined,{numeric:true}):((b.totals?.[v.sort]??-1)-(a.totals?.[v.sort]??-1))||a.name.localeCompare(b.name));
 v.visible=visible.map(g=>g.key);
 const opt=(k,label,selected)=>'<option value="'+esc(k)+'" '+(selected===k?'selected':'')+'>'+esc(label)+'</option>';
 const amount=x=>moneyMaybe(x)==='—'?'—':'$'+moneyMaybe(x);
 const cells=(s={},spent)=>[int(s?.send_count),int(s?.pay_used_count),int(s?.purchase_count),scriptConversion(s),amount(s?.revenue_cents),...(hasSpent?[amount(spent)]:[])].map((x,i)=>'<td data-label="'+['Sends','Paid sends','Purchases','Conversion','Revenue','Spent'][i]+'">'+x+'</td>').join('');
 const count=new Set(subset.flatMap(g=>g.items.map(r=>JSON.stringify([g.aid,r.id])))).size;
 let h='<div data-sg="'+esc(scope)+'" class="sg"><style>.sg{min-width:0;white-space:normal;container-type:inline-size}.sg .sgtools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0}.sg .sgtools :is(input,select,button){font-size:13px;min-height:32px;padding:5px 8px;max-width:100%;width:auto}.sg .sgtools label{display:flex;align-items:center;gap:4px;margin:0}.sg .sgscroll{overflow:auto;max-height: min(55vh,550px);overscroll-behavior:contain}.sg .sgscroll table{min-width:0;width:100%;border-collapse:separate;border-spacing:0;font-variant-numeric:tabular-nums}.sg .sgscroll :is(td,th){text-align:right;padding:8px 7px;font-size:13px;white-space:nowrap}.sg .sgscroll :is(td,th):first-child{text-align:left;white-space:normal;overflow-wrap:anywhere;max-width:300px}.sg .sgscroll th{position:sticky;top:0;z-index:1;background:#eef2f6;color:#39465a}.dark .sg .sgscroll th{background:#253044;color:#eef2ff}.sg .sgtoggle{border:none;background:transparent;color:inherit;padding:2px;box-shadow:none;text-align:left;overflow-wrap:anywhere;white-space:normal;font-weight:650}.sg .sgchild td,.sg .sgmeta td{background:rgba(100,130,170,.07)}.sg .sgchild td:first-child,.sg .sgmeta td:first-child{padding-left:26px;max-width:none}.sg .sgparent td:nth-child(7){font-weight:700}.sg button:focus-visible{outline:2px solid #5689ed}.sg .sgtools input[type=checkbox]{min-height:0}.sg small{font-size:11px}@container(max-width:680px){.sg .sgscroll table,.sg .sgscroll tbody{display:block}.sg .sgscroll thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}.sg .sgscroll tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-bottom:1px solid #8797ac55}.sg .sgscroll td{padding:4px;text-align:left;border:0;white-space:normal;overflow-wrap:anywhere}.sg .sgscroll td:first-child{max-width:none;grid-column:1/-1}.sg .sgscroll td[data-label]:before{content:attr(data-label);display:block;font-size:11px;opacity:.75}.sg .sgscroll td:nth-child(2):empty{display:none}}</style>';
 h+='<div class="sgtools"><strong>'+subset.filter(g=>g.kind==='TAG').length+' tags'+(subset.some(g=>g.kind==='SEQUENCE')?' · '+subset.filter(g=>g.kind==='SEQUENCE').length+' sequences':'')+' · '+count+' scripts</strong><input type="search" aria-label="Search tags or scripts" placeholder="Search tags or scripts" data-sg-field="q" value="'+esc(v.q)+'"><select aria-label="Filter script account" data-sg-field="account">'+opt('','All accounts',v.account)+[...names].map(([id,n])=>opt(id,n,v.account)).join('')+'</select><select aria-label="Sort script groups" data-sg-field="sort">'+Object.entries({revenue_cents:'Revenue ↓',purchase_count:'Purchases ↓',send_count:'Sends ↓',name:'Name A–Z'}).map(([k,n])=>opt(k,n,v.sort)).join('')+'</select><label><input type="checkbox" data-sg-field="empty" '+(v.empty?'checked':'')+'>Show empty ('+subset.filter(isEmpty).length+')</label><button type="button" data-sg-action="all">Expand all</button><button type="button" data-sg-action="none">Collapse all</button></div>';
 if(!visible.length)return h+'<p class="muted">'+(query?'No matching tags or scripts.':subset.length?'Use Show empty to view groups without scripts.':'No groups for this account.')+'</p></div>';
 h+='<div class="sgscroll"><table aria-label="Script performance by group"><thead><tr><th>Tag / Script</th><th>Scripts</th><th>Sends</th><th>Paid sends</th><th>Purchases</th><th title="Purchases divided by paid sends">Conversion</th><th>Revenue</th>'+(hasSpent?'<th>Spent</th>':'')+'</tr></thead><tbody>';
 for(const [i,g] of visible.entries()){
 const open=v.open.has(g.key)||(g.matches&&!v.closed.has(g.key));
 h+='<tr class="sgparent"><td><button class="sgtoggle" type="button" data-sg-action="'+i+'" aria-expanded="'+!!open+'">'+(open?'▾ ':'▸ ')+esc(g.name)+'</button>'+(g.kind==='SEQUENCE'?' <small>Sequence</small>':'')+(names.size>1&&!v.account?' <small class="muted">'+esc(names.get(g.aid))+'</small>':'')+'</td><td data-label="Scripts">'+(g.incomplete?'—':g.items.length)+'</td>'+cells(g.totals,g.totals?.spent_cents)+'</tr>';
 if(!open)continue;
 const desc=String(g.description||'').trim();h+='<tr class="sgmeta"><td colspan="'+width+'" class="muted">'+esc(names.get(g.aid))+(desc&&desc!=='No description provided'?' · '+esc(desc):'')+(g.incomplete?' · Script list incomplete':!g.items.length?' · No scripts':g.matches?' · Matching scripts shown. Totals cover the full group.':'')+'</td></tr>';
 for(const r of g.children)h+='<tr class="sgchild"><td>'+esc(r.name)+'</td><td></td>'+cells(r.stats,r.spent??r.stats?.spent_cents)+'</tr>';
 }
 return h+'</tbody></table></div></div>';
}
if(typeof document!=='undefined'&&document.addEventListener){
 document.addEventListener('ccm-signedout',()=>scriptViews.clear());
 function sgEvent(e){const el=e.target.closest?.('[data-sg-field],[data-sg-action]');if(!el)return;const root=el.closest('[data-sg]');if(!root)return;const scope=root.dataset.sg,v=scriptViews.get(scope);if(!v)return;
 const field=el.dataset.sgField,action=el.dataset.sgAction;
 if(field){if(e.type!==(field==='q'?'input':'change')||e.isComposing)return;v[field]=field==='empty'?el.checked:el.value;v.closed.clear()}
 else{if(e.type!=='click')return;for(const k of (/^\d+$/.test(action)?[v.visible[+action]]:v.visible)){const open=action==='all'||(action!=='none'&&el.getAttribute('aria-expanded')!=='true');if(open){v.open.add(k);v.closed.delete(k)}else{v.open.delete(k);v.closed.add(k)}}}
 const y=root.querySelector('.sgscroll')?.scrollTop||0,pos=el.selectionStart;const next=document.createElement('div');next.innerHTML=compactScripts(scope,v.groups,v.accounts);const box=next.firstElementChild;root.replaceWith(box);const target=box.querySelector(field?'[data-sg-field="'+field+'"]':'[data-sg-action="'+action+'"]');target?.focus({preventScroll:true});if(field==='q')target?.setSelectionRange(pos,pos);if(!field&&box.querySelector('.sgscroll'))box.querySelector('.sgscroll').scrollTop=y;
 }
 for(const type of ['click','input','change'])document.addEventListener(type,sgEvent);
}


// Imported attribution uses currency units and daily observations, separate from PPV.
function createSocialTracking(){
 let view=null;
 const metric=['daily_rev','daily_clicks','daily_subs'], labels=['Tracked revenue','Clicks','Subscribers'];
 const fmt=(n,i)=>n==null?'—':i===0?n.toLocaleString('en-US',{style:'currency',currency:'USD'}):n.toLocaleString('en-US');
 const text=x=>String(x??'').trim(), uniq=list=>[...new Set(list)].sort(), pad=n=>String(n).padStart(2,'0');
 const pretty=m=>new Date(m+'-01T00:00:00Z').toLocaleDateString('en-GB',{month:'short',year:'numeric',timeZone:'UTC'});
 const host=v=>typeof document==='undefined'?null:document.querySelector('[data-social-tracking="'+v.id+'"]');
 function monthWindow(month,last){const [year,m]=month.split('-').map(Number), prev=m===1?(year-1)+'-12':year+'-'+pad(m-1), full=new Date(Date.UTC(year,m,0)).getUTCDate(),prior=new Date(Date.UTC(year,m-1,0)).getUTCDate(),end=last.startsWith(month)?Number(last.slice(-2)):full;return {prev,end,prevEnd:end===full?prior:Math.min(end,prior)}}
 function total(rows,i){let sum=0,seen=false;for(const r of rows){const n=r[metric[i]];if(n!=null&&Number.isFinite(+n)){sum+=+n;seen=true}}return seen?sum:null}
 function trend(now,then){if(now==null||then==null)return 'No comparison';if(now===then)return 'Unchanged';const up=now>then;return `<span style="color:var(--${up?'good':'danger'})">${up?'↑ Up':'↓ Down'} ${then>0?(Math.abs(now-then)*100/then).toFixed(1)+'%':'from '+then.toLocaleString('en-US')}</span>`}
 function decorate(row){const raw=text(row.platform),social=row.ccm_sheet_socials?.[0]||{},network=({twitch:'Twitch',tiktok:'TikTok',youtube:'YouTube','instagram clips':'Instagram','oftv to main connversion':'OFTV to Main Conversion'})[raw.toLowerCase()]||raw||'Unspecified';const status=!row.account_status?'Unspecified':/^\d+$/.test(row.account_status)?'Needs review':row.account_status;const account=row.account_type.toUpperCase()+' · @'+row.url.split('/')[3];const service=row.service_type||'Unspecified';const hay=[row.label,row.url,network,raw,network==='X'?'Twitter':'',social.profile_url,social.handle,account,service,status].join(' ').toLowerCase();return {...row,network,account,status,service,social,hay}}
 function clear(v){Object.assign(v,{q:'',platforms:new Set(),account:'',service:'',status:'',page:0,sort:0,dir:-1,metric:0})}
 async function load(v,initial){const seq=++v.seq;v.error=false;v.loading=true;draw(v);try{
 if(initial){const rows=await t.mcAll('ccm_sheet_links','id,account_type,url,platform,label,link_created_on,service_type,account_status,metadata_as_of,imported_at,ccm_sheet_socials(profile_url,handle)','id',{creator_id:'eq.'+v.id});if(v!==view||seq!==v.seq)return;v.links=rows.map(decorate);v.last=rows.map(r=>r.metadata_as_of).filter(Boolean).sort().pop();v.month=v.last?.slice(0,7);v.ready=true}
 if(!v.links.length||!v.month)return;
 const {prev,end,prevEnd}=monthWindow(v.month,v.last),chunks=[];for(let i=0;i<v.links.length;i+=25)chunks.push(v.links.slice(i,i+25).map(x=>x.id).join(','));
 const sets=await Promise.all(chunks.map(ids=>t.mcAll('ccm_sheet_daily','link_id,observed_on,daily_rev,daily_subs,daily_clicks','observed_on,link_id',{link_id:'in.('+ids+')',and:'(observed_on.gte.'+prev+'-01,observed_on.lte.'+v.month+'-'+pad(end)+')'})));
 if(v!==view||seq!==v.seq)return;
 const by=new Map(v.links.map(x=>[x.id,{current:[],prior:[]}]));for(const r of sets.flat()){const bucket=by.get(r.link_id);if(!bucket)continue;if(r.observed_on.startsWith(v.month))bucket.current.push(r);else if(r.observed_on<=prev+'-'+pad(prevEnd))bucket.prior.push(r)}
 for(const l of v.links){Object.assign(l,by.get(l.id));l.values=metric.map((_,i)=>total(l.current,i))}
 }catch{if(seq===v.seq)v.error=true}finally{if(seq===v.seq){v.loading=false;draw(v)}}}
 function draw(v){if(view!==v)return;const root=host(v);if(!root)return;
 const top='<div class="st-flex"><h2>Socials &amp; Tracking</h2><small class="muted">'+(v.last?'Imported through '+esc(v.last)+' · '+v.links.length+' links':'Imported links')+'</small></div>';
 if(v.error||v.loading||!v.links?.length){root.innerHTML=top+(v.error?'<p role="alert">Could not read tracking data. Check your staff access. <button type="button" data-st="retry">Retry</button></p>':v.loading?'<p role="status">Loading creator links and performance…</p>':'<p class="muted">No verified tracking links are available for this creator.</p>');root.onclick=e=>{if(e.target.closest('[data-st="retry"]'))load(v,!v.ready)};return}
 const select=(key,title)=>`<label>${title}<select data-st-field="${key}"><option value="">All</option>${uniq(v.links.map(l=>l[key])).map(x=>`<option ${v[key]===x?'selected':''}>${esc(x)}</option>`).join('')}</select></label>`;
 const platforms=uniq(v.links.map(l=>l.network));const campaigns=x=>/conversion|campaign|linkhost|paid ads|domain|all platforms/i.test(x);
 const chips=group=>platforms.filter(x=>campaigns(x)===group).map(x=>`<button type="button" data-st="network" data-val="${esc(x)}" aria-pressed="${v.platforms.has(x)}">${esc(x)} <small>${v.links.filter(l=>l.network===x).length}</small></button>`).join('');
 const networks=chips(false),campaign=chips(true);
 root.innerHTML=top+`<div class="st-tools"><label>Search links<input data-st-field="q" type="search" value="${esc(v.q)}" placeholder="Name, @handle, platform or URL"></label><label>Month<input type="month" data-st-field="month" max="${v.last.slice(0,7)}" value="${v.month}"></label>${select('account','Account')}${select('service','Service')}${select('status','Status')}<button type="button" data-st="clear">Reset</button></div><div class="st-chips"><button type="button" data-st="all" aria-pressed="${!v.platforms.size}">All platforms</button>${networks}</div>${campaign?'<div class="st-chips"><small>Campaigns &amp; other</small>'+campaign+'</div>':''}<div data-st-results></div>`;
 const results=()=>{const box=root.querySelector('[data-st-results]');if(!box)return;box.innerHTML=renderTrackingResults(v,{metric,labels,total,fmt,pretty,trend,monthWindow,uniq,pad})};results();
 root.oninput=e=>{if(e.target.dataset.stField==='q'){v.q=e.target.value;v.page=0;results()}};
 root.onchange=e=>{let el=e.target,k=el.dataset.stField;if(!['account','status','service','month','metric'].includes(k))return;if(k==='month'){if(!el.value||!el.validity.valid){el.value=v.month;return}v.month=el.value;v.page=0;load(v,false);return}v[k]=k==='metric'?Number(el.value):el.value;v.page=0;results();if(k==='metric')boxFocus('[data-st-field="metric"]')};
 function boxFocus(selector){root.querySelector(selector)?.focus({preventScroll:true})}
 root.onclick=e=>{const b=e.target.closest('[data-st]');if(!b)return;const {st:k,val:x}=b.dataset;
 if(k==='clear'){const reload=v.month!==v.last.slice(0,7);clear(v);v.month=v.last.slice(0,7);if(reload)load(v,false);else{draw(v);boxFocus('[data-st-field="q"]')}return}
 if(k==='network'||k==='all'){if(k==='all')v.platforms.clear();else if(v.platforms.has(x))v.platforms.delete(x);else v.platforms.add(x);v.page=0;for(const el of root.querySelectorAll('[data-st="network"],[data-st="all"]'))el.setAttribute('aria-pressed',el.dataset.st==='all'?!v.platforms.size:v.platforms.has(el.dataset.val))}
 else if(k==='sort'){v.dir=v.sort===Number(x)?-v.dir:-1;v.sort=Number(x);v.page=0}
 else if(k==='prev'||k==='next')v.page+=k==='prev'?-1:1;else return;results();if(k==='sort')boxFocus('[data-st="sort"][data-val="'+x+'"]');if(k==='prev'||k==='next')boxFocus('[data-st="'+k+'"]:not(:disabled),[data-st="'+(k==='next'?'prev':'next')+'"]:not(:disabled)')};
 }
 return {reset(){view=null},panel(id){if(!/^[a-f0-9-]{36}$/i.test(String(id))||!t.signedIn?.())return '';if(!view||view.id!==id){view={id,seq:0};clear(view)}const v=view;queueMicrotask(()=>{if(view!==v||!host(v))return;if(!v.seq)load(v,true);else draw(v)});return '<section class="panel st-profile" data-social-tracking="'+esc(id)+'"></section>'}};
}
function renderTrackingResults(v,{metric,labels,total,fmt,pretty,trend,monthWindow,uniq,pad}){
 const terms=v.q.toLowerCase().trim().split(/\s+/).map(x=>x.replace(/^@/,''));
 const list=v.links.filter(l=>(!v.platforms.size||v.platforms.has(l.network))&&['account','service','status'].every(k=>!v[k]||l[k]===v[k])&&terms.every(q=>l.hay.includes(q)));
 const hint=`<div class="st-flex"><span role="status">${list.length} of ${v.links.length} tracking links · ${new Set(list.map(l=>l.social.profile_url).filter(Boolean)).size} profiles</span><small>Last import ${esc(v.links.map(l=>l.imported_at).sort().pop()?.slice(0,10))}</small></div>`;
 if(!list.length)return hint+'<p>No links match these filters. <button type="button" data-st="clear">Reset filters</button></p>';
 const {prev,end,prevEnd}=monthWindow(v.month,v.last),now=list.flatMap(l=>l.current),prior=list.flatMap(l=>l.prior);
 const coverage=new Set(now.map(r=>r.observed_on)).size,comparison=new Set(prior.map(r=>r.observed_on)).size;
 const cards=metric.map((_,i)=>{const value=total(now,i),last=total(prior,i);return `<div><small>${labels[i]}</small><strong>${fmt(value,i)}</strong><small>${coverage===end&&comparison===prevEnd?trend(value,last):'Incomplete period'} · ${fmt(last,i)} prior</small></div>`}).join('');
 const accounts=uniq(list.map(l=>l.account)).map(a=>{const rows=list.filter(l=>l.account===a).flatMap(l=>l.current);return `<div class="st-account"><b>${esc(a)}</b>${metric.map((_,i)=>`<span>${fmt(total(rows,i),i)} ${['tracked','clicks','subs'][i]}</span>`).join('')}</div>`}).join('');
 const points=Array.from({length:end},(_,j)=>{const day=v.month+'-'+pad(j+1),rows=now.filter(r=>r.observed_on===day);return {day,nums:metric.map((_,i)=>total(rows,i))}}),peak=Math.max(1,...points.map(p=>Math.abs(p.nums[v.metric]||0)));
 const chart=now.length?`<div class="st-flex"><b>Daily performance</b><select aria-label="Chart measure" data-st-field="metric">${labels.map((l,i)=>`<option value="${i}" ${v.metric===i?'selected':''}>${l}</option>`).join('')}</select></div><div class="st-bars" role="img" aria-label="${labels[v.metric]} by day. Exact figures in daily table below.">${points.map(({day,nums})=>{const val=nums[v.metric];return `<span title="${day} · ${fmt(val,v.metric)}" style="height:${val==null?0:Math.max(3,100*Math.abs(val)/peak)}%;background:var(--${val<0?'danger':val===0?'line':'accent'})"></span>`}).join('')}</div><div class="st-flex"><small>1 ${pretty(v.month)}</small><small>${coverage} / ${end} days reported</small><small>${end} ${pretty(v.month)}</small></div><details><summary>Daily figures</summary><div class="st-scroll"><table><thead><tr><th>Date</th>${labels.map(x=>'<th>'+x+'</th>').join('')}</tr></thead><tbody>${points.map(p=>`<tr><td>${p.day}</td>${p.nums.map((n,i)=>'<td>'+fmt(n,i)+'</td>').join('')}</tr>`).join('')}</tbody></table></div></details>`:'<p class="muted">No daily figures for this selection. The links below remain available.</p>';
 list.sort((a,b)=>{const x=a.values[v.sort],y=b.values[v.sort];return x==null?(y==null?0:1):y==null?-1:v.dir*(x-y)||a.url.localeCompare(b.url)});
 const pageSize=10,pages=Math.ceil(list.length/pageSize);v.page=Math.max(0,Math.min(pages-1,v.page));
 const anchor=(url,label)=>/^https:\/\/[a-z0-9.-]+\//i.test(url)?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(url)}">${esc(label||url)} ↗</a>`:'—';
 const rows=list.slice(v.page*pageSize,(v.page+1)*pageSize).map(l=>`<tr><td><b>${esc(l.network)}</b><br>${anchor(l.social.profile_url,l.social.handle||l.social.profile_url?.replace('https://',''))}</td><td>${anchor(l.url,l.label||l.url.split('/').pop())}<small>${esc(l.account)} · ${esc(l.service)} · ${esc(l.status)}</small><small>${esc(l.url.replace('https://onlyfans.com/',''))}${l.link_created_on?' · Created '+esc(l.link_created_on):''}</small></td>${l.values.map((n,i)=>`<td>${fmt(n,i)}</td>`).join('')}</tr>`).join('');
 return hint+`<div class="st-range">1–${end} ${pretty(v.month)} compared with 1–${prevEnd} ${pretty(prev)}</div><div class="st-cards">${cards}</div>${accounts}${chart}<div class="st-scroll" tabindex="0" role="region" aria-label="Filtered tracking links"><table><thead><tr><th>Source / profile</th><th>Tracking link</th>${labels.map((x,i)=>`<th ${v.sort===i?'aria-sort="'+(v.dir<0?'descending':'ascending')+'"':''}><button type="button" data-st="sort" data-val="${i}">${x} ${v.sort===i?(v.dir<0?'↓':'↑'):'↕'}</button></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>${pages>1?`<div class="st-flex"><button type="button" data-st="prev" ${!v.page?'disabled':''}>Previous</button> Page ${v.page+1} of ${pages} <button type="button" data-st="next" ${v.page+1===pages?'disabled':''}>Next</button></div>`:''}<p class="muted">Daily link attribution only. Missing figures appear as —. Do not add these figures to Infloww sales.</p>`;
}
