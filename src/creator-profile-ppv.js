// Creator profile sections: Scripts (grouped by tags) and PPV (last 12 completed
// months, fetched month by month), plus the PPV Tech panel (per-creator tech person).
// Rendered inside the Creator Master profile page. All provider reads go through the
// staff-authenticated ccm-ppv-analytics edge function; snapshot-first for Scripts
// (live fallback per account), live monthly windows for PPV. No dummy data anywhere:
// loading, empty, error and "Waiting for PRO" states are always explicit.
import * as t from './supabase-historical.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const int=v=>{const n=Number(v);return Number.isFinite(n)?n.toLocaleString('en-US'):'—'};
function money(v){const n=Number(v);return Number.isFinite(n)?(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'}
function moneyMaybe(v){return v===null||v===undefined||v===''?'—':money(v)}
const PRO_NOTE='Waiting for PRO';

function sleep(ms){return new Promise(r=>setTimeout(r,ms))}

export function createCreatorProfilePpv({render,toast,showModal,openForm,label,input,area,btn}){
 const state={
  creatorId:null,accounts:[],
  scripts:null,scriptsState:'idle',scriptsError:null,
  ppvMonths:[],ppvState:'idle',ppvError:null,ppvLoadingMonth:null,ppvComplete:false,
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
  for(let i=1;i<=MONTHS_BACK;i++){
   const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-i,1));
   const startMs=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1);
   const endMs=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)-1;
   out.push({key:d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0'),
    label:d.toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}),
    startMs,endMs});
  }
  return out.reverse(); // oldest first; loads happen newest first
 }

 // ---------- paged fetch with retry (same contract as the PPV page) ----------
 function paceMs(){return Math.max(0,Number(globalThis.CCM_CPP_PACE_MS)||160)}
 async function paged(call,maxPages){
  const out=[];const seen=new Set();let cursor=null,pages=0,complete=true,note=null;
  while(pages<maxPages){
   let body=null,attempts=0,lastErr=null;
   while(attempts<=2){
    try{await sleep(attempts===0?(cursor?paceMs():0):1500*attempts);body=await call(cursor);lastErr=null;break}
    catch(err){
     lastErr=err;
     const msg=String(err&&err.message||'');
     if(!((err&&err.kind==='rate_limited')||(err&&err.kind==='unavailable')||/rate limit|temporarily unavailable/i.test(msg)))break;
     attempts++;
    }
   }
   if(lastErr)throw lastErr;
   if(!body||typeof body!=='object')throw new Error('The provider response could not be read.');
   const rows=Array.isArray(body.rows)?body.rows:[];
   for(const r of rows){
    const ref=String(r.transactionId||r.automatedMessageId||r.priorityMassMessageId||'');
    if(ref){if(seen.has(ref))continue;seen.add(ref)}
    out.push(r);
   }
   pages++;
   if(body.pagination_state==='indeterminate'||body.has_more!==true){
    if(body.pagination_state==='indeterminate'){complete=false;note=body.pagination_reason||'Pagination could not be verified; results may be partial.'}
    else if(body.errors&&body.errors.length){note=body.errors.length+' record(s) were refused by the provider.'}
    break;
   }
   if(typeof body.next_cursor!=='string'||!body.next_cursor){complete=false;note='More pages were reported without a cursor to continue.';break}
   cursor=body.next_cursor;
  }
  if(pages>=maxPages&&out.length){complete=false;note='Page guard reached; results may be partial.'}
  return {rows:out,complete,note};
 }

 // ---------- Scripts: snapshot-first, live fallback ----------
 async function loadScripts(){
  state.scriptsState='loading';state.scriptsError=null;renderScriptsBody();
  const accounts=state.accounts;
  try{
   // 1. today's snapshots per linked account
   const lists=[],stats=[];
   for(const acc of accounts){
    const cid=String(acc.external_account_id);
    const [l,s]=await Promise.all([
     t.ppvScriptsSnapshots('lists',cid,null),
     t.ppvScriptsSnapshots('stats',cid,null),
    ]);
    if(l&&Array.isArray(l.rows))for(const r of l.rows)lists.push({...r,__account:acc});
    if(s&&Array.isArray(s.rows))for(const r of s.rows)stats.push({...r,__account:acc});
   }
   if(lists.length){
    state.scripts={groups:groupsFrom(lists,stats),source:'snapshot'};
    state.scriptsState='ok';renderScriptsBody();return;
   }
   // 2. live per-account fallback
   const groups=new Map();
   for(const acc of accounts){
    const cid=String(acc.external_account_id);
    const tags=await paged(c=>t.ppvScriptsTags(cid,100,c),5);
    for(const tag of tags.rows){
     const tagId=String(tag.id);
     const g=groups.get(tagId)||{id:tagId,name:tag.tagName||tag.name||('Tag '+tagId),description:tag.description||tag.tagDescription||'',scripts:new Map(),totals:null,spentSeen:false};
     const list=await paged(c=>t.ppvScriptsList(cid,'TAG',tagId,100,c),3);
     for(const s of list.rows){
      const sid=String(s.id);
      if(!g.scripts.has(sid))g.scripts.set(sid,{id:sid,name:s.name||('Script '+sid),stats:null,spent:null});
     }
     const st=await t.ppvScriptsStats(cid,'tag',tagId).catch(()=>null);
     const d=st&&st.data?st.data:{};
     g.totals={send_count:d.sendCount,pay_used_count:d.payUsedCount,purchase_count:d.purchaseCount,revenue_cents:d.revenueAmount};
     if(d.spentAmount!==undefined||d.spent!==undefined){g.spentSeen=true;g.totals.spent_cents=d.spentAmount!==undefined?d.spentAmount:d.spent}
     for(const sid of g.scripts.keys()){
      const ss=await t.ppvScriptsStats(cid,'script',sid).catch(()=>null);
      const sd=ss&&ss.data?ss.data:{};
      const row=g.scripts.get(sid);
      row.stats={send_count:sd.sendCount,pay_used_count:sd.payUsedCount,purchase_count:sd.purchaseCount,revenue_cents:sd.revenueAmount};
      if(sd.spentAmount!==undefined||sd.spent!==undefined){g.spentSeen=true;row.spent=sd.spentAmount!==undefined?sd.spentAmount:sd.spent}
     }
     groups.set(tagId,g);
    }
   }
   state.scripts={groups:[...groups.values()],source:groups.size?'live':'empty'};
   state.scriptsState=groups.size?'ok':'empty';
  }catch(err){
   state.scriptsState='error';state.scriptsError=err.message||'Scripts data could not be loaded.';
  }
  renderScriptsBody();
 }
 function statCell(v,kind){return kind==='money'?moneyMaybe(v):int(v)}
 function groupsFrom(lists,stats){
  const groups=new Map();
  for(const l of lists){
   const tagId=String(l.filter_id);
   const g=groups.get(tagId)||{id:tagId,name:('Tag '+tagId),description:'',scripts:new Map(),totals:null,spentSeen:false};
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
  if(state.scriptsState==='loading'){node.innerHTML='<p class="muted">Loading scripts by tag…</p>';return}
  if(state.scriptsState==='error'){node.innerHTML='<div class="note warning"><strong>Scripts could not be loaded.</strong><p>'+esc(state.scriptsError)+'</p></div>'+btn('Retry','data-cpp-retry-scripts="1"','small');return}
  if(state.scriptsState!=='ok'||!state.scripts||!state.scripts.groups.length){node.innerHTML='<p class="muted">No scripts found for this creator yet. Data appears here after the first Scripts snapshot (nightly at 00:00 UK) or the first live read.</p>';return}
  const spentAvailable=state.scripts.groups.some(g=>g.spentSeen);
  node.innerHTML=state.scripts.groups.map(g=>{
   const t=g.totals||{};
   let h='<h3 style="margin-top:14px">'+esc(g.name)+'</h3><p class="muted">'+esc(g.description||'No description provided')+'</p>';
   h+='<div class="kpis">'+kpiCard('Sends',statCell(t.send_count))+kpiCard('Paid sends',statCell(t.pay_used_count))+kpiCard('Purchases',statCell(t.purchase_count))+kpiCard('Revenue',statCell(t.revenue_cents,'money'))+(spentAvailable?kpiCard('Spent',statCell(t.spent_cents,'money')):'')+'</div>';
   const rows=[...g.scripts.values()].map(s=>{
    const st=s.stats||{};
    return '<tr><td><strong>'+esc(s.name)+'</strong></td><td>'+statCell(st.send_count)+'</td><td>'+statCell(st.pay_used_count)+'</td><td>'+statCell(st.purchase_count)+'</td><td>'+statCell(st.revenue_cents,'money')+'</td>'+(spentAvailable?'<td>'+statCell(s.spent,'money')+'</td>':'')+'</tr>';
   });
   h+=table(['Script','Sends','Paid sends','Purchases','Revenue'].concat(spentAvailable?['Spent']:[]),rows);
   return h;
  }).join('')+'<p class="muted" style="margin-top:8px">Source: '+(state.scripts.source==='snapshot'?'latest daily snapshot':'live Infloww read')+'. A reserved “PPV Tech” panel sits below.</p>';
 }

 // ---------- PPV: monthly progressive loads ----------
 async function loadPpv(){
  state.ppvState='loading';state.ppvError=null;state.ppvMonths=[];state.ppvComplete=false;renderPpvBody();
  const accounts=state.accounts;
  const myCreator=state.creatorId;
  const wins=monthWindows();
  try{
   for(let i=wins.length-1;i>=0;i--){
    if(state.creatorId!==myCreator)return; // profile switched mid-load
    const w=wins[i];
    state.ppvLoadingMonth=w.label;
    const rows=[];
    for(const acc of accounts){
     const pid=String(acc.external_account_id);
     const tx=await paged(c=>t.ppvTransactions(pid,w.startMs,w.endMs,100,c),MAX_PAGES_TX);
     for(const r of tx.rows)if(String(r.type||'').toLowerCase()==='messages')rows.push({...r,__kind:'unlock',__account:acc,__month:w});
     for(const [mode,kind] of [[t.ppvTriggered,'triggered'],[t.ppvPriorityMass,'mass']]){
      const res=await paged(c=>mode(pid,w.startMs,w.endMs,100,c,null),MAX_PAGES_MASS);
      for(const r of res.rows)rows.push({...r,__kind:'mass',__sub:kind,__account:acc,__month:w});
     }
    }
    state.ppvMonths.push({win:w,rows,loadedAt:new Date().toISOString()});
    renderPpvBody();
   }
   state.ppvComplete=true;state.ppvLoadingMonth=null;
   if(state.ppvMonths.every(m=>!m.rows.length))state.ppvState='empty';else state.ppvState='ok';
  }catch(err){
   state.ppvState=state.ppvMonths.some(m=>m.rows.length)?'ok':'error';
   state.ppvError=err.message||'PPV data could not be loaded.';
  }
  state.ppvLoadingMonth=null;
  renderPpvBody();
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
  return ['<option value="all" '+(state.month==='all'?'selected':'')+'>All 12 months</option>',
   ...state.ppvMonths.slice().sort((a,b)=>b.win.key.localeCompare(a.win.key))
    .map(m=>'<option value="'+m.win.key+'" '+(state.month===m.win.key?'selected':'')+'>'+esc(m.win.label)+'</option>')];
 }
 function ppvKpis(){
  const rows=ppvFiltered();
  const unlocks=rows.filter(r=>r.__kind==='unlock');
  const mass=rows.filter(r=>r.__kind==='mass');
  let revenue=0,revMissing=0,purchases=unlocks.length,sent=0,messages=mass.length;
  for(const r of unlocks){const amt=Number(r.amount);if(Number.isFinite(amt))revenue+=amt;else revMissing++}
  for(const r of mass)sent+=Number(r.numberOfTimesSent)||0;
  return {count:rows.length,revenue,revMissing,purchases,sent,messages};
 }
 function renderPpvBody(){
  const node=ppvBody();if(!node)return;
  if(state.ppvState==='loading'&&!state.ppvMonths.length){
   node.innerHTML='<p class="muted">Loading PPV data for the last 12 months'+(state.ppvLoadingMonth?' — '+esc(state.ppvLoadingMonth):'')+'…</p>';return}
  const monthBar='<div class="filters">'+
   '<label>Month<select data-cpp-month>'+monthOptions().join('')+'</select></label>'+
   '<label>Find<input class="search" data-cpp-search placeholder="Message, fan, trigger…" value="'+esc(state.search)+'"></label>'+
   '<label>Purchases<select data-cpp-purchase>'+[['','All'],['purchased','Purchased'],['not_purchased','No purchases yet'],['canceled','Canceled']].map(([v,l])=>'<option value="'+v+'" '+(state.purchase===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label>'+
   '<label>Min price<input type="number" min="0" step="0.01" data-cpp-pricemin value="'+esc(state.priceMin)+'" placeholder="0.00"></label>'+
   '<label>Max price<input type="number" min="0" step="0.01" data-cpp-pricemax value="'+esc(state.priceMax)+'" placeholder="99.99"></label>'+
   '<label>From<input type="date" data-cpp-from value="'+esc(state.from)+'"></label>'+
   '<label>To<input type="date" data-cpp-to value="'+esc(state.to)+'"></label>'+
   '</div>';
  if(state.ppvState==='error'&&!state.ppvMonths.length){
   node.innerHTML='<div class="note warning"><strong>PPV data could not be loaded.</strong><p>'+esc(state.ppvError||'')+'</p></div>'+btn('Retry','data-cpp-retry-ppv="1"','small');return}
  const k=ppvKpis();
  let h=monthBar;
  if(state.ppvLoadingMonth)h+='<p class="muted">Loading '+esc(state.ppvLoadingMonth)+'…</p>';
  if(state.ppvError&&state.ppvMonths.length)h+='<div class="note warning"><strong>Some months failed to load.</strong><p>'+esc(state.ppvError)+'</p></div>'+btn('Retry remaining','data-cpp-retry-ppv="1"','small');
  h+='<div class="kpis">'
   +kpiCard('Revenue (unlock events)',money(k.revenue),k.revMissing?'+'+k.revMissing+' without amount':'from transactions · type=messages','◈')
   +kpiCard('Purchases',int(k.purchases),'unlock events in range','◈')
   +kpiCard('Mass messages',int(k.messages),'triggered + priority','◈')
   +kpiCard('Sends',int(k.sent),'times mass messages were sent','◈')
   +'</div>';
  const rows=ppvFiltered();
  if(!rows.length){
   h+='<p class="muted">No PPV records match these filters'+(state.ppvState==='loading'?' (more months still loading)':'')+'.</p>';
  }else{
   const unlocks=rows.filter(r=>r.__kind==='unlock');
   const mass=rows.filter(r=>r.__kind==='mass');
   h+='<h3>Paid message sends <small class="muted">("Viewed" counts: '+PRO_NOTE+')</small></h3>';
   h+=table(['Message','Type','Sent','Purchased','Revenue','Viewed','Canceled','Media','Month'],mass.map(r=>'<tr>'
    +'<td>'+(r.messageContent||r.content?'<small>'+esc(String(r.messageContent||r.content).slice(0,120))+'</small>':'<span class="muted">—</span>')+'</td>'
    +'<td>'+esc(r.__sub==='triggered'?'Triggered':'Mass')+'</td>'
    +'<td>'+int(r.numberOfTimesSent)+'</td><td>'+int(r.numberOfPurchases)+'</td>'
    +'<td>'+moneyMaybe(r.revenue)+'</td>'
    +'<td><span class="badge amber">'+PRO_NOTE+'</span></td>'
    +'<td>'+(canceled(r)?'<span class="badge red">Canceled</span>':'—')+'</td>'
    +'<td>'+(hasMedia(r)?'<span class="badge gray">Media</span>':'—')+'</td>'
    +'<td><small>'+esc(r.__monthLabel)+'</small></td></tr>'));
   h+='<h3>Purchase events (transactions · type=messages)</h3>';
   h+=table(['When','Fan','Amount','Currency','Month'],unlocks.map(r=>'<tr>'
    +'<td><small>'+esc(whenIso(typeof r.createdTime==='string'&&/^\d+$/.test(r.createdTime)?Number(r.createdTime):r.createdTime))+'</small></td>'
    +'<td>'+esc(r.fanName||r.fanId||'—')+'</td>'
    +'<td>'+moneyMaybe(r.amount)+'</td><td>'+esc(r.currency||'—')+'</td>'
    +'<td><small>'+esc(r.__monthLabel)+'</small></td></tr>'));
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
 function panels(creatorId,accounts){
  state.creatorId=creatorId;state.accounts=(accounts||[]).filter(a=>a.external_account_id);
  let h='<section class="panel"><h2>Scripts (by tag)</h2><p class="muted">Sends, paid sends, purchases and revenue per tag and per script. Snapshot-first: the latest daily snapshot is shown, with a live read as fallback.</p><div data-cpp-scripts-body><p class="muted">Loading scripts by tag…</p></div></section>';
  h+='<section class="panel"><h2>PPV Tech</h2><div data-cpp-tech-body><p class="muted">Loading PPV Tech…</p></div></section>';
  h+='<section class="panel"><h2>PPV (paid messages · last 12 months)</h2><p class="muted">Mass and triggered paid messages plus purchase events from transactions (type = Messages). Fully searchable and filterable. Month-by-month loading keeps requests small.</p><div data-cpp-ppv-body><p class="muted">Loading PPV data…</p></div></section>';
  return h;
 }
 function mount(creatorId){
  if(state.creatorId!==creatorId)return;
  if(state.scriptsState==='idle')loadScripts();
  if(state.techState==='idle')loadTech();
  if(state.ppvState==='idle')loadPpv();
 }
 // Re-renders all three bodies into freshly mounted DOM (e.g. after the history panel
 // re-renders the whole profile) without refetching anything.
 function renderAll(){renderScriptsBody();renderTechBody();renderPpvBody()}
 function resetFor(creatorId){
  state.creatorId=creatorId;state.accounts=[];
  state.scripts=null;state.scriptsState='idle';state.scriptsError=null;
  state.ppvMonths=[];state.ppvState='idle';state.ppvError=null;state.ppvLoadingMonth=null;state.ppvComplete=false;
  state.month='all';state.search='';state.employee='';state.purchase='';state.priceMin='';state.priceMax='';state.from='';state.to='';
  state.tech=null;state.techState='idle';state.techError=null;
 }

 // ---------- delegated events ----------
 document.addEventListener('click',e=>{
  const retryS=e.target.closest('[data-cpp-retry-scripts]');
  if(retryS){state.scriptsState='idle';loadScripts();return}
  const retryP=e.target.closest('[data-cpp-retry-ppv]');
  if(retryP){state.ppvState='idle';loadPpv();return}
  const retryT=e.target.closest('[data-cpp-retry-tech]');
  if(retryT){state.techState='idle';loadTech();return}
  if(e.target.closest('[data-cpp-tech-edit]')){techEditForm();return}
 });
 document.addEventListener('input',e=>{
  const d=e.target.dataset;
  if(d.cppSearch!==undefined){state.search=e.target.value;renderPpvBody()}
  else if(d.cppPricemin!==undefined){state.priceMin=e.target.value;renderPpvBody()}
  else if(d.cppPricemax!==undefined){state.priceMax=e.target.value;renderPpvBody()}
 });
 document.addEventListener('change',e=>{
  const d=e.target.dataset;
  if(d.cppMonth!==undefined){state.month=e.target.value;renderPpvBody()}
  else if(d.cppPurchase!==undefined){state.purchase=e.target.value;renderPpvBody()}
  else if(d.cppFrom!==undefined){state.from=e.target.value;renderPpvBody()}
  else if(d.cppTo!==undefined){state.to=e.target.value;renderPpvBody()}
 });

 // kpi/table come from the host module's shared helpers via a setter to avoid import cycles.
 // The local kpi wrapper keeps omitted subtitles from rendering as the text "undefined".
 let kpi=()=>'' ,table=()=>'' ;
 const kpiCard=(l,v,s,i)=>kpi(l,v,s||'',i||'');
 function setHelpers({kpi:kk,table:tt}){kpi=kk;table=tt}

 return {panels,mount,resetFor,renderAll,setHelpers,state};
}