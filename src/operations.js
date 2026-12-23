// Prototype domain helpers. All persisted records remain in the browser.
export const requestFields={
"Chatter issue":["Chatter / shift","Conversation reference","Issue & expected action"],
"Chatter review":["Chatter / shift","Review period","Conversation / KPI reference"],
"Creator complaint":["Complaint context","Creator message reference","Desired resolution"],
"Broken tracking link":["Platform","Broken tracking URL","Expected destination"],
"Campaign request":["Platform","Campaign brief / reference","Target / KPI"],
"Social restriction":["Platform / account","Restriction notification","Appeal / support reference"],
"Event support":["Event date / time","Event brief","Support needed"],
"Performance review":["Platform","Reporting period","Metrics / report reference"],
"Content request":["Content brief","Quantity / format","Drive folder"],
"Missing content":["Missing assets","Original delivery date","Content folder"],
"Content approval":["Asset reference","Approval criteria","Publishing deadline"],
"Custom overdue":["Request reference","Original promised date","Delivery requirements"],
"PPV request":["Request reference","Delivery requirements","Deadline context"],
"Missing edit":["Source folder","Original edit brief","Expected delivery format"],
"New edit":["Source folder","Edit specification","Delivery format"],
"Revision request":["Existing edit reference","Required revisions","Approval criteria"],
"Reporting request":["Reporting period","Metrics requested","Report source"],
"Data discrepancy":["Dataset / report","Expected value","Observed value"],
"Content infringement":["Affected URL","Evidence","Rights reference"],
"Account access":["Account / platform","Access needed","Error / verification context"],
"Technical issue":["Account / platform","Error message","Troubleshooting tried"],
"Payment query":["Reference","Period","Question / expected result"],
"Revenue discrepancy":["Reference","Period","Expected reconciliation"]
};
export const dateKey=(d)=>{let v=new Date(d);return Number.isNaN(v.getTime())?"":v.getFullYear()+"-"+String(v.getMonth()+1).padStart(2,"0")+"-"+String(v.getDate()).padStart(2,"0")};
export function migrateOperations(db){db.ops??={};db.ops.capacity??={};db.ops.savedViews??=[];db.ops.recurring??=[];db.ops.prefs??={assignment:true,status:true,sla:true,follow:true,comment:true};db.ops.reminders??={};db.tickets.forEach(t=>{t.subtasks??=[];t.dependencies??=[];t.priorityReason??="";t.ownershipHistory??=[]});return db}
export function duplicateTickets(db,t){return db.tickets.filter(x=>x.id!==t.id&&x.creator===+t.creator&&x.department===t.department&&x.type===t.type&&x.status!=="Completed")}
export function dependencyIssues(db,t){return (t.dependencies||[]).map(id=>db.tickets.find(x=>x.id===id)).filter(x=>!x||x.status!=="Completed")}
export function scopeTickets(db,actor,scope){return db.tickets.filter(t=>scope==="All tickets"||scope==="My portfolio"&&t.ccm===actor||scope==="Assigned to me"&&t.owner===actor||scope==="My work"&&(t.ccm===actor||t.owner===actor||activeHandover(db,actor,t.id)))}
export function capacityFor(db,owner){return Number(db.ops.capacity[owner]??5)}
export function activeHandover(db,actor,id){return db.handover.some(h=>h.to===actor&&h.ids.includes(id)&&h.endsAt&&new Date(h.endsAt)>Date.now())}
export function isCycle(db,from,to){const seen=new Set();function walk(id){if(id===from)return true;if(seen.has(id))return false;seen.add(id);return (db.tickets.find(x=>x.id===id)?.dependencies||[]).some(walk)}return walk(to)}
