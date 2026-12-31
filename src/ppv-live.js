import {ppvSalesSummary,ppvMonthly} from './revenue-performance.js';
// PPV analytics — live Infloww data only. Every number on this page comes from the
// ccm-ppv-analytics proxy (standard Infloww API); there is no demo fallback and no
// placeholder numbers. Pro engagement panels are explicit "coming end of Jan 2027"
// placeholders until the Pro tier ships. Ranges cover completed days only (max 31 days).
// Access: all signed-in staff until roles are defined (server enforces enabled staff).
import * as t from './supabase-historical.js';

function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function kpi(label,value,sub,i=''){
 return '<div class="kpi"><div class="cap">'+esc(label)+'<span>'+(i||'')+'</span></div><div class="value">'+value+'</div><small>'+esc(sub)+'</small></div>';
}
function tableWrap(headers,rows){
 return '<div class="tablewrap"><table><thead><tr>'+headers.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table>'+(!rows.length?'<div class="empty">No matching records.</div>':'')+'</div>';
}
function sleep(ms){return new Promise(r=>setTimeout(r,ms))}
function int(v){const n=Number(v);return Number.isFinite(n)?n.toLocaleString('en-US'):'—'}
function money(v){
 const n=Number(v);
 if(!Number.isFinite(n))return '—';
 return (n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
}
function moneyMaybe(v){return v===null||v===undefined||v===''?'—':money(v)}
function rate(v){
 const n=Number(v);
 if(!Number.isFinite(n))return '—';
 return (n<=1?n*100:n).toFixed(1)+'%';
}
function secs(ms){
 const n=Number(ms);
 if(!Number.isFinite(n)||n<=0)return '—';
 return (n/1000).toFixed(1)+'s';
}
function whenIso(iso){try{return new Date(iso).toLocaleString('en-GB',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'short'})}catch{return '—'}}
function csvCell(v){return '"'+String(v??'').replace(/"/g,'""')+'"'}
function csv(rows){return rows.map(r=>r.map(csvCell).join(',')).join('\n')}
function download(name,data,type){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function stamp(){return new Date().toISOString().replace(/[:.]/g,'-').slice(0,19)}

// Common IANA zones offered in the picker (the API interprets the date range in this zone).
const ZONES=['UTC','America/New_York','America/Chicago','America/Denver','America/Los_Angeles','America/Mexico_City','America/Sao_Paulo','Europe/London','Europe/Dublin','Europe/Paris','Europe/Berlin','Europe/Madrid','Europe/Rome','Europe/Amsterdam','Europe/Stockholm','Europe/Warsaw','Africa/Cairo','Africa/Johannesburg','Asia/Dubai','Asia/Karachi','Asia/Kolkata','Asia/Bangkok','Asia/Singapore','Asia/Manila','Asia/Tokyo','Asia/Seoul','Australia/Sydney','Pacific/Auckland'];
const TABS=[['overview','Overview'],['employees','Employees'],['transactions','Transactions'],['mass','Mass messages'],['compare','Compare'],['docs','Docs & data notes']];
const PRESET_KEY='ccm-ppv-presets-v1';
const MAX_WINDOW_DAYS=31;

function yesterdayIso(){const d=new Date(Date.now()-86400000);return d.toISOString().slice(0,10)}
function daysAgoIso(n){return new Date(Date.now()-n*86400000).toISOString().slice(0,10)}

function loadPresets(){
 try{const raw=localStorage.getItem(PRESET_KEY);const arr=raw?JSON.parse(raw):[];return Array.isArray(arr)?arr:[]}catch{return []}
}
function savePresets(arr){try{localStorage.setItem(PRESET_KEY,JSON.stringify(arr.slice(0,20)))}catch{}}

export function createPpvLive({render,toast}){
 const state={
  tab:'overview',
  status:null,statusState:'idle',statusError:null,
  accounts:null,accountsError:null,creators:null,
  employees:null,employeesError:null,employeesComplete:null,
  creatorIds:[],employeeIds:[],
  from:yesterdayIso().slice(0,7)+'-01',to:yesterdayIso(),tz:'UTC',
  // Per-section: {state:'idle'|'loading'|'ok'|'empty'|'error',error,rows,fetchedAt,note}
  chat:blank(),emp:blank(),tx:blank(),auto:blank(),prio:blank(),
  txSearch:'',autoSearch:'',prioSearch:'',
  presets:loadPresets(),
  busy:null,
 };
 function blank(){return {state:'idle',error:null,rows:[],fetchedAt:null,note:null,complete:null,pages:0}}
 function R(){render()}

 // ---------- name resolution ----------
 function creatorName(pid){
  const acc=(state.accounts||[]).find(a=>String(a.external_account_id)===String(pid));
  if(acc){
   const c=(state.creators||[]).find(c=>c.id===acc.creator_id);
   return (c&&c.display_name)||acc.source_name||acc.source_username||String(pid);
  }
  return 'Creator '+pid;
 }
 function linkedPids(){
  return [...new Set((state.accounts||[]).filter(a=>!a.archived_at&&a.external_account_id).map(a=>String(a.external_account_id)))];
 }
 function creatorGroups(){
  const groups=new Map();
  for(const account of (state.accounts||[])){
   if(account.archived_at||!account.external_account_id)continue;
   const pid=String(account.external_account_id);
   const key=String(account.creator_id||'account:'+pid);
   const group=groups.get(key)||{key,name:creatorName(pid),pids:[]};
   if(!group.pids.includes(pid))group.pids.push(pid);
   groups.set(key,group);
  }
  return [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name));
 }
 function selectedGroup(group){return group.pids.every(pid=>state.creatorIds.includes(pid))}
 function initialCreatorSelection(){
  const selected=[];
  for(const group of creatorGroups()){
   if(selected.length+group.pids.length<=10)selected.push(...group.pids);
  }
  return selected;
 }
 function employeeName(id){
  const e=(state.employees||[]).find(e=>String(e.employeeId)===String(id));
  return (e&&(e.employeeName||e.name))||'Employee '+id;
 }

 // ---------- meta loading ----------
 async function ensure(){
  if(!t.signedIn())return;
  let need=false;
  if(state.statusState!=='ok'){need=true;loadStatus()}
  if(state.accounts===null){need=true;loadAccounts()}
  if(state.employees===null&&!state.employeesError){need=true;loadEmployees()}
  if(need){R();await Promise.allSettled([statusP,accountsP,employeesP]);if(state.tab==='overview'&&state.chat.state==='idle')loadChat();R()}
  else if(state.chat.state==='idle')loadChat();
 }
 let statusP,accountsP,employeesP;
 function loadStatus(){
  state.statusState='loading';state.statusError=null;
  statusP=t.ppvStatus().then(s=>{state.status=s||{};state.statusState='ok'}).catch(err=>{state.statusError=err.message||'Status could not be read.';state.statusState='error'});
 }
 function loadAccounts(){
  state.accountsError=null;
  accountsP=t.ppvDirectory().then(body=>{
   if(!body||!Array.isArray(body.accounts)||!Array.isArray(body.creators))throw new Error('The PPV creator directory returned an invalid response.');
   state.accounts=body.accounts;state.creators=body.creators;
   if(!state.creatorIds.length)state.creatorIds=initialCreatorSelection();
  }).catch(err=>{
   state.accountsError=err.message||'Linked accounts could not be read.';
   state.accounts=[];state.creators=[];state.creatorIds=[];
  }).finally(()=>R());
 }
 function loadEmployees(){
  state.employeesError=null;
  employeesP=(async()=>{
   const out=[];let cursor=null,page=0,complete=true;
   while(page<5){
    const body=await t.ppvEmployees(100,cursor);
    const rows=Array.isArray(body&&body.rows)?body.rows:[];
    out.push(...rows);
    page++;
    if(body&&body.has_more===true&&body.next_cursor){cursor=body.next_cursor}else{complete=body?body.has_more!==true:true;break}
   }
   state.employees=out;state.employeesComplete=complete;
  })().catch(err=>{state.employeesError=err.message||'The employee list could not be read.';state.employees=null});
 }

 // ---------- filter validation ----------
 function windowDays(){return Math.round((Date.parse(state.to+'T00:00:00Z')-Date.parse(state.from+'T00:00:00Z'))/86400000)+1}
 function filtersValid(){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(state.from)||!/^\d{4}-\d{2}-\d{2}$/.test(state.to)){toast('Choose a start and end date.');return false}
  if(windowDays()<=0){toast('The end date must be on or after the start date.');return false}
  if(windowDays()>MAX_WINDOW_DAYS){toast('The date range exceeds '+MAX_WINDOW_DAYS+' days. Split longer ranges.');return false}
  if(state.to>=yesterdayIso().slice(0,10)&&state.to>=new Date().toISOString().slice(0,10)){toast('Only completed date ranges are supported (no today or future dates).');return false}
  return true;
 }
 function msWindow(){
  return {startMs:Date.parse(state.from+'T00:00:00Z'),endMs:Date.parse(state.to+'T00:00:00Z')+86400000-1};
 }

 // ---------- paged provider fetch with retry ----------
 function paceMs(){const per=Number(state.status&&state.status.rate_limit_per_second)||10;return Math.max(150,Math.round(1000/Math.max(1,per)))}
 async function paged(mode,args,maxPages){
  const out=[];const seen=new Set();let cursor=null,pages=0,complete=true,note=null;
  const call=args.call;
  while(pages<maxPages){
   let body=null,attempts=0,lastErr=null;
   while(attempts<=2){
    try{await sleep(attempts===0?paceMs():1500*attempts);body=await call(cursor);lastErr=null;break}
    catch(err){
     lastErr=err;
     const msg=String(err&&err.message||'');
     const transient=(err&&err.kind==='rate_limited')||(err&&err.kind==='unavailable')||/rate limit|temporarily unavailable/i.test(msg);
     if(!transient)break;
     attempts++;
    }
   }
   if(lastErr)throw lastErr;
   if(!body||typeof body!=='object')throw new Error('The provider response could not be read.');
   const rows=Array.isArray(body.rows)?body.rows:[];
   for(const r of rows){
    const ref=r.__ref||String(r.transactionId||r.automatedMessageId||r.priorityMassMessageId||'');
    if(ref){if(seen.has(ref))continue;seen.add(ref)}
    out.push(r);
   }
   pages++;
   if(body.pagination_state==='indeterminate'||body.has_more!==true){
    if(body.pagination_state==='indeterminate'){complete=false;note=body.pagination_reason||'Pagination could not be verified; the result is marked partial.'}
    else if(body.errors&&body.errors.length){note=body.errors.length+' record(s) were refused by the provider for this range.'}
    break;
   }
   if(typeof body.next_cursor!=='string'||!body.next_cursor){complete=false;note='The provider reported more pages without a cursor to continue.';break}
   cursor=body.next_cursor;
  }
  if(pages>=maxPages&&out.length){complete=false;note='Page guard reached ('+maxPages+' pages). Increase the guard or narrow the range.'}
  return {rows:out,complete,note,pages};
 }

 // ---------- section loaders ----------
 async function loadChat(){
  if(state.busy)return;
  if(!state.creatorIds.length){state.chat={...blank(),state:'empty',error:'Select at least one linked creator first.'};R();return}
  if(!filtersValid())return;
  state.busy='chat';state.chat={...blank(),state:'loading'};R();
  try{
   const rows=[];
   for(let i=0;i<state.creatorIds.length;i+=10){
    const chunk=state.creatorIds.slice(i,i+10);
    const body=await t.ppvChatSummary(chunk,state.from,state.to,state.tz);
    const list=(body&&body.data&&Array.isArray(body.data.list))?body.data.list:[];
    for(const r of list)rows.push({platformPid:r.platformPid??r.creatorId??'',replyTime:r.replyTime,fansChatted:r.fansChatted,messagesSent:r.messagesSent,ppvsSent:r.ppvsSent});
    if(body&&Array.isArray(body.errors)&&body.errors.length){
     state.chat.note=((state.chat.note?state.chat.note+' ':'')+'Not returned: '+body.errors.map(e=>creatorName(e.creatorId)+' — '+String(e.errorMessage||'').slice(0,80)).join('; ')).slice(0,400);
    }
   }
   state.chat={...blank(),state:rows.length?'ok':'empty',rows,fetchedAt:new Date().toISOString(),note:state.chat.note};
  }catch(err){state.chat={...blank(),state:'error',error:err.message||'The chat summary could not be loaded.'}}
  state.busy=null;R();
 }
 async function loadEmp(){
  if(state.busy)return;
  if(!state.employeeIds.length){state.emp={...blank(),state:'empty',error:'Select at least one employee first.'};R();return}
  if(!filtersValid())return;
  state.busy='emp';state.emp={...blank(),state:'loading'};R();
  try{
   const body=await t.ppvEmployeeChat(state.employeeIds.slice(0,10),state.from,state.to,state.tz);
   const list=(body&&body.data&&Array.isArray(body.data.list))?body.data.list:(body&&Array.isArray(body.data&&body.data.items)?body.data.items:[]);
   const rows=list.map(r=>({date:r.date,employeeId:r.employeeId,directMessagesSent:r.directMessagesSent,directPpvsSent:r.directPpvsSent,ppvsUnlocked:r.ppvsUnlocked,unlockRate:r.unlockRate,goldenRatio:r.goldenRatio,fansChatted:r.fansChatted,responseTime:r.responseTimeBasedOnScheduledHours,characterCount:r.characterCount}));
   let note=state.emp.note||null;
   if(body&&Array.isArray(body.errors)&&body.errors.length)note='Not returned: '+body.errors.map(e=>employeeName(e.employeeId)+' — '+String(e.errorMessage||'').slice(0,80)).join('; ');
   state.emp={...blank(),state:rows.length?'ok':'empty',rows,fetchedAt:new Date().toISOString(),note};
  }catch(err){state.emp={...blank(),state:'error',error:err.message||'The employee summary could not be loaded.'}}
  state.busy=null;R();
 }
 async function loadTx(creatorId){
  if(state.busy)return;
  if(!filtersValid())return;
  const pids=creatorId?[String(creatorId)]:state.creatorIds;
  if(!pids.length){state.tx={...blank(),state:'empty',error:'Select at least one linked creator first.'};R();return}
  state.busy='tx';state.tx={...blank(),state:'loading'};R();
  try{
   const {startMs,endMs}=msWindow();
   const rows=[];let complete=true,note=null,pages=0;
   for(const pid of pids){
    const res=await paged('transactions',{call:c=>t.ppvTransactions(pid,startMs,endMs,100,c)},40);
    for(const r of res.rows)rows.push({...r,creatorId:pid,__name:creatorName(pid)});
    pages+=res.pages;
    if(!res.complete){complete=false;note=(note?note+' ':'')+creatorName(pid)+': '+(res.note||'partial');}
    if(res.note&&res.complete)note=(note?note+' ':'')+creatorName(pid)+': '+res.note;
   }
   const unlocks=rows.filter(r=>String(r.type||'').toLowerCase()==='messages');
   state.tx={...blank(),state:rows.length?'ok':'empty',rows,unlocks,fetchedAt:new Date().toISOString(),note,complete,pages};
  }catch(err){state.tx={...blank(),state:'error',error:err.message||'Transactions could not be loaded.'}}
  state.busy=null;R();
 }
 async function loadMass(kind){
  if(state.busy)return;
  if(!filtersValid())return;
  const pids=state.creatorIds;
  if(!pids.length){state[kind]={...blank(),state:'empty',error:'Select at least one linked creator first.'};R();return}
  const sec=state[kind];
  if(kind==='auto'&&state.autoSearch)state.autoSearch=state.autoSearch;
  state.busy=kind;state[kind]={...blank(),state:'loading'};R();
  try{
   const {startMs,endMs}=msWindow();
   const empIds=state.employeeIds.length?state.employeeIds.slice(0,10):null;
   const rows=[];let complete=true,note=null,pages=0;
   for(const pid of pids){
    const call=c=>kind==='auto'?t.ppvTriggered(pid,startMs,endMs,100,c,empIds):t.ppvPriorityMass(pid,startMs,endMs,100,c,empIds);
    const res=await paged(kind,{call},20);
    for(const r of res.rows)rows.push({...r,creatorId:pid,__name:creatorName(pid)});
    pages+=res.pages;
    if(!res.complete){complete=false;note=(note?note+' ':'')+creatorName(pid)+': '+(res.note||'partial')}
    else if(res.note)note=(note?note+' ':'')+creatorName(pid)+': '+res.note;
   }
   state[kind]={...blank(),state:rows.length?'ok':'empty',rows,fetchedAt:new Date().toISOString(),note,complete,pages};
  }catch(err){state[kind]={...blank(),state:'error',error:err.message||'Mass messages could not be loaded.'}}
  state.busy=null;R();
 }

 // ---------- derived aggregates ----------
 function chatTotals(){
  let fans=0,msgs=0,ppvs=0,reply=0,replyN=0;
  for(const r of state.chat.rows){
   fans+=Number(r.fansChatted)||0;msgs+=Number(r.messagesSent)||0;ppvs+=Number(r.ppvsSent)||0;
   const rt=Number(r.replyTime);if(Number.isFinite(rt)&&rt>0){reply+=rt;replyN++}
  }
  return {fans,msgs,ppvs,avgReply:replyN?reply/replyN:null,creators:state.chat.rows.length};
 }
 function empTotals(){
  let dmsg=0,dppv=0,unlocked=0,fans=0,chars=0,resp=0,respN=0;
  for(const r of state.emp.rows){
   dmsg+=Number(r.directMessagesSent)||0;dppv+=Number(r.directPpvsSent)||0;unlocked+=Number(r.ppvsUnlocked)||0;fans+=Number(r.fansChatted)||0;chars+=Number(r.characterCount)||0;
   const rt=Number(r.responseTime);if(Number.isFinite(rt)&&rt>0){resp+=rt;respN++}
  }
  return {dmsg,dppv,unlocked,fans,chars,avgResp:respN?resp/respN:null,unlockRate:unlocked/Math.max(1,dppv)};
 }
 function txTotals(){
  const rows=(state.tx.unlocks||[]);
  const byCur=new Map();let count=0;
  for(const r of rows){
   count++;
   const cur=String(r.currency||'UNKNOWN').toUpperCase();
   const g=byCur.get(cur)||{count:0,sum:0,missing:0};
   g.count++;
   const amt=Number(r.amount);
   if(!Number.isFinite(amt))g.missing++;else g.sum+=amt;
   byCur.set(cur,g);
  }
  return {count,byCur:[...byCur.entries()].map(([currency,g])=>({currency,...g,sum:g.missing?null:g.sum})).sort((a,b)=>b.sum-a.sum||a.currency.localeCompare(b.currency))};
 }
 function massTotals(sec){
  let purchases=0,sent=0,revenue=0,revMissing=0,active=0;
  for(const r of (sec.rows||[])){
   purchases+=Number(r.numberOfPurchases)||0;
   sent+=Number(r.numberOfTimesSent)||0;
   const rev=Number(r.revenue);
   if(Number.isFinite(rev))revenue+=rev;else if(r.revenue!==undefined&&r.revenue!==null&&r.revenue!=='')revMissing++;
   if(String(r.status||'').toLowerCase()==='active')active++;
  }
  return {purchases,sent,revenue,revMissing,active,messages:(sec.rows||[]).length};
 }

 // ---------- export ----------
 function exportSection(kind,fmt){
  const sets={
   chat:{rows:state.chat.rows,name:'ppv-chat-summary',head:['Creator id','Creator','Reply time (ms)','Fans chatted','Messages sent','PPVs sent']},
   emp:{rows:state.emp.rows,name:'ppv-employee-summary',head:['Date','Employee id','Employee','Direct messages','Direct PPVs','PPVs unlocked','Unlock rate','Fans chatted','Response time (scheduled hrs)','Characters']},
   tx:{rows:(state.tx.unlocks||[]).filter(r=>txMatch(r)),name:'ppv-message-unlocks',head:['Transaction id','Creator','Fan id','Fan name','Created','Status','Amount','Fee','Net','Currency']},
   auto:{rows:(state.auto.rows||[]).filter(r=>massMatch(r,state.autoSearch)),name:'ppv-automated-messages',head:['Id','Creator','Trigger','Status','Price','Revenue','Purchases','Times sent']},
   prio:{rows:(state.prio.rows||[]).filter(r=>massMatch(r,state.prioSearch)),name:'ppv-priority-mass-messages',head:['Id','Creator','Trigger','Status','Price','Revenue','Purchases','Times sent']},
  };
  const s=sets[kind];
  if(!s||!s.rows.length){toast('Nothing to export yet — load the section first.');return}
  const nameOf={chat:r=>creatorName(r.platformPid),emp:r=>employeeName(r.employeeId),tx:r=>r.__name||creatorName(r.creatorId),auto:r=>r.__name,prio:r=>r.__name};
  const body=s.rows.map(r=>kind==='chat'
    ?[r.platformPid,nameOf.chat(r),r.replyTime,r.fansChatted,r.messagesSent,r.ppvsSent]
    :kind==='emp'
    ?[r.date,r.employeeId,nameOf.emp(r),r.directMessagesSent,r.directPpvsSent,r.ppvsUnlocked,r.unlockRate,r.fansChatted,r.responseTime,r.characterCount]
    :kind==='tx'
    ?[r.transactionId,nameOf.tx(r),r.fanId,r.fanName,r.createdTime,r.status,moneyMaybe(r.amount),moneyMaybe(r.fee),moneyMaybe(r.net),r.currency]
    :[r.automatedMessageId||r.priorityMassMessageId,nameOf[r.kind||kind](r),r.trigger,r.status,moneyMaybe(r.price),moneyMaybe(r.revenue),r.numberOfPurchases,r.numberOfTimesSent]);
  if(fmt==='json'){download(s.name+'-'+stamp()+'.json',JSON.stringify({range:{from:state.from,to:state.to,timezone:state.tz},exported_at:new Date().toISOString(),rows:s.rows},null,2),'application/json')}
  else download(s.name+'-'+stamp()+'.csv',csv([s.head,...body]),'text/csv');
  toast('Export downloaded.');
 }
 function txMatch(r){
  const q=state.txSearch.trim().toLowerCase();
  if(!q)return true;
  return [r.transactionId,r.__name,r.fanId,r.fanName,r.createdTime,r.currency].join(' ').toLowerCase().includes(q);
 }
 function massMatch(r,q){
  q=(q||'').trim().toLowerCase();
  if(!q)return true;
  return [r.automatedMessageId,r.priorityMassMessageId,r.__name,r.trigger,r.messageContent,r.status].join(' ').toLowerCase().includes(q);
 }

 // ---------- presets ----------
 function savePreset(name){
  name=String(name||'').trim();
  if(!name){toast('Give the preset a name.');return}
  const preset={name,creatorIds:[...state.creatorIds],employeeIds:[...state.employeeIds],from:state.from,to:state.to,tz:state.tz,saved_at:new Date().toISOString()};
  state.presets=[preset,...state.presets.filter(p=>p.name!==name)].slice(0,20);
  savePresets(state.presets);toast('Preset "'+name+'" saved.');
 }
 function applyPreset(name){
  const p=state.presets.find(p=>p.name===name);
  if(!p)return;
  state.creatorIds=(p.creatorIds||[]).filter(id=>linkedPids().includes(id));
  state.employeeIds=(p.employeeIds||[]).filter(id=>(state.employees||[]).some(e=>String(e.employeeId)===String(id)));
  state.from=p.from||state.from;state.to=p.to||state.to;state.tz=p.tz||'UTC';
  state.chat=blank();state.emp=blank();state.tx=blank();state.auto=blank();state.prio=blank();
  toast('Preset applied. Load a section to fetch its data.');R();
  if(state.chat.state==='idle')loadChat();
 }
 function deletePreset(name){state.presets=state.presets.filter(p=>p.name!==name);savePresets(state.presets);R()}

 // ---------- view helpers ----------
 function tabBar(){
  return '<div class="tabs">'+TABS.map(([id,label])=>'<button data-ppv-tab="'+id+'" class="'+(state.tab===id?'active':'')+'">'+label+'</button>').join('')+'</div>';
 }
 function secBadge(sec){
  if(!sec)return '';
  if(sec.state==='loading')return '<span class="badge amber">Loading…</span>';
  if(sec.state==='error')return '<span class="badge red">Error</span>';
  if(sec.state==='empty')return '<span class="badge gray">No data</span>';
  if(sec.state==='ok')return sec.complete===false?'<span class="badge amber">Partial</span>':'<span class="badge green">Live</span>';
  return '';
 }
 function freshness(sec){
  if(!sec||!sec.fetchedAt)return '<small class="muted">Not loaded yet — live Infloww read, nothing cached from earlier sessions.</small>';
  return '<small class="muted">Fetched '+whenIso(sec.fetchedAt)+' · live Infloww read · completed days '+esc(state.from)+' → '+esc(state.to)+' ('+esc(state.tz)+')'+(sec.pages?' · '+sec.pages+' page(s)':'')+'</small>';
 }
 function errPanel(msg,retryAttr){
  return '<div class="note warning"><strong>Could not load live data.</strong><p>'+esc(msg)+'</p>'+btn('Retry','data-ppv-run="'+retryAttr+'"','small')+'</div>';
 }
 function btn(txt,attr,cls=''){return '<button class="'+cls+'" '+attr+'>'+txt+'</button>'}
 function bars(items,fmt){
  const max=Math.max(1,...items.map(x=>x.value));
  if(!items.length)return '<p class="muted">No data yet.</p>';
  return items.slice(0,12).map(x=>'<div class="barrow"><span>'+esc(x.label)+'</span><div class="bar"><i style="width:'+Math.max(2,x.value/max*100)+'%"></i></div><strong>'+fmt(x.value)+'</strong></div>').join('');
 }

 // ---------- filter bar ----------
 function creatorPicker(){
  if(state.accountsError)return '<div class="note warning"><strong>Creator accounts could not be loaded.</strong><p>'+esc(state.accountsError)+'</p>'+btn('Retry','data-ppv-accounts-retry','small')+'</div>';
  if(state.accounts===null)return '<p class="muted">Loading linked Infloww accounts…</p>';
  const groups=creatorGroups();
  if(!groups.length)return '<p class="muted">No linked Infloww accounts are available for this staff session.</p>';
  const selected=groups.filter(selectedGroup).length;
  return '<details class="ppv-picker"><summary>Creators ('+selected+'/'+groups.length+' selected · '+state.creatorIds.length+'/10 linked accounts)</summary><div class="ppv-picker-body">'
   +'<div class="inline">'+btn('All','data-ppv-allc','small')+btn('None','data-ppv-nonec','small')+'</div>'
   +groups.map(group=>'<label class="check ppv-choice"><input type="checkbox" data-ppv-creator="'+esc(group.key)+'" '+(selectedGroup(group)?'checked':'')+'> <span>'+esc(group.name)+'</span></label>').join('')
   +'</div></details>';
 }
 function employeePicker(){
  const emps=state.employees||[];
  if(!emps.length)return '<p class="muted">'+(state.employeesError?'Employee list unavailable: '+esc(state.employeesError):'Employee list loading…')+'</p>';
  return '<details class="ppv-picker"><summary>Employees ('+state.employeeIds.length+'/'+emps.length+' selected — max 10)</summary><div class="ppv-picker-body">'
   +'<div class="inline">'+btn('All','data-ppv-alle','small')+btn('None','data-ppv-nonee','small')+'</div>'
   +emps.slice(0,80).map(e=>'<label class="check"><input type="checkbox" data-ppv-eid="'+esc(e.employeeId)+'" '+(state.employeeIds.includes(String(e.employeeId))?'checked':'')+'> '+esc(e.employeeName||e.name||e.employeeId)+'</label>').join('')
   +(state.employeesComplete===false?'<small class="muted">Employee list is long; showing the first pages.</small>':'')
   +'</div></details>';
 }
 function filterBar(runAttr){
  return '<div class="filters">'
   +'<label>From<input type="date" data-ppv-filter="from" value="'+esc(state.from)+'" max="'+esc(yesterdayIso())+'"></label>'
   +'<label>To<input type="date" data-ppv-filter="to" value="'+esc(state.to)+'" max="'+esc(yesterdayIso())+'"></label>'
   +'<label>Timezone<select data-ppv-filter="tz">'+ZONES.map(z=>'<option value="'+z+'" '+(state.tz===z?'selected':'')+'>'+z+'</option>').join('')+'</select></label>'
   +btn(state.busy?'Working…':'Load live data','data-ppv-run="'+runAttr+'"','primary small')+(state.busy?'':' '+btn('Refresh','data-ppv-run="'+runAttr+'"','small'))
   +'<span class="muted small">'+windowDays()+' day window · max '+MAX_WINDOW_DAYS+'</span>'
   +'</div>';
 }
 function presetsBar(){
  return '<div class="ppv-presets"><small class="muted">Saved presets:</small>'
   +(state.presets.length?state.presets.map(p=>'<span class="ppv-preset"><button class="small" data-ppv-preset-load="'+esc(p.name)+'">'+esc(p.name)+'</button><button class="small" data-ppv-preset-del="'+esc(p.name)+'" aria-label="Delete '+esc(p.name)+'">×</button></span>').join(''):'<small class="muted">none yet</small>')
   +btn('＋ Save current selection','data-ppv-preset-save','small')+'</div>';
 }

 // ---------- tabs ----------
 function overviewTab(){
  const c=state.chat;
  let body;
  if(c.state==='error')body=errPanel(c.error,'chat');
  else if(c.state==='idle'||c.state==='loading')body='<p class="muted">'+(c.state==='loading'?'Loading live chat summary…':'Choose a range and load the chat summary.')+'</p>';
  else if(c.state==='empty')body='<p class="empty compact">'+esc(c.error||'Infloww returned no chat activity summary. Monthly sales are shown above.')+'</p>';
  else{
   const tot=chatTotals();
   body='<div class="kpis">'
    +kpi('Creators in range',tot.creators,'Linked accounts queried','◈')
    +kpi('Fans chatted',int(tot.fans),'Sum across creators','◈')
    +kpi('Messages sent',int(tot.msgs),'Chat messages','◈')
    +kpi('PPVs sent',int(tot.ppvs),'Pay-per-view offers','◈')
    +kpi('Avg reply time',tot.avgReply?secs(tot.avgReply):'—','As reported by Infloww','◷')
    +'</div>'
    +'<section class="panel"><h2>PPVs sent by creator</h2>'+bars(state.chat.rows.map(r=>({label:creatorName(r.platformPid),value:Number(r.ppvsSent)||0})),int)+'</section>'
    +'<section class="panel" style="margin-top:16px"><div class="tablehead"><h2>Chat summary per creator</h2><span>'+btn('Export CSV','data-ppv-export="chat:csv"','small')+btn('Export JSON','data-ppv-export="chat:json"','small')+'</span></div>'
    +'<div class="tablewrap"><table><thead><tr><th>Creator</th><th>Reply time</th><th>Fans chatted</th><th>Messages sent</th><th>PPVs sent</th></tr></thead><tbody>'
    +state.chat.rows.map(r=>'<tr><td><strong>'+esc(creatorName(r.platformPid))+'</strong></td><td>'+secs(r.replyTime)+'</td><td>'+int(r.fansChatted)+'</td><td>'+int(r.messagesSent)+'</td><td>'+int(r.ppvsSent)+'</td></tr>').join('')
    +'</tbody></table></div></section>';
  }
  return '<section class="panel">'+filterBar('chat')+'</section>'+ppvSalesSummary(null,creatorGroups().filter(selectedGroup).map(g=>g.key),state.from,state.to&&Number.isFinite(Date.parse(state.to))?new Date(Date.parse(state.to)+86400000).toISOString().slice(0,10):'')+body+(c.note?'<div class="note"><small>'+esc(c.note)+'</small></div>':'')+'<div style="margin-top:8px">'+freshness(c)+'</div>';
 }
 function employeesTab(){
  const s=state.emp;
  let body;
  if(s.state==='error')body=errPanel(s.error,'emp');
  else if(s.state==='idle'||s.state==='loading')body='<p class="muted">'+(s.state==='loading'?'Loading live employee summary…':'Select employees and load their summary.')+'</p>';
  else if(s.state==='empty')body='<p class="empty compact">'+esc(s.error||'No employee summary rows for this range.')+'</p>';
  else{
   const tot=empTotals();
   body='<div class="kpis">'
    +kpi('Direct messages',int(tot.dmsg),'Sent by chatting staff','◈')
    +kpi('Direct PPVs',int(tot.dppv),'PPV offers in direct chat','◈')
    +kpi('PPVs unlocked',int(tot.unlocked),rate(tot.unlockRate)+' of direct PPVs','◈')
    +kpi('Fans chatted',int(tot.fans),'Unique fan conversations','◈')
    +kpi('Avg response time',tot.avgResp?secs(tot.avgResp):'—','Scheduled hours basis','◷')
    +'</div>'
    +'<section class="panel" style="margin-top:16px"><div class="tablehead"><h2>Employee performance (per day)</h2><span>'+btn('Export CSV','data-ppv-export="emp:csv"','small')+btn('Export JSON','data-ppv-export="emp:json"','small')+'</span></div>'
    +'<div class="tablewrap"><table><thead><tr><th>Date</th><th>Employee</th><th>Direct msgs</th><th>Direct PPVs</th><th>Unlocked</th><th>Unlock rate</th><th>Fans chatted</th><th>Response</th><th>Characters</th></tr></thead><tbody>'
    +s.rows.map(r=>'<tr><td>'+esc(r.date||'—')+'</td><td><strong>'+esc(employeeName(r.employeeId))+'</strong></td><td>'+int(r.directMessagesSent)+'</td><td>'+int(r.directPpvsSent)+'</td><td>'+int(r.ppvsUnlocked)+'</td><td>'+rate(r.unlockRate)+'</td><td>'+int(r.fansChatted)+'</td><td>'+secs(r.responseTime)+'</td><td>'+int(r.characterCount)+'</td></tr>').join('')
    +'</tbody></table></div><small class="muted">Rates and response times are reported by Infloww; response time uses scheduled-hours basis.</small></section>';
  }
  return '<section class="panel">'+employeePicker()+filterBar('emp')+'</section>'+body+(s.note?'<div class="note"><small>'+esc(s.note)+'</small></div>':'')+'<div style="margin-top:8px">'+freshness(s)+'</div>';
 }
 function txRowsFiltered(){
  return (state.tx.unlocks||[]).filter(r=>txMatch(r));
 }
 function transactionsTab(){
  const s=state.tx;
  let body;
  if(s.state==='error')body=errPanel(s.error,'tx');
  else if(s.state==='idle'||s.state==='loading')body='<p class="muted">'+(s.state==='loading'?'Loading live message-unlock transactions…':'Load transactions to see PPV message unlocks.')+'</p>';
  else if(s.state==='empty')body='<p class="empty compact">'+esc(s.error||'No transactions for this range — or none of type "messages".')+'</p>';
  else{
   const tot=txTotals();
   const rows=txRowsFiltered();
   body='<div class="kpis">'
    +kpi('Message unlocks',int(tot.count),'Type "messages" only','◈')
    +(tot.byCur.length?tot.byCur.slice(0,3).map(g=>kpi('Unlock total ('+g.currency+')',money(g.sum),g.missing?'+'+g.missing+' without amount':'confirmed + provisional amounts','◈')).join(''):'')
    +'</div>'
    +'<section class="panel" style="margin-top:16px"><h2>Unlock totals per currency</h2>'+bars(tot.byCur.map(g=>({label:g.currency,value:g.sum||0})),v=>money(v))+(tot.byCur.some(g=>g.sum===null)?'<small class="muted">Currencies with missing amounts are excluded from the bars but counted in the totals above.</small>':'')+'</section>'
    +'<section class="panel" style="margin-top:16px"><div class="tablehead"><h2>Message unlock transactions</h2><span>'+rows.length+' of '+s.unlocks.length+' rows · '+btn('Export CSV','data-ppv-export="tx:csv"','small')+btn('Export JSON','data-ppv-export="tx:json"','small')+'</span></div>'
    +'<input class="search" placeholder="Search id, creator, fan, currency…" data-ppv-search="tx" value="'+esc(state.txSearch)+'">'
    +'<div class="tablewrap"><table><thead><tr><th>Transaction</th><th>Creator</th><th>Fan</th><th>Created</th><th>Status</th><th>Amount</th><th>Fee</th><th>Net</th><th>Cur</th></tr></thead><tbody>'
    +rows.slice(0,200).map(r=>'<tr><td><small>'+esc(r.transactionId||'—')+'</small></td><td>'+esc(r.__name)+'</td><td>'+esc(r.fanName||r.fanId||'—')+'</td><td><small>'+esc(whenIso(typeof r.createdTime==='string'&&/^\d+$/.test(r.createdTime)?Number(r.createdTime):r.createdTime))+'</small></td><td>'+esc(r.status||'—')+'</td><td>'+moneyMaybe(r.amount)+'</td><td>'+moneyMaybe(r.fee)+'</td><td>'+moneyMaybe(r.net)+'</td><td>'+esc(r.currency||'—')+'</td></tr>').join('')
    +'</tbody></table></div>'+(rows.length>200?'<small class="muted">Showing the first 200 of '+rows.length+' matching rows — export for the full set.</small>':'')
    +(s.complete===false&&s.note?'<div class="note warning"><small>'+esc(s.note)+'</small></div>':'')
    +'</section>';
  }
  return '<section class="panel">'+filterBar('tx')+'</section>'+body+'<div style="margin-top:8px">'+freshness(s)+'</div>';
 }
 function massTable(kind){
  const s=state[kind];
  const rows=(s.rows||[]).filter(r=>massMatch(r,kind==='auto'?state.autoSearch:state.prioSearch));
  const searchKey=kind==='auto'?'auto':'prio';
  return '<section class="panel" style="margin-top:16px"><div class="tablehead"><h2>'+(kind==='auto'?'Automated messages':'Priority mass messages')+'</h2><span>'+rows.length+' of '+s.rows.length+' rows · '+btn('Export CSV','data-ppv-export="'+(kind==='auto'?'auto':'prio')+':csv"','small')+btn('Export JSON','data-ppv-export="'+(kind==='auto'?'auto':'prio')+':json"','small')+'</span></div>'
   +'<input class="search" placeholder="Search trigger, content, status…" data-ppv-search="'+searchKey+'" value="'+esc(kind==='auto'?state.autoSearch:state.prioSearch)+'">'
   +'<div class="tablewrap"><table><thead><tr><th>Message</th><th>Creator</th><th>Trigger</th><th>Status</th><th>Price</th><th>Revenue</th><th>Purchases</th><th>Times sent</th></tr></thead><tbody>'
   +rows.slice(0,100).map(r=>'<tr><td><small>'+(r.messageContent||r.content?esc(String(r.messageContent||r.content).slice(0,90)):'<span class="muted">—</span>')+'</small></td><td>'+esc(r.__name)+'</td><td>'+esc(r.trigger||'—')+'</td><td>'+esc(r.status||'—')+'</td><td>'+moneyMaybe(r.price)+'</td><td>'+moneyMaybe(r.revenue)+'</td><td>'+int(r.numberOfPurchases)+'</td><td>'+int(r.numberOfTimesSent)+'</td></tr>').join('')
   +'</tbody></table></div>'+(rows.length>100?'<small class="muted">Showing the first 100 of '+rows.length+' matching rows — export for the full set.</small>':'')
   +(s.complete===false&&s.note?'<div class="note warning"><small>'+esc(s.note)+'</small></div>':'')
   +'</section>';
 }
 function massTab(){
  const a=state.auto,p=state.prio;
  let body='';
  for(const [kind,s] of [['auto',a],['prio',p]]){
   if(s.state==='error')body+=errPanel(s.error,kind);
   else if(s.state==='idle'||s.state==='loading')body+='<p class="muted">'+(s.state==='loading'?'Loading live '+(kind==='auto'?'automated':'priority mass')+' messages…':'Load '+(kind==='auto'?'automated':'priority mass')+' messages for the selected creators.')+'</p>';
   else if(s.state==='empty')body+='<p class="empty compact">'+esc(s.error||'No '+(kind==='auto'?'automated':'priority mass')+' messages for this range.')+'</p>';
   else{
    const tot=massTotals(s);
    body+='<div class="kpis">'
     +kpi(kind==='auto'?'Automated messages':'Priority messages',int(tot.messages),int(tot.active)+' active','◈')
     +kpi('Purchases',int(tot.purchases),'In this range','◈')
     +kpi('Revenue',money(tot.revenue),tot.revMissing?'+'+tot.revMissing+' without amount':'as reported (minor units)','◈')
     +kpi('Times sent',int(tot.sent),'Delivery count','◈')
     +'</div>'+massTable(kind);
   }
  }
  return '<section class="panel">'+filterBar('mass')+'</section>'+body
   +'<div style="margin-top:8px">'+freshness(a)+' '+freshness(p)+'</div>'
   +proPanel();
 }
 function compareTab(){
  const ready={tx:state.tx.state==='ok',auto:state.auto.state==='ok',prio:state.prio.state==='ok',chat:state.chat.state==='ok'};
  const pids=[...new Set([...(state.tx.rows||[]).map(r=>r.creatorId),...(state.auto.rows||[]).map(r=>r.creatorId),...(state.prio.rows||[]).map(r=>r.creatorId)])];
  let body='';
  if(!pids.length){
   body='<p class="empty compact">Load Transactions and Mass messages for a range first — the comparison is computed from the live data already fetched in this session, so nothing is requested twice.</p>';
  }else{
   const rows=pids.map(pid=>{
    const txRows=(state.tx.unlocks||[]).filter(r=>String(r.creatorId)===String(pid));
    const txCur={};let txMissing=0;
    for(const r of txRows){
     const cur=String(r.currency||'UNKNOWN').toUpperCase();
     const amt=Number(r.amount);
     if(!Number.isFinite(amt))txMissing++;else txCur[cur]=(txCur[cur]||0)+amt;
    }
    const auto=massTotals({...blank(),rows:(state.auto.rows||[]).filter(r=>String(r.creatorId)===String(pid))});
    const prio=massTotals({...blank(),rows:(state.prio.rows||[]).filter(r=>String(r.creatorId)===String(pid))});
    const chatRow=(state.chat.rows||[]).find(r=>String(r.platformPid)===String(pid));
    return {pid,name:creatorName(pid),txCount:txRows.length,txCur,txMissing,auto,prio,ppvsSent:chatRow?Number(chatRow.ppvsSent)||0:null};
   });
   body='<section class="panel"><div class="tablehead"><h2>Direct unlocks vs mass messaging</h2><span>'+btn('Export CSV','data-ppv-export="compare:csv"','small')+btn('Export JSON','data-ppv-export="compare:json"','small')+'</span></div>'
    +'<div class="tablewrap"><table><thead><tr><th>Creator</th><th>Direct unlocks</th><th>Direct revenue</th><th>Automated purchases</th><th>Automated revenue</th><th>Priority purchases</th><th>Priority revenue</th><th>PPVs sent (chat)</th></tr></thead><tbody>'
    +rows.map(r=>'<tr><td><strong>'+esc(r.name)+'</strong></td>'
     +'<td>'+int(r.txCount)+'</td>'
     +'<td>'+(Object.entries(r.txCur).map(([c,v])=>money(v)+' '+c).join(' · ')||'—')+(r.txMissing?' <span class="badge amber">+'+r.txMissing+' missing</span>':'')+'</td>'
     +'<td>'+int(r.auto.purchases)+'</td><td>'+moneyMaybe(r.auto.revenue)+'</td>'
     +'<td>'+int(r.prio.purchases)+'</td><td>'+moneyMaybe(r.prio.revenue)+'</td>'
     +'<td>'+(r.ppvsSent===null?'—':int(r.ppvsSent))+'</td></tr>').join('')
    +'</tbody></table></div><small class="muted">Direct unlock counts come from transactions of type "messages"; automated and priority purchases come from the mass-message reports. Re-load a section after changing the range to refresh its numbers.</small></section>';
  }
  return body+proPanel();
 }
 function proPanel(){
  return '<section class="panel" style="margin-top:16px"><h2>Infloww API Pro engagement</h2><span class="badge amber">Available with Infloww API Pro (coming end of Jan 2027)</span><p class="muted">The following panels activate automatically once the Pro tier is released and enabled server-side — no dummy data is shown in the meantime:</p><div class="grid3">'
   +[['Direct-message engagement stats','Per-message performance for chatting staff.'],['Mass-message engagement stats','Delivery and purchase performance per mass send.'],['Top-selling messages','Best performing PPV messages ranked.'],['Message buyers','Fan-level buyer lists per message.'],['Engagement charts','Direct and mass messaging trend charts.']].map(([n,d])=>'<div class="panel"><h3>'+esc(n)+'</h3><small class="muted">'+esc(d)+'</small></div>').join('')
   +'</div></section>';
 }
 function docsTab(){
  const st=state.status||{};
  return '<div class="split"><section class="panel"><h2>Live endpoints in use (standard API)</h2>'+tableWrap(['Endpoint','Used for','Windowing'],[[
   ['<code>creator-report/chat-summary</code>','Chat and PPV offer counts per creator','Date range in reporting timezone, ≤31 days'],
   ['<code>employee-report/employee-chat-summary</code>','Per-employee direct messaging and PPV stats','Date range, ≤31 days, groups by day'],
   ['<code>transactions</code>','Message unlock ledger (type "messages")','Unix-ms range, cursor pages of ≤100'],
   ['<code>automated-messages</code>','Automated PPV funnels and revenue','Unix-ms range, cursor pages'],
   ['<code>priority-mass-messages</code>','Priority mass sends and revenue','Unix-ms range, cursor pages'],
  ]])+'</section><section class="panel"><h2>Access & limits</h2><div class="listitem"><span>Who can use this page</span><strong>Any signed-in staff member (until roles are defined)</strong></div><div class="listitem"><span>Shared rate limit</span><strong>'+int(st.rate_limit_per_second||10)+' provider requests/second across all users</strong></div><div class="listitem"><span>Max window per request</span><strong>'+int(st.max_window_days||31)+' days</strong></div><div class="listitem"><span>Lookback</span><strong>Up to '+int(st.lookback_days||366)+' days back</strong></div><div class="listitem"><span>Completed ranges only</span><strong>'+(st.completed_ranges_only?'Yes — today and future dates are refused':'—')+'</strong></div><div class="listitem"><span>Credentials</span><strong>'+(st.credentials_configured?'Configured server-side (never exposed to the browser)':'Missing server-side configuration')+'</strong></div><p class="muted">This page is read-only: nothing is written to Infloww or to the hub database. Provider errors are shown in plain language; raw responses never reach the browser.</p></section></div>'
   +'<section class="panel" style="margin-top:16px"><h2>Data freshness & retention</h2><p class="muted">Every section states exactly when its rows were fetched — numbers are never cached between sign-ins and never mixed with sample data. Infloww retains API history for a limited period (see the Infloww data-retention documentation); older windows return empty results rather than partial guesses. Only completed days are queried, so today\u2019s activity appears tomorrow.</p></section>'
   +proPanel();
 }

 function headless(title,sub){return '<div class="header"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div></div>'}

 // ---------- root view ----------
 function view(){
  if(!t.signedIn())return '';
  let inner='';
  if(state.statusState==='error')inner='<div class="note warning"><strong>The PPV service status could not be read.</strong><p>'+esc(state.statusError)+'</p>'+btn('Retry','data-ppv-status-retry','small')+'</div>';
  else if(state.statusState==='loading')inner='<p class="muted">Connecting to the live PPV service…</p>';
  const body={overview:overviewTab,employees:employeesTab,transactions:transactionsTab,mass:massTab,compare:compareTab,docs:docsTab}[state.tab]||overviewTab;
  return headless('PPV analytics','Live Infloww pay-per-view reporting — chat, employees, message unlocks and mass messaging.')
   +tabBar()
   +(state.tab==='overview'?ppvMonthly()+'<h2>Live report · selected creators</h2>':'')
   +(state.tab==='docs'?'':'<section class="panel" style="margin-bottom:16px">'+presetsBar()+creatorPicker()+(state.tab==='employees'?'':employeePicker())+'</section>')
   +inner
   +body();
 }

 // ---------- events ----------
 document.addEventListener('click',e=>{
  const el=e.target.closest('[data-ppv-tab],[data-ppv-run],[data-ppv-creator],[data-ppv-eid],[data-ppv-allc],[data-ppv-nonec],[data-ppv-alle],[data-ppv-nonee],[data-ppv-export],[data-ppv-preset-save],[data-ppv-preset-load],[data-ppv-preset-del],[data-ppv-status-retry],[data-ppv-accounts-retry],[data-ppv-refresh]');
  if(!el)return;
  const d=el.dataset;
  if(d.ppvTab!==undefined){state.tab=d.ppvTab;R();if(state.tab==='overview'&&state.chat.state==='idle')loadChat();return}
  if(d.ppvStatusRetry!==undefined){loadStatus();R();return}
  if(d.ppvAccountsRetry!==undefined){state.accounts=null;state.creators=null;loadAccounts();R();return}
  if(d.ppvAllc!==undefined){state.creatorIds=initialCreatorSelection();R();return}
  if(d.ppvNonec!==undefined){state.creatorIds=[];R();return}
  if(d.ppvAlle!==undefined){state.employeeIds=(state.employees||[]).slice(0,10).map(e=>String(e.employeeId));R();return}
  if(d.ppvNonee!==undefined){state.employeeIds=[];R();return}
  if(d.ppvCreator!==undefined){
   const group=creatorGroups().find(item=>item.key===d.ppvCreator);
   if(!group)return;
   if(el.checked){
    const next=[...new Set([...state.creatorIds,...group.pids])];
    if(next.length>10){toast('This creator has '+group.pids.length+' linked accounts; the 10-account request limit would be exceeded.');return}
    state.creatorIds=next;
   }else state.creatorIds=state.creatorIds.filter(pid=>!group.pids.includes(pid));
   R();return;
  }
  if(d.ppvEid!==undefined){
   const eid=String(d.ppvEid);
   state.employeeIds=el.checked?(state.employeeIds.includes(eid)?state.employeeIds:[...state.employeeIds,eid]).slice(0,10):state.employeeIds.filter(x=>x!==eid);
   R();return;
  }
  if(d.ppvRun!==undefined){
   const kind=d.ppvRun;
   if(kind==='chat')loadChat();
   else if(kind==='emp')loadEmp();
   else if(kind==='tx')loadTx();
   else if(kind==='mass'){loadMass('auto');loadMass('prio')}
   return;
  }
  if(d.ppvExport!==undefined){const [kind,fmt]=d.ppvExport.split(':');if(kind==='compare')exportCompare(fmt);else exportSection(kind,fmt);return}
  if(d.ppvPresetSave!==undefined){
   showModalPreset();
   return;
  }
  if(d.ppvPresetLoad!==undefined){applyPreset(d.ppvPresetLoad);return}
  if(d.ppvPresetDel!==undefined){deletePreset(d.ppvPresetDel);return}
 });
 document.addEventListener('change',e=>{
  const d=e.target.dataset;
  if(d.ppvFilter){state[d.ppvFilter]=e.target.value;R();return}
 });
 document.addEventListener('input',e=>{
  const d=e.target.dataset;
  if(d.ppvSearch==='tx'){state.txSearch=e.target.value;refreshTxTable()}
  else if(d.ppvSearch==='auto'){state.autoSearch=e.target.value;refreshMassTable('auto')}
  else if(d.ppvSearch==='prio'){state.prioSearch=e.target.value;refreshMassTable('prio')}
 });
 function refreshTxTable(){
  const wrap=document.querySelector('.content .tablewrap table');
  if(!wrap)return;
  const rows=txRowsFiltered();
  const tb=wrap.querySelector('tbody');
  if(tb)tb.innerHTML=rows.slice(0,200).map(r=>'<tr><td><small>'+esc(r.transactionId||'—')+'</small></td><td>'+esc(r.__name)+'</td><td>'+esc(r.fanName||r.fanId||'—')+'</td><td><small>'+esc(whenIso(typeof r.createdTime==='string'&&/^\d+$/.test(r.createdTime)?Number(r.createdTime):r.createdTime))+'</small></td><td>'+esc(r.status||'—')+'</td><td>'+moneyMaybe(r.amount)+'</td><td>'+moneyMaybe(r.fee)+'</td><td>'+moneyMaybe(r.net)+'</td><td>'+esc(r.currency||'—')+'</td></tr>').join('');
 }
 function refreshMassTable(kind){
  const panels=[...document.querySelectorAll('.content section.panel')];
  const sec=state[kind];
  const rows=(sec.rows||[]).filter(r=>massMatch(r,kind==='auto'?state.autoSearch:state.prioSearch));
  const tb=panels.map(p=>p.querySelector('.tablewrap table tbody')).find((tb,i)=>tb&&rows.length>=0&&tb.closest('section').textContent.includes(kind==='auto'?'Automated messages':'Priority mass messages'));
  if(tb)tb.innerHTML=rows.slice(0,100).map(r=>'<tr><td><small>'+(r.messageContent||r.content?esc(String(r.messageContent||r.content).slice(0,90)):'<span class="muted">—</span>')+'</small></td><td>'+esc(r.__name)+'</td><td>'+esc(r.trigger||'—')+'</td><td>'+esc(r.status||'—')+'</td><td>'+moneyMaybe(r.price)+'</td><td>'+moneyMaybe(r.revenue)+'</td><td>'+int(r.numberOfPurchases)+'</td><td>'+int(r.numberOfTimesSent)+'</td></tr>').join('');
 }
 function exportCompare(fmt){
  const pids=[...new Set([...(state.tx.rows||[]).map(r=>r.creatorId),...(state.auto.rows||[]).map(r=>r.creatorId),...(state.prio.rows||[]).map(r=>r.creatorId)])];
  const rows=pids.map(pid=>{
   const txCur={};
   for(const r of (state.tx.unlocks||[]).filter(r=>String(r.creatorId)===String(pid))){
    const cur=String(r.currency||'UNKNOWN').toUpperCase();
    const amt=Number(r.amount);
    if(Number.isFinite(amt))txCur[cur]=(txCur[cur]||0)+amt;
   }
   const auto=massTotals({...blank(),rows:(state.auto.rows||[]).filter(r=>String(r.creatorId)===String(pid))});
   const prio=massTotals({...blank(),rows:(state.prio.rows||[]).filter(r=>String(r.creatorId)===String(pid))});
   const chatRow=(state.chat.rows||[]).find(r=>String(r.platformPid)===String(pid));
   return {creator:creatorName(pid),creator_id:pid,direct_unlocks:(state.tx.unlocks||[]).filter(r=>String(r.creatorId)===String(pid)).length,direct_revenue_by_currency:txCur,automated_purchases:auto.purchases,automated_revenue:auto.revenue,priority_purchases:prio.purchases,priority_revenue:prio.revenue,ppvs_sent:chatRow?Number(chatRow.ppvsSent)||0:null};
  });
  if(!rows.length){toast('Load Transactions and Mass messages first.');return}
  if(fmt==='json')download('ppv-compare-'+stamp()+'.json',JSON.stringify({range:{from:state.from,to:state.to,timezone:state.tz},rows},null,2),'application/json');
  else download('ppv-compare-'+stamp()+'.csv',csv([['Creator','Creator id','Direct unlocks','Direct revenue (by currency)','Automated purchases','Automated revenue','Priority purchases','Priority revenue','PPVs sent (chat)'],...rows.map(r=>[r.creator,r.creator_id,r.direct_unlocks,Object.entries(r.direct_revenue_by_currency).map(([c,v])=>c+':'+money(v)).join(' ')||'—',r.automated_purchases,money(r.automated_revenue),r.priority_purchases,money(r.priority_revenue),r.ppvs_sent??'—'])]),'text/csv');
  toast('Comparison exported.');
 }
 function showModalPreset(){
  // Minimal inline prompt reusing the hub modal would couple this module to app.js internals;
  // a small self-contained dialog keeps the module standalone.
  const name=window.prompt('Name this preset (creators, employees, dates and timezone are saved):','');
  if(name===null)return;
  if(!String(name).trim()){toast('Give the preset a name.');return}
  savePreset(name);
 }

 // ---------- public api ----------
 return {
  view,
  ensure,
  reset(){
   Object.assign(state,{
    tab:'overview',status:null,statusState:'idle',statusError:null,
    accounts:null,accountsError:null,creators:null,employees:null,employeesError:null,employeesComplete:null,
    creatorIds:[],employeeIds:[],from:yesterdayIso().slice(0,7)+'-01',to:yesterdayIso(),tz:'UTC',
    chat:blank(),emp:blank(),tx:blank(),auto:blank(),prio:blank(),
    txSearch:'',autoSearch:'',prioSearch:'',busy:null,
   });
   statusP=accountsP=employeesP=undefined;
  },
  // test hooks
  __state:()=>state,
  __set(){},
 };
}
