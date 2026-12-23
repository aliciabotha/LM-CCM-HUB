"""Normalize Social Status XLSX exports without exporting captions or credentials.
Usage: python tools/normalize_reports.py <folder> <output.json>
Requires openpyxl. All report dates are source labels; timestamps are retained as exported.
"""
import os, sys, glob, re, json, hashlib, collections, datetime
import openpyxl
folder,out=sys.argv[1:]
files=sorted(glob.glob(os.path.join(folder,'*.xlsx')))
accounts={}; posts={}; reports=[]; snapshots=[]; observations=[]; seen=set(); skipped=[]
def key(p,h):return str(p).strip().lower().replace('twitter','x')+'|'+str(h).strip().lower().lstrip('@')
def val(r,h,n):
 return r[h.index(n)] if n in h else None
def num(v):return v if isinstance(v,(int,float)) and not isinstance(v,bool) else None
def stable(v):return str(v or '').lstrip("'")
def stamp(v):return v.isoformat() if isinstance(v,datetime.datetime) else str(v or '')
for file in files:
 w=openpyxl.load_workbook(file,read_only=True,data_only=True)
 if not {'Summary','Posts'}.issubset(w.sheetnames):continue
 ar=list(w['Summary'].values);pr=list(w['Posts'].values);ah=ar.pop(0);ph=pr.pop(0)
 ar=[r for r in ar if r[0]];pr=[r for r in pr if r[0]]
 if 'Video Views' not in ah or 'Post ID' not in ph:continue
 digest=hashlib.sha256(repr((ah,ph,ar,pr)).encode()).hexdigest()
 name=os.path.basename(file)
 if digest in seen:skipped.append({'file':name,'reason':'Exact data duplicate'});continue
 seen.add(digest)
 label=next((a for a in ah if isinstance(a,str) and a.startswith('Followers on ')),None)
 if not label:skipped.append({'file':name,'reason':'Missing reporting date'});continue
 dts=[val(r,ph,'Post Date') for r in pr if isinstance(val(r,ph,'Post Date'),datetime.datetime)]
 year=max(dts).year if dts else 2026
 end=datetime.datetime.strptime(label.replace('Followers on ','')+' '+str(year),'%b %d %Y').date().isoformat()
 scope='creator' if 'Week' in name else 'platform' if name=='ig Report.xlsx' else 'monthly' if dts and (max(dts)-min(dts)).total_seconds()>26*3600 else 'daily'
 rid=digest[:20]; start=min(dts).isoformat() if dts else None; finish=max(dts).isoformat() if dts else None
 sv=sum(num(val(r,ah,'Video Views')) or 0 for r in ar);pv=sum(num(val(r,ph,'Video Views')) or 0 for r in pr)
 reports.append(dict(id=rid,file=name,date=end,scope=scope,firstPost=start,lastPost=finish,accounts=len(ar),posts=len(pr),views=pv,reconciled=sv==pv))
 local={}; byname=collections.defaultdict(list)
 for r in ar:
  platform=val(r,ah,'Channel');handle=val(r,ah,'Channel Name'); aid=key(platform,handle)
  creator=val(r,ah,'Profile Name') or val(r,ah,'Page') or handle
  profile=stable(val(r,ah,'Profile ID'))
  record=accounts.setdefault(aid,dict(id=aid,platform=aid.split('|')[0],handle=handle,creator=creator,externalId=profile))
  if profile:record['externalId']=profile;record['creator']=creator
  if profile:local[(str(platform),profile)]=aid
  byname[(str(platform),str(creator))].append(aid)
  snapshots.append([rid,aid,num(val(r,ah,label)),num(val(r,ah,'Posts by Profile')),num(val(r,ah,'Video Views')),num(val(r,ah,'Total Public Engagements'))])
 for r in pr:
  plat=val(r,ph,'Channel');profile=stable(val(r,ph,'Profile ID')); pid=stable(val(r,ph,'Post ID'))
  if not pid:continue
  url=val(r,ph,'Post URL');handle=val(r,ph,'Channel Name'); aid=local.get((str(plat),profile)) or (key(plat,handle) if handle else None)
  if not aid:
   matches=byname[(str(plat),str(val(r,ph,'Profile')))]
   if len(matches)==1:aid=matches[0]
   else:
    # Creator exports omit handle; only choose an unambiguous active report account.
    active=[a for a in matches if any(s[0]==rid and s[1]==a and (s[3] or 0)>0 for s in snapshots[-len(ar):])]
    if len(active)==1:aid=active[0]
  pkey=str(plat).lower().replace('twitter','x')+'|'+pid
  p=posts.setdefault(pkey,[pkey,aid,stamp(val(r,ph,'Post Date')),val(r,ph,'Post Type'),url])
  if aid and not p[1]:p[1]=aid
  observations.append([rid,pkey,num(val(r,ph,'Video Views')),num(val(r,ph,'Total Interactions')),num(val(r,ph,'Reactions')),num(val(r,ph,'Comments')),num(val(r,ph,'Shares'))])
 w.close()
# Resolve handle aliases using stable platform profile IDs; no guessing on ambiguous creator names.
canonical={};aliases={}
for aid,a in accounts.items():
 if a['externalId']:
  k=(a['platform'],a['externalId']);canonical.setdefault(k,aid);aliases[aid]=canonical[k]
for a in accounts:
 aliases.setdefault(a,a)
for s in snapshots:s[1]=aliases[s[1]]
for p in posts.values():
 if p[1]:p[1]=aliases.get(p[1],p[1])
accounts={a:v for a,v in accounts.items() if aliases[a]==a}
data={'schema':1,'source':'Social Status historical exports','reports':reports,'accounts':list(accounts.values()),'snapshots':snapshots,'posts':list(posts.values()),'observations':observations,'skipped':skipped}
with open(out,'w') as f:json.dump(data,f,ensure_ascii=False,separators=(',',':'))
print({k:len(v) for k,v in data.items() if isinstance(v,list)},'unmapped posts',sum(not p[1] for p in posts.values()))
