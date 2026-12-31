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