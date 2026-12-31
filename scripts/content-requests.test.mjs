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
