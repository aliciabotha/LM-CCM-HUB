// Read-only user-authenticated transport. No service role key, secret, or password persistence.
import {config} from './supabase-config.js';
let token=null;
export const configured=()=>/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(config.url)&&config.key.startsWith('sb_publishable_');
export const signedIn=()=>Boolean(token);
export async function login(email,password){
 if(!configured())throw Error('Configure the publishable key in Bolt before connecting.');
 const r=await fetch(config.url+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:config.key,'Content-Type':'application/json'},body:JSON.stringify({email,password})});
 if(!r.ok)throw Error('Sign-in failed. Confirm your staging account and credentials.');const d=await r.json();token=d.access_token;
 if(!token)throw Error('No authenticated session returned.');
}
export function disconnect(){token=null}
async function all(table,columns,order){
 if(!token)throw Error('Sign in to the staging database first.');
 const result=[];
 for(let offset=0;;offset+=1000){
  const qs=new URLSearchParams({select:columns,order,offset:String(offset),limit:'1000'});
  const r=await fetch(config.url+'/rest/v1/'+table+'?'+qs,{headers:{apikey:config.key,Authorization:'Bearer '+token}});
  if(!r.ok)throw Error('Read denied or unavailable; verify staging RLS and staff membership.');const rows=await r.json();
  result.push(...rows);if(rows.length<1000)break;
 }
 return result;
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
