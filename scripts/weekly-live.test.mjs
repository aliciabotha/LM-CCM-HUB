// Isolated weekly rendering and editor tests. No live writes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const app=readFileSync('src/app.js','utf8');
const src=app.slice(app.indexOf('function mondayHub('),app.indexOf('function canCreateContent('));
const week='2026-12-28',creators=[{id:'a',display_name:'Alex'},{id:'b',display_name:'Alexandra'}];
const account={id:'ig',creator_id:'a',handle:'@example',platform:'instagram'};
for(const page of ['quotas','ccm-scoring']){
 const score=page==='ccm-scoring';let level=2,posted=[],inputs={},alert={},button={},html='';
 const rows=[],res={creators,accounts:score?null:[account],rows,through:'2026-12-22'};
 const hubState={week,serial:0,weekly:{id:page,res,week}};
 const form={dataset:{},querySelector:q=>q.startsWith('button')?button:alert};
 const modal={querySelector:()=>form,contains:()=>true,close:()=>{}};
 const join=(...x)=>x.join(' '),noop=()=>{};
 const mocks={hubState,page,modal,showModal:(t,s)=>{html=s},document:{addEventListener:noop},signedIn:()=>true,hubUid:()=> 'me',hubLevel:()=>level,head:join,kpi:join,btn:join,esc:String,hubOpt:join,table:(h,r)=>r.join(''),toast:noop,render:noop,FormData:function(){return Object.entries(inputs)},hubRpc:async(name,p)=>{assert.equal(name,'ccm_hub_week');posted.push(p);return res}};
 const api=Function(...Object.keys(mocks),src+';return {hubWeekly,wkEdit,wkProgress,wkShift,mondayHub,wkProfile} ')(...Object.values(mocks));
 assert.equal(api.mondayHub('2027-01-03'),week);assert.equal(api.wkShift(week,7),'2027-01-04');
 const view=()=>api.hubWeekly(page);assert.match(view(),/Alexandra/);assert.match(view(),score?/Awaiting review/:/Needs mapping/);
 level=1;assert.doesNotMatch(view(),/data-wk-edit/);level=0;assert.equal(api.wkProfile(creators[0]),'');level=2;
 hubState.weekly.focus='a';assert.match(view(),/data-wk-creator="b"[^>]* hidden>/);
 const edit=ix=>api.wkEdit({dataset:{wkEdit:'a',wkIndex:ix}}),send=()=>form.onsubmit({preventDefault:noop});
 edit('');assert.match(html,score?/Review notes/:/Choose an account/);
 inputs=score?{score:'0',notes:' ok '}:{account:'ig',kind:' Reel ',target:'4'};send();send();await Promise.resolve();
 assert.equal(posted.length,1);assert.equal(posted[0].p_week,week);assert.deepEqual(posted[0].p_data,score?{creator:'a',score:'0',notes:'ok'}:{creator:'a',account:'ig',kind:'reel',target:'4',previous:null});
 form.dataset={};
 if(score){rows.push({creator_id:'a',score:0,ccm_user_id:'me',notes:'saved'});assert.ok(view().includes("0.0 / 10"));edit('');assert.match(html,/value="0"/);assert.match(html,/saved/)}
 else{rows.push({...account,account_id:'ig',content_type:'reel',target:4});assert.match(api.wkProgress(rows[0]),/Unavailable/);rows[0].observed=2;assert.match(view(),/50%/);edit('');send();assert.match(alert.textContent,/already has/);assert.equal(posted.length,1);edit('0');inputs={target:'7'};send();assert.equal(posted[1].p_data.previous,4)}
 console.log(page+' weekly list, permissions, editor, duplicate handling and dates passed');
}

// Archive and active weekly work share a creator directory. Isolate real UI code with a fake RPC.
{
 const file=readFileSync('src/creator-master.js','utf8');
 const source=file.slice(file.indexOf('const esc=')).replace('export function','function').replace('return {view,ticketView,','return {seed:cs=>{creators=cs;booted=true},archiveCreator,loadCreatorArchive,selectArchive:()=>{tab="Archive"},view,ticketView,');
 const noop=()=>{},empty=async()=>[],button=(s,a)=>'<button '+a+'>'+s+'</button>';
 const active={id:'a',display_name:'Current',updated_at:'a1',status:'active',archived_at:null};
 const archived={id:'b',display_name:'Former',archived_at:'2027-01-01',updated_at:'b1',reason:'Left <img>',by:'Supervisor',posts:15};
 let role='ccm',opened=0,requests=[],archive=[archived],staff=true;
 const form={elements:{reason:{value:'  '}},querySelector:()=>alert,isConnected:true},submit={},alert={};
 const modal={open:true,close:noop,querySelector:key=>key==='#ca-form'?form:submit};
 const deps={config:{},document:{addEventListener:noop},currentRole:()=>role,currentUserId:()=>staff?'test':null,signedIn:()=>staff,inviteRefFromHash:noop,createCreatorProfilePpv:()=>({setHelpers:noop,resetFor:noop}),creatorDaySummary:()=>'',creatorPhoto:()=>'<span>Photo</span>',loadMasterCreators:async()=>[active,archived],loadMembershipRecords:empty,loadMappingAccounts:empty,loadMappingRejections:empty,loadAuditEvents:empty,loadCcmNameRoster:empty,rpc:async(name,p)=>{
  assert.equal(name,'ccm_creator_archive');if(p.p_action==='list')return archive;requests.push(p);return {id:p.p_creator,archived_at:p.p_action==='archive'?'2027-01-01':null,updated_at:'changed'};
 }};
 const make=new Function(...Object.keys(deps),source+';return createCreatorMaster')(...Object.values(deps));
 const api=make({head:()=>'',button,kpi:()=>'',toast:noop,showModal:()=>{opened++;submit.disabled=false},modal,render:noop});
 api.seed([active,archived]);assert.doesNotMatch(api.view(),/Former|data-cm-tab="Archive"/);api.archiveCreator('a');assert.equal(opened,0);
 role='management';assert.match(api.view(),/data-cm-tab="Archive"/);api.selectArchive();await api.loadCreatorArchive();
 const history=api.view();assert.match(history,/Former/);assert.match(history,/Photo/);assert.match(history,/Left &lt;img&gt;/);assert.doesNotMatch(history,/Restore creator|<img>/);
 api.archiveCreator('b');assert.equal(opened,0);role='admin';assert.match(api.view(),/Restore creator/);api.archiveCreator('b');assert.equal(opened,1);
 const event={preventDefault:noop};await form.onsubmit(event);assert.equal(requests.length,0);form.elements.reason.value='Returned';await form.onsubmit(event);assert.equal(requests[0].p_action,'restore');assert.equal(requests[0].p_version,'b1');
 role='management';api.archiveCreator('a');form.elements.reason.value=' Left ';await form.onsubmit(event);assert.deepEqual(requests[1],{p_action:'archive',p_creator:'a',p_reason:'Left',p_version:'a1'});staff=false;api.archiveCreator('a');assert.equal(opened,2);
 console.log('Archive permissions, history, reason, restore and active directory tests passed');
}
