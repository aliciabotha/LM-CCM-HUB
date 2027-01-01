import {rpc,signedIn,currentUserId,currentRole} from './supabase-historical.js';
const DAY=86400000, cache=new Map(), mounted=new WeakMap(), preferences=new Map();
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nowDay=()=>new Date().toISOString().slice(0,10);
const move=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
const span=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/DAY);
const roles=()=>signedIn()&&['admin','management','ccm'].includes(currentRole());
const money=(n,c)=>c==='UNKNOWN'?(n/100).toFixed(2)+' (currency unknown)':new Intl.NumberFormat('en-US',{style:'currency',currency:c,currencyDisplay:'code'}).format(n/100);
const blank=()=>({gross:0,net:0,messages:0,tips:0,subscriptions:0,other:0,refunds:0,confirmed:0,pending_gross:0,confirmed_gross:0,amount_missing:0,net_missing:0,unknown:0,unknownCurrency:0,tx:0,refundDays:0,refundMissing:0});
const fields=['gross','net','messages','tips','subscriptions','other','confirmed','pending_gross','confirmed_gross','amount_missing','net_missing'];
export function aggregate(data,ids,currency,start,end){
 const list=new Set(ids),out=blank();
 for(const row of data.days||[]){if(!list.has(row.account_id)||row.day<start||row.day>=end)continue;const s=row.summary||{},curr=s.currencies||{},b=curr[currency]||{};
 if(row.endpoint==='transactions'){if(s.sales_basis!=='booked_v2')continue;out.tx++;for(const k of fields)out[k]+=Number(b[k]||0);out.unknown+=Number(s.unknown_status||0);if(currency!=='UNKNOWN')out.unknownCurrency+=Number(curr.UNKNOWN?.confirmed||0)+Number(curr.UNKNOWN?.pending_count||0);}
 if(row.endpoint==='refunds'){out.refundDays++;out.refunds+=Number(b.refunds||0);out.refundMissing+=Number(b.amount_missing||0)+(currency==='UNKNOWN'?0:Number(curr.UNKNOWN?.confirmed||0));}
 }
 out.expected=ids.length*span(start,end);out.full=out.expected>0&&out.tx===out.expected&&!out.amount_missing&&!out.unknown&&!out.unknownCurrency&&currency!=='UNKNOWN';out.refundsFull=out.expected>0&&out.refundDays===out.expected&&!out.refundMissing&&currency!=='UNKNOWN';return out;
}
export function growth(current,prior){if(!current.full||!prior.full)return {text:'—',kind:'amber',detail:'Incomplete comparison'};if(prior.gross===0)return current.gross>0?{text:'↑ New',kind:'green',detail:'No sales in previous period'}:current.gross===0?{text:'→ 0%',kind:'',detail:'No change'}:{text:'—',kind:'',detail:'Previous period was zero'};const p=100*(current.gross-prior.gross)/Math.abs(prior.gross), kind=p>=2?'green':p<=-2?'red':'';return {text:(p>=2?'↑ ':p<=-2?'↓ ':'→ ')+(p>0?'+':'')+p.toFixed(1)+'%',kind,detail:p<=-10?'Decline of 10% or more':p>=10?'Growth of 10% or more':'Compared with previous period',percent:p};}
const badge=(value,kind='')=>'<span class="badge '+kind+'">'+esc(value)+'</span>';
const growthBadge=g=>'<span title="'+esc(g.detail)+'">'+badge(g.text,g.kind)+'</span>';
const metric=(v,c,has=true,partial=false)=>has?esc(money(v,c))+(partial?' <small class="muted">*</small>':''):'—';
const coverage=x=>badge(x.full?'Complete':x.tx===0?'Awaiting sync':'Partial '+x.tx+'/'+x.expected,x.full?'green':'amber');
const period=(d,choice)=>{const today=nowDay();if(choice==='mtd'){const first=today.slice(0,7)+'-01';return {from:first===today?move(today,-1):first,to:today}}return {from:move(today,-Number(choice||7)),to:today}};
function settings(id){if(!preferences.has(id))preferences.set(id,{choice:'7',...period(null,'7'),currency:'USD'});return preferences.get(id)}
function key(id,p){return [currentUserId(),id,p.from,p.to].join('|')}
function byScope(d,ids,c){return {current:aggregate(d,ids,c,d.from,d.to),prior:aggregate(d,ids,c,d.previous_from,d.from)}}
function currencyList(d){const x=new Set();for(const day of d.days||[])for(const c of Object.keys(day.summary?.currencies||{}))x.add(c);return x.size?[...x].sort():['USD']}
const moneyCell=(x,k,c)=>metric(x[k],c,x.tx>0,!x.full||(k==='net'&&x.net_missing>0));
function totalsCard(label,value,sub){return '<div class="note" style="min-width:0;padding:14px"><small class="muted">'+esc(label)+'</small><div style="font-size:1.25rem;font-weight:700;margin:6px 0;overflow-wrap:anywhere">'+value+'</div><small class="muted">'+sub+'</small></div>'}
function accountTable(d,accounts,c){return '<div style="overflow-x:auto"><table style="min-width:1180px;width:100%;text-align:left"><thead><tr>'+['Account','Gross booked sales','Pending settlement','Messages','Tips','Subscriptions','Other','Net before refunds','Refund-related payments','Change','Coverage'].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+accounts.map(a=>{const {current:x,prior:y}=byScope(d,[a.id],c);return '<tr><td><strong>'+esc(a.source_name||'Unnamed account')+'</strong><br><small class="muted">'+esc(a.account_type||'OnlyFans')+'</small></td>'+['gross','pending_gross','messages','tips','subscriptions','other','net'].map(k=>'<td>'+moneyCell(x,k,c)+'</td>').join('')+'<td>'+metric(x.refunds,c,x.refundDays>0,!x.refundsFull)+'</td><td>'+growthBadge(growth(x,y))+'</td><td>'+coverage(x)+(a.failed?' '+badge('Sync issue','red'):'')+'</td></tr>'}).join('')+'</tbody></table></div>'}
function renderData(d,id,p){const currencies=currencyList(d);if(!currencies.includes(p.currency))p.currency=currencies.includes('USD')?'USD':currencies[0];const c=p.currency,ac=d.accounts||[],cr=d.creators||[],{current:x,prior:y}=byScope(d,ac.map(a=>a.id),c),g=growth(x,y);let h='<div class="inline" style="flex-wrap:wrap;gap:8px;margin:12px 0"><label>Period <select data-rp-choice>'+[['1','Yesterday'],['7','Last 7 days'],['30','Last 30 days'],['mtd','Month to date'],['custom','Custom']].map(([v,l])=>'<option value="'+v+'" '+(p.choice===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label>'+(p.choice==='custom'?'<label>From <input type="date" data-rp-from value="'+esc(p.from)+'"></label><label>Through <input type="date" data-rp-through max="'+move(nowDay(),-1)+'" value="'+move(p.to,-1)+'"></label><button data-rp-apply>Apply</button>':'')+'<label>Currency <select data-rp-currency>'+currencies.map(v=>'<option '+(v===c?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label><button data-rp-refresh>Refresh</button></div><p class="muted">'+esc(d.from)+' to '+move(d.to,-1)+' UTC · Previous: '+esc(d.previous_from)+' to '+move(d.from,-1)+' UTC · '+ac.length+' linked account'+(ac.length===1?'':'s')+'</p>';
 if(!ac.length)return h+'<div class="note">No active linked OnlyFans accounts are visible for this profile.</div>';
 h+='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:10px;margin:12px 0">'+totalsCard(id==='all'?'Portfolio gross booked sales':'Combined gross booked sales',moneyCell(x,'gross',c),coverage(x)+' '+growthBadge(g))+totalsCard('Pending settlement',moneyCell(x,'pending_gross',c),'Booked sales awaiting settlement')+totalsCard('Settled gross sales',moneyCell(x,'confirmed_gross',c),'Provider status: done')+totalsCard('Message sales',moneyCell(x,'messages',c),'Booked messages')+totalsCard('Tips',moneyCell(x,'tips',c),'Booked tips')+totalsCard('Subscriptions',moneyCell(x,'subscriptions',c),'New and recurring')+totalsCard('Net before refunds',moneyCell(x,'net',c),'Provider net; not adjusted for refunds')+totalsCard('Refund-related payments',metric(x.refunds,c,x.refundDays>0,!x.refundsFull),x.refundsFull?'Coverage complete':'Refund coverage incomplete')+'</div>';
 if(!x.full||!x.refundsFull||x.net_missing>0)h+='<p class="note warning"><strong>Sync in progress or some records need review.</strong> * Amounts shown are known subtotals, not complete totals. Missing data is not zero. Growth is shown only when both periods have complete sales coverage and valid currency/amounts.</p>';
 if(currencies.length>1)h+='<p class="muted">Amounts are separated by currency. Select another currency to see its totals; no exchange rates are applied.</p>';
 if(id!=='all')h+='<h3>Account breakdown</h3>'+accountTable(d,ac,c);
 else {const items=cr.map(z=>{const accounts=ac.filter(a=>a.creator_id===z.id),{current,prior}=byScope(d,accounts.map(a=>a.id),c);return {z,accounts,current,g:growth(current,prior)}});const alerts=items.filter(z=>z.g.percent<=-10).sort((a,b)=>a.g.percent-b.g.percent);h+='<h3>Needs attention</h3>'+(alerts.length?'<div class="note warning">'+alerts.map(a=>'<div><strong>'+esc(a.z.display_name)+'</strong> '+growthBadge(a.g)+' vs previous period</div>').join('')+'</div>':'<p class="muted">No verified declines of 10% or more'+(x.full&&y.full?'.':' among completed comparisons yet.')+'</p>');h+='<h3>Revenue by creator</h3><p class="muted">Expand a creator to see the account-level breakdown.</p>'+items.map(({z,accounts,current:q,g:change})=>'<details style="border-bottom:1px solid var(--border,#aaa4);padding:10px 0"><summary style="cursor:pointer"><strong>'+esc(z.display_name)+'</strong> · '+accounts.length+' account'+(accounts.length===1?'':'s')+' · '+moneyCell(q,'gross',c)+' '+growthBadge(change)+' '+(accounts.length?coverage(q):badge('Not linked','amber'))+'</summary>'+(accounts.length?'<div style="margin-top:10px">'+accountTable(d,accounts,c)+'</div>':'<p class="muted">No linked accounts.</p>')+'</details>').join('')}
 h+='<p class="muted" style="margin-top:14px">Source: Infloww booked transactions (settled and awaiting settlement) and separate refunds. Includes completed UTC days only. “Other” contains booked sales not classified as messages, tips or subscriptions. Refund-related payment values are reported separately by Infloww (paymentAmount when no explicit refund amount is supplied); these are not reconciled and are not deducted from the provider net. Reversed, pending-return and unknown statuses are excluded from booked sales. Pending settlement is shown separately so a settlement delay does not cause a false sales decline.</p>';return h;}
let generation=0;

function profileRevenueSummary(d,p){
 const ac=d.accounts||[],ids=ac.map(a=>a.id),c=p.currency;
 if(!ids.length)return '<p class="muted">No linked revenue accounts.</p>';
 const {current:x,prior:y}=byScope(d,ids,c),n=span(d.from,d.to);
 const date=iso=>new Date(iso+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
 let h='<div class="muted">Gross booked sales · '+esc(c)+' · '+date(d.from)+' – '+date(move(d.to,-1))+'</div>';
 h+='<div class="v360-line"><strong class="v360-total">'+moneyCell(x,'gross',c)+'</strong>'+(x.full&&y.full?growthBadge(growth(x,y))+' <small class="muted">vs previous '+n+(n===1?' day':' days')+'</small>':x.full?'<small class="muted">Comparison incomplete</small>':coverage(x))+'</div>';
 if(x.full&&n>1&&n<=31){
  const values=Array.from({length:n},(_,i)=>aggregate(d,ids,c,move(d.from,i),move(d.from,i+1)).gross);
  const lo=Math.min(...values),hi=Math.max(...values);
  const points=values.map((v,i)=>[4+i*392/(n-1),hi===lo?34:60-(v-lo)*52/(hi-lo)]);
  const path=points.map(a=>a.join(',')).join(' ');
  h+='<svg class="v360-chart" viewBox="0 0 400 68" role="img" aria-label="Daily gross booked sales"><polygon points="4,68 '+path+' 396,68" fill="currentColor" opacity=".09"/><polyline points="'+path+'" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/>'+points.map(([a,b],i)=>'<circle cx="'+a+'" cy="'+b+'" r="3" fill="currentColor"><title>'+date(move(d.from,i))+' · '+esc(money(values[i],c))+'</title></circle>').join('')+'</svg>';
 }
 return h+ac.map(a=>'<div class="v360-row"><span>'+esc(a.source_name||a.account_type||'Account')+'</span><strong>'+moneyCell(byScope(d,[a.id],c).current,'gross',c)+'</strong></div>').join('')+(!x.full?'<small class="muted">* Partial coverage. Open By account for details.</small>':'');
}
function draw(root,entry){if(!root.isConnected||!roles())return;const id=root.dataset.rpRoot,p=settings(id);if(entry.data)root.querySelector('[data-rp-body]').innerHTML=renderData(entry.data,id,p);else if(entry.error)root.querySelector('[data-rp-body]').innerHTML='<div class="note warning">Revenue could not be loaded. <button data-rp-refresh>Retry</button></div>';else root.querySelector('[data-rp-body]').innerHTML='<p class="muted">Loading Infloww revenue…</p>';
 const overview=root.closest?.('[data-v360]')?.querySelector('[data-v360-revenue]');
 if(overview)overview.innerHTML=entry.data?profileRevenueSummary(entry.data,p):entry.error?'Revenue unavailable. Open By account to retry.':'Loading revenue…';
}
async function load(root,force=false){if(!root.isConnected||!roles())return;const id=root.dataset.rpRoot,p=settings(id),k=key(id,p);let entry=cache.get(k);if(entry&&!force&&Date.now()-entry.time<45000){draw(root,entry);return}if(entry?.promise){await entry.promise;if(key(id,settings(id))===k)draw(root,entry);return}entry={time:Date.now(),data:entry?.data||null};cache.set(k,entry);if(!entry.data)draw(root,entry);const session=generation;entry.promise=(async()=>{try{const data=await rpc('ccm_performance_read',{p_from:p.from,p_to:p.to,p_creator:id==='all'?null:id});if(session!==generation)return;entry.data=data;entry.time=Date.now()}catch{entry.error=true;entry.data=null}finally{delete entry.promise}})();await entry.promise;if(session===generation&&key(id,settings(id))===k)draw(root,entry)}
export function revenuePanel(id=null){if(!roles())return '';return '<section class="panel" data-rp-root="'+esc(id||'all')+'"><h2>Revenue &amp; Performance</h2><div data-rp-body><p class="muted">Loading Infloww revenue…</p></div></section>'}
if(typeof document!=='undefined'){
 const scan=()=>{for(const root of document.querySelectorAll('[data-rp-root]'))if(!mounted.has(root)){mounted.set(root,true);load(root)}};
 const start=()=>{new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});scan()};if(document.body)start();else document.addEventListener('DOMContentLoaded',start,{once:true});
 document.addEventListener('change',e=>{const el=e.target,root=el.closest?.('[data-rp-root]');if(!root)return;const id=root.dataset.rpRoot,p=settings(id);if(el.hasAttribute('data-rp-choice')){p.choice=el.value;if(p.choice==='custom'){const entry=cache.get(key(id,p));if(entry)draw(root,entry)}else{Object.assign(p,period(null,p.choice));load(root)}}if(el.hasAttribute('data-rp-currency')){p.currency=el.value;const entry=cache.get(key(id,p));if(entry)draw(root,entry)}});
 document.addEventListener('click',e=>{const el=e.target.closest?.('button'),root=el?.closest('[data-rp-root]');if(!root)return;const id=root.dataset.rpRoot,p=settings(id);if(el.hasAttribute('data-rp-refresh'))load(root,true);if(el.hasAttribute('data-rp-apply')){const from=root.querySelector('[data-rp-from]').value,through=root.querySelector('[data-rp-through]').value;if(!from||!through||through>=nowDay()||span(from,through)<0||span(from,through)>30){alert('Select 1–31 completed days, ending no later than yesterday (UTC).');return}p.from=from;p.to=move(through,1);load(root)}});
 document.addEventListener('ccm-signedout',()=>{generation++;cache.clear();preferences.clear()});setInterval(()=>{if(roles())for(const root of document.querySelectorAll('[data-rp-root]'))load(root)},60000);
}

// Paid-message amounts already synced from Infloww. Never add send totals to purchases.
const ppvSummaryCache=new Map();let ppvVersion=0;
if(typeof document!=='undefined'&&document.addEventListener)document.addEventListener('ccm-signedout',()=>ppvSummaryCache.clear());
export function ppvSalesSummary(creator=null,selected=null,from=move(nowDay(),-7),to=nowDay()){
 if(!roles()||(!creator&&!selected?.length))return '';
 if(!from||!to||!(span(from,to)>0&&span(from,to)<=31)||to>nowDay())return '<p class="muted">Select 1–31 completed UTC days for PPV sales.</p>';
 const id='ppv-summary-'+(++ppvVersion),user=currentUserId();
 queueMicrotask(async()=>{
  const root=document.getElementById(id);if(!root||user!==currentUserId()||!roles())return;
  const key=JSON.stringify([user,creator,from,to]);let hit=ppvSummaryCache.get(key);
  if(!hit||Date.now()-hit.time>45000){hit={time:Date.now(),promise:rpc('ccm_performance_read',{p_from:from,p_to:to,p_creator:creator})};ppvSummaryCache.set(key,hit)}
  try{const d=await hit.promise;if(!root.isConnected||user!==currentUserId()||!roles())return;
   const ids=creator?[creator]:selected,accounts=d.accounts.filter(a=>ids.includes(a.creator_id));
   if(!accounts.length){root.textContent='No linked accounts available for this selection.';return}
   const visible=new Set(accounts.map(a=>a.id));const data={...d,days:d.days.filter(r=>visible.has(r.account_id)&&r.day>=from&&r.endpoint==='transactions')};
   const currencies=currencyList(data);let html='';
   for(const c of currencies){const sum=list=>aggregate(data,list.map(a=>a.id),c,from,to);
    const show=x=>x.tx?metric(x.messages,c,true,!x.full):'Awaiting sync';
    const total=sum(accounts);html+='<div style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap"><strong style="font-size:1.35rem">'+show(total)+'</strong>'+coverage(total)+'</div>';
    const row=(label,list)=>{const x=sum(list);return '<tr><td>'+esc(label)+'</td><td>'+show(x)+'</td><td>'+coverage(x)+'</td></tr>'};
    html+='<div class="tablewrap"><table><thead><tr><th>'+(creator?'Account':'Creator')+'</th><th>Gross PPV sales</th><th>Coverage</th></tr></thead><tbody>'+(creator?accounts.map(a=>row(a.source_name||a.account_type,[a])):ids.map(cid=>row(d.creators.find(z=>z.id===cid)?.display_name||'Unavailable',accounts.filter(a=>a.creator_id===cid)))).join('')+'</tbody></table></div>';
    if(!total.full)html+='<small class="muted">* Partial sales. Some account days or amounts are missing.</small>';
   }root.innerHTML=html;
  }catch{ppvSummaryCache.delete(key);root.textContent='PPV sales summary unavailable. See transaction details below.'}
 });
 return '<section class="panel"><h2>PPV sales</h2><p class="muted">'+esc(from)+' through '+move(to,-1)+' UTC · Paid message purchases, including pending settlement, before refunds. All employees.</p><div id="'+id+'" aria-live="polite">Loading booked sales…</div></section>';
}

export function ppvPeriods(today=nowDay()){
 const start=today.slice(0,7)+'-01',prev=move(start,-1).slice(0,7)+'-01',n=Math.min(span(start,today),span(prev,start));
 return {today,start,prev,n,endA:move(start,n),endB:move(prev,n)};
}
export function ppvChange(a,b){
 if(!a.full||!b.full)return ['—','Missing comparison data',''];
 if(!b.messages)return a.messages>0?['↑ New','Sales started','up']:['→ 0%','No change',''];
 const p=100*(a.messages-b.messages)/Math.abs(b.messages);
 return [p===0?'→ 0%':(p>0?'↑ ':'↓ ')+(Math.abs(p)<.05?'<0.1':Math.abs(p).toFixed(1))+'%',p>0?'Growth':p<0?'Decline':'No change',p>0?'up':p<0?'down':''];
}
export function ppvMonthly(creator=null){
 if(!roles())return '';
 const {today,start,prev,n,endA,endB}=ppvPeriods(),user=currentUserId(),id='monthly-'+(++ppvVersion);
 const label=d=>new Date(d+'T00:00:00Z').toLocaleDateString('en-GB',{month:'short',year:'numeric',timeZone:'UTC'});
 const current=label(start),previous=label(prev),day=span(start,today);
 queueMicrotask(async()=>{
  const root=document.getElementById(id);if(!root||!roles()||user!==currentUserId())return;
  const key=JSON.stringify(['months',user,creator,today]);let hit=ppvSummaryCache.get(key);
  if(!hit||Date.now()-hit.time>45000){hit={time:Date.now(),promise:rpc('ccm_performance_read',{p_from:move(today,-31),p_to:today,p_creator:creator})};ppvSummaryCache.set(key,hit)}
  try{const d=await hit.promise;if(!root.isConnected||user!==currentUserId()||!roles())return;
   const ac=d.accounts,groups=creator?ac.map(a=>({name:a.source_name||a.account_type,list:[a]})):d.creators.map(z=>({name:z.display_name,list:ac.filter(a=>a.creator_id===z.id)}));
   if(!ac.length){root.textContent='No linked accounts available.';return}
   const data={days:d.days.filter(r=>r.endpoint==='transactions'&&r.day>=prev&&r.day<today)};
   let html='';for(const c of currencyList(data)){
    const stats=list=>{const ids=list.map(a=>a.id),get=(s,e)=>aggregate(data,ids,c,s,e);return {a:get(start,today),b:get(prev,start),change:n?ppvChange(get(start,endA),get(prev,endB)):['—','No completed days yet','']}};
    const amount=x=>!x.expected?'—':!x.tx?'Unavailable':!x.full?'<span title="Incomplete data">'+esc(money(x.messages,c))+' *</span>':esc(money(x.messages,c));
    const delta=([v,h,k])=>'<span class="pmchange '+k+'" title="'+esc(h)+'">'+esc(v)+'</span>';
    const all=stats(ac);const entries=groups.map(g=>({...g,...stats(g.list)}));
    const collected=entries.filter(g=>g.a.full&&g.b.full).length;
    html+='<div class="pmgrid"><div><small>'+current+' · to date</small><strong>'+amount(all.a)+'</strong></div><div><small>'+previous+' · full month</small><strong>'+amount(all.b)+'</strong></div><div><small>Like-for-like change</small><strong>'+delta(all.change)+'</strong></div></div>';
    if(!creator)html+='<div class="pmline"><strong>'+groups.length+' creators</strong><span class="muted">'+collected+' with both periods complete</span><input type="search" placeholder="Find a creator" aria-label="Find PPV creator" data-pm-find></div>';
    html+='<div class="pmwrap"><table><thead><tr><th>'+(creator?'Account':'Creator')+'</th><th>'+current+'</th><th>'+previous+'</th><th>Change</th></tr></thead><tbody>'+entries.map(g=>'<tr data-pm-name="'+esc(g.name)+'"><td>'+esc(g.name)+'</td><td>'+amount(g.a)+'</td><td>'+amount(g.b)+'</td><td>'+delta(g.change)+'</td></tr>').join('')+'</tbody></table><p hidden data-pm-empty>No matching creator.</p></div>';
    if(!all.b.full||day&&!all.a.full)html+='<small class="muted">* Partial total. Missing accounts or days are excluded. Arrows require complete matching days.</small>';
   }root.innerHTML=html;
   for(const input of root.querySelectorAll('[data-pm-find]'))input.oninput=()=>{const wrap=input.parentElement.nextElementSibling;let count=0;for(const row of wrap.querySelectorAll('[data-pm-name]')){row.hidden=!row.dataset.pmName.toLowerCase().includes(input.value.trim().toLowerCase());if(!row.hidden)count++}wrap.querySelector('[data-pm-empty]').hidden=!!count};
  }catch{ppvSummaryCache.delete(key);root.textContent='Monthly sales unavailable. Reopen this view to retry.'}
 });
 return '<section class="panel pm"><style>.pm{min-width:0;container-type:inline-size;margin:12px 0 16px}.pm .pmgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:12px 0}.pmgrid>div{background:rgba(115,140,176,.09);padding:13px;border-radius:10px}.pmgrid>div:first-child{background:rgba(36,151,147,.11)}.pmgrid strong{display:block;font-size:clamp(16px,3cqw,23px);letter-spacing:-.03em;margin-top:5px;overflow-wrap:anywhere}.pmgrid small{opacity:.8}.pmchange{font-weight:650;white-space:nowrap}.pmchange.up{color:#09724e}.pmchange.down{color:#b73242}.dark .pmchange.up{color:#6ee7b7}.dark .pmchange.down{color:#fda4af}.pm .pmline{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:10px 0}.pmline input{margin-left:auto;width:175px;max-width:100%}.pmwrap{overflow:auto;max-height:55vh}.pm .pmwrap table{min-width:0;width:100%;font-variant-numeric:tabular-nums;border-spacing:0}.pm .pmwrap :is(td,th){text-align:right;padding:9px 7px;font-size:13px}.pm .pmwrap :is(td,th):first-child{text-align:left;font-weight:600;white-space:normal;overflow-wrap:anywhere}.pm .pmwrap th{position:sticky;top:0;background:#eef3f8;color:#39465a}.dark .pm .pmwrap th{background:#253044;color:#eef2ff}.pm tr[hidden]{display:none}@container(max-width:510px){.pm .pmgrid{grid-template-columns:1fr 1fr}.pmgrid>div:last-child{grid-column:1/-1;display:flex;align-items:center;justify-content:space-between}.pm .pmwrap :is(td,th){font-size:12px;padding:8px 3px;white-space:normal}.pm .pmline input{width:100%}}</style><h2>PPV sales</h2><small class="muted">'+(day?'Through '+move(today,-1)+' UTC · Change compares days 1–'+n+' of both months.':'Waiting for the first completed UTC day.')+'</small><div id="'+id+'" aria-live="polite">Loading monthly sales…</div><small class="muted">Gross paid-message purchases including pending settlement, before refunds.</small></section>';
}
