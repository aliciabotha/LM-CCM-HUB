// Secure ticket attachments: private ccm-ticket-evidence bucket via reserve/upload/finalize RPCs.
// No public URLs, no overwrite, no delete. Pending uploads are kept separate from completed evidence.
import * as t from './supabase-historical.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v?new Date(v).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
const hooks={toast:null,onChange:null};
function R(){if(hooks.onChange)hooks.onChange()}
function toast(msg){if(hooks.toast)hooks.toast(msg)}
function friendly(err){
 let m=String(err&&err.message||err||"");
 if(/Unsupported attachment type/.test(m))return "This file type is not allowed.";
 if(/between 1 byte and 50 MB/.test(m))return "Files must be 50 MB or smaller.";
 if(/Conflict: reload/.test(m))return "Ticket changed while uploading — retry to use the latest version.";
 if(/Ticket not found or attachment access denied/.test(m))return "Your role cannot attach files to this ticket.";
 if(/Upload not found/.test(m))return "The file never reached storage. Retry the upload.";
 if(/size or content type does not match/.test(m))return "The stored file does not match the reservation. Retry.";
 if(/Too many pending/.test(m))return "Too many pending uploads on this ticket. Finish or let them expire first.";
 if(/Invalid filename/.test(m))return "This filename is not allowed.";
 if(/permission denied|42501|access denied/i.test(m))return "Your role does not allow this action.";
 return "The upload could not be completed. Retry.";
}
function typeLabel(mime){
 const map={'image/jpeg':"Image",'image/png':"Image",'image/webp':"Image",'image/gif':"Image",'application/pdf':"PDF",'text/plain':"Text",'text/csv':"CSV",'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':"Spreadsheet",'application/vnd.openxmlformats-officedocument.wordprocessingml.document':"Document",'video/mp4':"Video",'video/quicktime':"Video"};
 return map[mime]||mime||"File";
}
function fmtSize(n){
 if(!Number.isFinite(n))return "—";
 if(n<1024)return n+" B";
 if(n<1048576)return (n/1024).toFixed(1)+" KB";
 return (n/1048576).toFixed(1)+" MB";
}
const attState={ticketId:null,items:[],uploads:[],filterType:"",filterVisibility:"",blobs:[],pendingPick:[],openInProgress:false};
function findTicket(ticketId){/* injected via hooks.getTicket */}
export function createAttachments({toast:toastFn,onChange,getTicketVersion}){
 hooks.toast=toastFn||null;hooks.onChange=onChange||null;hooks.getTicketVersion=getTicketVersion||null;
 async function load(ticketId){
  attState.ticketId=ticketId;
  try{attState.items=await t.loadTicketAttachments(ticketId)||[]}
  catch(err){attState.items=[];toast(friendly(err))}
 }
 function completed(){return attState.items.filter(a=>a.uploaded_at)}
 function pendingReservations(){return attState.items.filter(a=>!a.uploaded_at)}
 function filteredCompleted(){
  return completed().filter(a=>{
   if(attState.filterType&&typeLabel(a.mime_type)!==attState.filterType)return false;
   if(attState.filterVisibility&&a.visibility!==attState.filterVisibility)return false;
   return true;
  });
 }
 function typeOptions(){return [...new Set(completed().map(a=>typeLabel(a.mime_type)))]}
 function validate(file){
  const mime=t.attachmentTypeFor(file);
  if(!mime)return "This file type is not allowed.";
  if(file.size<1||file.size>t.ATTACHMENT_MAX_BYTES)return "Files must be 50 MB or smaller.";
  return null;
 }
 async function uploadFiles(ticketId,version,files,visibility){
  for(const file of files){
   const invalid=validate(file);
   const entry={id:crypto.randomUUID(),ticketId,name:file.name,size:file.size,mime:invalid?null:t.attachmentTypeFor(file),file,visibility:visibility||"internal",progress:0,status:invalid?"error":"reserving",error:invalid,reservation:null,busy:false};
   attState.uploads.unshift(entry);R();
   if(!invalid)await runEntry(entry,version);
  }
  await load(ticketId);R();
 }
 async function runEntry(entry,version){
  if(entry.busy)return;
  entry.busy=true;entry.error=null;R();
  try{
   if(!entry.reservation){
    const rec=await t.attachmentReserve(entry.ticketId,version,entry.name,entry.mime,entry.size,entry.visibility);
    entry.reservation=rec;
   }
   entry.status="uploading";entry.progress=0;R();
   await t.attachmentUpload(entry.reservation,entry.file,p=>{entry.progress=p;R()});
   entry.status="finalizing";R();
   await t.attachmentFinalize(entry.reservation.id);
   entry.status="done";
  }catch(err){
   entry.error=friendly(err);entry.status="error";
  }finally{entry.busy=false}
  R();
 }
 async function retry(entryId){
  const entry=attState.uploads.find(x=>x.id===entryId);
  if(!entry||entry.busy)return;
  if(!entry.file){
   // Reservation may already hold the file (e.g. upload landed but finalize failed).
   if(entry.reservation){
    entry.busy=true;entry.error=null;R();
    try{await t.attachmentFinalize(entry.reservation.id);entry.status="done"}
    catch(err){entry.error="The selected file is no longer in this session. Choose the file again.";entry.status="error"}
    entry.busy=false;await load(entry.ticketId);R();
   }
   return;
  }
  // Expired reservation that may already contain the file: try finalize first, never re-upload blindly.
  if(entry.reservation&&new Date(entry.reservation.expires_at)<=new Date()){
   entry.busy=true;entry.error=null;R();
   try{await t.attachmentFinalize(entry.reservation.id);entry.status="done";entry.busy=false;await load(entry.ticketId);R();return}
   catch(err){if(!/Upload not found/.test(String(err&&err.message))){entry.error=friendly(err);entry.status="error";entry.busy=false;R();return}
    entry.reservation=null}
   entry.busy=false;
  }
  const version=hooks.getTicketVersion?hooks.getTicketVersion(entry.ticketId):null;
  if(version==null){toast("Open the ticket before retrying.");return}
  await runEntry(entry,version);
  await load(entry.ticketId);R();
 }
 async function openFile(attachmentId){
  if(attState.openInProgress)return;
  const a=attState.items.find(x=>x.id===attachmentId);
  if(!a)return;
  attState.openInProgress=true;
  try{
   const blob=await t.attachmentDownload(a.object_path);
   const url=URL.createObjectURL(blob);
   attState.blobs.push(url);
   const link=document.createElement("a");
   link.href=url;link.download=a.original_name;link.rel="noreferrer";
   document.body.appendChild(link);link.click();link.remove();
   setTimeout(()=>{URL.revokeObjectURL(url);attState.blobs=attState.blobs.filter(u=>u!==url)},60000);
  }catch(err){toast(friendly(err))}
  attState.openInProgress=false;
 }
 function panel(){
  const done=filteredCompleted(),pend=pendingReservations();
  const canUpload=t.signedIn();
  const live=attState.uploads.filter(u=>u.ticketId===attState.ticketId&&u.status!=="done");
  let html="";
  html+='<div class="detailtop" style="margin-top:8px"><h3 style="margin:0">Attachments ('+completed().length+')</h3></div>';
  const filters='<div class="kan-filters" style="margin:8px 0">'+
   '<select data-att-filter="type" aria-label="Filter by attachment type"><option value="">All types</option>'+typeOptions().map(x=>'<option value="'+esc(x)+'" '+(attState.filterType===x?"selected":"")+'>'+esc(x)+'</option>').join("")+'</select>'+
   '<select data-att-filter="visibility" aria-label="Filter by visibility"><option value="">All visibility</option>'+["internal","creator_facing"].map(v=>'<option value="'+v+'" '+(attState.filterVisibility===v?"selected":"")+'>'+(v==="internal"?"Internal":"Creator-facing")+'</option>').join("")+'</select>'+
   '</div>';
  if(done.length)html+=filters+'<div class="tablewrap"><table><thead><tr><th>File</th><th>Type</th><th>Size</th><th>Uploader</th><th>Uploaded</th><th>Visibility</th><th></th></tr></thead><tbody>'+
   done.map(a=>'<tr><td>'+esc(a.original_name)+'</td><td>'+esc(typeLabel(a.mime_type))+'</td><td>'+fmtSize(Number(a.size_bytes))+'</td><td>'+esc((t.currentUserId()===a.uploader_id)?"You":String(a.uploader_id).slice(0,8))+'</td><td>'+fmt(a.uploaded_at)+'</td><td>'+(a.visibility==="creator_facing"?'<span class="badge amber">Creator-facing</span>':'<span class="badge">Internal</span>')+'</td><td>'+btnOpen(a.id)+'</td></tr>').join("")+
   '</tbody></table></div>';
  else html+=filters+'<p class="muted">No completed attachments'+(attState.filterType||attState.filterVisibility?" matching the filters":"")+'. Evidence links below remain separate.</p>';
  if(canUpload){
   html+='<div id="tk-dropzone" class="note" style="margin-top:12px">Drop files here or <label class="small" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">choose files<input type="file" id="tk-attach-input" multiple accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.txt,.csv,.xlsx,.docx,.mp4,.mov,image/*,video/*" style="display:none"></label>'+
    ' <select data-att-visibility aria-label="Attachment visibility"><option value="internal" selected>Internal</option><option value="creator_facing">Creator-facing</option></select>'+
    '<br><small class="muted">Images, PDF, DOCX, XLSX, TXT, CSV, MP4, MOV — up to 50 MB each. Internal is the default classification; creator-facing does not grant creators app access. Uploads cannot be deleted or overwritten once finalized.</small></div>';
  }
  if(live.length||pend.length){
   html+='<h4 style="margin:12px 0 4px">Pending uploads</h4>';
   for(const p of pend)html+='<div class="listitem"><div><strong>'+esc(p.original_name)+'</strong> <span class="badge amber">Reserved, not uploaded</span><br><small>Reserved '+fmt(p.created_at)+(new Date(p.expires_at)<=new Date()?" · expired":"")+'</small></div></div>';
   for(const u of live)html+='<div class="listitem"><div><strong>'+esc(u.name)+'</strong> <span class="badge '+(u.status==="error"?"red":"amber")+'">'+esc(u.status)+'</span>'+(u.error?'<br><small class="danger">'+esc(u.error)+'</small>':"")+(u.status==="uploading"?'<div class="bar" style="margin-top:6px"><i style="width:'+u.progress+'%"></i></div>':"")+'</div>'+(u.status==="error"?btnRetry(u.id):"")+'</div>';
  }
  return html;
 }
 function btnOpen(id){return '<button class="small" data-att-open="'+esc(id)+'">Open</button>'}
 function btnRetry(id){return '<button class="small" data-att-retry="'+esc(id)+'">Retry</button>'}
 function setFilter(k,v){if(k==="type")attState.filterType=v;else if(k==="visibility")attState.filterVisibility=v;R()}
 function pickedFiles(fileList){return [...fileList]}
 function cleanup(){
  for(const url of attState.blobs){try{URL.revokeObjectURL(url)}catch{}}
  attState.blobs=[];
  attState.pendingPick=[];attState.uploads=[];attState.items=[];attState.ticketId=null;
  attState.filterType="";attState.filterVisibility="";
 }
 // Drop / pick / retry / open delegation (own listeners; scoped to data-att-* and the dropzone).
 document.addEventListener("change",e=>{
  if(e.target.id==="tk-attach-input"&&e.target.files&&e.target.files.length){
   const files=pickedFiles(e.target.files);
   const visibility=document.querySelector("[data-att-visibility]")?.value||"internal";
   e.target.value="";
   const version=hooks.getTicketVersion?hooks.getTicketVersion(attState.ticketId):null;
   if(version==null){toast("Open the ticket before attaching files.");return}
   uploadFiles(attState.ticketId,version,files,visibility);
  }
  if(e.target.dataset&&e.target.dataset.attFilter)setFilter(e.target.dataset.attFilter==="type"?"type":"visibility",e.target.value);
  if(e.target.dataset&&e.target.dataset.attVisibility!==undefined)e.target.dataset.attVisibility=e.target.value;
 });
 document.addEventListener("click",e=>{
  const open=e.target.closest("[data-att-open]");
  if(open){openFile(open.dataset.attOpen);return}
  const retry=e.target.closest("[data-att-retry]");
  if(retry){retryUpload(retry.dataset.attRetry);return}
 });
 function retryUpload(id){retry(id)}
 let dragDepth=0;
 document.addEventListener("dragenter",e=>{if(e.target.closest&&e.target.closest("#tk-dropzone")){dragDepth++;e.preventDefault()}});
 document.addEventListener("dragover",e=>{if(e.target.closest&&e.target.closest("#tk-dropzone"))e.preventDefault()});
 document.addEventListener("dragleave",e=>{if(e.target.closest&&e.target.closest("#tk-dropzone"))dragDepth=Math.max(0,dragDepth-1)});
 document.addEventListener("drop",e=>{
  const zone=e.target.closest&&e.target.closest("#tk-dropzone");
  if(!zone)return;
  e.preventDefault();dragDepth=0;
  const files=e.dataTransfer&&e.dataTransfer.files;
  if(!files||!files.length)return;
  const visibility=zone.querySelector("[data-att-visibility]")?.value||"internal";
  const version=hooks.getTicketVersion?hooks.getTicketVersion(attState.ticketId):null;
  if(version==null){toast("Open the ticket before attaching files.");return}
  const list=[...files];
  const dupGuard=async()=>{
   for(const file of list){
    const existing=attState.uploads.find(u=>u.ticketId===attState.ticketId&&u.name===file.name&&u.size===file.size&&u.status!=="done"&&u.status!=="error");
    if(existing){toast("This file is already uploading. Waiting for it to finish.");continue}
    await uploadFiles(attState.ticketId,version,[file],visibility);
   }
   await load(attState.ticketId);R();
  };
  dupGuard();
 });
 return {load,panel,uploadFiles,retry,openFile,cleanup,setFilter,
  getPendingPick:()=>attState.pendingPick,getState:()=>attState,
  validate,
  pendingForTicket:tid=>attState.uploads.filter(u=>u.ticketId===tid&&u.status!=="done")
 };
}
export const __test={
 _esc:esc,_fmtSize:fmtSize,_typeLabel:typeLabel,_friendly:friendly,_attState:attState,
 _validate:(file)=>{const mime=t.attachmentTypeFor(file);if(!mime)return "This file type is not allowed.";if(file.size<1||file.size>t.ATTACHMENT_MAX_BYTES)return "Files must be 50 MB or smaller.";return null}
};
