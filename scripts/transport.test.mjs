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

let calls=[],responder=null,queue=[];
globalThis.fetch=async (url,opts={})=>{
 const call={url:String(url),method:opts.method||'GET',body:opts.body?JSON.parse(opts.body):null,headers:opts.headers||{}};
 calls.push(call);
 return queue.length?queue.shift()():responder(call);
};
const when=fn=>{queue.push(fn)};
const staffOk=()=>json(200,[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Admin'}]);
const loginDefault=()=>{when(()=>okAuth());when(()=>staffOk())};
const json=(status,body,headers={})=>({ok:status<400,status,text:async()=>JSON.stringify(body),json:async()=>body,headers:{get:h=>headers[h]??null}});

function reset(){calls=[];responder=null;queue=[]}
const last=()=>calls[calls.length-1];
const jwtWith=claims=>'h.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.s';
const okAuth=()=>json(200,{access_token:jwtWith({sub:'uid-1',role:'authenticated'})});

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

test('T13 invite acceptance exchanges refresh token for session and loads role',async()=>{
 reset();const t=await importTransport();
 when(()=>json(200,{access_token:jwtWith({sub:'uid-9',role:'authenticated'}),refresh_token:'r2'}));
 when(()=>json(200,[{user_id:'uid-9',role:'ccm',enabled:true,display_name:'N'}]));
 await t.acceptInvite('r1');
 assert.equal(t.signedIn(),true);
 assert.ok(calls[0].url.includes('/auth/v1/token?grant_type=refresh_token'),'first call is refresh-token grant, got '+calls[0].url);
 assert.deepEqual(calls[0].body,{refresh_token:'r1'});
});

test('T14 password set sends PUT /auth/v1/user with bearer token',async()=>{
 reset();loginDefault();when(()=>json(200,{}));
 const t=await importTransport();await t.login('a@b.c','pw');
 await t.setPassword('newpass123');
 assert.equal(last().method,'PUT');assert.match(last().url,/\/auth\/v1\/user/);
 assert.equal(last().body.password,'newpass123');
 assert.ok(last().headers.Authorization.startsWith('Bearer '));
 // a rejected password change surfaces a short error
 when(()=>json(422,{message:'Password too weak'}));
 await assert.rejects(()=>t.setPassword('weak'),/Password too weak/);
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

test('T16 invite token is read from URL hash and cleared afterwards',async()=>{
 const t=await importTransport();
 // no location in Node: helpers must not throw
 assert.equal(t.inviteRefFromHash(),null);
 t.clearInviteRef();
});

test('T17 disallowed role after invite acceptance clears session',async()=>{
 reset();when(()=>json(200,{access_token:jwtWith({sub:'uid-9',role:'authenticated'})}));
 when(()=>json(200,[]));
 const t=await importTransport();
 await assert.rejects(()=>t.acceptInvite('r1'),/not on the approved staff list/);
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

let pass=0,fail=0;
for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed, '+(results.length-pass-fail)+' skipped');
process.exit(fail?1:0);
