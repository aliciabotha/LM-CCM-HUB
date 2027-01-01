// User-authenticated transport. No service role key, secret, or password persistence.
import {config} from './supabase-config.js';
let token=null,uid=null,role=null,staffName=null,staffEmail=null;
export function currentUserId(){return uid}
function headers(extra={}){return {apikey:config.key,...(token?{Authorization:'Bearer '+token}:{}),...extra}}
function isSafeClientKey(value){if(value.startsWith('sb_publishable_'))return true;try{const part=value.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');return JSON.parse(atob(part)).role==='anon'}catch{return false}}
export const configured=()=>/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(config.url)&&isSafeClientKey(config.key);
export const signedIn=()=>Boolean(token);
export const currentRole=()=>role;
export const currentDisplayName=()=>staffName;
export async function login(email,password){
 if(!configured())throw Error('Configure a Supabase publishable key or anon key before connecting.');
 const r=await fetch(config.url+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:config.key,'Content-Type':'application/json'},body:JSON.stringify({email,password})});
 if(!r.ok)throw Error('Sign-in failed. Check your email and password.');const d=await r.json();setupSession=null;
 if(!d.access_token||!d.user?.id)throw Error('No authenticated session returned.');
 const check=await fetch(config.url+'/rest/v1/ccm_staff?select=must_change_password,setup_suspended&user_id=eq.'+encodeURIComponent(d.user.id),{headers:{apikey:config.key,Authorization:'Bearer '+d.access_token}});
 if(!check.ok)throw Error('Cannot verify staff status. Please try again.');
 const row=(await check.json())[0];
 if(row?.must_change_password){
  if(row.setup_suspended)throw Error('Account disabled. Contact your administrator.');
  setupSession={access:d.access_token,id:d.user.id,email:d.user.email,temporary:true};return 'change-password';
 }
 token=d.access_token;
 if(!token)throw Error('No authenticated session returned.');
 staffEmail=email||null;
 const payload=JSON.parse(atob(d.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
 uid=payload.sub;role=await detectRole();
 if(!role){disconnect();throw Error('Signed in, but this account is not on the approved staff list. Access denied.');}
}
export function inviteRefFromHash(value=location.hash){
 const hash=String(value).trim().split('#').pop();
 const code=new URLSearchParams(hash).get('staff_setup');
 return code&&/^[a-z0-9_-]{32,160}$/i.test(code)?code:null;
}
export function clearInviteRef(){try{history.replaceState(null,'',location.pathname+location.search)}catch{}}
let setupSession=null;
export async function acceptInvite(code){
 if(setupSession)return;
 if(!code||!configured())throw Error('Open your private setup link again.');
 const r=await fetch(config.url+'/auth/v1/verify',{method:'POST',headers:{apikey:config.key,'Content-Type':'application/json'},body:JSON.stringify({token_hash:code,type:'invite'})});
 if(!r.ok)throw Error('This link has expired or was used. Ask an administrator for a new setup link.');
 const data=await r.json();
 if(!data.access_token||!data.user?.id)throw Error('Setup could not be verified.');
 setupSession={access:data.access_token,id:data.user.id,email:data.user.email};
}
export async function setPassword(password){
 const s=setupSession;if(!s)throw Error('Open your setup link again.');
 const h={apikey:config.key,Authorization:'Bearer '+s.access,'Content-Type':'application/json'};
 const check=await fetch(config.url+'/rest/v1/ccm_staff?select=enabled,must_change_password,setup_suspended&user_id=eq.'+encodeURIComponent(s.id),{headers:h});
 if(!check.ok||!(await check.json()).some(row=>row.enabled||(s.temporary&&row.must_change_password&&!row.setup_suspended)))throw Error('Staff access is unavailable. Contact your administrator.');
 const r=await fetch(config.url+'/auth/v1/user',{method:'PUT',headers:h,body:JSON.stringify({password})});
 if(!r.ok)throw Error('Password was not saved. Try a stronger password or contact your administrator.');
 setupSession=null;token=s.access;uid=s.id;staffEmail=s.email;
 try{role=await detectRole();if(!role)throw Error()}catch{disconnect();throw Error('Password saved. Reload to sign in with your new password.')}
 return true;
}
export async function staffAdmin(payload){
 if(!token)throw Error('Sign in first.');
 const r=await fetch(config.url+'/functions/v1/staff-invite',{method:'POST',headers:headers({'Content-Type':'application/json'}),body:JSON.stringify(payload)});
 const body=await r.text();let data=null;try{data=body?JSON.parse(body):null}catch{}
 if(!r.ok){throw Error((data&&data.error)||('Staff request failed ('+r.status+').'))}
 return data;
}
// --- Phase 6C: deployed Edge Functions (provider status / balance / collection worker) ---
// POST + JSON; publishable key in apikey, in-memory access token as Bearer. Raw provider
// responses and secret values are never returned to the caller surface — only parsed bodies.
function edgeError(kind,message){return Object.assign(new Error(message),{kind})}
function functionError(status,body){
 if(status===401||status===403)return edgeError('denied','Permission denied. Administrator or management role required, or your session has expired — sign in again.');
 if(status===404)return edgeError('missing','Function not deployed. Contact the administrator.');
 return edgeError('generic',(body&&body.error)?String(body.error).slice(0,200):('Request failed ('+status+').'));
}
async function callFunction(slug,payload){
 if(!token)throw edgeError('auth','Sign in first. Your session may have expired.');
 const r=await fetch(config.url+'/functions/v1/'+slug,{method:'POST',headers:headers({'Content-Type':'application/json'}),body:JSON.stringify(payload)});
 const text=await r.text();let body=null;try{body=text?JSON.parse(text):null}catch{}
 if(!r.ok)throw functionError(r.status,body);
 return body;
}
export function providerStatus(){
 return callFunction('ccm-provider-status',{});
}
export function providerBalance(provider){
 if(!['hikerapi','scrapecreators'].includes(provider))return Promise.reject(edgeError('generic','Unknown provider.'));
 return callFunction('ccm-provider-balance',{provider});
}
export function collectionWorkerInvoke(payload){
 return callFunction('ccm-collection-worker',payload||{});
}
// Phase 7A: Infloww connection + creator import preview. Administrator-only in the deployed
// function, including status mode. Body shapes: {mode:'status'} | {mode:'test'} |
// {mode:'preview',limit,cursor}. No secrets or raw provider responses reach the browser.
function inflowwError(status,body){
 const msg=body&&body.error?String(body.error):'';
 // The server describes Infloww-side failures in the response body (its own 403 for an
 // "IP restricted" or agency refusal is not a caller-permission problem), so body-based
 // categories are checked BEFORE the status-based fallbacks.
 if(/invalid|expired key|unauthorized|unauthorised/i.test(msg)&&!/agency|permission|role|session/i.test(msg))return edgeError('bad_credentials','The Infloww API key is invalid or expired. Update the server-side credential and try again.');
 if(/missing|not configured/i.test(msg))return edgeError('missing_config','Infloww credentials are not fully configured on the server. Set the API key and Agency OID secrets.');
 if(/ip|restricted|allowlist|allow-list/i.test(msg))return edgeError('ip_restricted','The Infloww server rejected this address (IP restriction). Confirm this server is allow-listed with Infloww.');
 if(/creator/i.test(msg))return edgeError('creator_scope','Infloww refused this creator: the account is not connected to the linked Infloww agency or is outside the API key’s permitted creators. No settings were changed.');
 if(/rejected the request parameters/i.test(msg))return edgeError('invalid_request','Infloww rejected the request parameters: use a completed date range (no today or future dates), at most 31 days per request. No settings were changed.');
 if(/agency|permission|forbidden|access/i.test(msg))return edgeError('agency','Infloww refused the request: the agency account or its permissions do not allow this action.');
 if(/rate|429|too many/i.test(msg))return edgeError('rate_limited','Infloww rate limit reached. Wait a moment and try again.');
 if(/unavailable|timeout|5\d\d/i.test(msg))return edgeError('unavailable','Infloww is temporarily unavailable. Try again shortly.');
 if(status===401||status===403)return edgeError('denied','Permission denied. Administrator role required, or your session has expired — sign in again.');
 if(status===404)return edgeError('missing','Function not deployed. Contact the administrator.');
 return edgeError('generic',msg?msg.slice(0,200):'Infloww request failed ('+status+').');
}
export async function inflowwCall(mode,opts={}){
 if(!token)throw edgeError('auth','Sign in first. Your session may have expired.');
 const body=mode==='preview'?{mode,limit:opts.limit||25,cursor:opts.cursor||null}:{mode};
 const r=await fetch(config.url+'/functions/v1/ccm-infloww-preview',{method:'POST',headers:headers({'Content-Type':'application/json'}),body:JSON.stringify(body)});
 const text=await r.text();let parsed=null;try{parsed=text?JSON.parse(text):null}catch{}
 if(!r.ok)throw inflowwError(r.status,parsed);
 return parsed;
}
export function inflowwStatus(){return inflowwCall('status')}
export function inflowwTest(){return inflowwCall('test')}
export function inflowwPreview(limit,cursor){return inflowwCall('preview',{limit,cursor})}
// --- PPV analytics: read-only live Infloww data through ccm-ppv-analytics. Open to all
// enabled staff (server-checked). Body shapes:
// {mode:'status'} | {mode:'employees',limit,cursor} |
// {mode:'chat_summary',creator_ids,start_time,end_time,time_zone} |
// {mode:'employee_chat',employee_ids,start_time,end_time,time_zone} |
// {mode:'transactions'|'automated'|'priority_mass'|'sales_attribution',creator_id,start_ms,end_ms,limit,cursor,employee_ids?}.
function ppvCall(payload){
 if(!token)throw edgeError('auth','Sign in first. Your session may have expired.');
 return fetch(config.url+'/functions/v1/ccm-ppv-analytics',{method:'POST',headers:headers({'Content-Type':'application/json'}),body:JSON.stringify(payload)})
  .then(async r=>{const text=await r.text();let parsed=null;try{parsed=text?JSON.parse(text):null}catch{}
   if(!r.ok)throw inflowwError(r.status,parsed);return parsed;});
}
export function ppvStatus(){return ppvCall({mode:'status'})}
export function ppvDirectory(){return ppvCall({mode:'directory'})}
export function ppvEmployees(limit,cursor){return ppvCall({mode:'employees',limit:limit||100,cursor:cursor||null})}
export function ppvChatSummary(creatorIds,startTime,endTime,timeZone){
 return ppvCall({mode:'chat_summary',creator_ids:creatorIds,start_time:startTime,end_time:endTime,time_zone:timeZone||'UTC'});
}
export function ppvEmployeeChat(employeeIds,startTime,endTime,timeZone){
 return ppvCall({mode:'employee_chat',employee_ids:employeeIds,start_time:startTime,end_time:endTime,time_zone:timeZone||'UTC'});
}
function ppvCreatorPage(mode,creatorId,startMs,endMs,limit,cursor,employeeIds){
 if(!/^\d{1,20}$/.test(String(creatorId||'').trim()))throw edgeError('generic','A valid creator id is required.');
 const start=Number(startMs),end=Number(endMs);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)throw edgeError('generic','A valid start and end time are required.');
 return ppvCall({mode,creator_id:String(creatorId).trim(),start_ms:Math.round(start),end_ms:Math.round(end),
  limit:limit==null||limit===''?100:Math.max(1,Math.min(100,Math.round(Number(limit))||100)),
  cursor:cursor||null,employee_ids:employeeIds&&employeeIds.length?employeeIds:null});
}
export function ppvTransactions(creatorId,startMs,endMs,limit,cursor){return ppvCreatorPage('transactions',creatorId,startMs,endMs,limit,cursor)}
export function ppvTriggered(creatorId,startMs,endMs,limit,cursor,employeeIds){return ppvCreatorPage('automated',creatorId,startMs,endMs,limit,cursor,employeeIds)}
export function ppvPriorityMass(creatorId,startMs,endMs,limit,cursor,employeeIds){return ppvCreatorPage('priority_mass',creatorId,startMs,endMs,limit,cursor,employeeIds)}
export function ppvSalesAttribution(creatorId,startMs,endMs,limit,cursor){return ppvCreatorPage('sales_attribution',creatorId,startMs,endMs,limit,cursor)}
// --- Scripts section (PPV): regular-API Scripts/Sequences reads + snapshot reads +
// manual refresh (super user only, enforced server-side). Open to all enabled staff.
export function ppvScriptsTags(creatorId,limit,cursor){
 return ppvCall({mode:'scripts_tags',creator_id:String(creatorId),limit:limit||100,cursor:cursor||null});
}
export function ppvScriptsSequences(creatorId,limit,cursor){
 return ppvCall({mode:'scripts_sequences',creator_id:String(creatorId),limit:limit||100,cursor:cursor||null});
}
export function ppvScriptsList(creatorId,filterType,filterId,limit,cursor){
 return ppvCall({mode:'scripts_list',creator_id:String(creatorId),filter_type:filterType,filter_id:String(filterId),limit:limit||100,cursor:cursor||null});
}
export function ppvScriptsStats(creatorId,statsKind,refId){
 return ppvCall({mode:'scripts_stats',creator_id:String(creatorId),stats_kind:statsKind,ref_id:String(refId)});
}
export function ppvScriptsSnapshots(snapshotKind,creatorId,snapshotDate){
 return ppvCall({mode:'scripts_snapshots',snapshot_kind:snapshotKind,creator_id:creatorId||null,snapshot_date:snapshotDate||null});
}
export function ppvScriptsRefresh(){
 return ppvCall({mode:'scripts_refresh'});
}
export function ppvProTest(account,endpoint,params){
 return ppvCall({mode:'pro_test',account:String(account),endpoint,...(params||{})});
}
// Phase 7B: reviewed creator import staging. The caller always supplies a fresh batch UUID
// (including for page 1); only page/cursor/limit travel — never creator records.
export async function inflowwStage(batch_id,page,cursor,limit){
 if(!token)throw edgeError('auth','Sign in first. Your session may have expired.');
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(batch_id||'')))throw edgeError('generic','A batch ID is required before staging.');
 const n=limit==null||limit===''?25:Math.max(1,Math.min(100,Math.round(Number(limit))||25));
 const r=await fetch(config.url+'/functions/v1/ccm-infloww-stage',{method:'POST',headers:headers({'Content-Type':'application/json'}),body:JSON.stringify({batch_id,page,cursor:cursor||null,limit:n})});
 const text=await r.text();let parsed=null;try{parsed=text?JSON.parse(text):null}catch{}
 if(!r.ok)throw inflowwError(r.status,parsed);
 return parsed;
}
export async function loadInflowwBatches(){
 return all('ccm_infloww_import_batches','id,created_by,created_at,status,next_page,next_cursor,ready_at','created_at.desc');
}
export async function loadInflowwRows(batchId){
 return all('ccm_infloww_import_rows','id,batch_id,external_account_id,platform,source_name,source_nickname,source_username,fetched_at,status,version,reviewed_by,reviewed_at,review_reason,resolved_account_id','id',{batch_id:'eq.'+batchId});
}
export async function loadInflowwAccounts(){
 return all('ccm_infloww_accounts','id,creator_id,external_account_id,platform,source_name,source_nickname,source_username,account_type,archived_at,version,linked_by,linked_at,updated_by,updated_at,last_verified_at','id');
}
export function inflowwReviewGroup(p_batch,p_action,p_creator,p_name,p_reason,p_items){
 return rpc('ccm_infloww_review_group',{p_batch,p_action,p_creator:p_creator||null,p_name:p_name||null,p_reason,p_items});
}
export function inflowwAccountCommand(p_account,p_expected_version,p_expected_creator,p_action,p){
 return rpc('ccm_infloww_account_command',{p_account,p_expected_version,p_expected_creator,p_action,p:p||{}}).then(r=>typeof r==='string'?Number(r):r);
}
// --- Phase 8A: Infloww revenue — read-only preview endpoint + RLS-scoped ccm_revenue reads.
// Same server-side secret handling and error categories as the Phase 7A Infloww function.
// Body shapes: {mode:'status'} | {mode:'preview',account_id,start_ms,end_ms,limit,cursor}.
function revenueCall(payload){
 if(!token)throw edgeError('auth','Sign in first. Your session may have expired.');
 return fetch(config.url+'/functions/v1/ccm-infloww-revenue',{method:'POST',headers:headers({'Content-Type':'application/json'}),body:JSON.stringify(payload)})
  .then(async r=>{const text=await r.text();let parsed=null;try{parsed=text?JSON.parse(text):null}catch{}
   if(!r.ok)throw inflowwError(r.status,parsed);return parsed;});
}
export function revenueStatus(){return revenueCall({mode:'status'})}
export async function revenuePreview(accountId,startMs,endMs,limit,cursor){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(accountId||'')))throw edgeError('generic','Choose a valid Infloww account first.');
 const start=Number(startMs),end=Number(endMs);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)throw edgeError('generic','A valid start and end time are required.');
 const n=limit==null||limit===''?25:Math.max(1,Math.min(100,Math.round(Number(limit))||25));
 return revenueCall({mode:'preview',account_id:accountId,start_ms:Math.round(start),end_ms:Math.round(end),limit:n,cursor:cursor||null});
}
// Phase 8B: preview page WITH row detail (duplicates filtered client-side by unique
// reference; server keeps aggregates identical), separate refund pages, and the
// connection-health probe. include_rows is opt-in so the single-page P8A preview body
// stays unchanged in shape.
export async function revenuePreviewPage(accountId,startMs,endMs,limit,cursor){
 const body=await revenuePreview(accountId,startMs,endMs,limit,cursor);
 return body;
}
export function revenuePreviewRows(accountId,startMs,endMs,limit,cursor){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(accountId||'')))throw edgeError('generic','Choose a valid Infloww account first.');
 const start=Number(startMs),end=Number(endMs);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)throw edgeError('generic','A valid start and end time are required.');
 const n=limit==null||limit===''?100:Math.max(1,Math.min(100,Math.round(Number(limit))||100));
 return revenueCall({mode:'preview',account_id:accountId,start_ms:Math.round(start),end_ms:Math.round(end),limit:n,cursor:cursor||null,include_rows:true});
}
export function revenueRefundsPage(accountId,startMs,endMs,limit,cursor){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(accountId||'')))throw edgeError('generic','Choose a valid Infloww account first.');
 const start=Number(startMs),end=Number(endMs);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)throw edgeError('generic','A valid start and end time are required.');
 const n=limit==null||limit===''?100:Math.max(1,Math.min(100,Math.round(Number(limit))||100));
 return revenueCall({mode:'refunds',account_id:accountId,start_ms:Math.round(start),end_ms:Math.round(end),limit:n,cursor:cursor||null});
}
export function revenueHealthCheck(accountId){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(accountId||'')))throw edgeError('generic','Choose a valid Infloww account first.');
 return revenueCall({mode:'health',account_id:accountId});
}
export function loadRevenueConnectionHealth(limit){
 return rpc('ccm_revenue_health_history',{p_limit:limit||200}).catch(mapRevError);
}
export function loadRevenueImportPrep(accountId){
 return rpc('ccm_revenue_import_prep',{p_account_id:accountId}).catch(mapRevError);
}
export function loadCcmCreatorsLite(){
 return all('ccm_creators','id,display_name','id');
}
// Read-only financial reads go through narrowly scoped SECURITY DEFINER RPC wrappers in
// the public schema (the ccm_revenue schema itself stays private — the Data API never
// reaches it). Each wrapper re-checks the caller's enabled staff role inside the
// database; the CCM wrapper additionally re-verifies active membership per call.
// Error wordings avoid the Infloww provider buckets on purpose.
function revenueDenial(message){return Object.assign(new Error(message),{kind:'denied'})}
function mapRevError(err){
 const m=String(err&&err.message||'');
 if(m.includes('ADMIN_ONLY'))throw revenueDenial('Administrator role required for this revenue view.');
 if(m.includes('STAFF_ONLY'))throw revenueDenial('Administrator or management role required for detailed revenue records.');
 if(m.includes('CCM_ONLY'))throw revenueDenial('Portfolio aggregates are only available to CCM staff with active creator assignments.');
 if(m.includes('INVALID_KIND'))throw revenueDenial('The requested revenue record type is not recognised.');
 if(m.includes('permission denied')||m.includes('42501'))throw revenueDenial('Revenue reads are restricted to authorised staff roles.');
 throw err;
}
export function loadRevenueSettings(){
 return rpc('ccm_revenue_settings',{p_updated_since:null}).catch(mapRevError);
}
export function loadRevenueSyncRuns(limit){
 return rpc('ccm_revenue_sync_history',{p_limit:limit||50}).catch(mapRevError);
}
export function loadRevenueTransactions(filters){
 return rpc('ccm_revenue_detail',{p_kind:'transactions',p_creator_id:filters&&filters.creator_id||null,p_from:filters&&filters.from||null,p_to:filters&&filters.to||null,p_limit:1000,p_offset:0})
  .catch(mapRevError)
  .then(rows=>(rows||[]).map(r=>({...r,external_tx_id:r.external_ref})));
}
export function loadRevenueRefunds(filters){
 return rpc('ccm_revenue_detail',{p_kind:'refunds',p_creator_id:filters&&filters.creator_id||null,p_from:filters&&filters.from||null,p_to:filters&&filters.to||null,p_limit:1000,p_offset:0})
  .catch(mapRevError)
  .then(rows=>(rows||[]).map(r=>({...r,external_refund_id:r.external_ref})));
}
export function loadCcmRevenueAggregate(fromIso,toIso){
 return rpc('ccm_revenue_ccm_aggregate',{p_from:fromIso||null,p_to:toIso||null}).catch(mapRevError);
}
// --- Model Calendar: read-only mirror of the V2 model event calendar. Reads go to
// RLS-scoped ccm_model_calendar_* tables; refresh goes through ccm-calendar-sync
// (staff-authenticated). The browser never calls V2 and never sees the feed key.
export function mcAll(table,columns,order,filters){
 return all(table,columns,order,filters);
}
export function modelCalendarSync(payload){
 if(!token)throw edgeError('auth','Sign in first. Your session may have expired.');
 return fetch(config.url+'/functions/v1/ccm-calendar-sync',{method:'POST',headers:headers({'Content-Type':'application/json'}),body:JSON.stringify(payload)})
  .then(async r=>{const text=await r.text();let parsed=null;try{parsed=text?JSON.parse(text):null}catch{}
   if(!r.ok){
    const msg=parsed&&parsed.error?String(parsed.error):'';
    if(r.status===401)throw edgeError('auth','Sign in first. Your session may have expired.');
    if(r.status===403)throw edgeError('denied','Enabled staff account required to refresh the calendar.');
    throw edgeError('generic',msg?msg.slice(0,200):('Calendar refresh failed ('+r.status+').'));
   }
   return parsed;});
}
export async function logout(){
 if(token)try{await fetch(config.url+'/auth/v1/logout',{method:'POST',headers:{apikey:config.key,Authorization:'Bearer '+token}})}catch{}
 token=null;uid=null;role=null;staffName=null;staffEmail=null;
}
export function disconnect(){token=null;uid=null;role=null;staffName=null;staffEmail=null}
async function detectRole(){
 const r=await fetch(config.url+'/rest/v1/ccm_staff?select=role,enabled,display_name&user_id=eq.'+uid,{headers:{apikey:config.key,Authorization:'Bearer '+token}});
 if(!r.ok)return null;const rows=await r.json();
 for(const wanted of ['admin','management','ccm','department']){const row=rows.find(x=>x.enabled&&x.role===wanted);if(row){staffName=row.display_name||null;return wanted}}
 return null;
}
async function all(table,columns,order,filters){
 if(!token)throw Error('Sign in to the staging database first.');
 const result=[];
 for(let offset=0;;offset+=1000){
  const qs=new URLSearchParams({select:columns,order,offset:String(offset),limit:'1000'});
  for(const [k,v] of Object.entries(filters||{}))qs.set(k,v);
  const r=await fetch(config.url+'/rest/v1/'+table+'?'+qs,{headers:{apikey:config.key,Authorization:'Bearer '+token}});
  if(!r.ok)throw Error('Read denied or unavailable; verify staging RLS and staff membership.');const rows=await r.json();
  result.push(...rows);if(rows.length<1000)break;
 }
 return result;
}
export async function selectRange(table,qs,range){
 const headers={apikey:config.key,Authorization:'Bearer '+token};
 const search=new URLSearchParams(qs);search.set('offset',String(range[0]));search.set('limit',String(range[1]-range[0]));
 const r=await fetch(config.url+'/rest/v1/'+table+'?'+search,{headers});
 if(!r.ok){const body=await r.text();throw Error('Database read failed ('+r.status+'). '+body.slice(0,200));}
 let rows=await r.json();
 const cr=r.headers.get('content-range');
 let total=rows.length;
 if(cr){const m=cr.match(/\/(\d+|\*)/);if(m&&m[1]!=='*')total=+m[1];}
 return {rows,total};
}
export async function rpc(name,params){
 const r=await fetch(config.url+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:config.key,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(params)});
 if(!r.ok){const body=await r.text();throw Error(body.slice(0,200)||('RPC failed ('+r.status+').'))}
 const t=await r.text();return t?JSON.parse(t):null;
}
export async function restInsert(table,record){
 const r=await fetch(config.url+'/rest/v1/'+table,{method:'POST',headers:{apikey:config.key,Authorization:'Bearer '+token,'Content-Type':'application/json',Prefer:'return=representation'},body:JSON.stringify(record)});
 if(!r.ok){const body=await r.text();throw Error('Save failed ('+r.status+'). '+body.slice(0,200));}
 const rows=await r.json();return Array.isArray(rows)?rows[0]:rows;
}
export async function restUpdate(table,id,patch){
 const r=await fetch(config.url+'/rest/v1/'+table+'?id=eq.'+encodeURIComponent(id),{method:'PATCH',headers:{apikey:config.key,Authorization:'Bearer '+token,'Content-Type':'application/json',Prefer:'return=representation'},body:JSON.stringify(patch)});
 if(!r.ok){const body=await r.text();throw Error('Update failed ('+r.status+'). '+body.slice(0,200));}
 const rows=await r.json();
 if(!rows.length)throw Error('Update rejected by database permissions.');
 return rows[0];
}
export async function loadStaffDirectory(){
 return all('ccm_staff','user_id,role,enabled,display_name','role');
}
// --- CCM name roster: named CCMs without logins yet; one name per creator; linking a
// login converts every creator carrying the name into a real membership immediately.
export async function loadCcmNameRoster(){
 return rpc('load_ccm_name_roster',{});
}
export function ccmNameCommand(p_action,p){
 return rpc('ccm_name_command',{p_action,p_name_id:(p&&p.name_id)||null,p_name:(p&&p.name)||null,p_user_id:(p&&p.user_id)||null,p_creator_id:(p&&p.creator_id)||null,p_reason:(p&&p.reason)||null});
}
export async function ticketCreate(p){return rpc('ccm_ticket_create',{p})}
export async function ticketCommand(p_ticket,p_expected_version,p_action,p){
 const r=await rpc('ccm_ticket_command',{p_ticket,p_expected_version,p_action,p:p||{}});
 return typeof r==='string'?Number(r):r;
}
export async function ticketPeople(p_ticket){return rpc('ccm_ticket_people',{p_ticket})}
export async function ticketDepartmentRoster(p_department){return rpc('ccm_ticket_department_roster',{p_department})}
export async function scanSla(){const r=await rpc('ccm_ticket_scan_sla',{});return typeof r==='string'?Number(r):r}
export async function loadTicketMetrics(){
 return all('ccm_ticket_metrics','*','ticket_no');
}
export async function loadTicketWorkload(){
 return all('ccm_ticket_workload','*','department_id');
}
export async function loadTicketPortfolio(){
 return all('ccm_ticket_portfolio','*','requester_id');
}
export async function loadTicketRecurring(){
 return all('ccm_ticket_recurring','*','last_requested_at');
}
export async function loadTicketTemplates(){
 return all('ccm_ticket_templates','id,department_id,code,name,required_keys,field_definitions,approval_required,enabled','department_id,code');
}
export async function loadDepartments(){
 return all('ccm_departments','id,name,enabled','id');
}
export async function loadSlaRules(){
 const rows=await all('ccm_ticket_sla_rules','priority,acknowledge_minutes,action_minutes,resolve_minutes,escalation_minutes,criteria,provisional','priority');
 return rows.map(row=>({...row,resolution_minutes:row.resolve_minutes}));
}
export async function slaRuleUpdate(priority,patch){
 const dbPatch={...patch};
 if(Object.prototype.hasOwnProperty.call(dbPatch,'resolution_minutes')){
  dbPatch.resolve_minutes=dbPatch.resolution_minutes;
  delete dbPatch.resolution_minutes;
 }
 const r=await fetch(config.url+'/rest/v1/ccm_ticket_sla_rules?priority=eq.'+encodeURIComponent(priority),{method:'PATCH',headers:headers({'Content-Type':'application/json',Prefer:'return=representation'}),body:JSON.stringify(dbPatch)});
 if(!r.ok){const body=await r.text();throw Error('SLA update failed ('+r.status+'). '+body.slice(0,200))}
 const rows=await r.json();
 if(!rows.length)throw Error('SLA update rejected by database permissions.');
 return rows[0];
}
export async function loadDepartmentMembers(){
 return all('ccm_department_members','department_id,user_id,role,enabled','department_id,user_id');
}
export async function departmentMemberInsert(record){
 return restInsert('ccm_department_members',record);
}
export async function departmentMemberUpdate(departmentId,userId,patch){
 const r=await fetch(config.url+'/rest/v1/ccm_department_members?department_id=eq.'+encodeURIComponent(departmentId)+'&user_id=eq.'+encodeURIComponent(userId),{method:'PATCH',headers:headers({'Content-Type':'application/json',Prefer:'return=representation'}),body:JSON.stringify(patch)});
 if(!r.ok){const body=await r.text();throw Error('Membership update failed ('+r.status+'). '+body.slice(0,200))}
 const rows=await r.json();
 if(!rows.length)throw Error('Membership update rejected by database permissions.');
 return rows[0];
}
export async function loadTicketNotifications(){
 const fields='id,ticket_id,recipient_id,event_id,created_at,read_at';
 const user=currentUserId();
 try{return await all('ccm_ticket_notifications',fields+',events:ccm_ticket_events(event_type,detail)','created_at.desc,id.desc')}
 catch(error){
  if(user!==currentUserId()||!signedIn())throw error;
  return all('ccm_ticket_notifications',fields,'created_at.desc,id.desc');
 }
}
export async function markNotificationRead(id){
 return restUpdate('ccm_ticket_notifications',id,{read_at:new Date().toISOString()});
}
// Phase 4: notifications bulk/all mark-read via authenticated RPC (null marks all accessible unread).
export async function markNotificationsRead(ids){
 return rpc('ccm_notifications_mark_read',{p_ids:ids===null?null:(ids||[])});
}
// Phase 4: secure attachments — private ccm-ticket-evidence bucket, reservation + finalize RPCs.
export const ATTACHMENT_TYPES={
 'image/jpeg':['jpg','jpeg'],'image/png':['png'],'image/webp':['webp'],'image/gif':['gif'],
 'application/pdf':['pdf'],'text/plain':['txt'],'text/csv':['csv'],
 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':['xlsx'],
 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':['docx'],
 'video/mp4':['mp4'],'video/quicktime':['mov']
};
export const ATTACHMENT_MAX_BYTES=52428800;
export function attachmentTypeFor(file){
 const type=file.type||'';
 if(ATTACHMENT_TYPES[type])return type;
 const ext=(file.name||'').split('.').pop().toLowerCase();
 for(const [mime,exts] of Object.entries(ATTACHMENT_TYPES))if(exts.includes(ext))return mime;
 return null;
}
export async function attachmentReserve(p_ticket,p_expected_version,p_filename,p_mime_type,p_size_bytes,p_visibility){
 const r=await rpc('ccm_attachment_reserve',{p_ticket,p_expected_version,p_filename,p_mime_type,p_size_bytes,p_visibility});
 return r;
}
export async function attachmentFinalize(p_attachment){
 const r=await rpc('ccm_attachment_finalize',{p_attachment});
 return r;
}
export async function loadTicketAttachments(ticketId){
 const qs={select:'id,ticket_id,uploader_id,object_path,original_name,mime_type,size_bytes,visibility,created_at,expires_at,uploaded_at',ticket_id:'eq.'+ticketId,order:'created_at.asc'};
 const r=await fetch(config.url+'/rest/v1/ccm_ticket_attachments?'+new URLSearchParams(qs),{headers:headers({apikey:config.key})});
 if(!r.ok){const b=await r.text();throw Error('Attachment read failed ('+r.status+'). '+b.slice(0,160))}
 return await r.json();
}
export async function attachmentUpload(record,file,onProgress){
 // Uploads to the exact reserved object_path with the caller's own session; overwrite disabled.
 const url=config.url+'/storage/v1/object/'+encodeURIComponent('ccm-ticket-evidence')+'/'+record.object_path.split('/').map(encodeURIComponent).join('/');
 if(onProgress)return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  xhr.open('POST',url);
  xhr.setRequestHeader('apikey',config.key);
  xhr.setRequestHeader('Authorization','Bearer '+token);
  xhr.setRequestHeader('Content-Type',record.mime_type);
  xhr.setRequestHeader('x-upsert','false');
  xhr.upload.onprogress=e=>{if(e.lengthComputable)onProgress(Math.round(e.loaded/e.total*100))};
  xhr.onload=()=>xhr.status<300?resolve():reject(Error('Upload failed ('+xhr.status+').'));
  xhr.onerror=()=>reject(Error('Upload failed. Check your connection and retry.'));
  xhr.send(file);
 });
 const r=await fetch(url,{method:'POST',headers:headers({apikey:config.key,'Content-Type':record.mime_type,'x-upsert':'false'}),body:file});
 if(!r.ok){const b=await r.text();throw Error('Upload failed ('+r.status+'). '+b.slice(0,160))}
 return true;
}
export async function attachmentDownload(objectPath){
 // Authenticated private download; caller receives a short-lived object URL to revoke after use.
 const r=await fetch(config.url+'/storage/v1/object/'+encodeURIComponent('ccm-ticket-evidence')+'/'+objectPath.split('/').map(encodeURIComponent).join('/'),{headers:headers({apikey:config.key})});
 if(!r.ok)throw Error('Download failed ('+r.status+').');
 return await r.blob();
}
export async function loadTicketEvents(ticketId){
 const qs=new URLSearchParams({select:'id,ticket_id,actor_id,event_type,detail,created_at',ticket_id:'eq.'+ticketId,order:'created_at.desc'});
 const r=await fetch(config.url+'/rest/v1/ccm_ticket_events?'+qs,{headers:{apikey:config.key,Authorization:'Bearer '+token}});
 if(!r.ok)throw Error('Could not load ticket events ('+r.status+').');
 return await r.json();
}
export async function loadMasterCreators(){
 return all('ccm_creators','id,display_name,fin_creator_id,infloww_creator_id,status,archived_at,created_at,updated_at,ccm_name_id,ccm_name_assigned_at','display_name');
}
export async function loadMembershipRecords(){
 return all('ccm_creator_memberships','creator_id,user_id,role,assigned_at,ended_at,is_primary,coverage_start,coverage_until,handover_note,ended_reason,id','assigned_at');
}
export async function loadMappingAccounts(){
 return all('ccm_social_accounts','id,creator_id,platform,handle,external_id,source_profile_name,archived_at,current_handle,profile_url,account_status,mapping_verified_at,mapping_verified_by,mapping_role,health_version','id');
}
// Phase 7C: intelligent social account mapping. Every write goes through the secure
// mapping RPCs (admin-only, version-checked, confirmation + reason enforced in the
// database). Rejections persist as rows — never account deletion or archiving.
export function socialMappingCommand(p_account_id,p_expected_version,p_action,p_creator_id,p_confirmed,p_reason){
 return rpc('social_mapping_command',{p_account_id,p_expected_version,p_action,p_creator_id:p_creator_id||null,p_confirmed,p_reason});
}
export function reassignAccount(p_account_id,p_expected_version,p_previous_creator_id,p_new_creator_id,p_confirmed,p_reason){
 return rpc('reassign_account',{p_account_id,p_expected_version,p_previous_creator_id:p_previous_creator_id||null,p_new_creator_id:p_new_creator_id||null,p_confirmed,p_reason});
}
export async function loadMappingRejections(){
 return all('ccm_social_mapping_rejections','id,account_id,proposed_creator_id,rejected_by,rejected_at,reason,restored_at,restored_by','rejected_at.desc');
}
export async function insertMappingRejection(accountId,proposedCreatorId,reason){
 return restInsert('ccm_social_mapping_rejections',{account_id:accountId,proposed_creator_id:proposedCreatorId,reason});
}
export async function restoreMappingRejection(id){
 return restUpdate('ccm_social_mapping_rejections',id,{restored_at:new Date().toISOString(),restored_by:currentUserId()});
}
export async function loadAuditEvents(limit=200){
 return all('ccm_audit_events','id,actor_id,event_type,entity_type,entity_id,occurred_at,detail','id.desc');
}
// Phase 7C: historical performance per social account (observations from historical reports).
export async function loadAccountObservations(accountIds){
 if(!accountIds||!accountIds.length)return [];
 return all('ccm_account_observations','report_id,account_id,followers,posts,reported_views,engagements','report_id,account_id',{account_id:'in.('+accountIds.map(id=>'"'+id+'"').join(',')+')'});
}
export async function loadImportReports(){
 return all('ccm_import_reports','id,filename,report_date,scope','report_date.desc');
}
// --- Creator Profiles: PPV Tech panel (per-creator tech person name + note).
// Reads go through the enabled-staff wrapper; writes through the admin-only audited RPC.
export async function loadPpvTech(){
 return rpc('ccm_creator_ppv_tech_read',{});
}
export function ppvTechWrite(creatorId,techName,note){
 return rpc('ccm_creator_ppv_tech_write',{p_creator_id:creatorId,p_tech_name:techName,p_note:note});
}
// --- Phase 5: live tracking links + social account health ---
export const HEALTH_RESULTS=['active','restricted','unavailable','broken','suspected_deleted','confirmed_deleted','check_failed','unknown'];
export function linkValidUrl(u){
 if(typeof u!=='string')return false;
 const s=u.trim();
 if(!/^https?:\/\//i.test(s))return false;
 try{const p=new URL(s);return Boolean(p.hostname)&&!/[\s<>"\\]/.test(s)}catch{return false}
}

export async function loadAccountHealth(){
 return all('ccm_social_account_health','*','creator_id,platform,handle');
}
export async function loadLinkHealth(){
 return all('ccm_tracking_link_health','*','creator_id,created_at');
}
export async function loadLinkChecks(kind,id){
 const col=kind==='account'?'account_id':'link_id';
 return all('ccm_link_health_checks','id,creator_id,account_id,link_id,target_version,checked_at,checked_by,source,result,evidence,url_snapshot','checked_at.desc',{[col]:'eq.'+id});
}
export async function loadLinkChanges(kind,id){
 const col=kind==='account'?'account_id':'link_id';
 return all('ccm_link_change_events','id,creator_id,account_id,link_id,actor_id,action,reason,before_data,after_data,created_at','created_at.desc',{[col]:'eq.'+id});
}
export async function loadLinkTicketRefs(){
 return all('ccm_link_ticket_refs','ticket_id,creator_id,account_id,link_id,created_at','created_at.desc');
}
export async function loadTrackingObservations(linkId){
 const qs=new URLSearchParams({select:'link_id,observed_on,source,clicks,conversions,attributed_revenue,currency','link_id':'eq.'+linkId,order:'observed_on.desc'});
 const r=await fetch(config.url+'/rest/v1/ccm_tracking_observations?'+qs,{headers:{apikey:config.key,Authorization:'Bearer '+token}});
 if(!r.ok)throw Error('Tracking metrics read failed ('+r.status+').');
 return await r.json();
}
export async function linkCommand(p_kind,p_id,p_expected_version,p_action,p){
 return rpc('ccm_link_command',{p_kind,p_id,p_expected_version,p_action,p:p||{}});
}
export async function linkImportStage(p_batch,p_source,p_rows){
 const r=await rpc('ccm_link_import_stage',{p_batch,p_source,p_rows});
 return typeof r==='string'?Number(r):r;
}
export async function linkImportReview(p_row,p_action,p_creator,p_account,p_url,p_label,p_reason){
 return rpc('ccm_link_import_review',{p_row,p_action,p_creator,p_account,p_url,p_label,p_reason});
}
export async function linkCreateTicket(p_kind,p_id,p){
 return rpc('ccm_link_create_ticket',{p_kind,p_id,p});
}
export async function loadImportQueue(){
 return all('ccm_link_import_queue','id,batch_id,source_name,source_row,creator_label,platform,handle,raw_url,label,campaign,state,created_by,created_at,reviewed_by,reviewed_at,review_reason,accepted_link_id','state,created_at.desc');
}
// --- Phase 6B: live collection foundation (read-only + three authorized admin RPCs) ---
// Worker-only claim/finish RPCs are intentionally NOT exposed here (service-role only).
export const COLLECTION_STATUSES=['queued','leased','succeeded','failed','cancelled','discarded'];
export const COLLECTION_OUTCOMES=['succeeded','failed','cancelled','discarded'];
export function collectionEligiblePlatforms(provider){
 return provider==='hikerapi'?['instagram']:provider==='scrapecreators'?['instagram','tiktok','x','youtube','facebook']:[];
}
export function collectionPlatformAllowed(provider,platform){
 return collectionEligiblePlatforms(provider).includes(String(platform||'').toLowerCase());
}
export async function loadCollectionProviders(){
 return all('ccm_collection_providers','*','provider');
}
export async function loadCollectionTargets(){
 return all('ccm_collection_targets','*','provider,priority,account_id');
}
export async function loadCollectionJobs(limit=200){
 const qs=new URLSearchParams({select:'*',order:'queued_at.desc',limit:String(Math.max(1,Math.min(1000,limit)))});
 const r=await fetch(config.url+'/rest/v1/ccm_collection_jobs?'+qs,{headers:{apikey:config.key,Authorization:'Bearer '+token}});
 if(!r.ok)throw Error('Collection job history read failed ('+r.status+').');
 return await r.json();
}
export async function loadCollectionAttempts(limit=200){
 const qs=new URLSearchParams({select:'*',order:'reserved_at.desc',limit:String(Math.max(1,Math.min(1000,limit)))});
 const r=await fetch(config.url+'/rest/v1/ccm_collection_attempts?'+qs,{headers:{apikey:config.key,Authorization:'Bearer '+token}});
 if(!r.ok)throw Error('Collection attempt history read failed ('+r.status+').');
 return await r.json();
}
export async function loadCollectionUsage(){
 return all('ccm_collection_usage','*','usage_day.desc,provider');
}
export async function loadApiAccountObservations(){
 return all('ccm_api_account_observations','*','observed_at.desc');
}
export async function loadApiFeedObservations(){
 return all('ccm_api_feed_observations','*','observed_at.desc');
}
export async function loadApiPostObservations(){
 return all('ccm_api_post_observations','*','observed_at.desc');
}
// Admin-only, version-checked provider configuration (budgets, unit costs, enable).
export function collectionConfig(p_provider,p_expected_version,p){
 return rpc('ccm_collection_config',{p_provider,p_expected_version,p});
}
// Admin-only, version-checked target enrolment (requires explicit enabled flag + approval reason).
export function collectionTarget(p_account,p_provider,p_kind,p_expected_version,p){
 return rpc('ccm_collection_target',{p_account,p_provider,p_kind,p_expected_version,p});
}
// Admin-only queueing (1-100); gated in the database on worker readiness + enabled targets.
export function collectionEnqueue(p_limit){
 return rpc('ccm_collection_enqueue',{p_limit}).then(r=>typeof r==='string'?Number(r):r);
}
export async function loadSharedHistorical(){
 const [reports,accounts,posts,snapshots,observations]=await Promise.all([
 all('ccm_import_reports','id,filename,report_date,scope,first_post,last_post,reconciled','id'),
 all('ccm_social_accounts','id,platform,handle,external_id,source_profile_name','id'),
 all('ccm_social_posts','id,account_id,published_source_timestamp,content_type,post_url','id'),
 all('ccm_account_observations','report_id,account_id,followers,posts,reported_views,engagements','report_id,account_id'),
 all('ccm_post_observations','report_id,post_id,reported_views,engagements,reactions,comments,shares','report_id,post_id')
 ]);
 if(!reports.length)throw Error('No authorised historical report records were returned.');
 const byReport=new Map(reports.map(r=>[r.id,{...r,file:r.filename,date:r.report_date,firstPost:r.first_post,lastPost:r.last_post,accounts:0,posts:0,views:0}]));
 snapshots.forEach(s=>{let r=byReport.get(s.report_id);if(r)r.accounts++}); observations.forEach(o=>{let r=byReport.get(o.report_id);if(r){r.posts++;r.views+=o.reported_views||0}});
 return {schema:1,source:'Supabase staging historical records',reports:[...byReport.values()],accounts:accounts.map(a=>({id:a.id,platform:a.platform,handle:a.handle,creator:a.source_profile_name||a.handle,externalId:a.external_id})),posts:posts.map(p=>[p.id,p.account_id,p.published_source_timestamp,p.content_type,p.post_url]),snapshots:snapshots.map(s=>[s.report_id,s.account_id,s.followers,s.posts,s.reported_views,s.engagements]),observations:observations.map(o=>[o.report_id,o.post_id,o.reported_views,o.engagements,o.reactions,o.comments,o.shares]),skipped:[]};
}


// Phase 8C2 — administrator-only metadata planning. No execution route in this client.
export async function revenuePilot(action,scope={}){
 if(!['capabilities','prepare','status'].includes(action))throw edgeError('denied','Pilot execution is locked in this build.');
 if(!token||currentRole()!=='admin')throw edgeError('denied','Administrator session required.');
 const body=action==='prepare'?{action,accounts:scope.accounts,from:scope.from,to:scope.to}:action==='status'?{action,plan:scope.plan}:{action};
 const r=await fetch(config.url+'/functions/v1/ccm-revenue-history-pilot',{method:'POST',headers:headers({'Content-Type':'application/json'}),body:JSON.stringify(body)});
 let parsed=null;try{parsed=await r.json()}catch{}
 if(!r.ok||!parsed||typeof parsed!=='object')throw edgeError('generic',r.status===401||r.status===403?'Administrator session required. Sign in again.':r.status===404?'Pilot backend not deployed.':'Pilot metadata request failed ('+r.status+'). No execution started.');
 return parsed;
}

// Returns temporary signed photo links from the private LM FIN photo bridge.
export async function loadCreatorPhotos(creatorIds){
 if(!token)throw Error('CCM session required');
 const ids=[...new Set(creatorIds)].slice(0,50);
 if(!ids.length)return {photos:[],expires_in:300};
 const r=await fetch('https://psqbkhbtajekelgscgis.supabase.co/functions/v1/ccm-creator-photos',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({creator_ids:ids}),cache:'no-store',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('Creator photos temporarily unavailable');
 return r.json();
}

export async function readProfileHeaders(){return all('ccm_profile_headers','*','creator_id')}
export async function patchProfileHeader(id,revision,patch){
 if(!token||currentRole()!=='admin')throw Error('Super User access required.');
 const r=await fetch(config.url+'/rest/v1/ccm_profile_headers?creator_id=eq.'+encodeURIComponent(id)+'&revision=eq.'+Number(revision),{method:'PATCH',headers:headers({'Content-Type':'application/json',Prefer:'return=representation'}),body:JSON.stringify(patch)});
 if(!r.ok)throw Error('Unable to save this header. Check the values and permissions.');const rows=await r.json();if(rows.length!==1)throw Error('This profile changed. Close and refresh before editing again.');return rows[0];
}
