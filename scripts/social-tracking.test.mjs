import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// Isolate the profile panel with fake reads and a minimal DOM. No external requests.
const code=readFileSync('src/creator-profile-ppv.js','utf8');
const target={}, root={querySelector:q=>q==='[data-st-results]'?target:null,querySelectorAll:()=>[]};
const doc={querySelector:()=>root};
const id='11111111-1111-1111-1111-111111111111';
let signed=true,fail=false,empty=false;
const links=['Instagram','X','Twitch','twitch'].map((platform,i)=>({id:String(i),platform,label:'Label '+i,url:'https://onlyfans.com/test/c'+i,account_type:i?'free':'main',metadata_as_of:'2026-12-30',imported_at:'2026-12-31',service_type:'DFY',account_status:i?'Active':null,ccm_sheet_socials:[{profile_url:'https://example.org/test'+i,handle:'name'+i}]}));
const daily=links.flatMap(l=>Array.from({length:60},(_,i)=>({observed_on:'2026-'+(i<30?'11':'12')+'-'+String(i%30+1).padStart(2,'0'),link_id:l.id,daily_rev:i<30?1:2,daily_clicks:3,daily_subs:0})));
const t={signedIn:()=>signed,mcAll:async(table,cols,order,filters)=>{if(fail)throw Error('denied');if(table==='ccm_sheet_links'){assert.equal(filters.creator_id,'eq.'+id);return empty?[]:links}assert.equal(table,'ccm_sheet_daily');assert.equal(filters.link_id,'in.(0,1,2,3)');assert.ok(filters.and.includes('2026-11-01'));return daily}};
const build=new Function('t','document',code.split(String.fromCharCode(10)).find(l=>l.startsWith('const esc='))+';'+code.slice(code.indexOf('function createSocialTracking('))+';return createSocialTracking()');
const panel=build(t,doc),tick=()=>new Promise(r=>setTimeout(r,5));
const click=(st,val)=>root.onclick({target:{closest:()=>({dataset:{st,val}})}});
const search=value=>root.oninput({target:{dataset:{stField:'q'},value}});
assert.ok(panel.panel(id));await tick();assert.ok(root.innerHTML.includes('Socials'));assert.ok(target.innerHTML.includes('$240.00'));assert.ok(target.innerHTML.includes('Up 100.0%'));assert.ok(target.innerHTML.includes('MAIN'));assert.ok(target.innerHTML.includes('FREE'));
click('network','Twitch');assert.ok(target.innerHTML.includes('2 of 4'));click('network','Instagram');assert.ok(target.innerHTML.includes('3 of 4'));search('@name0');assert.ok(target.innerHTML.includes('$60.00'));search('nothing');assert.ok(target.innerHTML.includes('No links match'));click('clear');search('twitter');assert.ok(target.innerHTML.includes('1 of 4'));search('test/c3');assert.ok(target.innerHTML.includes('Label 3'));click('sort','2');assert.ok(target.innerHTML.includes('aria-sort="descending"'));
panel.reset();empty=true;panel.panel(id);await tick();assert.ok(root.innerHTML.includes('No verified'));panel.reset();fail=true;panel.panel(id);await tick();assert.ok(root.innerHTML.includes('Retry'));signed=false;assert.equal(panel.panel(id),'');console.log('Social tracking panel checks passed');
// Test weekly social history with isolated sessions and synthetic data.
{
 const source=readFileSync('src/app.js','utf8'),fragment=source.slice(source.indexOf('const ssHeadings='));
 let Week,active=true,who='staff',allow=false;const calls=[];
 const weeks=['28','21','14','07'].map((d,i)=>({week_start:'2026-12-'+d,kpi_week:'Week '+(52-i),posts:i+1,impressions:null,engagements:0,missing_impressions:1}));weeks.push({week_start:'2026-11-30',kpi_week:'Week 48'});
 const data={weeks,options:{platform:['Instagram','X'],last:'2026-12-31'},posts:[],count:0};
 class Element{constructor(creator){this.id=creator;this.isConnected=true;this.classList={add(){}}}getAttribute(){return this.id}querySelector(){return null}}
 const deps={HTMLElement:Element,document:{addEventListener(){}},customElements:{get:()=>null,define:(key,C)=>{Week=C}},signedIn:()=>active,hubUid:()=>who,routeAllowed:()=>allow,hubRpc:async(name,params)=>{calls.push([name,params]);return data}};
 const ss=new Function(...Object.keys(deps),code.split(String.fromCharCode(10)).find(l=>l.startsWith('const esc='))+';'+fragment+';return {ssDetails,ssView,ssWeeks}')(...Object.values(deps));
 const view=ss.ssView({data,filters:{},all:false,open:false});assert.match(view,/Week 52 · Partial/);assert.match(view,/Week 49/);assert.doesNotMatch(view,/Week 48/);assert.match(view,/All 5 weeks/);assert.match(view,/—/);assert.match(ss.ssWeeks(data,{},true),/Week 48/);
 const fields=Array(27).fill('');fields[3]='javascript:alert(1)';fields[14]='<img onerror=bad>';fields[15]='https://example.org/post';const detail=ss.ssDetails({cells:fields,source_row:5});assert.doesNotMatch(detail,/href="javascript:|<img/);assert.ok(detail.includes('href="https://example.org/post'));assert.match(detail,/Row 5/);
 const globalPanel=new Week(null);globalPanel.connectedCallback();assert.equal(calls.length,0);
 const profilePanel=new Week(id);profilePanel.connectedCallback();await tick();assert.equal(calls[0][0],'ccm_tracking_history');assert.equal(calls[0][1].p_creator,id);assert.match(profilePanel.innerHTML,/Weekly social history/);
 const other=new Week('22222222-2222-2222-2222-222222222222');other.connectedCallback();await tick();assert.equal(profilePanel.valid(),false);assert.equal(calls[1][1].p_creator,other.id);who='different';assert.equal(other.valid(),false);
 allow=true;globalPanel.connectedCallback();await tick();assert.equal(calls.at(-1)[1].p_creator,null);active=false;assert.equal(globalPanel.valid(),false);
 assert.match(code,/ccm-social-weeks data-creator/);assert.match(readFileSync('src/link-health-live.js','utf8'),/<ccm-social-weeks>/);
 console.log('Weekly social history, labels, detail safety and creator isolation passed');
}

// Creator 360 integration with isolated session, calendar and revenue fixtures.
{
 const source=file=>readFileSync('src/'+file+'.js','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
 const photos=source('creator-photos'),map=new Map(),handlers=[];
 const renderPhoto=new Function('headerMap','headerError','headerTime','currentRole',photos.slice(0,photos.indexOf('function validUrl'))+photos.slice(photos.indexOf('function profileBody'),photos.indexOf('function mainProfileHeader'))+';return profileBody')(map,false,0,()=> 'ccm');
 assert.ok(renderPhoto(id,'Test').includes('data-creator-photo="'+id+'"'));
 map.set(id,{name:'A <Sample>',handle:'test',subscription_price:10,photo_jpeg:'fixture',ccm:'Assigned'});
 const header=renderPhoto(id,'Test');assert.match(header,/data-creator-photo=/);assert.match(header,/width:68px/);assert.match(header,/&lt;Sample&gt;/);assert.doesNotMatch(header,/data-header-edit/);
 const dom={addEventListener(k,f){if(k==='click')handlers.push(f)},querySelector:()=>null};
 const factory=new Function('document','t','ppvMonthly','queueMicrotask',source('creator-profile-ppv')+';return createCreatorProfilePpv')(dom,{signedIn:()=>true},()=>'<div>Monthly</div>',()=>{});
 const ui=factory({});ui.setHelpers({kpi:(label,value)=>label+' '+value,table:()=>''});
 const parts={header,calendar:'Calendar contents',weekly:'Week contents',requests:'Request contents',tickets:'Ticket contents',revenue:'Sales contents',team:'Team contents'};
 const html=ui.dashboard(id,[],parts);assert.equal((html.match(/data-v360-pane=/g)||[]).length,6);
 for(const tag of ['data-creator-photo','Calendar contents','Week contents','Request contents','Ticket contents','Sales contents','Team contents','data-cpp-tech-body','data-cpp-scripts-body','ccm-social-weeks','data-cpp-ppv-body'])assert.ok(html.includes(tag),tag);
 const overview=html.split('data-v360-pane="overview"')[1].split('data-v360-pane="sales"')[0];
 for(const name of ['Revenue (unlock events)','Purchases','Mass messages','Sends'])assert.ok(overview.includes(name),name);
 const panes=['overview','scripts'].map(v360Pane=>({dataset:{v360Pane}}));
 const panel={dataset:{v360:id},querySelectorAll:sel=>sel.includes('pane')?panes:[]};
 const button={dataset:{v360Tab:'scripts'},closest:()=>panel};
 ui.state.search='filter';handlers.forEach(fn=>fn({target:{closest:sel=>sel==='[data-v360-tab]'?button:null}}));assert.equal(panes[0].hidden,true);assert.equal(panes[1].hidden,false);
 assert.match(ui.dashboard(id,[],parts),/data-v360-tab="scripts" aria-pressed="true"/);assert.equal(ui.state.search,'filter');
 const other=ui.dashboard('22222222-2222-2222-2222-222222222222',[],{header:'Second'});assert.equal(ui.state.search,'');assert.match(other,/data-v360-tab="overview" aria-pressed="true"/);assert.doesNotMatch(other,/data-v360-revenue|data-v360-pane="team"|data-v360-pane="requests"/);
 const rev=source('revenue-performance');const summary=new Function(rev.slice(0,rev.indexOf('function draw('))+';return profileRevenueSummary')();
 const accounts=[{id:1,source_name:'Main'},{id:2,source_name:'Other'}];
 const days=accounts.flatMap(a=>[1,2,3,4].map(n=>({account_id:a.id,day:'2026-12-0'+n,endpoint:'transactions',summary:{sales_basis:'booked_v2',currencies:{USD:{gross:100*n}}}})));
 const report=()=>summary({accounts,days,from:'2026-12-03',to:'2026-12-05',previous_from:'2026-12-01'},{currency:'USD'});
 assert.match(report(),/14\.00/);assert.match(report(),/v360-chart/);assert.match(report(),/Main/);assert.match(report(),/Other/);days.pop();assert.doesNotMatch(report(),/v360-chart/);assert.match(report(),/Partial/);
 console.log('Creator 360 photos, six tabs, PPV, filters, creator isolation and revenue coverage passed');
}

// Live data quality and reporting regressions. No credentials or network calls.
{
 const source=readFileSync('src/app.js','utf8');
 const section=(from,to)=>source.slice(source.indexOf(from),source.indexOf(to,source.indexOf(from)));
 const helper=section('function qualityAllowed()', 'function showQuality()')+section('function wkObserved(', 'function wkProgress(');
 let role='ccm',uid='staff';
 const {qualityAllowed,qualityReport,qualityMatches,wkObserved}=new Function('signedIn','currentRole','hubUid',code.split('\n').find(l=>l.startsWith('const esc='))+';'+helper+';return {qualityAllowed,qualityReport,qualityMatches,wkObserved}')(()=>!!uid,()=>role,()=>uid);
 assert.equal(qualityAllowed(),false);role='admin';assert.equal(qualityAllowed(),true);uid=null;assert.equal(qualityAllowed(),false);
 const matches=[{creator:'<img src=x>',handle:'test1',platform:'Instagram',reason:'Needs confirmation'},{creator:'Beta',handle:'two',reason:'No directory account'}];
 const html=qualityReport({checked:'2027-01-01T00:00:00Z',failures:[{display_name:'<img>',scripts:'HTTP 502'}],matches,calendar:null});
 assert.match(html,/HTTP 502/);assert.doesNotMatch(html,/<img/);assert.match(html,/02:00/);
 const filtered=qualityMatches(matches,'@TEST1','Needs confirmation');assert.match(filtered,/1 of 2 accounts/);assert.doesNotMatch(filtered,/Beta/);
 const report={counts:[{account:'abc',kind:'reel',n:3},{account:'abc',kind:'image',n:2},{account:'other',n:12}]};
 assert.equal(wkObserved(report,[{id:'abc'}]),'5 observed posts');assert.equal(wkObserved(report,[]),'Needs mapping');assert.match(wkObserved(report,[{id:'unknown'}]),/No verified posts reported/);
 const dates=source.split('\n').filter(l=>/^const ss(Day|Date)=/.test(l.trim())).join('\n');
 const period=new Function(dates+';'+section('function ssRange(', 'function ssWeeks(')+';return ssPeriod')();
 assert.deepEqual(period('2026-12-28',{last:'2027-01-03'},{}),{title:'28 Dec 2026 – 3 Jan 2027',partial:false});
 assert.deepEqual(period('2027-01-04',{last:'2027-01-08'},{from:'2027-01-06'}),{title:'6 Jan – 8 Jan 2027',partial:true});
 console.log('Admin visibility, safe rendering, account isolation and year boundaries passed');
}
