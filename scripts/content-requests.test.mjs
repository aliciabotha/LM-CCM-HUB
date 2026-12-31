import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
// Run locally with node scripts/content-requests.test.mjs. No network or staff credentials.
const src=readFileSync('src/ticketing.js','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const app=readFileSync('src/app.js','utf8');
const tpl={id:'T',code:'content_request',enabled:true,department_id:'content',name:'Content request',approval_required:true,field_definitions:['deliverable','format','usage'].map(key=>({key,required:true}))};
const fixture={loaded:true,templates:[tpl],departments:[{id:'content',name:'Content',enabled:true}],members:[],tickets:[],creators:[{id:'A',display_name:'Active',status:'active'},{id:'B',display_name:'Archived',status:'active',archived_at:'2026-01-01'}]};
for(const role of ['admin','ccm']){
 let submitted=[],messages=[],can=true;
 const fields=Object.fromEntries(['creator_id','department_id','priority','template_id','approval_required','title','description','impact','due_at','follow_up_at','field_deliverable','field_format','field_usage'].map(k=>[k,{value:''}]));
 const form={elements:fields,dataset:{}},submit={},modal={showModal(){this.open=true},close(){this.open=false},querySelector:()=>submit};
 const doc={querySelector:q=>({'#modal':modal,'#tk-new-form':form,'#tk-new-priority':fields.priority}[q]||{})};
 const transport={currentRole:()=>role,currentUserId:()=>role,ticketCreate:async p=>{submitted.push(p);throw Error('mock stop before network')}};
 function Data(){return Object.entries(fields).filter(([,v])=>!v.disabled).map(([k,v])=>[k,v.value])}
 const api=Function('t','document','FormData',src+';return createLiveTicketing')(transport,doc,Data)({canContent:()=>can,toast:m=>messages.push(m)});
 const s=api.getState();Object.assign(s,fixture);
 api.newTicketForm({template_id:'T',creator_id:'A'});
 assert.match(modal.innerHTML,/New content request/);assert.match(modal.innerHTML,/name="impact"/);assert.doesNotMatch(modal.innerHTML,/Archived|On behalf/);
 assert.equal(fields.department_id.value,'content');assert.match(fields.template_id.innerHTML,/Content request/);
 assert.equal(fields.creator_id.value,'A');assert.equal(fields.priority.value,'Normal');assert.equal(fields.approval_required.checked,true);
 for(const key of ['title','description','field_deliverable','field_format','field_usage'])fields[key].value=key;
 fields.due_at.value=fields.follow_up_at.value='2099-01-01T10:00';
 const send=()=>form.onsubmit({target:form,preventDefault(){}});
 await send();assert.equal(submitted.length,0);fields.impact.value='Launch';
 fields.due_at.value='2001-01-01T10:00';await send();assert.equal(submitted.length,0);
 fields.due_at.value='2099-01-02T10:00';await Promise.all([send(),send()]);assert.equal(submitted.length,1);
 const p=submitted[0];assert.equal(p.impact,'Launch');assert.equal(p.creator_id,'A');assert.equal(p.requester_id,undefined);assert.equal(p.approval_required,true);assert.equal(p.template_data.usage,'field_usage');
 can=false;modal.close();api.newTicketForm({template_id:'T'});assert.equal(modal.open,false);
 const view=Function('liveTicketing','signedIn','currentRole','hubLevel','esc','head','btn','kpi','table','ticketJump','ticketReady',app.slice(app.indexOf('function canCreateContent('),app.indexOf('function filterContentRequests('))+';return hubContent')(api,()=>true,()=>role,()=>can?2:1,String,(a,b,c)=>a+c,(a,b)=>a+b,()=>'',(h,r)=>r.join(''),r=>r.title,()=> 'Load error');
 assert.match(view(),/No content requests yet/);assert.doesNotMatch(view(),/New content request/);can=true;
 assert.match(view('A'),/data-for-creator="A"/);s.error='offline';assert.match(view(),/Load error/);assert.doesNotMatch(view(),/No content requests yet/);s.error=null;
 s.tickets=['A','B'].map(id=>({creator_id:id,template_id:'T',title:'Brief-'+id,status:'New',priority:'Normal'}));
 assert.match(view(),/Brief-B/);assert.match(view('A'),/Brief-A/);assert.doesNotMatch(view('A'),/Brief-B/);
 console.log(role+' request form, payload, validation, permissions and creator scope passed');
}

// Tracker snapshot checks with synthetic values only.
{
 const part=app.slice(app.indexOf('const requestHeaders='),app.indexOf('function historyEvent('));
 const rows=[['of',5,'a','2026-09-01','01-Sep-2026','Alpha','Reel','$20.00',true],['of',6,null,'2026-08-31','31-Aug-2026','Beta','Brief','$1,010.00',false],['social',9,'b','2026-12-01','01-Dec-2026','Alpha 2','Other','',true]].map(([source_tab,source_row,creator_id,request_date,date,Creator,brief,revenue,sheet_visible])=>({source_tab,source_row,creator_id,request_date,sheet_visible,proof_links:{'Delivery Proof':['https://example.com/asset','javascript:no']},fields:{'Request Date':date,Creator,'Revenue Generated':revenue,'OF Content Requested':brief,CCM:'Person','Delivery Status':'Delivered','Due Date':'09-Dec-2026','Impact Notes':'<review>'}}));
 let html='',level=2;const args={document:{addEventListener:()=>{}},canCreateContent:()=>true,esc:s=>String(s??'').replaceAll('<','&lt;'),btn:(a,b)=>a+b,kpi:()=>'',head:(a,b,c)=>a+b+c,table:(h,r)=>r.join(''),hubUid:()=>1,signedIn:()=>true,currentRole:()=> 'ccm',hubLevel:()=>level,liveTicketing:{getState:()=>({templates:[],tickets:[],loaded:true})},showModal:(t,h)=>{html=h},hubContent:()=> 'live only'};
 const x=Function(...Object.keys(args),part+';return {historyControls,historyResults,requestSubset,archiveDefaults,requestDetail,combinedContent,requestHeaders,setCache:rows=>archiveCache={user:1,rows}}')(...Object.values(args));
 const get=q=>x.requestSubset(rows,{...x.archiveDefaults(),...q}).map(r=>r.source_row);assert.deepEqual(get({}),[6,5,9]);assert.deepEqual(get({direction:'desc'}),[9,5,6]);
 assert.deepEqual(get({tab:'social'}),[9]);assert.deepEqual(get({scope:'sheet'}),[5,9]);assert.deepEqual(get({scope:'unmatched'}),[6]);assert.deepEqual(get({profile:'a'}),[5]);assert.deepEqual(get({query:'reEL person'}),[5]);
 assert.deepEqual(get({filters:{Creator:['Alpha','Beta'],CCM:['Person']}}),[6,5]);assert.deepEqual(get({sort:'Revenue Generated',direction:'desc'}),[6,5,9]);assert.deepEqual(get({from:'2026-09-01',to:'2026-09-01'}),[5]);
 assert.equal(x.requestHeaders.of.length,23);assert.equal(x.requestHeaders.social.length,22);x.setCache(rows);assert.match(x.combinedContent(),/Tracker history/);assert.match(x.combinedContent(),/Filter by any column/);assert.doesNotMatch(x.combinedContent('a'),/Beta|Alpha 2/);
 const defaults=x.archiveDefaults(),view=x.combinedContent();
 assert.match(view,/id="cr-filters" class="cr-drawer" hidden/);assert.match(view,/id="cr-sort" class="cr-drawer" hidden/);
 assert.match(view,/aria-sort="ascending"/);assert.match(view,/aria-label="Search requests"/);assert.match(view,/1–3 of 3/);
 const filtered={...defaults,pane:'filters',tab:'of',filters:{Creator:['Alpha']}};
 assert.match(x.historyControls(rows,filtered),/id="cr-filters" class="cr-drawer" >/);assert.match(x.historyControls(rows,filtered),/Remove Creator · Alpha/);
 assert.match(x.historyResults(rows,filtered),/1–1 of 1/);assert.doesNotMatch(x.historyResults(rows,filtered),/Beta/);
 assert.match(x.historyResults(rows,{...defaults,query:'no such record'}),/Clear filters/);
 assert.match(x.historyResults(rows,{...defaults,direction:'desc'}),/aria-sort="descending"/);
 x.requestDetail(rows[0]);assert.match(html,/example.com/);assert.doesNotMatch(html,/javascript:no|<review>/);assert.match(html,/&lt;review>/);level=0;assert.equal(x.combinedContent(),'live only');
 console.log('Request history filters, sorting, profile scope, permissions and proof links passed');
}

if(process.argv.includes('--layout')){
 const sample=Array.from({length:32},(_,i)=>({source_tab:i%2?'social':'of',source_row:5+i,creator_id:i%7===2?null:'a',request_date:'2026-09-01',sheet_visible:true,fields:{'Request Date':'01-Sep-2026',Creator:['Amber','Leah','Jenna Grey','Mila','Erin','Riley'][i%6],Platform:i%2?'Instagram':'OnlyFans','Impact Status':i%3===0?'Logged':'Awaiting data',[i%2?'Request Type':'Event / Campaign']:['Birthday event','New reel','Anniversary','Launch campaign'][i%4],'OF Content Requested':'September campaign and seasonal content for the social promotion',CCM:['Anna','Belle','Jo'][i%3],'Delivery Status':['Delivered','Overdue','Pending','Partially Delivered'][i%4],'Due Date':'09-Sep-2026'}}));
 const fn=app.slice(app.indexOf('const requestHeaders='),app.indexOf("document.addEventListener('keydown'",app.indexOf('function historyEvent(')));
 const setup="const hubUid=()=>1,signedIn=()=>true,currentRole=()=>'ccm',hubLevel=()=>2,canCreateContent=()=>true,liveTicketing={getState:()=>({templates:[{code:'content_request',enabled:true,id:'T'}],loaded:true,tickets:[]})},esc=s=>String(s??'').replaceAll('<','&lt;'),btn=(t,a,c='')=>'<button class=\"'+c+'\" '+a+'>'+t+'</button>',showModal=(t,h)=>document.querySelector('main').innerHTML=h;";
 const fixture='<!doctype html><meta charset=utf-8><link rel=stylesheet href=/style.css><main class=content></main><script>'+setup+fn+';archiveCache={user:1,rows:'+JSON.stringify(sample)+'};function render(){document.querySelector("main").innerHTML=combinedContent()}render();</script>';
 (await import('node:fs')).writeFileSync('src/request-layout-preview.html',fixture,{flag:'wx'});
}
