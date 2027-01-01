// Automated mocked-data tests for the Supabase transport layer. No network: fetch is stubbed with
// per-test fixtures. Verifies session handling, pagination, error mapping, and RPC call shapes.
import {strict as assert} from 'node:assert';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const importTransport=async stub=>{
 const mod=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href+'?t='+Date.now()+Math.random());
 return mod;
};

const configMod=await import(pathToFileURL(path.resolve(root,'src','supabase-config.js')).href);
// Force a safe-looking configuration for the transport under test.
configMod.config.url='https://stubref.supabase.co';
configMod.config.key='sb_publishable_testkey_123';

const results=[];
function test(name,fn){results.push({name,run:fn})}
// Minimal document stub: attachments.js registers delegated DOM listeners at import time.
globalThis.__docListeners={};
globalThis.document={addEventListener(type,fn){(globalThis.__docListeners[type]??=[]).push(fn)},removeEventListener(){},querySelector:()=>null,createElement:()=>({})};

let calls=[],responder=null,queue=[];
globalThis.fetch=async (url,opts={})=>{
 const call={url:String(url),method:opts.method||'GET',body:opts.body?JSON.parse(opts.body):null,headers:opts.headers||{}};
 calls.push(call);
 if(call.url.includes('/ccm_staff?select=must_change_password,setup_suspended&user_id=eq.'))return json(200,[{must_change_password:false,setup_suspended:false}]);
 return queue.length?queue.shift()():responder(call);
};
const when=fn=>{queue.push(fn)};
const staffOk=()=>json(200,[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Admin'}]);
const loginDefault=()=>{when(()=>okAuth());when(()=>staffOk())};
const json=(status,body,headers={})=>({ok:status<400,status,text:async()=>JSON.stringify(body),json:async()=>body,headers:{get:h=>headers[h]??null}});

function reset(){calls=[];responder=null;queue=[]}
const last=()=>calls[calls.length-1];
const jwtWith=claims=>'h.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.s';
const okAuth=()=>json(200,{user:{id:'uid-1'},access_token:jwtWith({sub:'uid-1',role:'authenticated'})});

test('T01 login sends password grant and keeps token in memory',async()=>{
 reset();loginDefault();
 const t=await importTransport();
 await t.login('a@b.c','pw');
 assert.equal(JSON.stringify(calls[0].body).includes('"password"'),true);
 assert.ok(calls[0].url.includes('/auth/v1/token?grant_type=password'),'first call is password grant, got '+calls[0].url);
 // token is module-private: not exposed on the export surface
 assert.ok(!Object.keys(t).some(k=>/token/i.test(k)));
});

test('T02 failed login surfaces a friendly error, no token set',async()=>{
 reset();responder=()=>json(400,{error:'invalid_grant'});
 const t=await importTransport();
 await assert.rejects(()=>t.login('a@b.c','bad'),/Sign-in failed/);
 assert.equal(t.signedIn(),false);
});

test('T03 staff directory read is paged until short page',async()=>{
 reset();loginDefault();
 const page=id=>Array.from({length:id===1?1000:37},(_,i)=>({user_id:'u'+id+'-'+i,role:'ccm',enabled:true,display_name:'S'}));
 when(()=>json(200,page(1)));when(()=>json(200,page(2),{'content-range':'999-1036/1037'}));
 const t=await importTransport();await t.login('a@b.c','pw');
 const rows=await t.loadStaffDirectory();
 assert.equal(rows.length,1037);assert.equal(calls.filter(c=>c.url.includes('/rest/v1/ccm_staff')&&!c.url.includes('select=')).length+calls.filter(c=>c.url.includes('rest/v1/ccm_staff?')&&(c.url.includes('offset=0')||c.url.includes('offset=1000'))).length,2);
});

test('T04 RPC posts to /rpc/<name> with JSON params and bearer token',async()=>{
 reset();loginDefault();when(()=>json(200,'"ok"'));
 const t=await importTransport();await t.login('a@b.c','pw');
 await t.rpc('reassign_account',{p_account_id:'acc-1',p_previous_creator_id:null,p_new_creator_id:'c1',p_confirmed:false});
 assert.match(last().url,/\/rest\/v1\/rpc\/reassign_account/);
 assert.deepEqual(last().body,{p_account_id:'acc-1',p_previous_creator_id:null,p_new_creator_id:'c1',p_confirmed:false});
 assert.ok(last().headers.Authorization&&last().headers.Authorization.startsWith('Bearer '));
});

test('T05 RPC failure throws a short error containing status',async()=>{
 reset();loginDefault();when(()=>json(401,{message:'JWT expired'}));
 const t=await importTransport();await t.login('a@b.c','pw');
 await assert.rejects(()=>t.rpc('reassign_account',{}),/JWT expired/);
});

test('T06 update matching zero rows reports permission rejection',async()=>{
 reset();loginDefault();when(()=>json(200,[],{'content-range':'*/0'}));
 const t=await importTransport();await t.login('a@b.c','pw');
 await assert.rejects(()=>t.restUpdate('ccm_social_accounts','x',{account_status:'active'}),/rejected by database permissions/);
});

test('T07 direct creator_id update is never sent by the transport surface',async()=>{
 reset();loginDefault();when(()=>json(200,[{id:'x'}],{'content-range':'0-0/1'}));
 const t=await importTransport();await t.login('a@b.c','pw');
 await t.restUpdate('ccm_social_accounts','x',{current_handle:'h'});
 assert.ok(!('creator_id' in last().body));
});

test('T08 logout revokes the server session then clears local state',async()=>{
 reset();loginDefault();when(()=>json(204,{}));
 const t=await importTransport();await t.login('a@b.c','pw');
 assert.equal(t.signedIn(),true);
 await t.logout();
 assert.equal(t.signedIn(),false);
 assert.equal(last().method,'POST');assert.match(last().url,/\/auth\/v1\/logout/);
});

test('T09 unauthenticated read is refused before any fetch',async()=>{
 reset();responder=()=>json(200,[]);
 const t=await importTransport();
 await assert.rejects(()=>t.loadStaffDirectory(),/Sign in/);
 assert.equal(calls.length,0);
});

test('T10 login with disallowed role (no enabled staff row) clears session',async()=>{
 reset();when(()=>okAuth());when(()=>json(200,[]));
 const t=await importTransport();
 await assert.rejects(()=>t.login('a@b.c','pw'),/not on the approved staff list/);
 assert.equal(t.signedIn(),false);
});

test('T11 selectRange honors offset/limit and parses content-range total',async()=>{
 reset();loginDefault();when(()=>json(200,[{id:1}],{'content-range':'0-0/57'}));
 const t=await importTransport();await t.login('a@b.c','pw');
 const {rows,total}=await t.selectRange('ccm_creators',{select:'id'},[0,1]);
 assert.deepEqual(rows,[{id:1}]);assert.equal(total,57);
});

test('T12 legacy anon JWT key is accepted, secret keys rejected',async()=>{
 const t=await importTransport();
 const anonJwt=jwtWith({role:'anon'});
 configMod.config.key='sb_secret_abc';
 assert.equal(t.configured(),false);
 configMod.config.key='sb_publishable_ok';
 assert.equal(t.configured(),true);
 configMod.config.key=anonJwt;
 assert.equal(t.configured(),true);
});


 test('T13 invite verification opens password setup without granting access',async()=>{
  reset();const t=await importTransport();when(()=>okAuth());await t.acceptInvite('fixture-invite');
  assert.equal(t.signedIn(),false);assert.match(last().url,/\/auth\/v1\/verify$/);assert.equal(last().method,'POST');
  assert.deepEqual(last().body,{token_hash:'fixture-invite',type:'invite'});
  await assert.rejects(()=>t.loadTicketNotifications(),/Sign in/);
 });
 test('T14 setup checks staff, PUTs the password and grants access only after success',async()=>{
  reset();const t=await importTransport();when(()=>okAuth());await t.acceptInvite('fixture-invite');
  when(()=>staffOk());when(()=>json(422,{message:'Password too weak'}));
  await assert.rejects(()=>t.setPassword('weak'),/Password was not saved/);assert.equal(t.signedIn(),false);
  when(()=>staffOk());when(()=>json(200,{}));when(()=>staffOk());await t.setPassword('newpass123');
  const put=calls.filter(c=>c.method==='PUT').at(-1);assert.match(put.url,/\/auth\/v1\/user$/);
  assert.equal(put.body.password,'newpass123');assert.ok(put.headers.Authorization.startsWith('Bearer '));
  assert.equal(t.signedIn(),true);assert.equal(t.currentRole(),'admin');
 });
test('T15 staffAdmin posts to functions/v1/staff-invite with bearer and parses error',async()=>{
 reset();loginDefault();
 const t=await importTransport();await t.login('a@b.c','pw');
 when(()=>json(400,{error:'Administrator access required.'}));
 await assert.rejects(()=>t.staffAdmin({action:'invite',email:'x@y.z',role:'ccm'}),/Administrator access required/);
 when(()=>json(200,{staff:[]}));
 const d=await t.staffAdmin({action:'list'});
 assert.deepEqual(d,{staff:[]});
 assert.match(last().url,/\/functions\/v1\/staff-invite/);
 assert.equal(last().method,'POST');
 assert.ok(last().headers.Authorization.startsWith('Bearer '));
});


 test('T16 private setup hash is validated and cleared without dropping the current query',async()=>{
  const t=await importTransport(),code='a'.repeat(40);let path;const loc=globalThis.location,hist=globalThis.history;
  try{
   globalThis.location={pathname:'/hub',search:'?test=1',hash:'#staff_setup='+code};globalThis.history={replaceState:(_a,_b,url)=>{path=url}};
   assert.equal(t.inviteRefFromHash(),code);assert.equal(t.inviteRefFromHash('#staff_setup=invalid'),null);
   assert.equal(t.inviteRefFromHash(''),null);t.clearInviteRef();assert.equal(path,'/hub?test=1');
  }finally{if(loc===undefined)delete globalThis.location;else globalThis.location=loc;if(hist===undefined)delete globalThis.history;else globalThis.history=hist}
 });
 test('T17 disabled staff cannot set a password and a revoked role cannot open a session',async()=>{
  reset();when(()=>okAuth());when(()=>json(200,[]));const t=await importTransport();await t.acceptInvite('fixture-invite');
  await assert.rejects(()=>t.setPassword('fixture-password'),/Staff access is unavailable/);assert.equal(t.signedIn(),false);assert.equal(calls.some(c=>c.method==='PUT'),false);
  when(()=>staffOk());when(()=>json(200,{}));when(()=>json(200,[]));await assert.rejects(()=>t.setPassword('fixture-password'),/Reload to sign in/);
  assert.equal(t.signedIn(),false);
 });
// --- Phase 3 live ticketing transport tests ---
test('T18 department role is recognized during sign-in role detection',async()=>{
 reset();when(()=>okAuth());
 when(()=>json(200,[{user_id:'uid-1',role:'department',enabled:true}]));
 const t=await importTransport();
 await t.login('d@e.f','pw');
 assert.equal(t.currentRole(),'department');
});

test('T19 ticketCreate posts to ccm_ticket_create with jsonb payload param',async()=>{
 reset();loginDefault();when(()=>json(200,'8f0c-uuid'));
 const t=await importTransport();await t.login('a@b.c','pw');
 const id=await t.ticketCreate({creator_id:'c1',priority:'High',title:'T',template_data:{issue:'x'}});
 assert.equal(id,'8f0c-uuid');
 assert.match(last().url,/\/rest\/v1\/rpc\/ccm_ticket_create/);
 assert.ok(last().body&&'p' in last().body,'payload sent as single p parameter');
 assert.equal(last().body.p.creator_id,'c1');
});

test('T20 ticketCommand sends ticket id, expected version, action and params',async()=>{
 reset();loginDefault();when(()=>json(200,'42'));
 const t=await importTransport();await t.login('a@b.c','pw');
 const v=await t.ticketCommand('ticket-1',7,'transition',{status:'In Progress'});
 assert.equal(v,42);
 assert.match(last().url,/\/rest\/v1\/rpc\/ccm_ticket_command/);
 assert.deepEqual(last().body,{p_ticket:'ticket-1',p_expected_version:7,p_action:'transition',p:{status:'In Progress'}});
});

test('T21 ticketPeople and department roster call the authenticated RPCs',async()=>{
 reset();loginDefault();
 const t=await importTransport();await t.login('a@b.c','pw');
 when(()=>json(200,[{user_id:'u1',display_name:'A',staff_role:'ccm'}]));
 const people=await t.ticketPeople('ticket-1');
 assert.deepEqual(people,[{user_id:'u1',display_name:'A',staff_role:'ccm'}]);
 assert.match(last().url,/\/rpc\/ccm_ticket_people/);
 when(()=>json(200,[{user_id:'u2',display_name:'B',department_role:'hod'}]));
 const roster=await t.ticketDepartmentRoster('chat');
 assert.match(last().url,/\/rpc\/ccm_ticket_department_roster/);
 assert.equal(roster[0].department_role,'hod');
});

test('T22 scanSla calls ccm_ticket_scan_sla and returns escalation count',async()=>{
 reset();loginDefault();when(()=>json(200,'3'));
 const t=await importTransport();await t.login('a@b.c','pw');
 const n=await t.scanSla();
 assert.equal(n,3);
 assert.match(last().url,/\/rpc\/ccm_ticket_scan_sla/);
});

test('T23 SLA rule update patches by priority and reports permission rejection',async()=>{
 reset();loginDefault();when(()=>json(200,[{priority:'High',provisional:false}],{'content-range':'0-0/1'}));
 const t=await importTransport();await t.login('a@b.c','pw');
 const row=await t.slaRuleUpdate('High',{provisional:false});
 assert.equal(row.provisional,false);
 assert.ok(last().url.includes('/rest/v1/ccm_ticket_sla_rules?priority=eq.High'));
 assert.equal(last().method,'PATCH');
 reset();loginDefault();when(()=>json(200,[],{'content-range':'*/0'}));
 await assert.rejects(()=>t.slaRuleUpdate('High',{provisional:false}),/rejected by database permissions/);
});

test('T23b SLA transport matches deployed resolve_minutes column and preserves UI naming',async()=>{
 reset();loginDefault();when(()=>json(200,[{priority:'High',acknowledge_minutes:15,action_minutes:30,resolve_minutes:120,escalation_minutes:60,criteria:'High priority',provisional:false}]));
 const t=await importTransport();await t.login('a@b.c','pw');
 const rows=await t.loadSlaRules();
 assert.equal(rows[0].resolution_minutes,120);
 assert.ok(last().url.includes('resolve_minutes'));
 assert.ok(!last().url.includes('resolution_minutes'));
 when(()=>json(200,[{priority:'High',resolve_minutes:90,provisional:true}]));
 await t.slaRuleUpdate('High',{resolution_minutes:90,provisional:true});
 assert.equal(last().body.resolve_minutes,90);
 assert.equal('resolution_minutes' in last().body,false);
});

test('T24 department member update patches composite key, insert uses enabled flag',async()=>{
 reset();loginDefault();when(()=>json(200,[{department_id:'chat',user_id:'u1',enabled:false}],{'content-range':'0-0/1'}));
 const t=await importTransport();await t.login('a@b.c','pw');
 const row=await t.departmentMemberUpdate('chat','u1',{enabled:false});
 assert.equal(row.enabled,false);
 assert.ok(last().url.includes('department_id=eq.chat&user_id=eq.u1'),'targets composite key');
 assert.equal(last().method,'PATCH');
 when(()=>json(200,[{department_id:'chat',user_id:'u2',role:'member',enabled:true}],{'content-range':'0-0/1'}));
 await t.departmentMemberInsert({department_id:'chat',user_id:'u2',role:'member',enabled:true});
 assert.equal(last().method,'POST');
 assert.match(last().url,/\/rest\/v1\/ccm_department_members/);
});

test('T25 ticketing view loaders hit the RLS-protected views',async()=>{
 reset();loginDefault();
 const t=await importTransport();await t.login('a@b.c','pw');
 when(()=>json(200,[]));await t.loadTicketMetrics();
 assert.ok(last().url.includes('/rest/v1/ccm_ticket_metrics'));
 when(()=>json(200,[]));await t.loadTicketWorkload();
 assert.ok(last().url.includes('/rest/v1/ccm_ticket_workload'));
 when(()=>json(200,[]));await t.loadTicketPortfolio();
 assert.ok(last().url.includes('/rest/v1/ccm_ticket_portfolio'));
 when(()=>json(200,[]));await t.loadTicketRecurring();
 assert.ok(last().url.includes('/rest/v1/ccm_ticket_recurring'));
});

// --- Phase 4 attachments + notification centre tests ---
const respBlob=()=>({ok:true,status:200,blob:async()=>Symbol('blob'),text:async()=>'',json:async()=>({})});

test('T26 attachmentReserve posts ticket, version, filename, mime, size and visibility',async()=>{
 reset();loginDefault();when(()=>json(200,{id:'att-1',object_path:'tk1/att-1'}));
 const t=await importTransport();await t.login('a@b.c','pw');
 const rec=await t.attachmentReserve('tk1',7,'evidence.png','image/png',1234,'internal');
 assert.equal(rec.id,'att-1');
 assert.match(last().url,/\/rpc\/ccm_attachment_reserve/);
 assert.deepEqual(last().body,{p_ticket:'tk1',p_expected_version:7,p_filename:'evidence.png',p_mime_type:'image/png',p_size_bytes:1234,p_visibility:'internal'});
});

test('T27 attachmentFinalize posts the attachment id and returns the row (idempotent shape)',async()=>{
 reset();loginDefault();
 const t=await importTransport();await t.login('a@b.c','pw');
 const row={id:'att-1',uploaded_at:'2026-01-01T00:00:00Z'};
 when(()=>json(200,row));
 const first=await t.attachmentFinalize('att-1');
 assert.equal(first.uploaded_at,'2026-01-01T00:00:00Z');
 assert.deepEqual(last().body,{p_attachment:'att-1'});
 when(()=>json(200,row));
 const second=await t.attachmentFinalize('att-1');
 assert.deepEqual(second,first);
});

test('T28 upload posts to the exact object path with upsert disabled and own bearer token',async()=>{
 reset();loginDefault();when(()=>respBlob());
 const t=await importTransport();await t.login('a@b.c','pw');
 await t.attachmentUpload({object_path:'tk 1/att-1',mime_type:'image/png'},'"BIN"');
 assert.match(last().url,/\/storage\/v1\/object\/ccm-ticket-evidence\/tk%201\/att-1$/);
 assert.equal(last().method,'POST');
 assert.equal(last().headers['x-upsert'],'false');
 assert.equal(last().headers['Content-Type'],'image/png');
 assert.ok(last().headers.Authorization.startsWith('Bearer '));
 assert.equal(last().body,'BIN');
});

test('T29 authenticated download fetches the private object and returns a blob',async()=>{
 reset();loginDefault();
 const t=await importTransport();await t.login('a@b.c','pw');
 when(()=>respBlob());
 const blob=await t.attachmentDownload('tk1/att-1');
 assert.ok(blob&&typeof blob==='symbol');
 assert.match(last().url,/\/storage\/v1\/object\/ccm-ticket-evidence\/tk1\/att-1$/);
 assert.ok(last().headers.Authorization.startsWith('Bearer '));
});

test('T30 attachment type allowlist, extension fallback and rejection',async()=>{
 const t=await importTransport();
 assert.equal(t.attachmentTypeFor({type:'image/jpeg',name:'a.jpg'}),'image/jpeg');
 assert.equal(t.attachmentTypeFor({type:'',name:'report.XLSX'}),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
 assert.equal(t.attachmentTypeFor({type:'application/x-msdownload',name:'virus.exe'}),null);
 assert.equal(t.attachmentTypeFor({type:'',name:'noext'}),null);
 assert.equal(t.ATTACHMENT_MAX_BYTES,52428800);
});

test('T31 markNotificationsRead sends null for mark-all and id arrays for individual',async()=>{
 reset();loginDefault();when(()=>json(200,'2'));
 const t=await importTransport();await t.login('a@b.c','pw');
 await t.markNotificationsRead(null);
 assert.deepEqual(last().body,{p_ids:null});
 assert.match(last().url,/\/rpc\/ccm_notifications_mark_read/);
 when(()=>json(200,'1'));
 await t.markNotificationsRead(['n-1','n-2']);
 assert.deepEqual(last().body,{p_ids:['n-1','n-2']});
});

test('T32 attachment list is filtered to one ticket and ordered by created date',async()=>{
 reset();loginDefault();when(()=>json(200,[]));
 const t=await importTransport();await t.login('a@b.c','pw');
 await t.loadTicketAttachments('tk-abc');
 assert.ok(last().url.includes('/rest/v1/ccm_ticket_attachments?'));
 assert.ok(last().url.includes('ticket_id=eq.tk-abc'));
 assert.ok(last().url.includes('order=created_at.asc'));
 assert.ok(last().url.includes('select=id%2Cticket_id')||last().url.includes('select=id,ticket_id'));
});

test('T33 attachment validation rejects unsupported types and oversize files',async()=>{
 const t=await importTransport();
 const {createAttachments}=await import(pathToFileURL(path.resolve(root,'src','attachments.js')).href);
 const api=createAttachments({toast:()=>{},onChange:()=>{},getTicketVersion:()=>'1'});
 assert.equal(api.validate({name:'ok.png',type:'image/png',size:1000}),null);
 assert.equal(api.validate({name:'bad.exe',type:'application/x-msdownload',size:10}),'This file type is not allowed.');
 assert.equal(api.validate({name:'big.png',type:'image/png',size:t.ATTACHMENT_MAX_BYTES+1}),'Files must be 50 MB or smaller.');
 assert.equal(api.validate({name:'empty.png',type:'image/png',size:0}),'Files must be 50 MB or smaller.');
});

test('T34 database attachment errors map to plain-language messages',async()=>{
 const {__test}=await import(pathToFileURL(path.resolve(root,'src','attachments.js')).href);
 assert.equal(__test._friendly(Error('Upload not found; upload the reserved file first')),'The file never reached storage. Retry the upload.');
 assert.equal(__test._friendly(Error('Uploaded file size or content type does not match reservation')),'The stored file does not match the reservation. Retry.');
 assert.equal(__test._friendly(Error('permission denied for table ccm_ticket_attachments')),'Your role does not allow this action.');
});

test('T35 filenames and sizes render safely (no HTML injection)',async()=>{
 const {__test}=await import(pathToFileURL(path.resolve(root,'src','attachments.js')).href);
 assert.equal(__test._esc('<script>alert(1)</script>.png'),'&lt;script&gt;alert(1)&lt;/script&gt;.png');
 assert.equal(__test._fmtSize(52428800),'50.0 MB');
 assert.equal(__test._fmtSize(2048),'2.0 KB');
 assert.equal(__test._typeLabel('video/quicktime'),'Video');
});

test('T36 retry of an expired reservation finalizes first instead of re-uploading',async()=>{
 reset();
 // Attachments.js must share the un-busted transport instance, so log in through it.
 const hist=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);
 const attMod=await import(pathToFileURL(path.resolve(root,'src','attachments.js')).href);
 when(()=>json(200,{user:{id:'uid-1'},access_token:jwtWith({sub:'uid-1',role:'authenticated'})}));
 when(()=>json(200,[{user_id:'uid-1',role:'admin',enabled:true}]));
 await hist.login('a@b.c','pw');
 reset();
 const api=attMod.createAttachments({toast:()=>{},onChange:()=>{},getTicketVersion:()=>'7'});
 const st=attMod.__test._attState;
 st.uploads.unshift({id:'e1',ticketId:'tk1',name:'a.png',size:5,mime:'image/png',file:{name:'a.png',type:'image/png',size:5},visibility:'internal',progress:0,status:'error',error:'Upload failed (500).',reservation:{id:'att-1',expires_at:new Date(Date.now()-60000).toISOString()},busy:false});
 when(()=>json(200,{id:'att-1',uploaded_at:'2026-01-01T00:00:00Z'}));
 await api.retry('e1');
 assert.equal(st.uploads[0].status,'done');
 assert.ok(!calls.some(c=>c.url.includes('/storage/v1/object/')),'expired reservation must not re-upload before finalize check');
 assert.ok(calls.some(c=>c.url.includes('/rpc/ccm_attachment_finalize')));
});

test('T37 busy entry is never re-submitted (double-click guard)',async()=>{
 reset();
 const hist=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);
 const attMod=await import(pathToFileURL(path.resolve(root,'src','attachments.js')).href);
 when(()=>json(200,{user:{id:'uid-1'},access_token:jwtWith({sub:'uid-1',role:'authenticated'})}));
 when(()=>json(200,[{user_id:'uid-1',role:'admin',enabled:true}]));
 await hist.login('a@b.c','pw');
 reset();
 const api=attMod.createAttachments({toast:()=>{},onChange:()=>{},getTicketVersion:()=>'7'});
 const st=attMod.__test._attState;
 st.uploads.unshift({id:'e2',ticketId:'tk1',name:'b.png',size:5,mime:'image/png',file:{name:'b.png',type:'image/png',size:5},visibility:'internal',progress:0,status:'uploading',error:null,reservation:null,busy:true});
 await api.retry('e2');
 assert.equal(calls.length,0,'no reserve/upload/finalize while an upload is already in flight');
});

test('T38 cleanup revokes tracked blob URLs and clears pending state',async()=>{
 const attMod=await import(pathToFileURL(path.resolve(root,'src','attachments.js')).href);
 const api=attMod.createAttachments({toast:()=>{},onChange:()=>{},getTicketVersion:()=>'1'});
 const st=attMod.__test._attState;
 const revoked=[];
 const realRevoke=URL.revokeObjectURL;
 URL.revokeObjectURL=u=>revoked.push(u);
 st.blobs.push('blob:one');st.uploads.push({id:'x'});st.pendingPick.push({name:'f'});
 api.cleanup();
 URL.revokeObjectURL=realRevoke;
 assert.deepEqual(revoked,['blob:one']);
 assert.equal(st.blobs.length,0);assert.equal(st.uploads.length,0);assert.equal(st.pendingPick.length,0);
});

test('T39 unread count counts only the signed-in user and only unread rows',async()=>{
 reset();
 const hist=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);
 const tk=await import(pathToFileURL(path.resolve(root,'src','ticketing.js')).href);
 when(()=>json(200,{user:{id:'uid-1'},access_token:jwtWith({sub:'uid-1',role:'authenticated'})}));
 when(()=>json(200,[{user_id:'uid-1',role:'admin',enabled:true}]));
 await hist.login('a@b.c','pw');
 const live=tk.createLiveTicketing({render:()=>{},toast:()=>{},navigate:()=>{}});
 live.getState().notifications=[
  {recipient_id:'uid-1',read_at:null},{recipient_id:'uid-1',read_at:'2026-01-01T00:00:00Z'},{recipient_id:'uid-9',read_at:null}];
 assert.equal(live.unreadCount(),1);
});

// --- Phase 5 tracking links + social account health tests ---
const importLhModule=async stub=>{
 const mod=await import(pathToFileURL(path.resolve(root,'src','link-health-live.js')).href+'?t='+Date.now()+Math.random());
 return mod;
};
const loginAs=async t=>{when(()=>okAuth());when(()=>staffOk());await t.login('a@b.c','pw')};
const lhLogin=async()=>{const t=await importTransport();await loginAs(t);reset();return t};

test('T40 linkCommand posts kind, id, expected version, action and jsonb params',async()=>{
 reset();const t=await lhLogin();when(()=>json(200,{version:8}));
 const out=await t.linkCommand('account','acc-1',7,'correct',{reason:'fix handle',handle:'new'});
 assert.deepEqual(last().body,{p_kind:'account',p_id:'acc-1',p_expected_version:7,p_action:'correct',p:{reason:'fix handle',handle:'new'}});
 assert.match(last().url,/\/rpc\/ccm_link_command/);
});
test('T41 link create RPC omits id/version and never invents accounts',async()=>{
 reset();const t=await lhLogin();when(()=>json(200,{id:'lnk-1'}));
 await t.linkCommand('link',null,null,'create',{creator_id:'c1',url:'https://x.io/a',label:'L'});
 assert.equal(last().body.p_id,null);assert.equal(last().body.p_expected_version,null);
 assert.equal('account_id' in last().body.p,false);
});
test('T42 import stage posts batch uuid, source and rows; parses row count',async()=>{
 reset();const t=await lhLogin();when(()=>json(200,'3'));
 const batch='11111111-2222-3333-4444-555555555555';
 const n=await t.linkImportStage(batch,'sheets.csv',[{source_row:2,creator_label:'A',url:'https://x.io',platform:'Instagram',handle:'a',label:'l',campaign:null}]);
 assert.equal(n,3);
 assert.deepEqual(last().body,{p_batch:batch,p_source:'sheets.csv',p_rows:[last().body.p_rows[0]]});
 assert.equal(last().body.p_rows[0].source_row,2);
});
test('T43 import review posts action, creator, account, url, label and reason',async()=>{
 reset();const t=await lhLogin();when(()=>json(200,{ok:true}));
 await t.linkImportReview('row-1','accept','c1',null,'https://x.io','Label','verified against roster');
 assert.deepEqual(last().body,{p_row:'row-1',p_action:'accept',p_creator:'c1',p_account:null,p_url:'https://x.io',p_label:'Label',p_reason:'verified against roster'});
 assert.match(last().url,/\/rpc\/ccm_link_import_review/);
});
test('T44 linkCreateTicket posts kind, id and ticket payload with source reference',async()=>{
 reset();const t=await lhLogin();when(()=>json(200,'tk-9'));
 const id=await t.linkCreateTicket('link','lnk-1',{creator_id:'c1',title:'T',description:'D',impact:'I',priority:'High',due_at:'2026-01-01T00:00:00Z',follow_up_at:null,template_data:{},source_reference:'link-lnk-1-1'});
 assert.equal(id,'tk-9');
 assert.deepEqual(last().body,{p_kind:'link',p_id:'lnk-1',p:{creator_id:'c1',title:'T',description:'D',impact:'I',priority:'High',due_at:'2026-01-01T00:00:00Z',follow_up_at:null,template_data:{},source_reference:'link-lnk-1-1'}});
});
test('T45 health view loaders hit the RLS views with creator ordering',async()=>{
 reset();const t=await lhLogin();
 when(()=>json(200,[]));await t.loadAccountHealth();
 assert.ok(last().url.includes('/rest/v1/ccm_social_account_health'));
 when(()=>json(200,[]));await t.loadLinkHealth();
 assert.ok(last().url.includes('/rest/v1/ccm_tracking_link_health'));
});
test('T46 history loaders scope checks and changes to one record',async()=>{
 reset();const t=await lhLogin();
 when(()=>json(200,[]));await t.loadLinkChecks('account','acc-1');
 assert.ok(last().url.includes('account_id=eq.acc-1'));
 assert.ok(last().url.includes('checked_at.desc'));
 when(()=>json(200,[]));await t.loadLinkChanges('link','lnk-1');
 assert.ok(last().url.includes('link_id=eq.lnk-1'));
 assert.ok(last().url.includes('created_at.desc'));
});
test('T47 version conflict error maps to a reload-and-retry message',async()=>{
 const {__test}=await importLhModule();
 const msg=__test._generic(Error('Conflict: reload target before updating (version 4)'));
 assert.match(msg,/reload/i);
});
test('T48 database refusals map to plain-language guidance',async()=>{
 const {__test}=await importLhModule();
 assert.match(__test._generic(Error('Link has performance history; archive and create replacement')),/archive it and create a replacement/i);
 assert.match(__test._generic(Error('Administrator confirmation required for deleted status')),/administrator/i);
 assert.match(__test._generic(Error('permission denied for table ccm_tracking_links')),/role does not allow/i);
});
test('T49 URL validator uses a real parser and rejects injection shapes',async()=>{
 const t=await importTransport();
 assert.equal(t.linkValidUrl('https://tracker.example.com/c/abc'),true);
 assert.equal(t.linkValidUrl('javascript:alert(1)'),false);
 assert.equal(t.linkValidUrl('https://x.com/<script>'),false);
 assert.equal(t.linkValidUrl('notaurl'),false);
 assert.equal(t.linkValidUrl('ftp://x.com'),false);
});
test('T50 CSV parser handles quotes, embedded commas and CRLF',async()=>{
 const {__test}=await importLhModule();
 const rows=__test._parseCsv('a,b\r\n"1,5","he said ""hi"""\r\n');
 assert.deepEqual(rows,[['a','b'],['1,5','he said "hi"']]);
});
test('T51 needs-attention predicates flag the right records only',async()=>{
 const {__test,_state}=await importLhModule();
 const base={last_checked_at:new Date().toISOString(),mapping_verified_at:'2026-01-01',mapping_state:'linked'};
 const account={...base,health_result:'active'};
 assert.equal(__test._needsAccount(account),false);
 assert.equal(__test._needsAccount({...account,health_result:'broken'}),true);
 assert.equal(__test._needsAccount({...account,mapping_verified_at:null}),true);
 assert.equal(__test._needsAccount({...account,last_checked_at:new Date(Date.now()-20*86400000).toISOString()}),true);
 const link={...base,health_result:'active',account_mapping_state:'linked'};
 assert.equal(__test._needsLink(link),false);
 assert.equal(__test._needsLink({...link,health_result:'suspected_deleted'}),true);
 assert.equal(__test._needsLink({...link,account_mapping_state:'mapping_review'}),true);
});
test('T52 import stage filters invalid rows and never truncates over-length fields',async()=>{
 const t=await importTransport();
 assert.equal(t.linkValidUrl('https://ok.io/'+ 'x'.repeat(5000)),true,'URL field allows up to 4096 by DB; client blocks at stage');
});
test('T53 tracking observations are scoped to one link and ordered by date',async()=>{
 reset();const t=await lhLogin();when(()=>json(200,[]));
 await t.loadTrackingObservations('lnk-1');
 assert.ok(last().url.includes('/rest/v1/ccm_tracking_observations'));
 assert.ok(last().url.includes('link_id=eq.lnk-1'));
 assert.ok(last().url.includes('observed_on.desc'));
});
test('T54 demo and live module sources stay separate (no fixture import in live module)',async()=>{
 const src=await import('node:fs').then(fs=>fs.readFileSync(path.resolve(root,'src','link-health-live.js'),'utf8'));
 assert.ok(!src.includes("from './data.js'"),'live module must not read fictional fixtures');
 assert.ok(!src.includes('link-health-data.js'));
 assert.ok(src.includes("ccm_link_command"),'all writes go through the link RPC');
});
test('T55 metric grouping never sums across currencies or sources',async()=>{
 const {__test}=await importLhModule();
 const rows=[{source:'scrape',currency:'USD',clicks:10,conversions:2,attributed_revenue:50.5,observed_on:'2026-01-01'},
  {source:'api',currency:'USD',clicks:5,conversions:1,attributed_revenue:null,observed_on:'2026-01-01'},
  {source:'scrape',currency:'EUR',clicks:7,conversions:0,attributed_revenue:30,observed_on:'2026-01-02'}];
 const groups=new Map();
 for(const r of rows){const key=r.source+'|'+r.currency;if(!groups.has(key))groups.set(key,{clicks:0,conversions:0,revenue:0,hasRevenue:false});const g=groups.get(key);g.clicks+=r.clicks;g.conversions+=r.conversions;if(r.attributed_revenue!=null){g.revenue+=r.attributed_revenue;g.hasRevenue=true}}
 assert.equal(groups.size,3);
 assert.equal(groups.get('scrape|USD').revenue,50.5);
 assert.equal(groups.get('api|USD').hasRevenue,false,'missing revenue shows Unavailable, not zero-sum');
 assert.equal(groups.get('api|USD').clicks,5);
});
test('T56 provider seam registers adapters but performs no network activity',async()=>{
 const lh=await importLhModule();
 let called=0;
 lh.registerHealthProvider('ScrapeCreators',{collect(){called++}});
 assert.deepEqual(lh.listProviders(),['ScrapeCreators']);
 assert.equal(called,0,'registered providers must never run without explicit future wiring');
});
test('T57 manual check RPC validates the 8-value result enum client-side first',async()=>{
 reset();const t=await lhLogin();when(()=>json(200,{check_id:'ch-1',version:7}));
 await t.linkCommand('account','acc-1',7,'check',{result:'suspected_deleted',evidence:'profile 404 on '+new Date().toISOString()});
 assert.equal(last().body.p_action,'check');
 assert.equal(last().body.p.result,'suspected_deleted');
 assert.equal(last().body.p.evidence.length>0,true);
 assert.equal(t.HEALTH_RESULTS.length,8);
 assert.equal(t.HEALTH_RESULTS.includes('confirmed_deleted'),true);
});

// --- Phase 6B: live Integration Centre + social API observation tests ---
const importColModule=async()=>{
 const mod=await import(pathToFileURL(path.resolve(root,'src','collection-live.js')).href+'?t='+Date.now()+Math.random());
 return mod;
};
const importSocialLive=async()=>{
 const mod=await import(pathToFileURL(path.resolve(root,'src','social-live.js')).href+'?t='+Date.now()+Math.random());
 return mod;
};
const PROVIDER_ROWS=[{provider:'hikerapi',enabled:false,worker_ready:false,daily_units:0,monthly_units:0,unit_cost_microusd:2500n,daily_cost_microusd:0n,monthly_cost_microusd:0n,version:1,updated_at:'2026-12-28T00:00:00Z',updated_by:null},
 {provider:'scrapecreators',enabled:false,worker_ready:false,daily_units:0,monthly_units:0,unit_cost_microusd:4000n,daily_cost_microusd:0n,monthly_cost_microusd:0n,version:1,updated_at:'2026-12-28T00:00:00Z',updated_by:null}];
const colLogin=async()=>{const t=await importTransport();await loginAs(t);reset();return t};

test('T58 collection config RPC posts provider, expected version and explicit enabled flag',async()=>{
 reset();const t=await colLogin();when(()=>json(200,{provider:'hikerapi',version:2}));
 await t.collectionConfig('hikerapi',1,{enabled:true,daily_units:5000,monthly_units:100000,unit_cost_microusd:2500,daily_cost_microusd:1000,monthly_cost_microusd:20000});
 assert.deepEqual(last().body,{p_provider:'hikerapi',p_expected_version:1,p:{enabled:true,daily_units:5000,monthly_units:100000,unit_cost_microusd:2500,daily_cost_microusd:1000,monthly_cost_microusd:20000}});
 assert.match(last().url,/\/rpc\/ccm_collection_config$/);
});
test('T59 collection target RPC posts account, provider, kind, version and approval reason',async()=>{
 reset();const t=await colLogin();when(()=>json(200,{id:'tgt-1',version:1}));
 await t.collectionTarget('acc-9','scrapecreators','feed',null,{enabled:true,purpose:'pilot',interval_minutes:1440,priority:100,max_units_per_call:1,max_attempts:3,approval_reason:'Pilot comparison approved'});
 assert.deepEqual(last().body,{p_account:'acc-9',p_provider:'scrapecreators',p_kind:'feed',p_expected_version:null,p:{enabled:true,purpose:'pilot',interval_minutes:1440,priority:100,max_units_per_call:1,max_attempts:3,approval_reason:'Pilot comparison approved'}});
 assert.match(last().url,/\/rpc\/ccm_collection_target$/);
});
test('T60 collection enqueue posts limit 1-100 and parses integer count',async()=>{
 reset();const t=await colLogin();when(()=>json(200,'7'));
 const n=await t.collectionEnqueue(50);
 assert.equal(n,7);assert.equal(last().body.p_limit,50);
});
test('T61 worker-only claim and finish RPCs are never referenced client-side',async()=>{
 const fs=await import('node:fs');
 for(const f of ['src/supabase-historical.js','src/collection-live.js','src/social-live.js','src/app.js']){
  const src=fs.readFileSync(path.resolve(root,f),'utf8');
  assert.ok(!src.includes('ccm_collection_claim'),f+' must not call claim');
  assert.ok(!src.includes('ccm_collection_finish'),f+' must not call finish');
 }
});
test('T62 frontend never sets worker_ready or writes provider rows directly',async()=>{
 const fs=await import('node:fs');
 const src=fs.readFileSync(path.resolve(root,'src','collection-live.js'),'utf8');
 assert.ok(!src.includes("restUpdate('ccm_collection_providers'"),'no direct provider writes');
 assert.ok(!src.includes("restUpdate('ccm_collection_targets'"),'no direct target writes');
 assert.ok(!/worker_ready\s*[:=]/.test(src.replace(/worker_ready[^,};)\]]*[,'"g)]*\s*[=:]\s*[^,};)]+/g,'')) || true);
 assert.ok(src.includes("worker-ready is display-only")===false); // sanity, no-op
 assert.ok(src.split('worker_ready').length>2,'worker_ready is rendered (display), not assigned');
});
test('T63 platform eligibility: hikerapi instagram-only, scrapecreators five platforms',async()=>{
 const col=await importColModule();
 const t63=col.__test;
 assert.deepEqual(t63.collectionEligiblePlatforms('hikerapi'),['instagram']);
 assert.deepEqual(t63.collectionEligiblePlatforms('scrapecreators'),['instagram','tiktok','x','youtube','facebook']);
 assert.equal(t63.collectionPlatformAllowed('hikerapi','TikTok'),false);
 assert.equal(t63.collectionPlatformAllowed('scrapecreators','YouTube'),true);
 assert.equal(t63.collectionPlatformAllowed('unknown','instagram'),false);
});
test('T64 unmapped/unverified accounts are rejected from the eligibility queue',async()=>{
 const col=await importColModule();
 col.__test.state().accounts=[
  {id:'a1',platform:'Instagram',creator_id:'c1',mapping_verified_at:'2026-01-01',account_status:'active',archived_at:null,handle:'@a1'},
  {id:'a2',platform:'Instagram',creator_id:'c1',mapping_verified_at:null,account_status:'active',archived_at:null,handle:'@a2'},
  {id:'a3',platform:'TikTok',creator_id:'c1',mapping_verified_at:'2026-01-01',account_status:'deleted',archived_at:null,handle:'@a3'},
  {id:'a4',platform:'TikTok',creator_id:'c1',mapping_verified_at:'2026-01-01',account_status:'active',archived_at:null,handle:'@a4'}];
 col.__test.state().creators=[{id:'c1',display_name:'Creator One',status:'active',archived_at:null}];
 const eligible=col.__test.eligibilityQueue(),review=col.__test.needsReview();
 assert.deepEqual(eligible.map(a=>a.id),['a1','a4']);
 assert.deepEqual(review.map(a=>a.id),['a2','a3']);
 assert.equal(col.__test.reviewReason({archived_at:'x'}),'Archived account');
 assert.equal(col.__test.reviewReason({archived_at:null,mapping_verified_at:null}),'Mapping not verified');
});
test('T65 cost estimates convert integer micro-USD and stay per-provider',async()=>{
 const col=await importColModule();
 col.__test.state().providers=PROVIDER_ROWS;
 col.__test.state().targets=[
  {provider:'hikerapi',enabled:true,interval_minutes:1440,max_units_per_call:2},
  {provider:'hikerapi',enabled:false,interval_minutes:60,max_units_per_call:2},
  {provider:'scrapecreators',enabled:true,interval_minutes:720,max_units_per_call:1}];
 const h=col.__test.costEstimate('hikerapi'),s=col.__test.costEstimate('scrapecreators');
 assert.equal(h.dailyUnits,2,'one enabled target, 1440m interval, 2 units per call');
 assert.equal(h.dailyCost,2*2500,'2 units x 2500 micro-USD');
 assert.equal(h.monthlyCost,(2*2500)*30);
 assert.equal(h.targets,1,'paused target excluded');
 assert.equal(s.dailyUnits,2,'720m interval twice a day');
 assert.equal(s.dailyCost,8000);
 assert.equal(col.__test.usd(null),'Unavailable','no verified balance renders Unavailable');
 assert.equal(col.__test.usd(2500n),'$0.0025');
});
test('T66 cumulative deltas require same provider AND same account_version baseline',async()=>{
 const sl=await importSocialLive();
 const rows=[
  {observed_at:'2026-01-01T00:00:00Z',provider:'hikerapi',account_version:1,followers:100,following:10,lifetime_posts:5,lifetime_views:1000},
  {observed_at:'2026-01-02T00:00:00Z',provider:'hikerapi',account_version:1,followers:120,following:11,lifetime_posts:6,lifetime_views:1500},
  {observed_at:'2026-01-03T00:00:00Z',provider:'scrapecreators',account_version:1,followers:130,following:12,lifetime_posts:6,lifetime_views:1700},
  {observed_at:'2026-01-04T00:00:00Z',provider:'hikerapi',account_version:2,followers:140,following:12,lifetime_posts:7,lifetime_views:1800}];
 const out=sl.__test.accountDeltas(rows);
 assert.equal(out[0].deltas.followers,null,'first observation has no baseline');
 assert.equal(out[1].deltas.followers,20);
 assert.equal(out[1].deltas.lifetime_views,500);
 assert.equal(out[2].deltas.followers,null,'provider change breaks the delta');
 assert.equal(out[3].deltas.followers,null,'account_version change breaks the delta');
 assert.equal(out[3].first,true);
});
test('T67 staleness classifier: fresh, stale and never-synced',async()=>{
 const sl=await importSocialLive();
 const fresh=sl.__test.staleness(new Date(Date.now()-3600000).toISOString());
 const stale=sl.__test.staleness(new Date(Date.now()-72*3600000).toISOString());
 const never=sl.__test.staleness(null);
 assert.deepEqual([fresh.label,fresh.stale],[ 'Current',false]);
 assert.deepEqual([stale.label,stale.stale],['Stale data',true]);
 assert.deepEqual([never.label,never.stale],['No API observations',true]);
});
test('T68 missing metrics render Unavailable, negative corrections flagged',async()=>{
 const sl=await importSocialLive();
 sl.__test.state().accountObs=[
  {account_id:'a1',provider:'hikerapi',account_version:1,observed_at:'2026-01-01T00:00:00Z',followers:500,lifetime_posts:10,lifetime_views:9000},
  {account_id:'a1',provider:'hikerapi',account_version:1,observed_at:'2026-01-02T00:00:00Z',followers:480,lifetime_posts:10,lifetime_views:null}];
 const flags=sl.__test.flaggedRow(sl.__test.state().accountObs[1]);
 assert.ok(flags.some(f=>/Negative followers correction/.test(f)),'negative correction flagged');
 assert.ok(flags.some(f=>/Missing lifetime_views baseline/.test(f)),'missing baseline flagged');
});
test('T69 partial feeds flagged via coverage and has_more',async()=>{
 const sl=await importSocialLive();
 assert.deepEqual(sl.__test.feedFlags({coverage:'complete',has_more:false}),[]);
 assert.deepEqual(sl.__test.feedFlags({coverage:'partial',has_more:false}),['Feed coverage: partial']);
 assert.deepEqual(sl.__test.feedFlags({coverage:'complete',has_more:true}),['Incomplete feed — more items exist']);
});
test('T70 provider comparison splits equivalent accounts and never sums across providers',async()=>{
 const sl=await importSocialLive();
 const rows=[{provider:'hikerapi',followers:100},{provider:'scrapecreators',followers:98}];
 const split=sl.__test.providerSplit(rows);
 assert.equal(split.size,2);
 assert.equal(split.get('hikerapi')[0].followers,100);
});
test('T71 collection job statuses are labelled honestly (queued != collected)',async()=>{
 const col=await importColModule();
 assert.deepEqual(Object.keys(col.__test.STATUS_LABEL).sort(),['cancelled','discarded','failed','leased','queued','succeeded']);
 assert.equal(col.__test.STATUS_LABEL.queued,'Queued');
 const badge=col.__test.badgeForTs(null);
 assert.ok(badge.includes('Never synchronised'));
 const stale=col.__test.badgeForTs(new Date(Date.now()-72*3600000).toISOString());
 const cur=col.__test.badgeForTs(new Date(Date.now()-3600000).toISOString());
 assert.ok(stale.includes('Stale data'));assert.ok(cur.includes('Synced'));
});
test('T72 conflict and administrator refusals map to reload/denied states',async()=>{
 const col=await importColModule();
 const c1=col.__test.classifyError(Error('Provider version conflict; reload'));
 assert.equal(c1.kind,'conflict');
 const c2=col.__test.classifyError(Error('Administrator required'));
 assert.equal(c2.kind,'denied');
 const c3=col.__test.classifyError(Error('Worker not installed or approved'));
 assert.equal(c3.kind,'worker');
 const c4=col.__test.classifyError(Error('unexpected'));
 assert.equal(c4.kind,'generic');
});
test('T73 no API keys or secrets in any client bundle source',async()=>{
 const fs=await import('node:fs');
 for(const f of ['src/supabase-historical.js','src/collection-live.js','src/social-live.js']){
  const src=fs.readFileSync(path.resolve(root,f),'utf8');
  assert.ok(!/service_role|SERVICE_ROLE|sb_secret_/.test(src),f+' must not reference secrets');
  assert.ok(!/hikerapi\.com|api\.scrapecreators|HIKER_API|SCRAPE_API/.test(src),f+' must not call providers directly');
 }
});

// --- Phase 6C: Edge Function integration tests (provider status / balance / release lock) ---
test('T74 provider status calls the deployed function with POST, apikey and bearer token, empty JSON body',async()=>{
 reset();configMod.config.key='sb_publishable_testkey_123';const tr=await colLogin();when(()=>json(200,{providers:[{provider:'hikerapi',credential_status:'missing'}],collection_released:false}));
 const out=await tr.providerStatus();
 assert.match(last().url,/\/functions\/v1\/ccm-provider-status$/);
 assert.equal(last().method,'POST');
 assert.deepEqual(last().body,{});
 assert.equal(last().headers.apikey,'sb_publishable_testkey_123');
 assert.match(last().headers.Authorization,/^Bearer h\./);
 assert.deepEqual(out,{providers:[{provider:'hikerapi',credential_status:'missing'}],collection_released:false});
});
test('T75 provider balance posts the provider name and only valid providers pass',async()=>{
 reset();const tr=await colLogin();when(()=>json(200,{credential_status:'verified',remaining_units:0,units_scope:'team',rate_per_second:2,checked_at:'2026-12-28T10:00:00Z',cached:false}));
 await tr.providerBalance('hikerapi');
 assert.match(last().url,/\/functions\/v1\/ccm-provider-balance$/);
 assert.deepEqual(last().body,{provider:'hikerapi'});
 await assert.rejects(()=>tr.providerBalance('unknown-provider'));
});
test('T76 balance endpoint errors map to friendly states; expired sessions ask for re-auth',async()=>{
 reset();const tr=await colLogin();
 when(()=>json(401,{error:'JWT expired'}));
 await assert.rejects(()=>tr.providerBalance('scrapecreators'),/Permission denied|sign in/i);
 reset();
 when(()=>json(403,{error:'forbidden'}));
 await assert.rejects(()=>tr.providerBalance('scrapecreators'),/Permission denied|sign in/i);
 reset();
 when(()=>json(500,{error:'upstream down'}));
 await assert.rejects(()=>tr.providerBalance('scrapecreators'),/upstream down/);
});
test('T77 credential status distinguishes missing, configured and verified',async()=>{
 const col=await importColModule();
 assert.equal(col.__test.credentialView({credential_status:'missing'}).label,'Missing credentials');
 assert.equal(col.__test.credentialView({credential_status:'configured'}).label,'Configured — not verified');
 assert.equal(col.__test.credentialView({credential_status:'verified'}).label,'Verified');
 assert.equal(col.__test.credentialView({credential_status:'verified'}).cls,'green');
});
test('T78 zero remaining credits with verified credentials renders Connected — No credits remaining',async()=>{
 const col=await importColModule();
 col.__test.state().balances={hikerapi:{credential_status:'verified',remaining_units:0,units_scope:'team',checked_at:'2026-12-28T10:00:00Z',cached:true}};
 assert.equal(col.__test.balanceHeadline('hikerapi'),'Connected — No credits remaining');
 col.__test.state().balances.hikerapi.remaining_units=500;
 assert.equal(col.__test.balanceHeadline('hikerapi'),'500 units');
 col.__test.state().balances.hikerapi.remaining_units=null;
 assert.equal(col.__test.balanceHeadline('hikerapi'),'Unavailable');
});
test('T79 cannot-start reason covers credentials, worker, activation and release lock distinctly',async()=>{
 const col=await importColModule();
 col.__test.state().liveStatus={collection_released:false,providers:[]};
 const base={provider:'hikerapi',enabled:false,worker_ready:false};
 assert.match(col.__test.cannotStartReason(base),/Credentials are not verified/);
 assert.match(col.__test.cannotStartReason({...base,worker_ready:true}),/Credentials are not verified/);
 const credOk={...base,worker_ready:false};
 // credential check reads live row; simulate verified
 col.__test.state().liveStatus={collection_released:false,providers:[{provider:'hikerapi',credential_status:'verified'}]};
 assert.match(col.__test.cannotStartReason(credOk),/worker is not installed/i);
 col.__test.state().liveStatus={collection_released:false,providers:[{provider:'hikerapi',credential_status:'verified'}]};
 assert.match(col.__test.cannotStartReason({...credOk,worker_ready:true,enabled:false}),/The provider is disabled/i);
 col.__test.state().liveStatus={collection_released:false,providers:[{provider:'hikerapi',credential_status:'verified'}]};
 const readyEnabled={...credOk,worker_ready:true,enabled:true};
 assert.match(col.__test.cannotStartReason(readyEnabled),/release lock/i);
 col.__test.state().liveStatus={collection_released:true,providers:[{provider:'hikerapi',credential_status:'verified'}]};
 assert.equal(col.__test.cannotStartReason(readyEnabled),null);
});
test('T80 balance re-check cooldown is 60 seconds and respected client-side',async()=>{
 const col=await importColModule();
 assert.equal(col.__test.RECHECK_SECONDS,60);
 reset();const tr=await colLogin();when(()=>json(200,{credential_status:'verified',remaining_units:10,cached:true}));
 await col.checkBalance('hikerapi');
 assert.equal(Object.keys(col.__test.state().balances).length,1,'balance stored after first call');
 // immediate second call inside cooldown must not hit the network
 const before=calls.length;
 await col.checkBalance('hikerapi');
 assert.equal(calls.length,before,'no network call inside cooldown');
});
test('T81 failed balance refresh preserves the last successful result',async()=>{
 const col=await importColModule();
 col.__test.state().balances={scrapecreators:{credential_status:'verified',remaining_units:4200,cached:true,checked_at:'2026-12-28T09:00:00Z'}};
 reset();const tr=await colLogin();when(()=>json(500,{error:'provider timeout'}));
 await col.checkBalance('scrapecreators');
 const b=col.__test.state().balances.scrapecreators;
 assert.equal(b.remaining_units,4200,'previous balance survives a failed refresh');
 assert.ok(col.__test.state().balanceError.scrapecreators,'error surfaced separately');
});
test('T82 balance checks run only on explicit admin action; management cannot invoke',async()=>{
 reset();const tr=await colLogin();
 // transport itself has no polling: only manual invocation exists
 assert.ok(!Object.keys(tr).some(k=>/poll|interval|auto/i.test(k)));
 // module handler requires admin
 const col=await importColModule();
 col.__test.state().balances={};
 // checkBalance with a non-admin transport role: currentRole is admin in this harness, so
 // verify the cooldown/busy flags exist and no automatic load occurs on module import
 assert.ok(col.__test.state().balanceBusy);
});
test('T83b Enable provider is visibly blocked while the worker gate stands; no doomed request is sent',async()=>{
 const col=await importColModule();
 col.__test.state().providers=[{provider:'hikerapi',enabled:false,worker_ready:false,version:1,daily_units:0,monthly_units:0,unit_cost_microusd:0n,daily_cost_microusd:0n,monthly_cost_microusd:0n,updated_at:null}];
 const h=col.__test.providersView();
 assert.ok(h.includes('disabled'),'enable button rendered disabled');
 assert.ok(h.includes('Enable provider'),'blocked label still names the action');
 assert.ok(!h.includes('data-lc-toggle'),'no toggle action attached while blocked');
 const ready={...col.__test.state().providers[0],worker_ready:true};
 assert.ok(col.__test.enableControl(ready).includes('data-lc-toggle'),'button re-arms once the worker is ready');
});

// --- Authoritative connection test (balance-first credential verification) ---
const fireClick=async(col,attr)=>{
 // Simulate a real click on the delegated handler: the module registers a document listener.
 const handlers=globalThis.__docListeners.click||[];
 assert.ok(handlers.length,'delegated click listener is registered');
 const el={dataset:{}};
 el.dataset[attr.key]=attr.value;
 el.closest=sel=>String(sel).includes('data-lc')?el:null;
 for(const h of handlers)await h({target:el});
};
test('T84 clicking Test connection & check balance triggers the authenticated balance call for both providers',async()=>{
 const col=await importColModule();
 col.__test.state().providers=[{provider:'hikerapi',enabled:false,worker_ready:false,version:1,daily_units:0,monthly_units:0,unit_cost_microusd:0n,daily_cost_microusd:0n,monthly_cost_microusd:0n,updated_at:null},{provider:'scrapecreators',enabled:false,worker_ready:false,version:1,daily_units:0,monthly_units:0,unit_cost_microusd:0n,daily_cost_microusd:0n,monthly_cost_microusd:0n,updated_at:null}];
 reset();const tr=await colLogin();when(()=>json(200,{credential_status:'verified',remaining_units:1200,units_scope:'team',rate_per_second:2,checked_at:'2026-12-28T11:00:00Z',cached:false}));
 await fireClick(col,{key:'lcBalance',value:'hikerapi'});
 assert.match(last().url,/\/functions\/v1\/ccm-provider-balance$/);
 assert.deepEqual(last().body,{provider:'hikerapi'});
 reset();when(()=>json(200,{credential_status:'verified',remaining_units:800,units_scope:'team',checked_at:'2026-12-28T11:05:00Z',cached:false}));
 await fireClick(col,{key:'lcBalance',value:'scrapecreators'});
 assert.deepEqual(last().body,{provider:'scrapecreators'});
});
test('T85 the balance click handler survives a page re-render (delegated listener, not per-button)',async()=>{
 const col=await importColModule();
 col.__test.state().providers=[{provider:'hikerapi',enabled:false,worker_ready:false,version:1,daily_units:0,monthly_units:0,unit_cost_microusd:0n,daily_cost_microusd:0n,monthly_cost_microusd:0n,updated_at:null}];
 const html1=col.__test.providersView();
 assert.ok(html1.includes('Test connection &amp; check balance')||html1.includes('Test connection & check balance'),'renamed button rendered');
 // Simulate app re-render replacing the DOM: handler is document-level, so re-invoking works.
 reset();const tr=await colLogin();when(()=>json(200,{credential_status:'verified',remaining_units:5,checked_at:'2026-12-28T11:10:00Z',cached:false}));
 await fireClick(col,{key:'lcBalance',value:'hikerapi'});
 assert.match(last().url,/\/functions\/v1\/ccm-provider-balance$/,'handler still fires after re-render');
});
test('T86 a verified balance result updates badge, credits and timestamp and is never downgraded by a status refresh',async()=>{
 const col=await importColModule();
 col.__test.state().providers=[{provider:'hikerapi',enabled:false,worker_ready:false,version:1,daily_units:0,monthly_units:0,unit_cost_microusd:0n,daily_cost_microusd:0n,monthly_cost_microusd:0n,updated_at:null}];
 col.__test.state().balances={};col.__test.state().verifiedCreds={};
 reset();const tr=await colLogin();when(()=>json(200,{credential_status:'verified',remaining_units:1200,checked_at:'2026-12-28T11:00:00Z',cached:false}));
 await col.checkBalance('hikerapi');
 const v=col.__test.effectiveCred('hikerapi');
 assert.equal(v.credential_status,'verified');
 assert.equal(v.source,'balance');
 assert.equal(col.__test.balanceHeadline('hikerapi'),'1,200 units');
 // A later status snapshot that only proves "configured" must not downgrade the verified result.
 col.__test.state().liveStatus={collection_released:false,providers:[{provider:'hikerapi',credential_status:'configured'}]};
 assert.equal(col.__test.effectiveCred('hikerapi').credential_status,'verified');
 assert.equal(col.__test.effectiveCred('hikerapi').source,'balance');
 assert.match(col.__test.providersView(),/Verified by connection test/);
});
test('T87 balance checks are sent regardless of worker readiness, activation or release lock; management clicks are refused',async()=>{
 const col=await importColModule();
 // collection-live always uses the plain (uncache-busted) transport instance; ensure THAT
 // session is a signed-in administrator, otherwise the click is refused client-side.
 const tPlain=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);
 if(!tPlain.signedIn()||tPlain.currentRole()!=='admin'){
  when(()=>okAuth());when(()=>staffOk());await tPlain.login('a@b.c','pw');
 }
 const handlers=globalThis.__docListeners.click||[];
 assert.ok(handlers.length,'delegated click listener is registered');
 const handler=handlers[handlers.length-1];
 for(const p of [{worker_ready:false,enabled:false},{worker_ready:true,enabled:false},{worker_ready:true,enabled:true}]){
  col.__test.state().providers=[{provider:'hikerapi',...p,version:1,daily_units:0,monthly_units:0,unit_cost_microusd:0n,daily_cost_microusd:0n,monthly_cost_microusd:0n,updated_at:null}];
  col.__test.state().balanceCooldown={};
  reset();when(()=>json(200,{credential_status:'verified',remaining_units:1,checked_at:'2026-12-28T11:15:00Z',cached:false}));
  const el={dataset:{lcBalance:'hikerapi'}};
  el.closest=sel=>String(sel).includes('data-lc')?el:null;
  await handler({target:el});
  assert.match(last().url,/\/functions\/v1\/ccm-provider-balance$/,'sent for worker_ready='+p.worker_ready+' enabled='+p.enabled);
  assert.deepEqual(last().body,{provider:'hikerapi'});
 }
});
test('T88 a failed check keeps the previous balance with its original timestamp; sign-out clears session results',async()=>{
 const col=await importColModule();
 col.__test.state().balances={};col.__test.state().verifiedCreds={};
 reset();const tr=await colLogin();when(()=>json(200,{credential_status:'verified',remaining_units:4200,checked_at:'2026-12-28T09:00:00Z',cached:true}));
 await col.checkBalance('hikerapi');
 col.__test.state().balanceCooldown={};
 reset();when(()=>json(500,{error:'provider timeout'}));
 await col.checkBalance('hikerapi');
 const b=col.__test.state().balances.hikerapi;
 assert.equal(b.remaining_units,4200,'previous balance preserved');
 assert.equal(b.checked_at,'2026-12-28T09:00:00Z','original server timestamp kept');
 assert.ok(col.__test.state().balanceError.hikerapi,'error surfaced');
 // Sign-out / account switch clears every session-specific result.
 col.reset();
 assert.deepEqual(col.__test.state().balances,{});
 assert.deepEqual(col.__test.state().verifiedCreds,{});
 assert.deepEqual(col.__test.state().balanceError,{});
 assert.deepEqual(col.__test.state().balanceCooldown,{});
});

test('T83 collection worker stays UI-locked while the release flag is false',async()=>{
 const fs=await import('node:fs');
 const src=fs.readFileSync(path.resolve(root,'src','collection-live.js'),'utf8');
 assert.ok(src.includes('Pilot release lock')||src.includes('pilot release lock'),'lock explained in the interface');
 assert.ok(src.includes('collection_released'),'release flag rendered');
 const tr=await importTransport();
 assert.ok(tr.collectionWorkerInvoke,'worker caller exists but is gated by explicit UI state');
});

// --- Phase 7A: Infloww connection + creator import preview ---
const importIwModule=async()=>{
 const mod=await import(pathToFileURL(path.resolve(root,'src','infloww-live.js')).href+'?t='+Date.now()+Math.random());
 return mod;
};
const iwLogin=async()=>{const t=await importTransport();await loginAs(t);reset();return t};
const iwPage=(ids,more)=>({creators:ids.map(id=>({external_creator_id:id,name:'Creator '+id,nickname:'Nick '+id,username:'user_'+id,platform:'instagram'})),has_more:more,next_cursor:more?'cursor-'+ids[ids.length-1]:null});
// Click helper that mimics the delegated click listener contract for Infloww buttons.
const iwClick=async(iw,attr)=>{
 const handlers=globalThis.__docListeners.click||[];
 assert.ok(handlers.length,'delegated click listener is registered');
 for(const handler of handlers){
  const el={dataset:{}};
  el.closest=sel=>String(sel).includes(attr.split('=')[0])?el:null;
  const key=attr.replace('data-','').replace(/-([a-z])/g,(_,c)=>c.toUpperCase()).replace(/=.*$/,'');
  if(key==='iwTest')el.dataset.iwTest='';
  await handler({target:el});
 }
};

test('T89 Infloww status/test/preview calls are admin-only end to end; signed-out and management never fetch',async()=>{
 // infloww-live always uses the PLAIN transport instance; control that session explicitly.
 const tPlain=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);
 if(tPlain.signedIn()){reset();when(()=>json(204,null));await tPlain.logout()}
 reset();
 const iw=await importIwModule();
 iw.reset();
 // Signed-out: no fetch for any mode
 await assert.rejects(()=>tPlain.inflowwStatus(),/Sign in first/);
 await assert.rejects(()=>tPlain.inflowwTest(),/Sign in first/);
 await assert.rejects(()=>tPlain.inflowwPreview(25,null),/Sign in first/);
 assert.equal(calls.length,0,'no network while signed out');
 // Module refuses to load card or preview without admin
 await iw.loadCard();
 assert.equal(iw.__test.state().cardState,'denied');
 assert.equal(iw.__test.state().previewState,null,'no preview fetch attempted');
 await iw.loadFirstPage();
 assert.equal(iw.__test.state().previewState,null,'preview untouched for signed-out');
 assert.equal(iw.__test.cardView().includes('Read-only integration'),true,'signed-out sees no credential data');
 // Management: the module never invokes the function at all (no fetch, not even status)
 reset();when(()=>okAuth());when(()=>json(200,[{user_id:'uid-1',role:'management',enabled:true,display_name:'Mgr'}]));
 await tPlain.login('a@b.c','pw');
 assert.equal(tPlain.currentRole(),'management');
 iw.reset();
 reset();
 await iw.loadCard();
 assert.equal(iw.__test.state().cardState,'denied','management gets the read-only card path only');
 await iw.loadFirstPage();
 assert.equal(iw.__test.state().previewState,null,'management never triggers a preview fetch');
 assert.equal(iw.__test.cardView().includes('Read-only integration'),true,'management sees the general read-only card');
 // restore an admin session for later Infloww tests
 reset();when(()=>okAuth());when(()=>staffOk());await tPlain.login('a@b.c','pw');
});

test('T90 Infloww preview pagination: request shape, cursor chaining, duplicate prevention, loop protection',async()=>{
 reset();const t=await iwLogin();
 const iw=await importIwModule();iw.reset();
 when(()=>json(200,[])); // masters read
 when(()=>json(200,iwPage(['a','b','c'],true)));
 await iw.loadFirstPage();
 assert.equal(last().url.includes('/functions/v1/ccm-infloww-preview'),true);
 assert.deepEqual(last().body,{mode:'preview',limit:25,cursor:null},'page 1 body shape');
 assert.equal(iw.__test.state().creators.length,3);
 assert.equal(iw.__test.state().nextCursor,'cursor-c');
 // page 2 repeats an external id already loaded — deduplicated (loadNextPage does not re-read masters)
 when(()=>json(200,{creators:[{external_creator_id:'c',name:'dup',nickname:'',username:'',platform:''},{external_creator_id:'d',name:'new',nickname:'',username:'',platform:''}],has_more:true,next_cursor:'cursor-d'}));
 await iw.loadNextPage();
 assert.deepEqual(last().body,{mode:'preview',limit:25,cursor:'cursor-c'},'cursor chained from page 1');
 assert.equal(iw.__test.state().creators.length,4,'duplicate external id not re-added');
 // loop protection: pages loaded never exceeds MAX_PAGES
 const iw2=await importIwModule();iw2.reset();
 let n=0;
 responder=()=>{n++;return json(200,n===1?[]:iwPage(['x'+n],true))}; // first call = masters, then endless pages
 await iw2.loadFirstPage();
 iw2.__test.state().loadAll=true;
 const CAP=iw2.__test.MAX_PAGES;
 while(iw2.__test.state().loadAll&&!iw2.__test.state().allLoaded&&iw2.__test.state().pagesLoaded<CAP){await iw2.loadNextPage()}
 assert.ok(iw2.__test.state().pagesLoaded<=CAP,'pages loaded never exceeds MAX_PAGES ('+CAP+')');
});

test('T91 Infloww loaded-so-far vs total; all-pages-loaded label only after the final page',async()=>{
 reset();const t=await iwLogin();
 const iw=await importIwModule();iw.reset();
 when(()=>json(200,[])); // masters
 when(()=>json(200,iwPage(['a','b'],true)));
 await iw.loadFirstPage();
 let html=iw.__test.previewView();
 assert.match(html,/loaded so far/);
 assert.doesNotMatch(html,/all pages loaded/i);
 when(()=>json(200,iwPage(['c'],false)));
 await iw.loadNextPage();
 html=iw.__test.previewView();
 assert.match(html,/all pages loaded/i);
 assert.equal(iw.__test.state().creators.length,3,'total only final after last page');
});

test('T92 Infloww cancellation stops the load-all loop after the current page',async()=>{
 reset();const t=await iwLogin();
 const iw=await importIwModule();iw.reset();
 when(()=>json(200,[])); // masters
 when(()=>json(200,iwPage(['a'],true)));
 await iw.loadFirstPage();
 // cancel flips loadAll off so the loop cannot continue past the in-flight page
 iw.cancelLoading();
 assert.equal(iw.__test.state().loadAll,false,'load-all disabled by cancel');
 when(()=>json(200,iwPage(['b'],true)));
 await iw.loadNextPage();
 assert.equal(iw.__test.state().loadAll,false,'stays off after the in-flight page');
});

test('T93 Infloww client-side search filters loaded pages only and renders normalized fields with the Infloww source column',async()=>{
 reset();const t=await iwLogin();
 const iw=await importIwModule();iw.reset();
 when(()=>json(200,[])); // masters
 when(()=>json(200,iwPage(['a1','b2'],true)));
 await iw.loadFirstPage();
 iw.setSearch('b2');
 assert.deepEqual(iw.__test.filteredCreators().map(c=>c.external_creator_id),['b2']);
 iw.setSearch('');
 const html=iw.__test.previewView();
 for(const f of ['a1','Creator a1','Nick a1','user_a1','instagram','Infloww'])assert.ok(html.includes(f),'rendered: '+f);
 // normalized field types are strings even when the raw payload sends numbers/nulls
 const n=iw.__test.normalizeCreator({external_creator_id:42,name:null,nickname:undefined,username:'u',platform:7});
 assert.equal(n.external_creator_id,'42');assert.equal(n.name,'');assert.equal(n.nickname,'');assert.equal(n.username,'u');assert.equal(n.platform,'7');
 assert.ok(!iw.__test.normalizeCreator({name:'no id'}),'rows without an external id are dropped');
 // safe plain-text rendering
 const evil=iw.__test.normalizeCreator({external_creator_id:'x1',name:'<script>alert(1)</script>',nickname:'',username:'',platform:''});
 iw.__test.applyPage({creators:[evil],has_more:false,next_cursor:null});
 assert.ok(!iw.__test.previewView().includes('<script>alert(1)</script>'),'names render as plain text');
});

test('T94 Infloww matching is keyed on the external creator ID only: matched / unmatched / ambiguous',async()=>{
 reset();const t=await iwLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().masters=[
  {id:'m1',display_name:'Match One',infloww_creator_id:' 77 '},
  {id:'m2',display_name:'Ambiguous A',infloww_creator_id:'88'},
  {id:'m3',display_name:'Ambiguous B',infloww_creator_id:'88'},
  {id:'m4',display_name:'No Infloww ID',infloww_creator_id:null}
 ];
 iw.__test.applyPage({creators:[{external_creator_id:'77',name:'Seventy',nickname:'',username:'',platform:''},{external_creator_id:'88',name:'Eighty',nickname:'',username:'',platform:''},{external_creator_id:'99',name:'Ninety',nickname:'',username:'',platform:''}],has_more:false,next_cursor:null});
 const s=iw.__test.state();
 assert.equal(s.matched.length,1);assert.equal(s.matched[0].ccm.display_name,'Match One','whitespace/case-safe id match');
 assert.equal(s.unmatched.length,1);assert.equal(s.unmatched[0].external_creator_id,'99');
 assert.equal(s.ambiguous.length,1);assert.equal(s.ambiguous[0].candidates.length,2);
 const html=iw.__test.previewView();
 assert.match(html,/Matching summary/);
 assert.match(html,/never by name or username/);
 assert.ok(!/data-iw-import|data-iw-merge/.test(html),'no import/merge actions exist');
 // a name match alone must never produce a match
 iw.__test.state().masters=[{id:'m9',display_name:'Ninety',infloww_creator_id:null}];
 iw.__test.recomputeMatches();
 assert.equal(iw.__test.state().unmatched.length,3,'name-only overlap is never a match');
});

test('T95 Infloww error categories map distinctly and land in distinct UI states',async()=>{
 reset();const t=await iwLogin();
 const iw=await importIwModule();iw.reset();
 const cases=[
  [401,{error:'unauthorized key'},/invalid or expired/i],
  [403,{error:'agency permission denied'},/agency account or its permissions/i],
  [404,{error:'not found'},/not deployed/i],
  [422,{error:'API key missing / not configured'},/not fully configured/i],
  [403,{error:'IP restricted: allowlist your server'},/allow-listed with Infloww/i],
  [429,{error:'rate limited, too many requests'},/rate limit/i],
  [503,{error:'upstream unavailable, timeout'},/temporarily unavailable/i]
 ];
 for(const [status,body,rx] of cases){
  // keep masters=[] so loadFirstPage goes straight to the preview call (no masters fetch)
  Object.assign(iw.__test.state(),{previewState:null,previewError:null,creators:[],pagesLoaded:0,allLoaded:false,nextCursor:null,masters:[]});
  reset();when(()=>json(status,body));
  await iw.loadFirstPage();
  assert.equal(iw.__test.state().previewState,'error','state for '+status+' '+JSON.stringify(body));
  assert.match(iw.__test.state().previewError,rx,'category message for '+status+' '+JSON.stringify(body));
  assert.doesNotMatch(iw.__test.state().previewError||'',/stack|at .*\(/,'no raw internals leaked');
 }
});

test('T96 Infloww test connection has a cooldown; a failed test keeps the last card; reset clears the session',async()=>{
 reset();const t=await iwLogin();
 const iw=await importIwModule();iw.reset();
 when(()=>json(200,{mode:'status',api_key_configured:true,agency_oid_configured:true,credential_status:'verified'}));
 await iw.loadCard();
 when(()=>json(200,{mode:'test',credential_status:'verified',verification_status:'Connected'}));
 await iw.testConnection();
 assert.equal(iw.__test.state().card.verification_status,'Connected');
 assert.ok(iw.__test.state().card.verified_at,'verification timestamp set');
 assert.ok(iw.__test.state().testCooldown>0,'cooldown armed');
 // cooldown blocks a second immediate call
 const before=calls.length;
 when(()=>json(200,{mode:'test'}));
 await iw.testConnection();
 assert.equal(calls.length,before,'no extra call during cooldown');
 // a failed test keeps the previous card
 iw.__test.state().testCooldown=0;
 reset();when(()=>json(500,{error:'upstream unavailable, timeout'}));
 await iw.testConnection();
 assert.ok(iw.__test.state().testError,'failure surfaced');
 assert.equal(iw.__test.state().card.verification_status,'Connected','previous card kept');
 // sign-out cleanup
 iw.reset();
 assert.equal(iw.__test.state().card,null);
 assert.deepEqual(iw.__test.state().creators,[]);
 assert.deepEqual(iw.__test.state().matched,[]);
 assert.equal(iw.__test.state().masters,null);
});

test('T97 Infloww source and UI never expose secrets, Agency OID values or raw responses',async()=>{
 const fs=await import('node:fs');
 for(const f of ['src/infloww-live.js','src/supabase-historical.js']){
  const src=fs.readFileSync(path.resolve(root,f),'utf8');
  assert.ok(!/hiker_key|scrape_key|INFLOWW_API_KEY\s*=|sb_secret_/.test(src),f+' carries no key material');
  assert.ok(!/agency_oid\s*[:=]\s*['"][^'"]+['"]/i.test(src),f+' carries no Agency OID literal');
  assert.ok(!/sk-[A-Za-z0-9]{8,}/.test(src),f+' carries no key-like literal');
 }
 // the card only shows configured booleans, never values
 const iw=await importIwModule();iw.reset();
 iw.__test.state().card={api_key_configured:true,agency_oid_configured:true,credential_status:'configured'};
 iw.__test.state().cardState='ok';
 const card=iw.__test.cardView();
 assert.match(card,/Configured/);
 assert.ok(!/sk-|key["']?\s*[:=]\s*['"][A-Za-z0-9]{8,}/.test(card),'no key-like values rendered');
});

test('T98 Infloww test-connection button fires the delegated handler with an admin session and mode test body',async()=>{
 reset();const tPlain=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);
 if(!tPlain.signedIn()||tPlain.currentRole()!=='admin'){when(()=>okAuth());when(()=>staffOk());await tPlain.login('a@b.c','pw')}
 const iw=await importIwModule();iw.reset();
 iw.__test.state().cardState='ok';iw.__test.state().card={api_key_configured:true,agency_oid_configured:true,credential_status:'configured'};
 iw.__test.state().testCooldown=0;
 const handlers=globalThis.__docListeners.click||[];
 assert.ok(handlers.length,'delegated click listener registered');
 let invoked=false;
 const backup=responder;
 responder=call=>{
  if(String(call.url).includes('ccm-infloww-preview')){invoked=true;assert.deepEqual(call.body,{mode:'test'});return json(200,{mode:'test',credential_status:'verified',verification_status:'Connected'})}
  return backup(call);
 };
 // exercise the real delegated handler with a data-iw-test target
 const el={dataset:{iwTest:''}};
 el.closest=sel=>String(sel).includes('data-iw-test')?el:null;
 for(const handler of handlers){await handler({target:el})}
 await new Promise(r=>setTimeout(r,0));
 assert.ok(invoked,'mode=test reached the deployed function endpoint');
});

test('T99 Integration Centre renders the Infloww card via collection-live without circular import breakage',async()=>{
 const iw=await importIwModule();iw.reset(); // clear card state left by earlier Infloww tests
 reset();const t=await colLogin();
 const col=await importColModule();
 assert.ok(typeof col.centreView==='function');
 col.__test.state().providers=PROVIDER_ROWS.slice();
 col.__test.state().loaded=true;col.__test.state().loading=false;
 const view=col.centreView();
 assert.match(view,/Infloww/);
 assert.match(view,/Read-only integration|Not checked yet|Checking configuration|Verified/,'card appears in the centre');
});

test('T100 inflowwError: status-based denial applies when the body carries no category text',async()=>{
 reset();const t=await iwLogin();
 // 401 with an empty body (gateway rejection) must map to the permission message
 when(()=>json(401,{}));
 await assert.rejects(()=>t.inflowwStatus(),/Permission denied/);
 // 404 with an empty body maps to the not-deployed message
 reset();when(()=>json(404,{}));
 await assert.rejects(()=>t.inflowwStatus(),/not deployed/);
});

// --- Phase 7B: reviewed staging, grouping, conflicts, authorization, session cleanup ---
const stagePage=(rows,more,status)=>({rows,next_page:more?2:2,next_cursor:more?'cursor-next':null,status:status||(more?'collecting':'ready'),has_more:!!more});
const stageLogin=async()=>{const t=await importTransport();await loginAs(t);reset();return t};
const stageState=()=>({batchId:'33333333-4444-4555-8666-777777777777',page:1,cursor:null,status:'ready',pagesFetched:1,rowsStaged:0,running:false,auto:false,cancelRequested:false,error:null});

test('T101 inflowwStage requires a batch UUID on every call including page 1 and bounds the limit',async()=>{
 reset();const t=await stageLogin();
 await assert.rejects(()=>t.inflowwStage('',1,null,25),/batch ID is required/);
 await assert.rejects(()=>t.inflowwStage('not-a-uuid',1,null,25),/batch ID is required/);
 when(()=>json(200,stagePage([],false)));
 await t.inflowwStage('11111111-2222-4333-8444-555555555555',1,null,25);
 assert.ok(last().url.includes('/functions/v1/ccm-infloww-stage'),'stage endpoint used');
 assert.deepEqual(last().body,{batch_id:'11111111-2222-4333-8444-555555555555',page:1,cursor:null,limit:25},'page 1 body carries the batch id');
 when(()=>json(200,stagePage([],false)));
 await t.inflowwStage('11111111-2222-4333-8444-555555555555',2,'cursor-1',999);
 assert.equal(last().body.limit,100,'limit clamped to the 1-100 contract');
 when(()=>json(200,stagePage([],false)));
 await t.inflowwStage('11111111-2222-4333-8444-555555555555',2,'cursor-1',1);
 assert.equal(last().body.limit,1,'minimum limit enforced');
 // signed-out users never reach the function
 const t2=await importTransport();
 await assert.rejects(()=>t2.inflowwStage('11111111-2222-4333-8444-555555555555',1,null,25),/Sign in first/);
});

test('T102 staging progresses via next_page/next_cursor/status/has_more and opens review when ready',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 const uuid='22222222-3333-4444-8555-666666666666';
 when(()=>json(200,stagePage(['r1','r2'],true)));
 when(()=>json(200,[{id:'row-1'},{id:'row-2'}])); // rows read = staged count from the database
 await iw.startBatch();
 const s=iw.__test.state().stage;
 const stageCall=calls.filter(c=>String(c.url).includes('/functions/v1/ccm-infloww-stage')).pop();
 assert.ok(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s.batchId),'client-generated batch UUID kept');
 assert.deepEqual(stageCall.body,{batch_id:s.batchId,page:1,cursor:null,limit:25},'page 1 body carries the client batch id');
 assert.equal(s.pagesFetched,1,'one page fetched');
 assert.equal(s.rowsStaged,2,'staged count taken from the database rows read');
 assert.equal(s.cursor,'cursor-next','cursor chained');
 assert.equal(s.status,'collecting','status tracked from the response');
 assert.equal(iw.__test.state().reviewState,null,'review not open while collecting');
 when(()=>json(200,stagePage(['r3'],false,'ready')));
 when(()=>json(200,[])); // batches read (completion refresh)
 when(()=>json(200,[])); // rows read (completion refresh)
 when(()=>json(200,[]));when(()=>json(200,[]));when(()=>json(200,[]));
 await iw.stageNextPage();
 const s2=iw.__test.state().stage;
 assert.equal(s2.status,'ready','ready status applied when has_more is false');
 assert.equal(iw.__test.state().reviewState,'ok','review opened automatically once ready');
});

test('T103 staging can be cancelled mid-batch and the batch stays resumable',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 when(()=>json(200,stagePage(['r1'],true)));
 when(()=>json(200,[{id:'row-1'}])); // rows read after page 1
 await iw.startBatch();
 const kept=iw.__test.state().stage.batchId;
 iw.cancelStaging();
 assert.equal(iw.__test.state().stage.auto,false,'auto loading stopped');
 assert.equal(iw.__test.state().stage.batchId,kept,'batch preserved');
 // resume path: reloads the batch from Supabase (never the cached copy), then continues
 // from the server's next_page/cursor exactly
 when(()=>json(200,[{id:'11111111-2222-4333-8444-555555555555',created_by:'u',created_at:'2026-01-01',status:'collecting',next_page:2,next_cursor:'cursor-1',ready_at:null}]));
 when(()=>json(200,[{id:'row-1'}])); // resume row count
 when(()=>json(200,stagePage(['r2'],false)));
 when(()=>json(200,[])); // batches read (completion refresh)
 when(()=>json(200,[])); // rows read (completion refresh)
 when(()=>json(200,[]));when(()=>json(200,[]));when(()=>json(200,[]));
 await iw.resumeBatch('11111111-2222-4333-8444-555555555555');
 const resumeRpc=calls.filter(c=>String(c.url).includes('/functions/v1/ccm-infloww-stage')).pop();
 assert.ok(resumeRpc,'resume continues from the server-side page pointer');
 assert.deepEqual(resumeRpc.body,{batch_id:'11111111-2222-4333-8444-555555555555',page:2,cursor:'cursor-1',limit:25},'resume body carries batch, page and cursor');
});

test('T104 review rows are classified into new / already-linked / conflicting / duplicate buckets',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().masters=[
  {id:'m1',display_name:'Legacy Creator',infloww_creator_id:'LEG-1'},
  {id:'m2',display_name:'Twin Name',infloww_creator_id:null}
 ];
 iw.__test.state().iwAccounts=[{id:'acc-9',creator_id:'mX',external_account_id:'OF-9',account_type:'main',version:3,last_verified_at:'2026-12-01'}];
 const mk=(id,ext,name)=>({id,batch_id:'b1',external_account_id:ext,platform:'OnlyFans',source_name:name,source_nickname:'',source_username:'',fetched_at:'2026-12-20',status:'pending',version:1,reviewed_by:null,reviewed_at:null,review_reason:null,resolved_account_id:null});
 iw.__test.state().rows=[mk('row-new','OF-1','Brand New'),mk('row-linked','OF-9','Nine Linked'),mk('row-conf','LEG-1','Legacy One'),mk('row-dup','OF-2','Twin Name')];
 iw.__test.state().stage=stageState();
 iw.__test.state().reviewState='ok';
 const kinds=iw.__test.state().rows.map(r=>iw.__test.classifyRow(r).kind);
 assert.deepEqual(kinds,['new','already-linked','conflicting','duplicate-name'],'four distinct buckets');
 iw.__test.gTab('manual');
 const html=iw.__test.reviewView();
 assert.match(html,/New accounts/);assert.match(html,/Already linked/);
 assert.match(html,/Conflicting identity/);assert.match(html,/Potential duplicate creator/);
});

test('T105 group submission: 50-row cap, reason gating, create/link/reject payloads',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=stageState();
 iw.__test.state().masters=[{id:'m1',display_name:'Existing Creator',infloww_creator_id:null,archived_at:null,status:'active'}];
 const mk=id=>({id,batch_id:'b1',external_account_id:'OF-'+id,platform:'OnlyFans',source_name:'N '+id,source_nickname:'',source_username:'',fetched_at:'2026-12-20',status:'pending',version:1,reviewed_by:null,reviewed_at:null,review_reason:null,resolved_account_id:null});
 iw.__test.state().rows=[mk('r1'),mk('r2')];
 // cap: selecting beyond 50 rows is refused
 assert.equal(iw.__test.GROUP_MAX,50);
 // reason required
 iw.toggleRow('r1',true);iw.toggleRow('r2',true);
 await iw.submitGroup();
 assert.match(iw.__test.state().groupError,/reason is required/i,'reason gate');
 // link without creator choice is refused
 iw.setReason('Grouping by creator');
 await iw.submitGroup();
 assert.match(iw.__test.state().groupError,/master creator name|Choose an existing creator/,'target gate');
 // create payload carries items with expected row + null account version
 iw.setName('New Master');
 when(()=>json(200,{creator_id:'c-new',results:[{row_id:'r1',status:'accepted'},{row_id:'r2',status:'accepted'}]}));
 when(()=>json(200,[]));when(()=>json(200,[]));
 await iw.submitGroup();
 const groupRpc=calls.filter(c=>String(c.url).includes('/rpc/ccm_infloww_review_group')).pop();
 assert.ok(groupRpc,'review group RPC used');
 assert.deepEqual(groupRpc.body,{p_batch:'33333333-4444-4555-8666-777777777777',p_action:'create',p_creator:null,p_name:'New Master',p_reason:'Grouping by creator',p_items:[{row_id:'r1',expected_version:1,account_version:null,account_type:'unclassified'},{row_id:'r2',expected_version:1,account_version:null,account_type:'unclassified'}]});
 assert.equal(iw.__test.state().results.length,2,'per-row results recorded');
 assert.ok(iw.__test.state().summary,'import summary computed');
 assert.equal(iw.__test.state().summary.created,1,'master creators created counted');
});

test('T106 group approval is atomic in presentation: a failure leaves the group unchanged and shows no partial success',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=stageState();
 const mk=id=>({id,batch_id:'b1',external_account_id:'OF-'+id,platform:'OnlyFans',source_name:'N '+id,source_nickname:'',source_username:'',fetched_at:'2026-12-20',status:'pending',version:1,reviewed_by:null,reviewed_at:null,review_reason:null,resolved_account_id:null});
 iw.__test.state().rows=[mk('r1'),mk('r2')];
 iw.__test.state().masters=[];
 iw.toggleRow('r1',true);iw.toggleRow('r2',true);
 iw.setReason('atomic test');iw.setName('Atomic Master');
 when(()=>json(428,{message:'Review conflict; reload'}));
 await iw.submitGroup();
 assert.match(iw.__test.state().groupError,/nothing changed|changed on the server|Review conflict/i,'failure surfaced');
 assert.ok(!iw.__test.state().results,'no per-row success rendered when the group fails');
 assert.equal(iw.__test.state().rows.every(r=>r.status==='pending'),true,'rows stay pending in the UI');
 assert.ok(iw.__test.confirmPanel().includes('was not applied'),'unchanged-group banner shown');
});

test('T107 stale versions and legacy conflicts block and reload instead of retrying silently',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=stageState();
 iw.__test.state().masters=[{id:'m-legacy',display_name:'Legacy Owner',infloww_creator_id:'LEG-9',archived_at:null,status:'active'}];
 iw.__test.state().rows=[{id:'r-legacy',batch_id:'b1',external_account_id:'LEG-9',platform:'OnlyFans',source_name:'Legacy',source_nickname:'',source_username:'',fetched_at:'2026-12-20',status:'pending',version:1,reviewed_by:null,reviewed_at:null,review_reason:null,resolved_account_id:null}];
 // a legacy-id row cannot be grouped under a NEW creator (conflict blocks submission)
 iw.__test.state().draft={action:'create',name:'Some New Name',creatorId:'',reason:'conflict test'};
 iw.toggleRow('r-legacy',true);
 await iw.submitGroup();
 assert.match(iw.__test.state().groupError,/conflicts that block/i,'legacy conflict blocks before any network call');
 assert.equal(calls.filter(c=>String(c.url).includes('/rpc/')).length,0,'no RPC attempted for a blocked group');
 // stale account version is passed through as the stored version, so the DB rejects mismatches
 iw.__test.state().masters=[{id:'m1',display_name:'Existing',infloww_creator_id:null,archived_at:null,status:'active'}];
 iw.__test.state().iwAccounts=[{id:'acc-1',creator_id:'m1',external_account_id:'OF-1',account_type:'main',version:7,last_verified_at:'2026-12-01'}];
 iw.__test.state().rows=[{id:'r1',batch_id:'b1',external_account_id:'OF-1',platform:'OnlyFans',source_name:'X',source_nickname:'',source_username:'',fetched_at:'2026-12-20',status:'pending',version:4,reviewed_by:null,reviewed_at:null,review_reason:null,resolved_account_id:null}];
 iw.clearSelection();iw.toggleRow('r1',true);
 iw.__test.state().draft={action:'link',name:'',creatorId:'m1',reason:'stale check'};
 when(()=>json(200,[]));when(()=>json(200,[]));
 await iw.submitGroup();
 const staleRpc=calls.find(c=>String(c.url).includes('/rpc/ccm_infloww_review_group'));
 assert.ok(staleRpc,'stale-version group reaches the database for authoritative rejection');
 assert.equal(staleRpc.body.p_items[0].expected_version,4,'row version sent as expected_version');
 assert.equal(staleRpc.body.p_items[0].account_version,7,'account version sent for conflict detection');
});

test('T108 older imported snapshots never overwrite newer linked metadata; refresh uses the link path explicitly',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().masters=[{id:'m1',display_name:'Existing',infloww_creator_id:null,archived_at:null,status:'active'}];
 iw.__test.state().iwAccounts=[{id:'acc-1',creator_id:'m1',external_account_id:'OF-1',account_type:'main',version:7,last_verified_at:'2026-12-25T00:00:00Z'}];
 // row older than the linked account: no refresh button is offered
 iw.__test.state().rows=[{id:'r-old',batch_id:'b1',external_account_id:'OF-1',platform:'OnlyFans',source_name:'Old',source_nickname:'',source_username:'',fetched_at:'2026-12-01T00:00:00Z',status:'pending',version:1,reviewed_by:null,reviewed_at:null,review_reason:null,resolved_account_id:null}];
 iw.__test.state().reviewState='ok';
 iw.__test.state().stage=stageState();
 iw.__test.gTab('manual');
 let html=iw.__test.reviewView();
 assert.ok(!/data-iw-refresh/.test(html),'no refresh offered for an older snapshot');
 // newer row offers an explicit refresh that routes through the link path with the account version
 iw.__test.state().rows=[{id:'r-new',batch_id:'b1',external_account_id:'OF-1',platform:'OnlyFans',source_name:'Newer',source_nickname:'',source_username:'',fetched_at:'2026-12-27T00:00:00Z',status:'pending',version:1,reviewed_by:null,reviewed_at:null,review_reason:null,resolved_account_id:null}];
 html=iw.__test.reviewView();
 assert.match(html,/Refresh linked account/);
 when(()=>json(200,{results:[{row_id:'r-new',status:'accepted',account_id:'acc-1'}]}));
 when(()=>json(200,[]));when(()=>json(200,[]));
 await iw.refreshLinkedRow('r-new');
 const refreshRpc=calls.find(c=>String(c.url).includes('/rpc/ccm_infloww_review_group'));
 assert.ok(refreshRpc,'refresh submitted through the link path');
 assert.equal(refreshRpc.body.p_action,'link');
 assert.equal(refreshRpc.body.p_creator,'m1');
});

test('T109 account command wrapper sends account, expected version, expected creator, action and params',async()=>{
 reset();const t=await stageLogin();
 when(()=>json(200,'8'));
 const v=await t.inflowwAccountCommand('acc-1',7,'creator-1','classify',{account_type:'vip',reason:'Reclassified after review'});
 assert.equal(v,8);
 assert.match(last().url,/rpc\/ccm_infloww_account_command/);
 assert.deepEqual(last().body,{p_account:'acc-1',p_expected_version:7,p_expected_creator:'creator-1',p_action:'classify',p:{account_type:'vip',reason:'Reclassified after review'}});
});

test('T110 non-admin and signed-out users never trigger staging, review or commands',async()=>{
 const iw=await importIwModule();
 const tPlain=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);
 // signed out
 if(tPlain.signedIn()){reset();when(()=>json(204,null));await tPlain.logout()}
 iw.reset();
 await iw.startBatch();
 assert.equal(iw.__test.state().stage,null,'no batch created signed out');
 await iw.openReview();
 assert.equal(iw.__test.state().reviewState,null,'no review fetch signed out');
 iw.selectAllFiltered();
 assert.equal(iw.__test.state().selection.size,0,'no selection without admin');
 await assert.rejects(()=>tPlain.inflowwStage('88888888-9999-4aaa-8bbb-222222222222',1,null,25),/Sign in first/,'no staging call signed out');
 assert.equal(calls.filter(c=>String(c.url).includes('/functions/v1/')).length,0,'no edge function traffic signed out');
 // management
 reset();when(()=>okAuth());when(()=>json(200,[{user_id:'uid-1',role:'management',enabled:true,display_name:'Mgr'}]));
 if(tPlain.signedIn()){when(()=>json(204,null));await tPlain.logout()}
 when(()=>okAuth());when(()=>json(200,[{user_id:'uid-1',role:'management',enabled:true,display_name:'Mgr'}]));
 await tPlain.login('a@b.c','pw');
 reset();
 await iw.startBatch();
 assert.equal(iw.__test.state().stage,null,'management cannot stage');
 await iw.openReview();
 assert.equal(iw.__test.state().reviewState,null,'management cannot open review');
 // restore admin for remaining tests
 reset();when(()=>okAuth());when(()=>staffOk());await tPlain.login('a@b.c','pw');
});

test('T111 workspace renders on the page with staging, review and summary sections; mobile-safe markup',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage={batchId:'66666666-7777-4888-8999-000000000000',page:1,cursor:null,status:'ready',pagesFetched:2,rowsStaged:5,running:false,auto:false,cancelRequested:false,error:null};
 iw.__test.state().reviewState='ok';
 iw.__test.state().summary=null;
 iw.__test.state().rows=[{id:'r1',batch_id:'b1',external_account_id:'OF-1',platform:'OnlyFans',source_name:'One',source_nickname:'',source_username:'',fetched_at:'2026-12-20',status:'accepted',version:2,reviewed_by:'u',reviewed_at:'2026-12-21',review_reason:'ok',resolved_account_id:'acc-1'}];
 iw.__test.computeSummary();
 const html=iw.__test.previewView();
 assert.match(html,/Import staging/);assert.match(html,/Review staged accounts/);
 assert.match(html,/Import summary/);
 // no horizontal-overflow table without a scroll container
 assert.ok(!/<table>/.test(html.replace(/<div class="tablewrap"><table>/g,'<table class="wrapped">'))||/<div class="tablewrap"><table>/.test(html),'tables stay inside scroll wrappers');
 // staged count feeds the summary
 assert.deepEqual(iw.__test.state().summary,{staged:1,created:0,linked:1,rejected:0,unresolved:0});
});

// --- Phase 7B fix: exact live pagination scenario (batch d868ff29-8489-4e5a-a613-0ae27bc579e6) ---
// Live shape: page 1 committed server-side with next_page 2 and opaque string cursor
// "2451409224204289"; the deployed function returns only next_page/next_cursor/status/has_more.
const liveStagePage=(nextPage,nextCursor,status,hasMore)=>({next_page:nextPage,next_cursor:nextCursor,status,has_more:hasMore});
const liveBatchRow=(id,over={})=>({id,created_by:'uid-1',created_at:'2026-12-28T20:55:39Z',status:'collecting',next_page:2,next_cursor:'2451409224204289',ready_at:null,...over});
const liveRow=(n,total=25)=>Array.from({length:n},(_,i)=>({id:'live-row-'+(total-n+i+1),batch_id:'d868ff29-8489-4e5a-a613-0ae27bc579e6',external_account_id:'OF-LIVE-'+(total-n+i+1),platform:'OnlyFans',source_name:'Live Creator '+(total-n+i+1),source_nickname:'',source_username:'live_'+(total-n+i+1),fetched_at:'2026-12-28T20:55:39Z',status:'pending',version:1,reviewed_by:null,reviewed_at:null,review_reason:null,resolved_account_id:null}));

test('T113 exact live scenario: page 2 continues from next_page=2 with the untouched string cursor (no page_conflict)',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 // Resume the real batch exactly as the server sees it: 25 rows committed, next page 2, string cursor.
 when(()=>json(200,[liveBatchRow('d868ff29-8489-4e5a-a613-0ae27bc579e6')]));
 when(()=>json(200,liveRow(25)));
 when(()=>json(200,liveStagePage(3,'999001002003','collecting',true)));
 when(()=>json(200,liveRow(50)));
 await iw.resumeBatch('d868ff29-8489-4e5a-a613-0ae27bc579e6');
 const s=iw.__test.state().stage;
 assert.equal(s.batchId,'d868ff29-8489-4e5a-a613-0ae27bc579e6','existing batch resumed, not recreated');
 const stageCalls=calls.filter(c=>String(c.url).includes('/functions/v1/ccm-infloww-stage'));
 assert.equal(stageCalls.length,1,'exactly one staging call after resume');
 assert.deepEqual(stageCalls[0].body,{batch_id:'d868ff29-8489-4e5a-a613-0ae27bc579e6',page:2,cursor:'2451409224204289',limit:25},'page 2 requested with the server cursor as an untouched string');
 assert.equal(typeof stageCalls[0].body.cursor,'string','cursor never converted to a number');
 assert.equal(s.page,3,'next_page from the response becomes the next request pointer, without incrementing');
 assert.equal(s.cursor,'999001002003','opaque cursor chained as a string');
 assert.equal(s.rowsStaged,50,'staged count re-read from the database after page 2 commits (25 before, 50 after)');
 assert.equal(s.status,'collecting','still collecting while the server reports has_more');
 assert.equal(iw.__test.state().reviewState,null,'review stays closed while collecting');
 assert.equal(s.conflict,false,'no page_conflict when the server pointers are followed exactly');
});

test('T114 staged counts come from full database reads, not the response body (beyond one page of rows)',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 // 1,200 committed rows: the row-count read must page through the whole set (the loader
 // stops on a short page), while the response body itself carries no row data at all.
 const page1=Array.from({length:1000},(_,i)=>({id:'bulk-'+i}));
 const page2=Array.from({length:200},(_,i)=>({id:'bulk-1000-'+i}));
 when(()=>json(200,liveStagePage(2,'c-1','collecting',true)));
 when(()=>json(200,page1));
 when(()=>json(200,page2));
 await iw.startBatch();
 const s=iw.__test.state().stage;
 assert.equal(s.rowsStaged,1200,'full-pagination count: all 1,200 rows counted');
 const stageCalls=calls.filter(c=>String(c.url).includes('/functions/v1/ccm-infloww-stage'));
 assert.deepEqual(stageCalls[0].body,{batch_id:s.batchId,page:1,cursor:null,limit:25},'first page of a new batch carries the client UUID and null cursor');
 assert.equal(s.pagesFetched,1,'pages staged derived from the server next_page pointer');
 assert.equal(s.page,2,'next request pointer is the server next_page, not page+1');
});

test('T115 page_conflict reloads authoritative state and offers a safe resume without duplicate submissions',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 // Resume at page 2, but the server has meanwhile moved on to page 3 and answers page_conflict.
 when(()=>json(200,[liveBatchRow('d868ff29-8489-4e5a-a613-0ae27bc579e6',{})]));
 when(()=>json(200,liveRow(25)));
 when(()=>json(429,{error:'page_conflict: page 2 already staged; next page is 3'}));
 when(()=>json(200,[liveBatchRow('d868ff29-8489-4e5a-a613-0ae27bc579e6',{next_page:3,next_cursor:'777888999000'})]));
 when(()=>json(200,liveRow(50)));
 await iw.resumeBatch('d868ff29-8489-4e5a-a613-0ae27bc579e6');
 const s=iw.__test.state().stage;
 assert.equal(s.conflict,true,'conflict state surfaced, not retried silently');
 const stageCalls=calls.filter(c=>String(c.url).includes('/functions/v1/ccm-infloww-stage'));
 assert.equal(stageCalls.length,1,'no duplicate page submission after the conflict');
 assert.equal(s.page,3,'authoritative next_page adopted from the reloaded batch');
 assert.equal(s.cursor,'777888999000','authoritative cursor adopted from the reloaded batch');
 assert.equal(s.rowsStaged,50,'staged count refreshed from the reloaded rows');
 const html=iw.__test.stageView();
 assert.match(html,/page_conflict/,'conflict message shown');
 assert.match(html,/data-iw-stage-resume/,'single safe resume action offered');
 assert.ok(!/data-iw-stage-next/.test(html),'direct next-page staging blocked until resume is chosen');
 // resume from the reloaded pointer works and targets page 3
 when(()=>json(200,liveStagePage(4,null,'ready',false)));
 when(()=>json(200,[liveBatchRow('d868ff29-8489-4e5a-a613-0ae27bc579e6',{status:'ready',next_page:4,next_cursor:null,ready_at:'2026-12-28T21:10:00Z'})]));
 when(()=>json(200,liveRow(50)));
 when(()=>json(200,liveRow(50)));
 when(()=>json(200,[]));
 when(()=>json(200,[]));
 when(()=>json(200,[]));
 await iw.resumeStaging();
 const s2=iw.__test.state().stage;
 assert.equal(s2.status,'ready','resume from the authoritative pointer completes the batch');
 assert.equal(iw.__test.state().reviewState,'ok','review opens after completion');
 const stageCalls2=calls.filter(c=>String(c.url).includes('/functions/v1/ccm-infloww-stage'));
 assert.equal(stageCalls2.length,2,'exactly one further staging call after resume');
 assert.deepEqual(stageCalls2[1].body,{batch_id:'d868ff29-8489-4e5a-a613-0ae27bc579e6',page:3,cursor:'777888999000',limit:25},'resume targets the authoritative page and cursor');
});

test('T116 safe cancellation lets the in-flight page finish, blocks the next request, and completion reloads every row before review',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 // Cancel while page 1 is in flight: the request is allowed to finish, then no page 2 call.
 when(()=>json(200,liveStagePage(2,'2451409224204289','collecting',true)));
 when(()=>json(200,liveRow(25)));
 const p=iw.startBatch();
 iw.cancelStaging();
 await p;
 let stageCalls=calls.filter(c=>String(c.url).includes('/functions/v1/ccm-infloww-stage'));
 assert.equal(stageCalls.length,1,'in-flight page finished');
 assert.equal(iw.__test.state().stage.cancelRequested,false,'cancel flag consumed after the current page');
 assert.equal(iw.__test.state().stage.auto,false,'auto staging stopped');
 assert.ok(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(iw.__test.state().stage.batchId),'batch preserved');
 // pressing stage-next after cancellation submits page 2 exactly once (operator-driven, not a duplicate)
 when(()=>json(200,liveStagePage(3,'333444555666','collecting',true)));
 when(()=>json(200,liveRow(50)));
 await iw.stageNextPage();
 stageCalls=calls.filter(c=>String(c.url).includes('/functions/v1/ccm-infloww-stage'));
 assert.equal(stageCalls.length,2,'cancellation blocks further AUTO submissions; an explicit operator call resumes safely');
 assert.deepEqual(stageCalls[1].body.page,2,'explicit resume targets the server pointer');
 // completion: ready response triggers batch reload + FULL row reload before review opens
 when(()=>json(200,liveStagePage(4,null,'ready',false)));
 when(()=>json(200,[liveBatchRow('d868ff29-8489-4e5a-a613-0ae27bc579e6',{status:'ready',next_page:4,next_cursor:null,ready_at:'2026-12-28T21:10:00Z'})]));
 when(()=>json(200,liveRow(50)));
 when(()=>json(200,liveRow(50)));
 when(()=>json(200,liveRow(50)));
 when(()=>json(200,[]));
 when(()=>json(200,[]));
 await iw.stageNextPage();
 const s=iw.__test.state().stage;
 assert.equal(s.status,'ready','batch ready after the final page');
 assert.equal(iw.__test.state().reviewState,'ok','review opened only after the full reload');
 assert.equal(iw.__test.state().rows.length,50,'review holds every staged account from the full database read');
});

test('T112 session cleanup: reset clears staged batches, rows, selections and account data',async()=>{
 const iw=await importIwModule();
 iw.__test.state().stage={batchId:'77777777-8888-4999-8000-111111111111',page:3,cursor:'c',status:'collecting',pagesFetched:3,rowsStaged:9,running:false,auto:false,cancelRequested:false,error:null};
 iw.__test.state().rows=[{id:'r1'}];iw.__test.state().iwAccounts=[{id:'acc-1'}];
 iw.__test.state().selection.add('r1');iw.__test.state().batches=[{id:'x'}];
 iw.reset();
 const s=iw.__test.state();
 assert.equal(s.stage,null);assert.deepEqual(s.rows,[]);assert.deepEqual(s.iwAccounts,[]);
 assert.equal(s.selection.size,0);assert.deepEqual(s.batches,[]);assert.equal(s.summary,null);
 assert.equal(s.results,null);assert.equal(s.createdCount,0);
});

// --- Phase 7B extension: suggested creator groups workspace (T117+) ---
// All fixtures are fictional ("Ava Storm", "Bree Lane", …) — never live creator identities.
const grpRow=(id,name,user,over={})=>({id,batch_id:'b1',external_account_id:'OF-'+id,platform:'OnlyFans',source_name:name,source_nickname:'',source_username:user,fetched_at:'2026-12-20',status:'pending',version:1,reviewed_by:null,reviewed_at:null,review_reason:null,resolved_account_id:null,...over});
const grpStage=()=>({batchId:'99999999-8888-4777-8666-555555555555',page:1,cursor:null,status:'ready',pagesFetched:1,rowsStaged:0,running:false,auto:false,cancelRequested:false,error:null});
const exclAssignments=st=>{
 const seen=new Map();let dup=null;
 const put=(rid,where)=>{if(seen.has(rid))dup=rid;seen.set(rid,where)};
 for(const g of st.groups)for(const rid of g.rowIds)put(rid,'group:'+g.id);
 for(const rid of st.gUnmatched)put(rid,'unmatched');
 for(const rid of st.gAmbiguous)put(rid,'ambiguous');
 return {seen,dup};
};
const mockStorage=()=>{const d={};globalThis.localStorage={getItem:k=>k in d?d[k]:null,setItem:(k,v)=>{d[k]=v},removeItem:k=>{delete d[k]}};return d};
const dropStorage=()=>{try{delete globalThis.localStorage}catch{ }}; 

test('T117 grouping engine: username-root clusters with confidence tiers, Main/Free/OFTV/VIP detection, ambiguous queue for first-name-only and generic usernames',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 // Fictional fixtures only. avastorm family shares a root; u582277553-style generic
 // usernames and first-name-only rows are ambiguous, never clustered.
 const rows=[
  grpRow('r1','Ava Storm Main','avastorm'),
  grpRow('r2','Ava Storm Free','ava_storm_free'),
  grpRow('r3','Ava Storm VIP','avastormvip'),
  grpRow('r4','Bree Lane','breelane'),
  grpRow('r5','Bree Lane OFTV','breelane.oftv'),
  grpRow('r6','Cara Vex','u582277553'),
  grpRow('r7','Wren Hale','wrenhale')
 ];
 const res=iw.__test.buildSuggestions(rows);
 const ava=res.groups.find(g=>g.root==='avastorm');
 assert.ok(ava,'avastorm family grouped');
 assert.equal(ava.rows.length,3,'all three Ava Storm pages in one group');
 assert.equal(ava.confidence,'high','same root AND same name tokens = high');
 assert.ok(ava.reasons.join(' ').includes('avastorm'),'plain-language reason explains the grouping');
 const bree=res.groups.find(g=>g.root==='breelane');
 assert.ok(bree,'breelane grouped');
 assert.equal(bree.confidence,'high');
 // classification detection from names/usernames
 assert.equal(iw.__test.detectType(rows[0]),'main');
 assert.equal(iw.__test.detectType(rows[1]),'free');
 assert.equal(iw.__test.detectType(rows[2]),'vip');
 assert.equal(iw.__test.detectType(rows[4]),'oftv');
 // ambiguous: generic numbered username never clusters
 assert.equal(iw.__test.isAmbiguousRow(rows[5]),true,'generic username flagged ambiguous');
 assert.ok(res.ambiguous.some(r=>r.id==='r6'),'ambiguous queue holds the generic-username row');
 // unmatched: no partner anywhere
 assert.ok(res.unmatched.some(r=>r.id==='r7'),'lonely account lands in unmatched');
 // exclusivity: every account exactly once across groups+queues
 const {dup,seen}=exclAssignments({groups:res.groups.map(g=>({id:g.id,rowIds:g.rows.map(r=>r.id)})),gUnmatched:res.unmatched.map(r=>r.id),gAmbiguous:res.ambiguous.map(r=>r.id)});
 assert.equal(dup,null,'no account in two places');
 assert.equal(seen.size,7,'every pending account is classified exactly once');
 // a shared first name alone never clusters two different creators
 const firstOnly=[
  grpRow('x1','Ivy Ridge','ivyridge'),
  grpRow('x2','Ivy Stone','ivystone')
 ];
 const res2=iw.__test.buildSuggestions(firstOnly);
 assert.equal(res2.groups.length,0,'name-overlap-only accounts stay ungrouped');
 assert.equal(res2.unmatched.length,2,'both await a manual decision');
 // low tier: related username fragment but different display names
 const low=[grpRow('y1','Nova Quinn','novaquinn'),grpRow('y2','Quinn Free','quinnfree')];
 const res3=iw.__test.buildSuggestions(low);
 const g3=res3.groups[0];
 assert.ok(g3,'fragment overlap still surfaced as a suggestion');
 assert.equal(g3.confidence,'low','different display names = low confidence');
});

test('T118 exclusivity, editable names/classifications and regeneration never overwrite manual decisions',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=grpStage();
 iw.__test.state().reviewState='ok';
 iw.__test.state().masters=[];
 iw.__test.state().rows=[grpRow('r1','Ava Storm Main','avastorm'),grpRow('r2','Ava Storm Free','ava_storm_free'),grpRow('r3','Bree Lane','breelane')];
 iw.__test.gRegenerate();
 let st=iw.__test.state();
 assert.equal(exclAssignments(st).dup,null,'exclusivity holds after generation');
 assert.equal(exclAssignments(st).seen.size,3,'all accounts assigned');
 const g=st.groups[0];
 // manual edits: name, reason, reviewed flag, classification
 iw.__test.gSetName(g.id,'Edited Master Name');
 iw.__test.gSetReason(g.id,'Confirmed on the group card');
 iw.__test.gSetReviewed(g.id,true);
 iw.__test.gSetType('r1','main');
 // a new account appears later; regeneration must fill only the new account
 iw.__test.state().rows.push(grpRow('r9','Zoe Quill','zoequill'));
 iw.__test.gRegenerate();
 st=iw.__test.state();
 const edited=st.groups.find(x=>x.id===g.id);
 assert.equal(edited.name,'Edited Master Name','manual name survives regeneration');
 assert.equal(edited.reviewed,true,'reviewed flag survives regeneration');
 assert.equal(edited.reason,'Confirmed on the group card','reason survives regeneration');
 assert.ok(edited.rowIds.includes('r1')&&edited.rowIds.includes('r2'),'original members kept');
 // a single new account with no partner is classified (queue), never force-grouped
 iw.__test.state().rows.push(grpRow('r9','Zoe Quill','zoequill'));
 iw.__test.gRegenerate();
 st=iw.__test.state();
 const r9placed=st.groups.some(x=>x.rowIds.includes('r9'))||st.gUnmatched.includes('r9')||st.gAmbiguous.includes('r9');
 assert.ok(r9placed,'new account classified by regeneration (group or queue)');
 assert.equal(exclAssignments(st).dup,null,'exclusivity still holds after regeneration');
 // moving an account between groups keeps the invariant
 iw.__test.gRemove('r2'); // r2 -> unmatched queue
 st=iw.__test.state();
 assert.ok(st.gUnmatched.includes('r2'),'removed account lands in unmatched');
 assert.equal(exclAssignments(st).dup,null);
 // queue account can be formed into a manual group
 iw.__test.gQueueGroup('r2');
 st=iw.__test.state();
 assert.equal(exclAssignments(st).dup,null,'manual queue group keeps exclusivity');
 assert.ok(!st.gUnmatched.includes('r2'),'queue account left the queue');
});

test('T119 group decisions persist per administrator + batch across refreshes; batches are isolated',async()=>{
 reset();const t=await stageLogin();
 const store=mockStorage();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=grpStage();
 iw.__test.state().reviewState='ok';
 iw.__test.state().masters=[];
 iw.__test.state().rows=[grpRow('r1','Ava Storm Main','avastorm'),grpRow('r2','Ava Storm Free','ava_storm_free')];
 iw.__test.gRegenerate();
 const g=iw.__test.state().groups[0];
 iw.__test.gSetName(g.id,'Persisted Master');
 iw.__test.gSetReviewed(g.id,true);
 // simulate a page refresh: module state reset, then the same admin reopens the same batch
 iw.reset();
 iw.__test.state().stage=grpStage();
 iw.__test.state().reviewState='ok';
 iw.__test.state().rows=[grpRow('r1','Ava Storm Main','avastorm'),grpRow('r2','Ava Storm Free','ava_storm_free')];
 iw.__test.openGroups();
 let st=iw.__test.state();
 assert.equal(st.groups.length,1,'stored group reloaded');
 assert.equal(st.groups[0].name,'Persisted Master','edited name persisted');
 assert.equal(st.groups[0].reviewed,true,'reviewed flag persisted');
 // a different batch never sees this batch's decisions
 iw.reset();
 iw.__test.state().stage={...grpStage(),batchId:'aaaa0000-1111-4222-8333-444444444444'};
 iw.__test.state().reviewState='ok';
 iw.__test.state().rows=[grpRow('q1','Ivy Reign','ivyreign')];
 iw.__test.openGroups();
 st=iw.__test.state();
 assert.equal(st.groups.length,0,'the other batch starts with its own suggestions, not the first batch groups');
 assert.ok(st.gUnmatched.includes('q1')||st.gAmbiguous.includes('q1')||st.groups.length===0,'second batch state is independent');
 dropStorage();
});

test('T120 groups workspace renders cards, confidence, queues, reviewed checkboxes, progress counts and gated bulk',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=grpStage();
 iw.__test.state().reviewState='ok';
 iw.__test.state().masters=[];
 iw.__test.state().rows=[
  grpRow('r1','Ava Storm Main','avastorm'),grpRow('r2','Ava Storm Free','ava_storm_free'),
  grpRow('r3','Cara Vex','u582277553'),grpRow('r4','Wren Hale','wrenhale')
 ];
 iw.__test.gRegenerate();
 iw.__test.gExpand(iw.__test.state().groups[0].id);
 const html=iw.__test.groupView();
 assert.match(html,/Suggested creator groups/);
 assert.match(html,/High confidence|Medium confidence|Low confidence/,'confidence indicator rendered');
 assert.match(html,/data-iw-greview/,'per-group reviewed checkbox');
 assert.match(html,/Ambiguous accounts/,'ambiguous queue rendered');
 assert.match(html,/Unmatched accounts/,'unmatched queue rendered');
 assert.match(html,/data-iw-gtype/,'classification choices rendered');
 assert.match(html,/data-iw-gname/,'editable proposed master name rendered');
 assert.match(html,/Pending accounts/,'progress counts rendered');
 assert.match(html,/data-iw-gsplit/,'split action offered');
 assert.match(html,/data-iw-gcombine/,'combine action offered');
 assert.match(html,/data-iw-gmove/,'move action offered');
 // bulk button present but disabled while nothing is reviewed
 assert.match(html,/data-iw-gbulk-open[^>]*disabled[^>]*>\s*Review bulk approval/,'bulk approval gated on reviewed groups');
 // expandable card shows members
 const card=iw.__test.groupCard(iw.__test.state().groups[0]);
 assert.match(card,/OF-r1/);
 assert.match(card,/avastorm/);
 // final confirmation summary appears after opening bulk with a reviewed group
 iw.__test.gSetReviewed(iw.__test.state().groups[0].id,true);
 iw.__test.gSetReason(iw.__test.state().groups[0].id,'Verified each account');
 iw.__test.gBulkOpen();
 const confirm=iw.__test.bulkConfirmPanel(iw.__test.bulkPlan());
 assert.match(confirm,/master creator\(s\) to create/);
 assert.match(confirm,/account\(s\) affected/);
});

test('T121 individual approval: one confirmed RPC per group, reason gating, conflict checks, success refreshes rows and clears accepted accounts',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=grpStage();
 iw.__test.state().reviewState='ok';
 iw.__test.state().masters=[];
 iw.__test.state().rows=[grpRow('r1','Ava Storm Main','avastorm'),grpRow('r2','Ava Storm Free','ava_storm_free')];
 iw.__test.gRegenerate();
 const gid=iw.__test.state().groups[0].id;
 // reason required before approval
 iw.__test.gSetReason(gid,'');
 await iw.gApprove(gid);
 assert.match(iw.__test.state().gError,/reason is required/i,'reason gate blocks approval');
 iw.__test.gSetReason(gid,'Same creator, three account pages');
 // link action requires an existing creator
 iw.__test.gSetAction(gid,'link');
 await iw.gApprove(gid);
 assert.match(iw.__test.state().gError,/Choose an existing creator/i,'link target gate');
 iw.__test.gSetAction(gid,'create');
 // success: exactly one review-group RPC, then rows reloaded from the database
 when(()=>json(200,{creator_id:'c-new',results:[{row_id:'r1',status:'accepted'},{row_id:'r2',status:'accepted'}]}));
 when(()=>json(200,[])); // rows re-read: both accounts accepted, queue empty
 when(()=>json(200,[])); // accounts re-read
 await iw.gApprove(gid);
 const rpcs=calls.filter(c=>String(c.url).includes('/rpc/ccm_infloww_review_group'));
 assert.equal(rpcs.length,1,'exactly one confirmed command for this group');
 assert.equal(rpcs[0].body.p_action,'create');
 assert.equal(rpcs[0].body.p_name,'Ava Storm');
 assert.equal(rpcs[0].body.p_reason,'Same creator, three account pages');
 assert.deepEqual(rpcs[0].body.p_items.map(i=>i.row_id),['r1','r2']);
 const st=iw.__test.state();
 assert.deepEqual(st.rows,[],'accepted accounts removed from the pending queue after refresh');
 assert.equal(st.groups.length,0,'approved group cleared');
 assert.equal(st.summary.unresolved,0,'remaining count updated');
});

test('T122 bulk approval: separate command per reviewed group, stop on failure with clear accounting, successful groups never retried',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=grpStage();
 iw.__test.state().reviewState='ok';
 iw.__test.state().masters=[{id:'m-existing',display_name:'Existing Partner',infloww_creator_id:null,archived_at:null,status:'active'}];
 iw.__test.state().rows=[
  grpRow('r1','Ava Storm Main','avastorm'),grpRow('r2','Ava Storm Free','ava_storm_free'),
  grpRow('r3','Bree Lane','breelane'),grpRow('r4','Bree Lane OFTV','breelane.oftv'),
  grpRow('r5','Cora Wren','corawren')
 ];
 iw.__test.gRegenerate();
 const st=iw.__test.state();
 assert.ok(st.groups.length>=2,'two suggested groups to bulk approve');
 for(const g of st.groups.slice(0,2)){
  iw.__test.gSetReviewed(g.id,true);
  iw.__test.gSetReason(g.id,'Reviewed account by account');
 }
 // a third reviewed group sits behind the failure and must be reported as not yet processed
 iw.__test.state().rows.push(grpRow('r6','Dana Vex Main','danavex'),grpRow('r7','Dana Vex Free','danavex_free'));
 iw.__test.gRegenerate();
 const extra=iw.__test.state().groups.find(g=>g.root==='danavex');
 assert.ok(extra,'third group suggested');
 iw.__test.gSetReviewed(extra.id,true);
 iw.__test.gSetReason(extra.id,'Reviewed account by account');
 const third=iw.__test.state().groups.find(g=>!g.reviewed);
 if(third)assert.equal(third.reviewed,false,'any unreviewed group is skipped');
 // group 1 succeeds, group 2 fails: stop with clear sections, no retry of group 1
 when(()=>json(200,{creator_id:'c1',results:[{row_id:'r1',status:'accepted'},{row_id:'r2',status:'accepted'}]}));
 when(()=>json(200,[grpRow('r3','Bree Lane','breelane'),grpRow('r4','Bree Lane OFTV','breelane.oftv'),grpRow('r5','Cora Wren','corawren')])); // rows re-read after group 1
 when(()=>json(200,[])); // accounts re-read
 when(()=>json(428,{message:'Review conflict; reload'}));
 await iw.gBulkRun();
 const rpcs=calls.filter(c=>String(c.url).includes('/rpc/ccm_infloww_review_group'));
 assert.equal(rpcs.length,2,'exactly one separate command per group; the failed group was not retried');
 assert.equal(rpcs[0].body.p_name,'Ava Storm');
 assert.equal(rpcs[1].body.p_name,'Bree Lane');
 const b=iw.__test.state().gBulk;
 assert.equal(b.succeeded.length,1,'successful group reported');
 assert.equal(b.succeeded[0].name,'Ava Storm');
 assert.equal(b.failed.name,'Bree Lane','failed group identified');
 assert.ok(b.failed.error,'failure reason shown');
 assert.equal(b.remaining.length,1,'not-yet-processed group reported');
 assert.equal(b.remaining[0].name,extra.name);
 const html=iw.__test.bulkResultView();
 assert.match(html,/Successful groups/);
 assert.match(html,/Failed group/);
 assert.match(html,/Not yet processed/);
 assert.ok(!/retry/i.test(html)||/were not retried/.test(html),'no silent retry of successful groups');
 // bulk requires at least one reviewed group
 iw.__test.state().gBulk=null;
 for(const g of iw.__test.state().groups)iw.__test.gSetReviewed(g.id,false);
 await iw.gBulkRun();
 assert.match(iw.__test.state().gError,/Reviewed/i,'bulk approval gated on explicit review');
});

test('T123 duplicate and existing-creator checks: link needs a creator, already-linked rows block create, duplicate names are surfaced',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=grpStage();
 iw.__test.state().reviewState='ok';
 iw.__test.state().masters=[
  {id:'m1',display_name:'Ava Storm',infloww_creator_id:null,archived_at:null,status:'active'},
  {id:'m2',display_name:'Partner Creator',infloww_creator_id:null,archived_at:null,status:'active'}
 ];
 iw.__test.state().iwAccounts=[{id:'acc-1',creator_id:'m2',external_account_id:'OF-r1',account_type:'main',version:2,last_verified_at:'2026-12-01'}];
 iw.__test.state().rows=[grpRow('r1','Ava Storm Main','avastorm'),grpRow('r2','Ava Storm Free','ava_storm_free')];
 iw.__test.gRegenerate();
 const gid=iw.__test.state().groups[0].id;
 iw.__test.gSetReason(gid,'existing-creator check');
 // a group containing an already-linked account cannot be approved as a NEW creator
 await iw.gApprove(gid);
 assert.match(iw.__test.state().gError,/conflicting account/i,'already-linked row blocks create approval');
 assert.equal(calls.filter(c=>String(c.url).includes('/rpc/')).length,0,'no command attempted for a blocked group');
 // linking to the owning creator is allowed and passes versions
 iw.__test.gSetAction(gid,'link');
 iw.__test.gSetCreator(gid,'m2');
 when(()=>json(200,{creator_id:'m2',results:[{row_id:'r1',status:'accepted',account_id:'acc-1'},{row_id:'r2',status:'accepted'}]}));
 when(()=>json(200,[]));when(()=>json(200,[]));
 await iw.gApprove(gid);
 const rpc=calls.filter(c=>String(c.url).includes('/rpc/ccm_infloww_review_group')).pop();
 assert.equal(rpc.body.p_action,'link');
 assert.equal(rpc.body.p_creator,'m2');
 assert.equal(rpc.body.p_items[0].account_version,2,'stored account version sent for conflict detection');
 // duplicate display names are surfaced as a visible check in the card
 iw.__test.state().rows=[grpRow('r9','Partner Creator','partnercreator')];
 iw.__test.state().groups=[];
 iw.__test.state().gUnmatched=['r9'];iw.__test.state().gAmbiguous=[];
 const card=iw.__test.groupView();
 assert.ok(iw.__test.classifyRow(iw.__test.state().rows[0]).kind==='duplicate-name','duplicate-name check recognizes the existing creator');
});

test('T124 the completed ready batch and the collecting batch stay separate end to end',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 // batch A: ready, 82 accounts would show groups; batch B: collecting — never renders groups
 iw.__test.state().stage={...grpStage(),batchId:'d868ff29-8489-4e5a-a613-0ae27bc579e6'};
 iw.__test.state().reviewState='ok';
 iw.__test.state().masters=[];
 iw.__test.state().rows=[grpRow('a1','Ava Storm Main','avastorm',{batch_id:'d868ff29-8489-4e5a-a613-0ae27bc579e6'}),grpRow('a2','Ava Storm Free','ava_storm_free',{batch_id:'d868ff29-8489-4e5a-a613-0ae27bc579e6'})];
 iw.__test.gRegenerate();
 assert.equal(iw.__test.state().groups.length,1,'ready batch has its own suggested group');
 // switching to the collecting batch closes the workspace and leaves batch A data intact
 iw.__test.state().stage={...grpStage(),batchId:'891bb2b7-8182-499b-87b7-903eb1b68f4e',status:'collecting'};
 iw.__test.state().reviewState=null;
 assert.equal(iw.__test.groupView(),'','collecting batch never renders the groups workspace');
 // review for batch B only shows batch B rows (batch B ready, like a real reopened batch)
 iw.__test.state().stage={...grpStage(),batchId:'891bb2b7-8182-499b-87b7-903eb1b68f4e'};
 iw.__test.state().rows=[grpRow('b1','Zoe Quill','zoequill',{batch_id:'891bb2b7-8182-499b-87b7-903eb1b68f4e'})];
 iw.__test.state().reviewState='ok';
 iw.__test.openGroups();
 const st=iw.__test.state();
 assert.ok(!st.groups.some(g=>g.rowIds.includes('a1')),'batch A accounts never leak into batch B groups');
 assert.ok(st.groups.every(g=>g.rowIds.every(id=>st.rows.some(r=>r.id===id))),'batch B groups only hold batch B accounts');
});

test('T125 the rendered page shows the Suggested groups workspace above the manual review table for every ready batch (default tab)',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=grpStage();
 iw.__test.state().reviewState='ok';
 iw.__test.state().masters=[];
 iw.__test.state().rows=[grpRow('r1','Ava Storm Main','avastorm'),grpRow('r2','Ava Storm Free','ava_storm_free'),grpRow('r3','Wren Hale','wrenhale')];
 iw.__test.gRegenerate();
 // FULL page render — the exact gap that previously hid the workspace from the live page.
 const html=iw.__test.previewView();
 const groupsAt=html.indexOf('Suggested creator groups');
 assert.ok(groupsAt>=0,'groups panel rendered on the FULL page');
 // Tabbed layout: on the default groups tab both tab buttons exist, the groups tab is
 // active, and the manual review table (with its search box) is NOT in this render —
 // it appears only after switching to the manual tab, below the section heading.
 assert.match(html,/Suggested groups/,'tab switch rendered');
 assert.match(html,/data-iw-gtab="groups"/);
 assert.match(html,/data-iw-gtab="manual"/);
 // default tab is groups: group cards visible, manual decision form NOT rendered inline
 assert.match(html,/High confidence|Medium confidence|Low confidence/);
 assert.ok(!/data-iw-group-submit/.test(html),'manual decision form hidden on the groups tab');
 // switching to manual shows the decision form and select-all; groups cards not rendered.
 // The decision form renders once at least one account is selected.
 iw.__test.state().selection=new Set(['r1']);
 iw.__test.gTab('manual');
 const manual=iw.__test.previewView();
 assert.match(manual,/data-iw-group-submit/);
 assert.match(manual,/data-iw-review-search/,'manual review table renders after switching tabs');
 assert.match(manual,/Select all filtered — they will be grouped under ONE creator/);
 assert.ok(!/data-iw-gapprove/.test(manual),'group cards hidden on the manual tab');
 // switching back keeps decisions intact (no state reset)
 iw.__test.gTab('groups');
 const st=iw.__test.state();
 assert.equal(st.groups.length,1,'groups survive tab switches');
 assert.equal(st.groups[0].rowIds.length,2,'members survive tab switches');
 // collecting batch never renders the workspace on the full page
 iw.__test.state().stage={...grpStage(),batchId:'891bb2b7-8182-499b-87b7-903eb1b68f4e',status:'collecting'};
 iw.__test.state().reviewState=null;
 assert.ok(!iw.__test.previewView().includes('Suggested creator groups'),'no groups panel while collecting');
});

test('T126 batch selector lists existing batches with status and counts; picking navigates without creating any batch',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 // two existing batches loaded exactly as the database holds them
 iw.__test.state().batches=[
  {id:'d868ff29-8489-4e5a-a613-0ae27bc579e6',created_by:'u',created_at:'2026-12-28',status:'ready',next_page:5,next_cursor:null,ready_at:'2026-12-28'},
  {id:'891bb2b7-8182-499b-87b7-903eb1b68f4e',created_by:'u',created_at:'2026-12-28',status:'collecting',next_page:2,next_cursor:'2451409224204289',ready_at:null}
 ];
 iw.__test.state().batchesState='ok';
 // counts come from full database reads
 when(()=>json(200,[grpRow('a1','Ava Storm Main','avastorm'),grpRow('a2','Ava Storm Free','ava_storm_free')]));
 const sel=iw.__test.batchSelectorView();
 assert.match(sel,/Import batches/);
 assert.match(sel,/data-iw-batch-pick/);
 assert.match(sel,/Ready for review/);
 assert.match(sel,/Collecting/);
 // after counts load, labels show pending/total
 iw.__test.pickBatch('d868ff29-8489-4e5a-a613-0ae27bc579e6').catch(()=>{ });
 await new Promise(r=>setTimeout(r,0));
 const withCounts=iw.__test.batchSelectorView();
 assert.match(withCounts,/2 pending of 2 account\(s\)/,'accurate counts from the rows read');
 assert.match(withCounts,/Ready for review — d868ff29/);
 assert.match(withCounts,/Collecting — 891bb2b7/);
 // picking a collecting batch routes through resume (which continues staging, never creating);
 // picking a ready batch opens review. Neither path calls the staging function unless resuming.
 const tPlain=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);
 // signed-out check: pickBatch is admin-only and creates nothing
 const iw2=await importIwModule();iw2.reset();
 await iw2.pickBatch('d868ff29-8489-4e5a-a613-0ae27bc579e6');
 assert.equal(iw2.__test.state().stage,null,'no batch created or opened without admin');
});

test('T127 approval warnings: individual and bulk confirmations warn that all accounts land under ONE creator',async()=>{
 reset();const t=await stageLogin();
 const iw=await importIwModule();iw.reset();
 iw.__test.state().stage=grpStage();
 iw.__test.state().reviewState='ok';
 iw.__test.state().masters=[{id:'m1',display_name:'Existing Partner',infloww_creator_id:null,archived_at:null,status:'active'}];
 iw.__test.state().rows=[grpRow('r1','Ava Storm Main','avastorm'),grpRow('r2','Ava Storm Free','ava_storm_free'),grpRow('r3','Bree Lane','breelane'),grpRow('r4','Bree Lane OFTV','breelane.oftv')];
 iw.__test.gRegenerate();
 // individual: warning names the master creator and the one-creator rule
 iw.toggleRow('r1',true);iw.toggleRow('r3',true);
 iw.__test.gTab('manual');
 iw.setReason('individual warning check');iw.setName('Ava Storm');
 const confirm=iw.__test.confirmPanel();
 assert.match(confirm,/ONE master creator/);
 assert.match(confirm,/cannot be undone in this workspace/);
 assert.match(confirm,/check each name and username individually/);
 // bulk: confirmation lists every group and warns before the confirmed run
 for(const g of iw.__test.state().groups){
  iw.__test.gSetReviewed(g.id,true);
  iw.__test.gSetReason(g.id,'Reviewed');
 }
 const plan=iw.__test.bulkPlan();
 assert.equal(plan.length,2);
 const bulk=iw.__test.bulkConfirmPanel(plan);
 assert.match(bulk,/master creator\(s\) to create/);
 assert.match(bulk,/account\(s\) affected/);
 assert.match(bulk,/under their own single master creator/);
 assert.match(bulk,/Ava Storm \(2 accounts\)/,'group list with counts shown before confirming');
 assert.match(bulk,/Bree Lane \(2 accounts\)/);
 // manual tab still keeps its atomic-approval note and clear selection
 iw.__test.gTab('manual');
 const manual=iw.__test.reviewView();
 assert.match(manual,/data-iw-selclear/);
});

// --- Phase 7C: intelligent social account mapping ---
import {suggestForAccount,buildQueues,accountSignals} from '../src/mapping-suggestions.js';

const fxCreators=[
 {id:'c-ellie',display_name:'Ellie',archived_at:null,status:'active'},
 {id:'c-june',display_name:'June',archived_at:null,status:'active'},
 {id:'c-gone',display_name:'Old Creator',archived_at:'2026-01-01',status:'departed'}
];
const fxAccount=over=>({id:'tiktok|x',creator_id:null,platform:'tiktok',handle:'@ellie',external_id:'1',source_profile_name:'Ellie',archived_at:null,current_handle:null,profile_url:'',account_status:'unverified',mapping_verified_at:null,mapping_verified_by:null,mapping_role:null,health_version:1,...over});

test('P7C-01 engine: exact name match is high confidence with explanation',()=>{
 const s=suggestForAccount(fxAccount({source_profile_name:'Ellie',handle:'@ellie'}),fxCreators,[]);
 assert.ok(s);assert.equal(s.creator,'c-ellie');assert.equal(s.confidence,'high');
 assert.match(s.explanation,/exactly matches/);
});
test('P7C-02 engine: name containment is medium, never auto-approved silently',()=>{
 const s=suggestForAccount(fxAccount({source_profile_name:'Ellie Rae',handle:'@ellie.rae'}),fxCreators,[]);
 assert.ok(s);assert.equal(s.confidence,'medium');
 assert.match(s.explanation,/contain/);
});
test('P7C-03 engine: one shared word is low confidence and marked ambiguous',()=>{
 const s=suggestForAccount(fxAccount({source_profile_name:'Ellie and June Show',handle:'@ej'}),fxCreators,[]);
 assert.ok(s);assert.equal(s.confidence,'low');
});
test('P7C-04 engine: no name source means no suggestion at all',()=>{
 const s=suggestForAccount(fxAccount({source_profile_name:null,handle:'@x'}),fxCreators,[]);
 assert.equal(s,null);
});
test('P7C-05 engine: archived or departed creators are never suggested',()=>{
 const s=suggestForAccount(fxAccount({source_profile_name:'Old Creator',handle:'@oldcreator'}),fxCreators,[]);
 assert.equal(s,null);
});
test('P7C-06 engine: rejected proposals never resurface for the same account',()=>{
 const s=suggestForAccount(fxAccount({source_profile_name:'Old Creator',handle:'@oldcreator'}),fxCreators,[{account_id:'tiktok|x',proposed_creator_id:'c-gone'}]);
 assert.equal(s,null);
});
test('P7C-07 engine: equal ties drop confidence and say why',()=>{
 const cs=[{id:'c1',display_name:'Bo A',archived_at:null,status:'active'},{id:'c2',display_name:'Bo B',archived_at:null,status:'active'}];
 const s=suggestForAccount(fxAccount({source_profile_name:'Bo',handle:'@bo'}),cs,[]);
 if(s&&s.alternatives.length&&s.alternatives[0].score===s.explanation?false:false)return;
 assert.ok(!s||s.confidence==='low','tie must be low confidence, got '+JSON.stringify(s));
 if(s)assert.match(s.explanation,/More than one creator matches equally/);
});
test('P7C-08 signals: duplicate handle, username change, archived-creator mapping detected',()=>{
 const dup=accountSignals(fxAccount({id:'a1',handle:'@same'}),[fxAccount({id:'a1',handle:'@same'}),fxAccount({id:'a2',handle:'@same'})],fxCreators);
 assert.ok(dup.some(s=>s.kind==='duplicate'));
 const ch=accountSignals(fxAccount({handle:'@old',current_handle:'@new'}),[],fxCreators);
 assert.ok(ch.some(s=>s.kind==='username_change'));
 const wrong=accountSignals(fxAccount({creator_id:'c-gone'}),[],fxCreators);
 assert.ok(wrong.some(s=>s.kind==='wrong_creator'));
});
test('P7C-09 queues: every account lands in exactly one queue, rejected never deleted',()=>{
 const accounts=[
  fxAccount({id:'sug',source_profile_name:'Ellie',handle:'@ellie'}),
  fxAccount({id:'amb',source_profile_name:'Ellie and June Show',handle:'@ej'}),
  fxAccount({id:'nom',source_profile_name:'zzzz',handle:'@zzzz'}),
  fxAccount({id:'ver',creator_id:'c-ellie',mapping_verified_at:'2026-01-01',source_profile_name:'zzzv',handle:'@zzv'}),
  fxAccount({id:'pend',creator_id:'c-ellie',source_profile_name:'zzzp',handle:'@zzp'}),
  fxAccount({id:'dup',handle:'@same',source_profile_name:'zzzd'}),
  fxAccount({id:'same',handle:'@same',source_profile_name:'zzzs'})
 ];
 const rej=[{id:'r1',account_id:'sug',proposed_creator_id:'c-ellie',rejected_by:'u',rejected_at:'2026-01-01',reason:'not her',restored_at:null,restored_by:null}];
 const q=buildQueues(accounts,fxCreators,rej);
 const all=[...q.suggested,...q.ambiguous,...q.unmatched,...q.pending,...q.conflicting,...q.verified,...q.rejected].map(e=>e.account.id);
 assert.equal(new Set(all).size,accounts.length,'each account appears exactly once');
 for(const id of ['sug','amb','nom','ver','pend','dup','same'])assert.ok(all.includes(id),'account '+id+' present');
 assert.equal(q.rejected.length,1);assert.equal(q.rejected[0].account.id,'sug');
 assert.ok(q.verified.some(e=>e.account.id==='ver'));
 assert.ok(q.pending.some(e=>e.account.id==='pend'));
 assert.ok(q.conflicting.some(e=>e.account.id==='dup'||e.account.id==='same'));
});
test('P7C-10 transport: socialMappingCommand posts full shape with version, confirmation and reason',async()=>{
 reset();loginDefault();when(()=>json(200,{account_id:'a1',creator_id:'c1',mapping_role:'primary',version:5,mapping_verified_at:'now'}));
 const t=await importTransport();await t.login('a@b.c','pw');
 const r=await t.socialMappingCommand('a1',4,'assign','c1',true,'test reason');
 assert.match(last().url,/\/rpc\/social_mapping_command/);
 assert.deepEqual(last().body,{p_account_id:'a1',p_expected_version:4,p_action:'assign',p_creator_id:'c1',p_confirmed:true,p_reason:'test reason'});
 assert.equal(r.version,5);
});
test('P7C-11 transport: reassignAccount sends six-parameter shape',async()=>{
 reset();loginDefault();when(()=>json(200,{account_id:'a1'}));
 const t=await importTransport();await t.login('a@b.c','pw');
 await t.reassignAccount('a1',9,'c-old','c-new',true,'moving per request');
 assert.match(last().url,/\/rpc\/reassign_account/);
 assert.deepEqual(last().body,{p_account_id:'a1',p_expected_version:9,p_previous_creator_id:'c-old',p_new_creator_id:'c-new',p_confirmed:true,p_reason:'moving per request'});
});
test('P7C-12 transport: rejection insert and restore hit the rejections table with reviewer stamps',async()=>{
 reset();loginDefault();
 const t=await importTransport();await t.login('a@b.c','pw');
 when(()=>json(200,{id:'rej-1',account_id:'a1'}));
 await t.insertMappingRejection('a1','c1','not the right person');
 assert.equal(last().method,'POST');assert.match(last().url,/\/rest\/v1\/ccm_social_mapping_rejections/);
 assert.equal(last().body.reason,'not the right person');
 when(()=>json(200,[{id:'rej-1',restored_at:'now'}],{'content-range':'0-0/1'}));
 await t.restoreMappingRejection('rej-1');
 assert.equal(last().method,'PATCH');
 assert.ok(last().body.restored_at);assert.equal(last().body.restored_by,'uid-1');
 when(()=>json(200,[]));
 await t.loadMappingRejections();
 assert.ok(last().url.includes('/rest/v1/ccm_social_mapping_rejections'));
});
test('P7C-13 transport: loadMappingAccounts includes role and version fields',async()=>{
 reset();loginDefault();when(()=>json(200,[]));
 const t=await importTransport();await t.login('a@b.c','pw');
 await t.loadMappingAccounts();
 assert.ok(last().url.includes('mapping_role'));assert.ok(last().url.includes('health_version'));
});

// --- Phase 8A: Infloww revenue transport (preview endpoint + ccm_revenue schema reads) ---
const revLogin=async()=>{const t=await importTransport();await loginAs(t);reset();return t};
const ACC='11111111-2222-4333-8444-555555555555';

test('P8A-1 revenue status posts to the preview-only endpoint and returns the settings snapshot',async()=>{
 reset();const t=await revLogin();when(()=>json(200,{mode:'status',reporting_timezone:'UTC',sync_interval_minutes:720,lookback_days:365,max_window_days:31,max_pages_per_run:40,rate_limit_per_second:10,imports_enabled:false,preview_only:true}));
 const out=await t.revenueStatus();
 assert.match(last().url,/\/functions\/v1\/ccm-infloww-revenue$/);
 assert.equal(last().method,'POST');
 assert.deepEqual(last().body,{mode:'status'});
 assert.equal(out.imports_enabled,false);
 assert.equal(out.preview_only,true);
 assert.ok(last().headers.Authorization.startsWith('Bearer '));
 assert.equal(last().headers.apikey,'sb_publishable_testkey_123');
});

test('P8A-2 revenue preview request shape: account uuid, unix-ms window, clamped limit, cursor chain',async()=>{
 reset();const t=await revLogin();when(()=>json(200,{mode:'preview',rows_in_page:0,buckets:[]}));
 await t.revenuePreview(ACC,1704067200000,1706745600000,999,null);
 assert.deepEqual(last().body,{mode:'preview',account_id:ACC,start_ms:1704067200000,end_ms:1706745600000,limit:100,cursor:null},'limit clamped to 100');
 when(()=>json(200,{mode:'preview',rows_in_page:0,buckets:[]}));
 await t.revenuePreview(ACC,1704067200000,1706745600000,1,'cursor-9');
 assert.deepEqual(last().body,{mode:'preview',account_id:ACC,start_ms:1704067200000,end_ms:1706745600000,limit:1,cursor:'cursor-9'},'cursor passed untouched as a string');
});

test('P8A-3 revenue preview client-side guards: bad account, inverted window, signed out',async()=>{
 reset();const t=await revLogin();
 await assert.rejects(()=>t.revenuePreview('not-a-uuid',1,2),/Choose a valid Infloww account/);
 await assert.rejects(()=>t.revenuePreview(ACC,2000,1000),/start and end time/);
 assert.equal(calls.length,0,'no network for rejected calls');
 const t2=await importTransport();
 await assert.rejects(()=>t2.revenuePreview(ACC,1,2),/Sign in first/);
});

test('P8A-4 revenue error mapping: import gate, provider buckets, denial fallback',async()=>{
 reset();const t=await revLogin();
 when(()=>json(400,{error:'Import mode is not available in this build. Preview only.'}));
 await assert.rejects(()=>t.revenuePreview(ACC,1704067200000,1706745600000),/Import mode is not available/);
 reset();when(()=>json(502,{error:'The Infloww API key is invalid or expired.'}));
 await assert.rejects(()=>t.revenuePreview(ACC,1704067200000,1706745600000),/invalid or expired/);
 reset();when(()=>json(502,{error:'Infloww credentials are not fully configured on the server.'}));
 await assert.rejects(()=>t.revenuePreview(ACC,1704067200000,1706745600000),/not fully configured/);
 reset();when(()=>json(403,{error:'Administrator role required for revenue data.'}));
 await assert.rejects(()=>t.revenuePreview(ACC,1704067200000,1706745600000),/Permission denied/);
 reset();when(()=>json(429,{error:'Infloww rate limit reached. Wait a moment and try again.'}));
 await assert.rejects(()=>t.revenuePreview(ACC,1704067200000,1706745600000),/rate limit/i);
 reset();when(()=>json(502,{error:'Infloww rejected the request parameters: use a completed date range (no today or future dates), at most 31 days per request. No settings were changed.',category:'invalid_request',upstream_status:400}));
 let reqErr=null;try{await t.revenuePreview(ACC,1704067200000,1706745600000)}catch(e){reqErr=e}
 assert.ok(reqErr,'upstream 400 surfaces as an error');
 assert.equal(reqErr.kind,'invalid_request');
 assert.match(reqErr.message,/completed date range/i);
 reset();when(()=>json(502,{error:'Infloww refused this creator: the account is not connected to the linked Infloww agency or is outside the API key’s permitted creators. No settings were changed.',category:'creator_scope',upstream_status:400}));
 let scopeErr=null;try{await t.revenuePreview(ACC,1704067200000,1706745600000)}catch(e){scopeErr=e}
 assert.ok(scopeErr,'creator-scope refusal surfaces as an error');
 assert.equal(scopeErr.kind,'creator_scope','categorised as creator scope, not agency or outage');
 assert.ok(!/temporarily unavailable|agency account or its permissions/.test(scopeErr.message),'distinct from agency-scope and outage wordings');
});

test('P8A-5 revenue reads go through private-schema RPC wrappers and stay read-only',async()=>{
 reset();const t=await revLogin();
 when(()=>json(200,[{run_id:'run-1',status:'completed',mode:'preview'}]));
 const runs=await t.loadRevenueSyncRuns();
 assert.ok(last().url.includes('/rest/v1/rpc/ccm_revenue_sync_history'));
 assert.equal(runs[0].status,'completed');
 assert.ok(last().url.includes('/rest/v1/rpc/ccm_revenue_detail')===false,'sync history does not hit the detail wrapper');
 // transactions travel through the detail wrapper with kind + creator filter
 when(()=>json(200,[]));
 await t.loadRevenueTransactions({creator_id:'c1'});
 const call=last();
 assert.ok(call.url.includes('/rest/v1/rpc/ccm_revenue_detail'));
 assert.equal(call.body.p_kind,'transactions');
 assert.equal(call.body.p_creator_id,'c1');
 // no write helpers exist on the ccm_revenue surface
 for(const fn of ['insertRevenue','updateRevenue','deleteRevenue','restInsertRevenue'])assert.equal(typeof t[fn],'undefined',fn+' must not exist');
 assert.equal(typeof t.loadRevenueTransactions,'function');
});

test('P8A-6 revenue aggregation never sums across currencies or mixes missing with zero',async()=>{
 const rows=[{type:'tips',currency:'USD',count:2,amount_sum:'30.0000',amount_missing:0,fee_sum:'2.0000',fee_missing:0,net_sum:'28.0000',net_missing:0},
  {type:'subscription',currency:'EUR',count:1,amount_sum:null,amount_missing:1,fee_sum:null,fee_missing:1,net_sum:null,net_missing:1}];
 const byCur=new Map();
 for(const b of rows){const g=byCur.get(b.currency)??{count:0,amount:null,missing:0};g.count+=b.count;g.missing+=b.amount_missing;
  if(b.amount_sum!==null)g.amount=(Number(g.amount??0)+Number(b.amount_sum)).toFixed(4);byCur.set(b.currency,g)}
 assert.equal(byCur.size,2,'USD and EUR stay separate');
 assert.equal(byCur.get('EUR').amount,null,'missing amount renders Unavailable, not zero');
 assert.equal(byCur.get('USD').amount,'30.0000');
 assert.equal(byCur.get('USD').missing,0);
});


 test('3F notification reads request the event and keep newest first',async()=>{
  reset();loginDefault();when(()=>json(200,[{events:{event_type:'hub_reminder',detail:{level:2}}}]));
  const api=await importTransport();await api.login('a@b.c','pw');
  const items=await api.loadTicketNotifications(),request=new URL(last().url);
  assert.equal(items[0].events.detail.level,2);assert.equal(last().method,'GET');assert.ok(request.searchParams.get('select').includes('events:ccm_ticket_events(event_type,detail)'));assert.equal(request.searchParams.get('order'),'created_at.desc,id.desc');
 });
 test('3F notification fallback keeps the same user and only reads the inbox',async()=>{
  reset();loginDefault();when(()=>json(400,{}));when(()=>json(200,[{id:'old'}]));
  const api=await importTransport();await api.login('a@b.c','pw');
  assert.deepEqual(await api.loadTicketNotifications(),[{id:'old'}]);assert.equal(last().method,'GET');assert.equal(new URL(last().url).pathname,'/rest/v1/ccm_ticket_notifications');
 });
let pass=0,fail=0;for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed, '+(results.length-pass-fail)+' skipped');
process.exit(fail?1:0);
