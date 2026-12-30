// Phase 7C: pure suggestion engine for intelligent social account mapping.
// No DOM, no network — tests exercise these functions directly.
// Suggestions are advisory only: nothing here assigns anything, and low or
// ambiguous results are flagged so they can never be bulk-approved.

const norm=s=>String(s||"").toLowerCase().replace(/@/g," ").replace(/[^a-z0-9]+/g," ").trim();
const words=s=>norm(s).split(" ").filter(Boolean);

function creatorName(creators,id){return (creators.find(c=>c.id===id)||{}).display_name||"another creator"}

// Advisory match between one account and the active creators. Returns
// {creator,creatorName,confidence:"high"|"medium"|"low",explanation,alternatives} or null.
export function suggestForAccount(account,creators,openRejections){
 if(!account||account.creator_id)return null;
 const rejected=new Set((openRejections||[]).filter(r=>r.account_id===account.id).map(r=>r.proposed_creator_id));
 const name=norm(account.source_profile_name);
 const handle=norm(account.handle);
 const nameWords=words(name);
 const candidates=[];
 for(const c of creators||[]){
  if(c.archived_at||c.status!=="active")continue;
  if(rejected.has(c.id))continue;
  const cn=norm(c.display_name);
  if(!cn)continue;
  const cnWords=words(cn);
  let score=0,why="";
  if(name&&cn===name){score=100;why='Display name exactly matches the imported name "'+account.source_profile_name+'".'}
  else if(handle&&cn===handle){score=95;why="Display name exactly matches the account handle."}
  else if(nameWords.length>1&&cnWords.join(" ")===nameWords.join(" ")){score=90;why="Display name matches the imported name word for word."}
  else if(name&&name.length>=3&&cn.length>=3&&(cn.includes(name)||name.includes(cn))){score=70;why='Imported name "'+account.source_profile_name+'" and the creator name contain each other.'}
  else if(handle&&handle.length>=3&&cn.length>=3&&(cn.includes(handle)||handle.includes(cn))){score=65;why="Account handle and creator name contain each other."}
  else if(nameWords.length&&cnWords.length&&cnWords.every(w=>w.length>2)&&nameWords.some(w=>cnWords.includes(w))){score=40;why='Shares a name word with "'+account.source_profile_name+'".'}
  if(score)candidates.push({creator:c.id,name:c.display_name,score,why});
 }
 if(!candidates.length)return null;
 candidates.sort((a,b)=>b.score-a.score);
 const best=candidates[0];
 const ties=candidates.filter(x=>x.score===best.score);
 let confidence,explanation=best.why;
 if(best.score>=90&&ties.length===1)confidence="high";
 else if(best.score>=65&&ties.length===1)confidence="medium";
 else confidence="low";
 if(confidence!=="high"&&ties.length>1)explanation="More than one creator matches equally ("+ties.map(t=>t.name).join(", ")+"). Review manually.";
 return {creator:best.creator,creatorName:best.name,confidence,explanation,
  alternatives:candidates.slice(1,4).map(a=>({creator:a.creator,name:a.name,score:a.score}))};
}

// Review signals for one account: duplicates, username changes, wrong-creator risks.
export function accountSignals(account,accounts,creators){
 const s=[];
 if(!account)return s;
 const h=norm(account.handle);
 const dup=(accounts||[]).filter(a=>!a.archived_at&&a.id!==account.id&&a.platform===account.platform&&norm(a.handle)===h);
 if(dup.length){
  const others=dup.filter(a=>a.creator_id&&a.creator_id!==account.creator_id);
  if(others.length)s.push({kind:"conflict",detail:"Handle conflict: the same handle is assigned to "+[...new Set(others.map(o=>creatorName(creators,o.creator_id)))].join(", ")+"."});
  else s.push({kind:"duplicate",detail:"Duplicate: another account shares this handle on "+account.platform+"."});
 }
 if(account.current_handle&&norm(account.current_handle)!==norm(account.handle))s.push({kind:"username_change",detail:"Username changed since import: was "+account.handle+", now "+account.current_handle+"."});
 if(account.creator_id){
  const c=(creators||[]).find(x=>x.id===account.creator_id);
  if(!c||c.archived_at||c.status!=="active")s.push({kind:"wrong_creator",detail:"Mapped to an inactive or archived creator — reassign to an active creator."});
 }
 return s;
}

// Four review queues plus suggested/pending/rejected working sets. Every entry is
// {account, signals, suggestion?, rejection?}. Rejected accounts keep a restoration
// record; the account itself is never deleted or archived by this module.
export function buildQueues(accounts,creators,rejections){
 const open=(rejections||[]).filter(r=>!r.restored_at);
 const openByAccount=new Map();
 for(const r of open)if(!openByAccount.has(r.account_id))openByAccount.set(r.account_id,r);
 const q={suggested:[],ambiguous:[],unmatched:[],pending:[],conflicting:[],verified:[],rejected:[]};
 for(const a of (accounts||[]).filter(a=>!a.archived_at)){
  const signals=accountSignals(a,accounts,creators);
  const rejection=openByAccount.get(a.id);
  if(rejection){q.rejected.push({account:a,signals,rejection});continue}
  if(signals.length){q.conflicting.push({account:a,signals,suggestion:suggestForAccount(a,creators,open)});continue}
  if(a.creator_id){(a.mapping_verified_at?q.verified:q.pending).push({account:a,signals,suggestion:null});continue}
  const s=suggestForAccount(a,creators,open);
  if(!s)q.unmatched.push({account:a,signals,suggestion:null});
  else if(s.confidence==="low")q.ambiguous.push({account:a,signals,suggestion:s});
  else q.suggested.push({account:a,signals,suggestion:s});
 }
 return q;
}
