import { configured, signedIn, disconnect, loadSharedHistorical } from './supabase-historical.js';
import { config } from './supabase-config.js';
const production=Boolean(config.production);
/* Historical analytics: imported source data, separate from all fictional operational records. */
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v==null?"—":Number(v).toLocaleString("en-US");
const sum=(arr,idx)=>{const vals=arr.map(r=>r[idx]).filter(v=>typeof v==="number");return vals.length?vals.reduce((a,b)=>a+b,0):null};
const safe=v=>{try{let u=new URL(v);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:""}catch{return ""}};
function openStore(){return new Promise((resolve,reject)=>{let r=indexedDB.open("ccm-historical-v1",1);r.onupgradeneeded=()=>r.result.createObjectStore("datasets",{keyPath:"id"});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function cache(mode,record){let db=await openStore();return new Promise((resolve,reject)=>{let t=db.transaction("datasets",mode),s=t.objectStore("datasets"),r=record?s.put(record):s.getAll();t.oncomplete=()=>{db.close();resolve(r.result)};t.onerror=()=>{db.close();reject(t.error)}})}
function validate(d){if(d.schema!==1||!["reports","accounts","snapshots","posts","observations"].every(k=>Array.isArray(d[k])))throw Error("Not a supported normalized historical bundle.");
 const reports=new Set(d.reports.map(r=>r.id)),accounts=new Set(d.accounts.map(a=>a.id)),posts=new Set(d.posts.map(p=>p[0]));
 if(reports.size!==d.reports.length||accounts.size!==d.accounts.length||posts.size!==d.posts.length)throw Error("Duplicate entity keys in file.");
 if(d.snapshots.some(s=>!reports.has(s[0])||!accounts.has(s[1]))||d.observations.some(o=>!reports.has(o[0])||!posts.has(o[1])))throw Error("Missing references in file.");
 return d}
function merge(bundles){let r=new Map(),a=new Map(),s=new Map(),p=new Map(),o=new Map(),skipped=[];for(let d of bundles){
 d.reports.forEach(x=>r.set(x.id,x));d.accounts.forEach(x=>a.set(x.id,x));d.snapshots.forEach(x=>s.set(x[0]+"|"+x[1],x));d.posts.forEach(x=>{if(!p.has(x[0])||x[1])p.set(x[0],x)});d.observations.forEach(x=>o.set(x[0]+"|"+x[1],x));skipped.push(...(d.skipped||[]))}
 return {reports:[...r.values()],accounts:[...a.values()],snapshots:[...s.values()],posts:[...p.values()],observations:[...o.values()],skipped}}
export function createHistorical({render,head,button,kpi,table,getPage,getActor,toast}){
 let shared=false,data=null,error="",loading=false,base=null,imports=[],tab="Performance",f={creator:"",platform:"",start:"",end:"",q:""},limit=50,autoTried=false;
 async function load(){if(loading||data)return;loading=true;try{let response=await fetch("./historical-data.json");if(!response.ok)throw Error("Historical snapshot unavailable");const local=validate(await response.json());if(signedIn())return;base=local;try{imports=await cache("readonly")}catch{}if(signedIn())return;data=merge([base,...imports.map(x=>x.data)]);f.start=data.reports.map(r=>r.date).sort()[0];f.end=data.reports.map(r=>r.date).sort().at(-1)}catch(e){error=e.message}finally{loading=false;if(getPage()==="historical-data")render()}}
 const row=(cells)=>"<tr>"+cells.map(c=>"<td>"+c+"</td>").join("")+"</tr>",opts=(values,val)=>values.map(v=>'<option value="'+esc(v)+'" '+(v===val?'selected':'')+'>'+esc(v||'All')+'</option>').join("");
 function view(){
 if(signedIn()&&!shared){if(!loading&&!autoTried){autoTried=true;error='';data=null;base=null;imports=[];connect()}return head('Historical Data','Imported Social Status reports')+'<div class="panel">'+(error?'Historical records are unavailable for this account. '+button('Retry','data-hist-action="connect"'):'Loading historical records…')+'</div>'}
 
 if((!signedIn()&&getActor()==="Creator portal"))return head("Historical Data","Restricted to internal prototype views.")+'<div class="pane">No creator-facing historical data access.</div>';
 if(!data&&!shared&&!loading&&!error){
  if(signedIn()){if(!autoTried){autoTried=true;connect()}}
  else if(production)error="Sign in from the Creator Master Database screen to read live historical records.";
 }
 if(!data){if(!loading&&!error)load();return head("Historical Data","Social Status historical reporting")+'<div class="pane">'+esc(error||"Loading historical database…")+'</div>'}
 const reports=new Map(data.reports.map(r=>[r.id,r])),accounts=new Map(data.accounts.map(a=>[a.id,a])),posts=new Map(data.posts.map(p=>[p[0],p]));
 const creatorOptions=[...new Set(data.accounts.map(a=>a.creator))].sort(),platformOptions=[...new Set(data.accounts.map(a=>a.platform))].sort();
 const ids=new Set(data.accounts.filter(a=>(!f.creator||a.creator===f.creator)&&(!f.platform||a.platform===f.platform)&&(!f.q||[a.creator,a.handle,a.platform].join(" ").toLowerCase().includes(f.q.toLowerCase()))).map(a=>a.id));
 // The post cohort uses source publication timestamps and report date labels, not daily earned view deltas.
 const eligible=(r)=>r&&r.date>=f.start&&r.date<=f.end;
 const best=new Map(),score=r=>r.date+"|"+({monthly:3,daily:2,creator:1,platform:1}[r.scope]||0)+"|"+(r.lastPost||"");
 for(let o of data.observations){let r=reports.get(o[0]),p=posts.get(o[1]);if(!eligible(r)||!p||!ids.has(p[1]))continue;let date=p[2].slice(0,10);if(date<f.start||date>f.end)continue;let prev=best.get(o[1]);if(!prev||score(r)>score(reports.get(prev[0])))best.set(o[1],o)}
 let metrics=[...best.values()],snap=new Map();for(let s of data.snapshots){let r=reports.get(s[0]);if(!r||r.date>f.end||!ids.has(s[1]))continue;let old=snap.get(s[1]);if(!old||score(r)>score(reports.get(old[0])))snap.set(s[1],s)}
 const accountsWithMetrics=[...ids].map(id=>({a:accounts.get(id),s:snap.get(id),m:[]}));let per=new Map(accountsWithMetrics.map(v=>[v.a.id,v]));metrics.forEach(o=>per.get(posts.get(o[1])[1])?.m.push(o));
 let h=head("Historical Data",shared?"Live Supabase historical records · Read-only":(production?"Connecting…":"Fictional sample / browser-local imports"),button(shared?"Refresh records":"Connect Supabase",'data-hist-action="connect"')+button("Export filtered CSV",'data-hist-action="export"')+(shared?'':button("Import normalized JSON",'data-hist-action="import"',"primary")));
 h+='<div class="note">Reported views are deduplicated post-level observations, not views earned on a specific day. Followers are latest available source snapshots on or before the end date. Reporting dates use the original export labels; publication dates retain the exported timestamp.</div><div class="tabs">'+["Performance","Accounts","Posts","Import history","Database setup"].map(t=>button(t,'data-hist-tab="'+t+'"',tab===t?"active":"")).join("")+'</div>';
 h+='<div class="pane"><div class="filters"><label>Creator<select data-hist-filter="creator">'+opts(["",...creatorOptions],f.creator)+'</select></label><label>Platform<select data-hist-filter="platform">'+opts(["",...platformOptions],f.platform)+'</select></label><label>From<input type="date" data-hist-filter="start" value="'+esc(f.start)+'"></label><label>To<input type="date" data-hist-filter="end" value="'+esc(f.end)+'"></label><label>Find account<input data-hist-filter="q" value="'+esc(f.q)+'" placeholder="Name or handle"></label></div></div>';
 let csvRows=accountsWithMetrics.map(({a,s,m})=>[a.creator,a.platform,a.handle,s?.[2]??"",m.length,sum(m,2)??"",sum(m,3)??""]); 
 if(tab==="Performance"){
 h+='<div class="kpis">'+kpi("Accounts",fmt(ids.size),"Selected source accounts")+kpi("Combined followers",fmt(sum([...snap.values()],2)),"Latest snapshots; not unique people")+kpi("Unique posts",fmt(metrics.length),"Deduplicated in selected period")+kpi("Reported views",fmt(sum(metrics,2)),"Not daily incremental views")+kpi("Engagements",fmt(sum(metrics,3)),"Reported total interactions")+'</div>';
 let breakdown=new Map();for(let {a,m} of accountsWithMetrics){let v=breakdown.get(a.platform)||[];v.push(...m);breakdown.set(a.platform,v)}
 let max=Math.max(1,...[...breakdown.values()].map(v=>sum(v,2)||0));h+='<div class="pane"><h2>Reported views by platform</h2>'+[...breakdown].map(([p,v])=>'<div class="hist-bar"><span>'+esc(p)+'</span><div><i style="width:'+((sum(v,2)||0)/max*100)+'%"></i></div><strong>'+fmt(sum(v,2))+'</strong></div>').join("")+'</div><div class="pane"><h2>Account breakdown</h2>'+table(["Creator","Platform","Handle","Followers","Posts","Views","Engagements"],csvRows.slice(0,limit).map(r=>row(r.map(esc))))+button("Show more accounts",'data-hist-action="more"')+'</div>';
 }else if(tab==="Accounts"){h+='<div class="pane"><h2>Source accounts</h2>'+table(["Creator","Platform","Handle","Last followers","Snapshot date","External ID"],accountsWithMetrics.slice(0,limit).map(({a,s})=>row([esc(a.creator),esc(a.platform),esc(a.handle),fmt(s?.[2]),esc(s?reports.get(s[0]).date:"—"),esc(a.externalId||"Unmatched")])))+button("Show more",'data-hist-action="more"')+'</div>'}
 else if(tab==="Posts"){let ordered=metrics.sort((a,b)=>(b[2]??-1)-(a[2]??-1));h+='<div class="pane"><h2>Top posts</h2>'+table(["Creator","Platform","Published","Type","Views","Engagements","Comments","Shares","Post"],ordered.slice(0,limit).map(o=>{let p=posts.get(o[1]),a=accounts.get(p[1]),u=safe(p[4]);return row([esc(a?.creator),esc(a?.platform),esc(p[2]),esc(p[3]),fmt(o[2]),fmt(o[3]),fmt(o[5]),fmt(o[6]),u?'<a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">Open post</a>':"—"])}))+button("Show more",'data-hist-action="more"')+'</div>'}
 else if(tab==="Import history"){h+='<div class="kpis">'+kpi("Unique reports",fmt(data.reports.length),"Source file fingerprints")+kpi("Duplicates skipped",fmt(data.skipped.length),"Identical data exports")+kpi("Post observations",fmt(data.observations.length),"Raw retained metrics")+kpi("Reconciled",fmt(data.reports.filter(r=>r.reconciled).length),"Summary matches post views")+'</div><div class="pane"><h2>Source history</h2>'+table(["File","Report date","Scope","Posts","Views","Validation"],data.reports.slice().sort((a,b)=>b.date.localeCompare(a.date)).map(r=>row([esc(r.file),esc(r.date),esc(r.scope),fmt(r.posts),fmt(r.views),r.reconciled?"Reconciled":"Review"])) )+'</div><div class="pane"><h2>Skipped files</h2>'+table(["File","Reason"],data.skipped.map(r=>row([esc(r.file),esc(r.reason)])))+'</div>'}
 else{h+='<div class="pane"><h2>Database foundation</h2><p>This transfer package starts with fictional sample records. Connect Supabase using an approved staging login to read the real historical dataset. Additional JSON imports are browser-local only. Demo role selection does not enforce real permissions.</p><p>Supabase migration includes creator/account identity, report provenance, observations, access policies and integration placeholders. API keys must be configured server-side; no live calls are enabled.</p><p>New Excel reports can be normalized by the repository tool and imported as JSON. Direct Excel upload is not enabled yet.</p></div>'}
 view.lastCSV=csvRows;return h;
 }
 document.addEventListener("change",e=>{if(getPage()!=="historical-data")return;let k=e.target.dataset.histFilter;if(k){f[k]=e.target.value;limit=50;render()}});
 document.addEventListener("click",e=>{if(getPage()!=="historical-data"||(!signedIn()&&getActor()==="Creator portal"))return;let el=e.target.closest("[data-hist-tab],[data-hist-action]");if(!el)return;if(el.dataset.histTab){tab=el.dataset.histTab;limit=50;render();return}
 let act=el.dataset.histAction;if(act==="connect"){
 if(shared){shared=false;data=null;base=null;error="";autoTried=false;connect();render();return}
 if(!configured()){toast("Live database is not configured. Set the publishable key first.");return}
 error="";autoTried=true;connect();return;
 }else if(act==="more"){limit+=50;render()}else if(act==="export"){const quote=v=>'"'+String(v??"").replaceAll('"','""').replace(/^[=+@-]/,"'$&")+'"';let csv=[["Creator","Platform","Handle","Followers","Unique posts","Reported views","Engagements"],...(view.lastCSV||[])].map(r=>r.map(quote).join(",")).join("\n");let u=URL.createObjectURL(new Blob([csv],{type:"text/csv"})),a=document.createElement("a");a.href=u;a.download="historical-account-performance.csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}
 else if(act==="import"){if(shared){toast("Shared database import is not enabled. Disconnect to use browser-local prototype imports.");return}let input=document.createElement("input");input.type="file";input.accept=".json,application/json";input.onchange=async()=>{try{let file=input.files[0];if(!file)return;let d=validate(JSON.parse(await file.text()));let id=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(d.reports.map(r=>r.id).sort().join("|")));let record={id:[...new Uint8Array(id)].map(x=>x.toString(16).padStart(2,"0")).join(""),data:d};await cache("readwrite",record);imports=await cache("readonly");data=merge([base,...imports.map(x=>x.data)]);toast("Historical records imported to this browser");render()}catch(err){toast("Import failed: "+err.message)}};input.click()}
 });
 async function connect(){
 if(loading||shared)return;loading=true;try{const result=await loadSharedHistorical();if(!signedIn())return;base=validate(result);shared=true;data=merge([base]);f.start=data.reports.map(r=>r.date).sort()[0];f.end=data.reports.map(r=>r.date).sort().at(-1)}catch(e){error=e.message}finally{loading=false;if(getPage()==="historical-data")render()}
 }
 return {view,setSignedOut(){autoTried=false;shared=false;data=null;base=null;error="";loading=false}};
}
