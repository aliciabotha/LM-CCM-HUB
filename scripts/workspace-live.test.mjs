// Local, isolated Hub workspace checks. No Supabase connection or staff data.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync('src/ticketing.js','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
let uid='me',role='admin',sent=[],inputs={},records=[],delegations=[],members=[];
const now=Date.now(),iso=n=>new Date(now+n*60000).toISOString(),staff=[{user_id:'me',role:'admin',enabled:true},{user_id:'worker',role:'department',enabled:true,display_name:'Worker'},{user_id:'reviewer',role:'ccm',enabled:true,display_name:'Reviewer'}];
const ticket={id:'t1',ticket_no:10,title:'Real brief',creator_id:'c',creator_name:'Name',department_id:'content',requester_id:'reviewer',owner_id:null,status:'New',due_at:iso(-5),follow_up_at:iso(-10),priority:'Normal',version:1,approval_required:true};
const transport={currentRole:()=>role,currentUserId:()=>uid,signedIn:()=>!!uid,loadTicketMetrics:async()=>records,loadTicketTemplates:async()=>[{id:'tpl',code:'general',department_id:'content',name:'General',enabled:true}],loadDepartments:async()=>[{id:'content',name:'Content',enabled:true}],loadStaffDirectory:async()=>staff,loadMasterCreators:async()=>[{id:'c',display_name:'Name',status:'active'}],loadDepartmentMembers:async()=>members,ticketPeople:async()=>[],ticketDepartmentRoster:async()=>[staff[1]],ticketCommand:async(...args)=>sent.push(args),mcAll:async table=>table==='ccm_ticket_handovers'?delegations:table==='ccm_model_calendar_events'?[{model_name:'Name',event_name:'Event A'}]:table==='ccm_ticket_notes'?[{body:'<unsafe>',author_id:'reviewer'}]:[]};
for(const name of ['loadInflowwAccounts','loadSlaRules','loadTicketNotifications','loadTicketPortfolio','loadTicketWorkload','loadTicketRecurring'])transport[name]=async()=>[];
let form={},alert={},submit={};const modal={showModal(){this.open=true},close(){this.open=false},contains:()=>true,querySelector:()=>form};
const document={querySelector:()=>modal,dispatchEvent(){}};function FormData(){return Object.entries(inputs)}
const mod=Function('t','creatorPhoto','document','FormData','createAttachments', 'confirm','CustomEvent',src+';return {createLiveTicketing,ticketActions,covering,drawRoster}')(transport,()=>'',document,FormData,()=>({load:async()=>{},panel:()=>''}),()=>true,class{});
const api=mod.createLiveTicketing({toast:()=>{},render:()=>{},canContent:()=>true,canReadHistory:()=>role==='admin'}),s=api.getState();
await api.boot();assert.equal(s.loaded,true);assert.match(api.overview(),/Event A/);assert.match(api.overview(),/no active owner/);assert.match(api.ticketsPage(),/data-tk-new/);assert.match(api.myTicketsPage(),/data-tk-new/);



// Planning is separate from authenticated roles and ticket ownership.
const plan={version:88,people:[{id:'p',label:'Planned CCM',team:'ccm'},{id:'m',label:'<Planner>',team:'content'},{id:'t',label:'Past technician',team:'ppv',source:'Calendar'},{id:'gone',label:'Old member',team:'content',archived:true}],creators:[{id:'a',name:'Creator A',ccm:'p',content:'m',header:'Different name'}],plans:{},history:[{action:'Initial allocation',subject:'Creator A',became:'Planned CCM',happened:'2027-01-01',reason:'Header'}]};
let planReads=0,planWrites=[];
transport.rpc=async(name,{p})=>{assert.equal(name,'ccm_team_roster');if(p.op==='read')planReads++;else planWrites.push(p);return plan};
assert.match(api.teamPanel(),/Loading team/);await Promise.resolve();await Promise.resolve();
const html=api.teamPanel();assert.match(html,/Planned CCM/);assert.match(html,/3 names without a linked account/);assert.match(html,/Calendar source/);assert.match(html,/&lt;Planner&gt;/);assert.doesNotMatch(html,/Old member|<Planner>|data-tk-owner|data-tk-dept-add|data-cm-action/);
api.teamAction('tab','creators');assert.match(api.teamPanel(),/Creator A/);assert.match(api.teamPanel(),/data-team-key="ppv"/);assert.doesNotMatch(api.teamPanel(),/Past technician/);
api.teamAction('tab','review');assert.match(api.teamPanel(),/Different name/);assert.match(api.teamPanel(),/Use assigned CCM/);
api.teamAction('tab','archived');assert.match(api.teamPanel(),/Old member/);assert.match(api.teamPanel(),/Restore/);
api.teamAction('tab','history');assert.match(api.teamPanel(),/Initial allocation/);
api.teamAction('tab','people');role='ccm';assert.equal(api.teamPanel(),'');api.teamAction('assign','a','ccm');assert.equal(planReads,1);assert.equal(planWrites.length,0);role='admin';
form={dataset:{},querySelector:q=>q.startsWith('button')?submit:alert};api.teamAction('assign','a','ppv');assert.match(modal.innerHTML,/Past technician/);assert.doesNotMatch(modal.innerHTML,/Old member|Planned CCM/);
inputs={person:'t',reason:' '};await form.onsubmit({preventDefault(){}});assert.equal(planWrites.length,0);
inputs={person:'t',reason:'Confirmed team change'};await Promise.all([form.onsubmit({preventDefault(){}}),form.onsubmit({preventDefault(){}})]);assert.equal(planWrites.length,1);assert.deepEqual(planWrites[0],{op:'assign',version:88,creator:'a',team:'ppv',header:'Different name',person:'t',reason:'Confirmed team change'});
console.log('Permanent roster, account separation, review, history and confirmed allocation passed');


// Evidence cannot set an allocation until a Super User confirms the form.
const evidence={creator:'a',person:'t',days:2,events:3,last_day:'2026-12-18',matched:false};
plan.suggestions=[evidence];plan.creators.push({id:'b',name:'No clear evidence'},{id:'z',name:'Already assigned',ppv:'t'});
api.teamAction('tab','suggestions');const pending=api.teamPanel();
assert.match(pending,/1 suggested · 1 need a manual choice/);assert.match(pending,/Check model name/);assert.match(pending,/Choose tech/);assert.doesNotMatch(pending,/Already assigned/);
form={dataset:{},querySelector:q=>q.startsWith('button')?submit:alert};api.teamAction('suggest','a','ppv');
assert.match(modal.innerHTML,/Confirm assignment/);assert.match(modal.innerHTML,/value="t" selected/);assert.equal(planWrites.length,1);
inputs={person:'t',reason:'Reviewed'};await form.onsubmit({preventDefault(){}});assert.deepEqual(planWrites.at(-1),{op:'suggest',creator:'a',team:'ppv',person:'t',suggested:'t',evidence,reason:'Reviewed',version:88});
const originalTickets=s.tickets;plan.plans={t1:'p',t2:'m',t3:'p'};plan.people[1].staff='worker';
const complete={...ticket,owner_id:'worker',status:'Completed',submitted_at:iso(-125),resolved_at:iso(-5),verified_at:iso(0),acknowledged_at:iso(-122),ack_due_at:iso(-120),actioned_at:iso(-70),action_due_at:iso(-60),resolution_due_at:iso(-2)};
s.tickets=[{...ticket,department_id:'operations',request_type:'Creator complaint'},{...ticket,id:'t2',due_at:iso(30)},{...complete,id:'t3'},{...complete,id:'t4',actioned_at:iso(-30)},{...complete,id:'t5',title:'Old closed job',verified_at:iso(-12000)}];
api.teamAction('tab','workload');const work=api.teamPanel();assert.match(work,/1 overdue/);assert.match(work,/1 planned/);assert.match(work,/2h 0m/);assert.match(work,/50%<small>1 of 2/);assert.doesNotMatch(work,/Old closed job|<Planner>/);assert.equal(work.split('data-tk="t3"').length,2);
api.teamAction('plan','t1','ccm');assert.match(modal.innerHTML,/Planned CCM/);assert.doesNotMatch(modal.innerHTML,/Past technician/);
role='ccm';assert.equal(api.teamPanel(),'');api.teamAction('suggest','a','ppv');assert.equal(planWrites.length,2);role='admin';
s.tickets=originalTickets;plan.creators.splice(1);plan.plans={};delete plan.people[1].staff;delete plan.suggestions;api.teamAction('tab','people');
console.log('PPV review, planned complaints, weekly workload, SLA and access checks passed');

// Daily operations use isolated fixtures only.
assert.match(api.overview('Quota panel'),/Quota panel/);
assert.match(api.overview(),/View request history/);
assert.match(api.myDay(),/No open tickets/);
const oldTask={...ticket,id:'old',ticket_no:71,requester_id:uid,title:'Past task',status:'Completed',overdue:true};
const owned={...ticket,id:'owned',owner_id:uid,ticket_no:72,title:'Production brief'};
const reviewed={...ticket,id:'review',ticket_no:73,requester_id:uid,owner_id:'worker',title:'Verify copy',status:'Ready for Review',due_at:iso(60),follow_up_at:null};
records=[ticket,owned,oldTask,reviewed];await api.retry();
assert.match(api.myTicketsPage(),/Past task/);assert.doesNotMatch(api.myTicketsPage(),/Real brief/);
api.setFilter('personalStage','late');assert.match(api.myTicketsPage(),/Production brief/);assert.doesNotMatch(api.myTicketsPage(),/Past task|Verify copy/);
api.setFilter('personalStage','review');assert.match(api.myTicketsPage(),/Verify copy/);assert.doesNotMatch(api.myTicketsPage(),/Production brief/);
api.setFilter('personalSearch','#72');assert.match(api.myTicketsPage(),/No tickets match/);assert.match(api.ticketsPage(),/Past task/);
api.setFilter('personalStage','all');assert.match(api.myTicketsPage(),/Production brief/);assert.doesNotMatch(api.myTicketsPage(),/Past task/);
api.setFilter('personalSearch','<unsafe>');assert.doesNotMatch(api.myTicketsPage(),/<unsafe>/);
api.setFilter('q','Real brief');api.clearFilters(true);assert.match(api.myTicketsPage(),/Production brief/);assert.doesNotMatch(api.ticketsPage(),/Production brief/);api.clearFilters();
api.setDayScope('Requested by me');assert.match(api.myDay(),/Verify copy/);assert.doesNotMatch(api.myDay(),/Production brief|Past task/);api.setDayScope('My work');
const appSource=readFileSync('src/app.js','utf8');
const block=(a,b)=>{const i=appSource.indexOf(a),j=appSource.indexOf(b,i+1);assert.ok(i>=0&&j>i);return appSource.slice(i,j)};
let quotaAccess=0,reads=[];
const report={creators:[{id:'c'}],accounts:[{id:'a',creator_id:'c'},{id:'b',creator_id:'left'}],rows:[{account_id:'a',creator_id:'c',target:3,observed:4},{account_id:'a',creator_id:'c',target:5,observed:null},{account_id:'b',creator_id:'left',target:11,observed:10}],counts:[{account:'a',n:4},{account:'b',n:42}],through:'2027-01-01'};
const weekly=Function('signedIn','hubUid','hubLevel','hubRpc','livePanel','btn','esc',block('function mondayHub(','const wkType=')+block('function summarizeWorkWeek(','function hubOverview(')+';return {summarizeWorkWeek,overviewQuotas,workWeekCard}')(transport.signedIn,()=>uid,()=>quotaAccess,async(name,args)=>{reads.push({name,args});return report},(key,request,paint)=>{request().then(paint);return ''},(label,action)=>action+label,String);
assert.equal(weekly.overviewQuotas(),'');assert.equal(reads.length,0);quotaAccess=1;
const summary=weekly.summarizeWorkWeek(report);assert.equal(summary.total,8);assert.equal(summary.accounts,1);assert.equal(summary.creators,1);assert.equal(summary.posts,4);assert.equal(summary.tracked,1);
assert.match(weekly.workWeekCard('2026-12-28',false,summary),/1 of 1 tracked targets met/);assert.match(weekly.workWeekCard('2026-12-28',false,summary),/1 awaiting results/);
assert.doesNotMatch(weekly.workWeekCard('2027-01-04',true,summary),/met|verified posts|awaiting/);
assert.match(weekly.workWeekCard('2027-01-04',true,null),/unavailable/);
weekly.overviewQuotas();assert.equal(reads.length,2);assert.equal(Date.parse(reads[1].args.p_week)-Date.parse(reads[0].args.p_week),7*86400000);assert.ok(reads.every(r=>r.name==='ccm_hub_week'&&r.args.p_data===null&&r.args.p_module==='quotas'));

records=[ticket];await api.retry();assert.match(api.overview(),/Real brief/);assert.match(api.overview(),/Kanban/);assert.doesNotMatch(api.myDay(),/Real brief/);
const actions=()=>mod.ticketActions(ticket);
assert.match(actions(),/Assign owner/);assert.doesNotMatch(actions(),/Acknowledge|Verify and close/);
await api.openTicket(ticket.id);assert.match(api.detail(),/&lt;unsafe&gt;/);assert.doesNotMatch(api.detail(),/<unsafe>/);
await api.handleCommand('assign');assert.match(modal.innerHTML,/Worker/);

// Department membership and action checks use in-memory staff only.
const changes=[];
transport.departmentMemberInsert=async record=>{changes.push({...record});members.push({...record})};
transport.departmentMemberUpdate=async(id,user,patch)=>{changes.push({...patch});Object.assign(members.find(m=>m.department_id===id&&m.user_id===user),patch)};
const teamForm=(d='content',u='worker',r='agent')=>{submit={};alert={};form={dataset:{},elements:{department_id:{value:d},user_id:{value:u},role:{value:r}},querySelector:q=>q.startsWith('button')?submit:alert}};
const sendTeam=async()=>{const submit=()=>form.onsubmit({preventDefault(){}});await Promise.all([submit(),submit()])};
assert.match(api.departmentsView(),/Unstaffed/);assert.match(api.departmentsView(),/data-tk-owner="t1"/);
staff[1].enabled=false;assert.match(api.departmentsView(),/Set up your first department/);assert.doesNotMatch(api.departmentsView(),/data-tk-dept-add/);staff[1].enabled=true;
teamForm('content','reviewer');api.addDepartmentMemberForm('content');assert.match(modal.innerHTML,/value="agent"/);assert.doesNotMatch(modal.innerHTML,/value="member"|value="reviewer"/);await sendTeam();assert.equal(changes.length,0);
teamForm();api.addDepartmentMemberForm('content');await sendTeam();assert.deepEqual(changes,[{department_id:'content',user_id:'worker',role:'agent',enabled:true}]);
assert.match(api.departmentsView(),/1 member/);assert.doesNotMatch(api.departmentsView(),/data-tk-dept-add/);
teamForm('content','worker','hod');api.addDepartmentMemberForm('content','worker');await sendTeam();assert.deepEqual(changes[1],{role:'hod'});
ticket.owner_id='worker';await api.toggleMember('content','worker','0');assert.equal(changes.length,2);
ticket.owner_id=null;await api.toggleMember('content','worker','0');assert.deepEqual(changes[2],{enabled:false});assert.match(api.departmentsView(),/Reinstate/);await api.toggleMember('content','worker','1');assert.deepEqual(changes[3],{enabled:true});
const dispatch=async(action,payload,id)=>{form={dataset:{},querySelector:q=>q.startsWith('button')?submit:alert};inputs=payload;await api.handleCommand(action,id);assert.equal(typeof form.onsubmit,'function');await sendTeam()};
await dispatch('assign',{owner_id:'reviewer'},ticket.id);assert.equal(sent.length,0);
await dispatch('assign',{owner_id:'worker'},ticket.id);assert.deepEqual(sent.pop(),['t1',1,'assign',{owner_id:'worker'}]);
role='department';uid='worker';assert.match(api.departmentsView(),/data-tk-owner/);assert.doesNotMatch(api.departmentsView(),/data-tk-dept-edit|data-tk-dept-add|Open Staff/);
members[0].role='agent';assert.doesNotMatch(api.departmentsView(),/data-tk-owner/);assert.match(actions(),/Assign to me/);await dispatch('claim',{});assert.deepEqual(sent.pop(),['t1',1,'assign',{owner_id:'worker'}]);
role='ccm';uid='reviewer';assert.doesNotMatch(api.departmentsView(),/data-tk-owner|Open Staff|data-tk-dept-add|data-tk-member-toggle/);await api.toggleMember('content','worker','0');assert.equal(changes.length,4);
const cmSource=readFileSync('src/creator-master.js','utf8');assert.match(cmSource,/select\('role',\[[^\]]*'department'/);assert.match(cmSource,/select\("role",\[[^\]]*"department"/);
console.log('Department setup, owner eligibility, reassignment controls, self-claim and role checks passed');

role='ccm';uid='other';delegations=[{ticket_id:'t1',to_user_id:uid,starts_at:iso(-15),ends_at:iso(10)}];await api.retry();
assert.equal(api.myDay().split('Real brief').length,2);assert.match(api.myTicketsPage(),/Real brief/);assert.match(actions(),/Set follow-up/);
delegations[0].ends_at=iso(-1);assert.doesNotMatch(api.myDay(),/Real brief/);assert.equal(actions().includes('Set follow-up'),false);
role='department';uid='worker';members=[{user_id:uid,department_id:'tech',enabled:true},{user_id:uid,department_id:'content',enabled:true}];await api.retry();
assert.match(actions(),/Acknowledge/);assert.doesNotMatch(actions(),/Start work/);assert.doesNotMatch(api.ticketsPage(),/data-tk-new/);assert.doesNotMatch(api.overview(),/View request history/);
const submitAction=async(a,v)=>{form={dataset:{},elements:{confirmed:{checked:true}},querySelector:q=>q.startsWith('button')?submit:alert};inputs=v;await api.handleCommand(a);assert.equal(typeof form.onsubmit,'function');const send=()=>form.onsubmit({preventDefault(){}});await Promise.all([send(),send()])};
await submitAction('ack',{});assert.equal(sent.length,1);assert.deepEqual(sent[0],['t1',1,'transition',{status:'Acknowledged'}]);
ticket.owner_id='someone';assert.doesNotMatch(actions(),/Acknowledge/);ticket.owner_id=uid;ticket.status='Acknowledged';assert.match(actions(),/Start work/);
ticket.status='Blocked';assert.match(actions(),/Start work/);assert.doesNotMatch(actions(),/Submit for review/);ticket.actioned_at=iso(-1);assert.match(actions(),/Resume work/);assert.match(actions(),/Submit for review/);
ticket.status='Ready for Review';assert.doesNotMatch(actions(),/Verify and close/);uid='reviewer';role='ccm';assert.match(actions(),/Record creator approval/);assert.doesNotMatch(actions(),/Verify and close/);
ticket.creator_approved_at=iso(-1);assert.match(actions(),/Verify and close/);await submitAction('verify',{confirmed:'on'});assert.deepEqual(sent.at(-1),['t1',1,'verify',{confirmed:true}]);ticket.status='Completed';assert.equal(actions(),'');assert.doesNotMatch(api.myDay(),/Real brief/);
api.setFilter('personalSearch','private');api.reset();assert.equal(s.personalSearch,'');assert.equal(s.tickets.length,0);assert.equal(s.history.length,0);assert.equal(s.coverage.length,0);
console.log('Workspace checks passed for admin, owner, CCM, handovers, history and closure');

// Internal accountability tests use local ticket fixtures only.
role='admin';uid='me';members=[{user_id:'worker',department_id:'content',role:'hod',enabled:true}];delegations=[];
const dueSoon={...ticket,id:'phaseF',title:'Review <alert>',priority:'High',status:'In Progress',due_at:iso(235),follow_up_at:iso(360),owner_id:'worker',requester_id:'reviewer',escalation_minutes:240,acknowledged_at:iso(-60),actioned_at:iso(-40),resolution_due_at:iso(235),verified_at:null};
records=[dueSoon];await api.retry();
assert.match(api.overview(),/Deadline approaching/);assert.doesNotMatch(api.overview(),/<alert>/);
assert.doesNotMatch(api.myDay(),/Review &lt;alert&gt;/);api.setDayScope('All tickets');assert.match(api.myDay(),/1 due soon/);
dueSoon.due_at=iso(245);assert.doesNotMatch(api.notificationsView(),/Deadline approaching/);
dueSoon.priority='Critical';dueSoon.escalation_minutes=60;assert.match(api.overview(),/Management review/);assert.match(api.myDay(),/1 critical/);
dueSoon.priority='Normal';dueSoon.due_at=iso(-65);role='department';uid='worker';await api.retry();
assert.match(api.departmentsView(),/Department head review/);assert.doesNotMatch(api.notificationsView(),/data-tk-scan/);
role='admin';uid='me';dueSoon.due_at=iso(-125);await api.retry();assert.match(api.departmentsView(),/Management escalation/);
role='ccm';uid='reviewer';dueSoon.due_at=iso(30);dueSoon.status='Ready for Review';dueSoon.creator_approved_at=null;await api.retry();api.setDayScope('My work');
assert.match(api.myDay(),/Creator approval needed/);assert.doesNotMatch(api.myDay(),/Verify and close/);dueSoon.creator_approved_at=iso(-1);assert.match(api.myDay(),/Verify and close/);
s.notifications=[{id:'msg1',ticket_id:'phaseF',recipient_id:'reviewer',created_at:iso(-1),events:{event_type:'hub_reminder',detail:{signals:{verify:'stamp'},level:0}}},{id:'msg2',ticket_id:'phaseF',recipient_id:'reviewer',created_at:iso(-2),events:[{event_type:'hub_reminder',detail:{signals:{},level:2,stages:['action']}}]},{id:'private-msg',recipient_id:'other'}];
api.setNotifFilter('Reminders');assert.match(api.notificationsView(),/CCM verification needed/);assert.doesNotMatch(api.notificationsView(),/private-msg|Level 2/);
api.setNotifFilter('Overdue tickets');assert.match(api.notificationsView(),/Action overdue · Level 2/);
dueSoon.status='Completed';assert.doesNotMatch(api.notificationsView(),/Current priorities/);assert.doesNotMatch(api.myDay(),/Review &lt;alert&gt;/);
api.reset();console.log('Internal alerts, deadlines, department heads, management, verification, scope and completion passed');
