// One provider request per durable step. No raw provider error/body in progress logs.
// Caller must be the authenticated edge worker; SQL RPCs are service-role only.
const validId = id => typeof id==='string' && /^\d{1,20}$/.test(id);
const idOf = row => {
  if(typeof row?.id==='number' && !Number.isSafeInteger(row.id)) throw Error('Unsafe provider identifier');
  const id=String(row?.id??'');if(!validId(id))throw Error('Invalid provider identifier');return id;
};
const initial=()=>({phase:'tags',cursor:null,seenCursors:[],rows:[],tags:[],sequences:[],lists:[],stats:[],filters:[],statRefs:[],index:0});
export function nextRequest(checkpoint){
  const s=checkpoint?.phase?checkpoint:initial();
  if(s.phase==='tags'||s.phase==='sequences')return {mode:s.phase==='tags'?'scripts_tags':'scripts_sequences',payload:{cursor:s.cursor,limit:100}};
  if(s.phase==='lists'){const f=s.filters[s.index];return {mode:'scripts_list',payload:{filter_type:f.type,filter_id:f.id,cursor:s.cursor,limit:100}}}
  if(s.phase==='stats'){const f=s.statRefs[s.index];return {mode:'scripts_stats',payload:{stats_kind:f.kind,ref_id:f.id}}}
  if(s.phase==='done')return null;
  throw Error('Invalid checkpoint phase');
}
function advance(s){
  if(s.phase==='tags'){s.tags=s.rows.map(r=>({id:idOf(r),name:String(r.tagName??r.name??''),description:String(r.description??'')}));s.phase='sequences'}
  else if(s.phase==='sequences'){
    s.sequences=s.rows.map(r=>({id:idOf(r),name:String(r.name??r.sequenceName??'')}));
    s.filters=[...s.tags.map(x=>({type:'TAG',...x})),...s.sequences.map(x=>({type:'SEQUENCE',...x}))];
    s.phase=s.filters.length?'lists':'done';s.index=0;
  }else if(s.phase==='lists'){
    const f=s.filters[s.index];
    s.lists.push({filter_type:f.type,filter_id:f.id,items:s.rows,complete:true,fetched_at:new Date().toISOString()});
    if(++s.index>=s.filters.length){
      s.statRefs=[...s.tags.map(x=>({kind:'tag',id:x.id})),...new Set(s.lists.flatMap(x=>x.items.map(idOf)))].map(x=>typeof x==='string'?{kind:'script',id:x}:x);
      s.phase=s.statRefs.length?'stats':'done';s.index=0;
    }
  }
  s.rows=[];s.cursor=null;s.seenCursors=[];
}
export function accept(checkpoint,body){
  const s=structuredClone(checkpoint?.phase?checkpoint:initial());
  if(s.phase==='stats'){
    const f=s.statRefs[s.index],d=body?.data;
    if(!d||typeof d!=='object'||Array.isArray(d))throw Error('Missing statistics');
    const fields={send_count:'sendCount',pay_used_count:'payUsedCount',purchase_count:'purchaseCount',revenue_cents:'revenueAmount'};
    const result={kind:f.kind,ref_id:f.id,fetched_at:new Date().toISOString()};
    for(const [k,v] of Object.entries(fields)){const n=d[v];if(!Number.isSafeInteger(n)||n<0)throw Error('Missing or invalid statistic');result[k]=n}
    s.stats.push(result);if(++s.index>=s.statRefs.length)s.phase='done';return s;
  }
  if(!Array.isArray(body?.rows)||body.pagination_state!=='determined'||typeof body.has_more!=='boolean')throw Error('Indeterminate pagination');
  const next=body.next_cursor;
  if(body.has_more && (typeof next!=='string'||!next||s.seenCursors.includes(next)))throw Error('Missing or repeated cursor');
  const seen=new Set(s.rows.map(idOf));for(const row of body.rows){const id=idOf(row);if(!seen.has(id)){s.rows.push(row);seen.add(id)}}
  if(s.rows.length>50000 || s.seenCursors.length>=500)throw Error('Provider page safety limit reached');
  if(body.has_more){s.cursor=next;s.seenCursors.push(next)}else advance(s);
  return s;
}
export async function tick(admin,call,accounts=null,{maxSteps=8,maxMs=25000}={}){
  const began=Date.now();let steps=0;
  while(steps<maxSteps && Date.now()-began<maxMs){
    const {data:job,error}=await admin.rpc('ccm_scripts_queue_claim',{p_accounts:accounts});if(error)throw Error('Queue claim failed');if(!job)break;
    const req=nextRequest(job.checkpoint);let cp=job.checkpoint,reason=null,permanent=false;
    try{
      if(req){const res=await call(req.mode,job.account_id,req.payload);if(!res){reason='Missing provider configuration';permanent=true}
        else if(!res.ok){reason='Provider HTTP '+res.status;permanent=[400,401,403,404].includes(res.status)}
        else cp=accept(cp,await res.json());}
    }catch{reason='Incomplete provider response';}
    const {data:saved,error:commitError}=await admin.rpc('ccm_scripts_queue_commit',{p_day:job.run_date,p_account:job.account_id,p_lease:job.lease,p_checkpoint:cp,p_complete:cp?.phase==='done',p_error:reason,p_permanent:permanent});
    if(commitError||!saved)throw Error('Queue checkpoint not committed');
    steps++;if(reason)break;
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  return {steps};
}
