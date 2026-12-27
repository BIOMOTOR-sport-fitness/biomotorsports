/* ============ BIOMOTOR Stage 3 – TABLE MODE (test project only) ============
   Today the whole platform is one cloud record (org_data 'main'). In table mode the app reads and writes
   the multi-academy tables instead (athletes, teams, test_results, payments, athlete_records,
   org_records, org_settings …), one row per record, protected by the row-level security rules.

   SAFETY
   - Off unless BOTH are true: this device has localStorage bm_tables = '1', AND the cloud project is in
     BMT_TEST_REFS. Any other project (the live one) keeps the old org_data sync, whatever the flag says.
   - PRODUCTION SWITCH (Step 5): also on when sk/config.sk itself says "tables = on" (CLOUD_CFG.fromCode and
     CLOUD_CFG.tables). Only the person who deploys can change that file. Today it has no such line, so the
     live site keeps the old sync. Turn it on only together with the url/key of the NEW production project
     (see supabase/go-live/GO-LIVE.md). A project without the academy tables shows an error and writes nothing.
   - The in-memory data (db) keeps exactly the same shape as before, so the screens do not change.
     Only load and save change: rows are mapped to and from db the same way 05_import.sql copied them.

   HOW SAVING WORKS
   - After the last sync, db is compared with the last synced copy, record by record. Only records that
     were added, changed or removed are written. Removed records get deleted_at (soft delete).
   - Then the tables are read again. A change the security rules refused is undone on this device and
     reported in the sync status.

   PEOPLE (Stage 3b, needs 32_save_people.sql on the test project)
   - Members (role, status, name), invites, coach assignments and athlete / parent links are saved with one
     server call (save_people) per save. The server decides who may change what and writes the audit lines.
   - A brand-new person is not added from here: they need a login, so they join with the invite link.
   - Account approve / role / status on the accounts panel is saved straight away, as before.

   NOT IN THIS SLICE (kept on this device only, not written to the cloud)
   - (Stage 4 step 1, 47) Title, bio, phone and the other profile fields are saved with save_member_details.
   - (Stage 4 step 2, 49) Photos (member, athlete, progress) are files in the private "academy-photos" bucket;
     rows keep "sb:<path>". Before 49, or if an upload fails, a member photo stays on this device and
     athlete / progress photos stay inside their rows as before.
   - Messages, announcements and motion-lab billing (Stage 4).
   - meal_logs / hr_logs keep their own old tables.

   DEC 12 RULES (need 14_archive_speed_rankings.sql on the test project)
   - Delete athlete = archive for 30 days: the athlete and the records removed in the same save get
     deleted_at; their team places stay, so an Owner restore brings everything back.
   - Sprints an athlete records are saved as "Pending" (db.speedPending) and count in reports, progress
     and rankings (db.speed) only after a coach approves them.
   - athPerms, rankPrefs, rankings and recShares are read only here; they change through the server functions below.
   - An athlete or parent also gets view-only copies of reports shared with them and of their own programs
     (portal_records); they never write those back (same rows in, same rows out).

   This file is loaded before js/app.js. It only defines BMT; it touches nothing until app.js calls it. */
(function(){
'use strict';
const BMT_TEST_REFS=['lzcwwynjszrkbhlppoeh'];   // Supabase project refs where table mode may run

/* ---------- where each old collection goes (same lists as 05_import.sql) ---------- */
const SET_KEYS=['org','brand','meta','defaults','anCfg','subs','motionPrefs','ppdTpl','fcNormEdits','fcNormCustom','motionCompute','xp'];
const ORG_LISTS=['testlib','sessions','programs','events','facilities','equipment','protocols','exlib','goalTpls','imports','imMaps',
 'tickets','schedule','medDoctors','nutFoods','fitConsults','pdPrograms','sportTests'];
const PEOPLE=['users','invites','coachAsg','athLinks','parentLinks'];             // Stage 3b: written with save_people (32_save_people.sql)
const LOCAL_ONLY=['profile','__sc','messages','motionAccess','motionUsage'];       // never written by table mode
const RO_KEYS=['athPerms','rankPrefs','rankings','recShares'];                                 // read only: changed through server functions
const HANDLED=new Set([...SET_KEYS,...ORG_LISTS,...PEOPLE,...LOCAL_ONLY,...RO_KEYS,'teams','athletes','results','payments','comms','rc','speedPending']);
const PENDING=['Pending','Rejected'];                                              // sprint status that does not count yet
const KIND={testlib:'test',sessions:'session',programs:'program',events:'event',weighins:'weighin',speed:'sprint',lifts:'lift',
 workouts:'workout',assignments:'assignment',loadLogs:'load',loadWell:'wellness',hrSessions:'hr',hrvTests:'hrv',checkins:'checkin',
 submissions:'submission',vbNotes:'vbNote'};
const COLL=Object.fromEntries(Object.entries(KIND).map(([c,k])=>[k,c]));
const kindOf=c=>KIND[c]||c,collOf=k=>COLL[k]||k;
const MEMBER_KINDS=['test','event','schedule','session'];                         // athletes may read these lists
const ATH_STATUS=['Active','Injured','Inactive','Archived'];
const ATH_FIELDS=['id','name','sport','position','posGroup','school','year','dob','gender','height','email','phone','parent',
 'parentPhone','parentEmail','status','medical','notes'];

/* ---------- small helpers ---------- */
const isObj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const arr=x=>Array.isArray(x)?x:[];
const s=v=>v==null?'':typeof v==='object'?JSON.stringify(v):String(v);
const first=(...v)=>{for(const x of v)if(x!==undefined&&x!==null)return x;return undefined};
const num=v=>{if(v==null)return null;if(typeof v==='number')return isFinite(v)?v:null;if(typeof v!=='string')return null;
 const t=v.trim();return /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)?Number(t):null};
const dt=v=>{if(v==null)return null;const t=String(v);if(!/^\d{4}-\d{2}-\d{2}/.test(t))return null;const d=t.slice(0,10);
 const x=new Date(d+'T00:00:00Z');return isNaN(x)||x.toISOString().slice(0,10)!==d?null:d};
const omit=(o,ks)=>{const r={};for(const k of Object.keys(o||{}))if(!ks.includes(k)&&o[k]!==undefined)r[k]=o[k];return r};
const idOf=x=>isObj(x)&&x.id!=null&&x.id!==''?String(x.id):null;
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
function same(a,b){if(a===b)return true;if(typeof a!==typeof b||a==null||b==null||typeof a!=='object')return false;
 if(Array.isArray(a)!==Array.isArray(b))return false;
 if(Array.isArray(a)){if(a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(!same(a[i],b[i]))return false;return true}
 const ka=Object.keys(a).filter(k=>a[k]!==undefined),kb=Object.keys(b).filter(k=>b[k]!==undefined);if(ka.length!==kb.length)return false;
 for(const k of ka)if(!same(a[k],b[k]))return false;return true}
// list items that are plain values (no id): the key the import gave them is remembered at load time
/* ---------- photos in Storage (Stage 4 step 2, 49_photos.sql) ----------
   On this device a photo is always a picture (data URL), so the screens do not change.
   In the rows it is "sb:<academy>/<members|athletes|progress>/<owner id>/<file>".
   PHD: ref -> picture, PHP: owner|picture -> ref, PHRAW: owner|picture the server still keeps inside the row. */
const PH_BUCKET='academy-photos',PHD=new Map(),PHP=new Map(),PHRAW=new Set(),PHFAIL=new Map();let PHBASE=false;
const isDU=v=>typeof v==='string'&&/^data:image\//.test(v),isSB=v=>typeof v==='string'&&v.startsWith('sb:');
// the value a row gets: the file ref once uploaded; the base (what the server has) keeps an old picture as it is
function phOut(own,v,base){if(!isDU(v))return v;const k=own+'|'+v;if((base===undefined?PHBASE:base)&&PHRAW.has(k))return v;return PHP.get(k)||v}
// every photo field of a db: owner key, folder, object and key
function phFields(d){const L=[];if(!isObj(d))return L;
 arr(d.athletes).forEach(a=>{const id=idOf(a);if(id&&a.photo)L.push({own:'a:'+id,dir:'athletes/'+id,o:a,k:'photo'})});
 arr(d.photos).forEach(x=>{const id=idOf(x);if(id&&x.img&&x.athlete!=null&&x.athlete!=='')L.push({own:'p:'+id,dir:'progress/'+s(x.athlete),o:x,k:'img'})});
 arr(d.users).forEach(u=>{const id=idOf(u);if(id&&u.photo&&UUID_RE.test(id))L.push({own:'m:'+id,dir:'members/'+id,o:u,k:'photo'})});
 return L}
function duBlob(v){const m=/^data:([^;,]+)(;base64)?,([\s\S]*)$/.exec(String(v||''));if(!m)return null;
 const b=m[2]?atob(m[3]):decodeURIComponent(m[3]);const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return new Blob([u],{type:m[1]})}
const blobDU=b=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=()=>no(r.error||new Error('cannot read'));r.readAsDataURL(b)});
async function phPool(L,n,fn){let i=0;await Promise.all(Array.from({length:Math.min(n,L.length)},async()=>{while(i<L.length){const x=L[i++];await fn(x)}}))}
const phHash=v=>{let h=0x811c9dc5;for(let i=0;i<v.length;i++){h^=v.charCodeAt(i);h=Math.imul(h,16777619)}return (h>>>0).toString(36)+':'+v.length};
// which file this device's picture came from (so a reload does not download it again)
const phIdxKey=()=>'bm_ph_idx_'+(BMT.org||'');
function phIdxGet(){try{return JSON.parse(localStorage.getItem(phIdxKey())||'{}')||{}}catch(e){return {}}}
function phIdx(own,ref,du){try{const m=phIdxGet();m[own]={p:ref,h:phHash(du)};localStorage.setItem(phIdxKey(),JSON.stringify(m))}catch(e){}}
// after reading the rows: refs become pictures (downloaded once), old pictures inside rows are remembered
async function phIn(d){PHRAW.clear();const need=[];
 const here=new Map();try{if(typeof db!=='undefined')phFields(db).forEach(f=>here.set(f.own,f.o[f.k]))}catch(e){}const idx=phIdxGet();
 phFields(d).forEach(f=>{const v=f.o[f.k];
  if(isSB(v)){let du=PHD.get(v);const l=here.get(f.own);
   if(!du&&isDU(l)&&idx[f.own]&&idx[f.own].p===v&&idx[f.own].h===phHash(l)){du=l;PHD.set(v,du)}
   if(du){f.o[f.k]=du;PHP.set(f.own+'|'+du,v)}else need.push(f)}
  else if(isDU(v))PHRAW.add(f.own+'|'+v)});
 if(!need.length||!SB||!SB.storage)return;
 await phPool(need,6,async f=>{const v=f.o[f.k];
  try{let du=PHD.get(v);if(!du){const {data,error}=await SB.storage.from(PH_BUCKET).download(v.slice(3));if(error||!data)throw error||new Error('no file');du=await blobDU(data);PHD.set(v,du)}
   f.o[f.k]=du;PHP.set(f.own+'|'+du,v);phIdx(f.own,v,du)}catch(e){}})}   // not readable: the ref stays, and is saved back unchanged
// before a save: upload the pictures that changed (and, for Owner / Org Admin, up to 25 old ones per save)
async function phUpload(n){const out={done:0,failed:0,why:'',more:false,base:new Map(),made:[]};if(!SB||!SB.storage||!BMT.org)return out;
 phFields(CBASE.data||{}).forEach(f=>out.base.set(f.own,f.o[f.k]));
 let admin=false;try{admin=!!(CME&&(CME.owner||['Owner','Organization Admin'].includes(CME.role)))}catch(e){}
 const todo=phFields(n).filter(f=>{const v=f.o[f.k],k=f.own+'|'+v;if(!isDU(v)||PHP.has(k))return false;const t=PHFAIL.get(k);if(t&&Date.now()-t<300000)return false;
  return out.base.get(f.own)!==v||(admin&&PHRAW.has(k))});
 const fresh=todo.filter(f=>out.base.get(f.own)!==f.o[f.k]),old=todo.filter(f=>out.base.get(f.own)===f.o[f.k]);
 const sel=fresh.concat(old.slice(0,25));out.more=old.length>25;
 await phPool(sel,4,async f=>{const v=f.o[f.k],k=f.own+'|'+v;const fail=why=>{PHFAIL.set(k,Date.now());out.failed++;out.why=out.why||why};
  if(!/^[A-Za-z0-9_.-]{1,80}$/.test(f.dir.split('/')[1]||''))return fail('an id with unusual characters');
  const b=duBlob(v);if(!b||!/^image\/(jpeg|png|webp)$/.test(b.type))return fail('not a JPG, PNG or WebP picture');if(b.size>1048576)return fail('over 1 MB');
  const path=BMT.org+'/'+f.dir+'/'+Date.now().toString(36)+Math.random().toString(36).slice(2,8)+'.'+(b.type==='image/png'?'png':b.type==='image/webp'?'webp':'jpg');
  try{const {error}=await SB.storage.from(PH_BUCKET).upload(path,b,{contentType:b.type,upsert:false,cacheControl:'31536000'});if(error)throw error;
   const ref='sb:'+path;PHP.set(k,ref);PHD.set(ref,v);phIdx(f.own,ref,v);out.made.push({k,ref});out.done++}
  catch(e){fail(/bucket not found/i.test(String(e&&(e.message||e.error)||''))?'run 49_photos.sql on the test project':String(e&&(e.message||e.error)||e||'upload failed').slice(0,120))}});
 return out}
// the file each photo field points to on the server (a picture inside a row points to no file)
// Owner / Org Admin: old pictures still inside rows are moved to files soon after the academy is read (no need to wait for a save)
function phAuto(){if(phAuto._t||!PHRAW.size)return;let admin=false;try{admin=!!(CME&&(CME.owner||['Owner','Organization Admin'].includes(CME.role)))}catch(e){}if(!admin)return;
 const pend=[...PHRAW].some(k=>{if(PHP.has(k))return false;const t=PHFAIL.get(k);return !(t&&Date.now()-t<300000)});if(!pend)return;
 phAuto._t=setTimeout(()=>{phAuto._t=0;try{if(typeof cloudPush==='function')cloudPush(false)}catch(e){}},2000)}
function phRefs(d,base){const m=new Map();phFields(d).forEach(f=>{const v=f.o[f.k];const r=isSB(v)?v:isDU(v)?phOut(f.own,v,base):'';if(isSB(r))m.set(f.own,r)});return m}
// after a save: delete files that no row points to any more (a changed or removed photo; never the photos of an archived athlete)
// (a deleted progress photo or athlete is only marked deleted on the server, so its file stays for a restore)
// Files uploaded in this save that no row took (the change was refused or kept on this device) are removed and forgotten.
async function phClean(before,snap,remote,made){try{
 const has={a:new Set(arr(snap.athletes).map(idOf)),p:new Set(arr(snap.photos).map(idOf)),m:new Set(arr(snap.users).map(idOf))};
 const keep=new Set(phRefs(remote,true).values());const gone=[];
 before.forEach((ref,own)=>{const [t,id]=[own.slice(0,1),own.slice(2)];if(has[t]&&has[t].has(id)&&!keep.has(ref))gone.push(ref.slice(3))});
 (made||[]).forEach(m=>{if(!keep.has(m.ref)){PHP.delete(m.k);PHD.delete(m.ref);if(!gone.includes(m.ref.slice(3)))gone.push(m.ref.slice(3))}});
 if(gone.length&&SB&&SB.storage)await SB.storage.from(PH_BUCKET).remove(gone)}catch(e){}}
function scalarKey(ctx,kind,x){const j=JSON.stringify(x);const m=ctx&&ctx.scalar&&ctx.scalar[kind+'|'+j];return m||('v:'+j).slice(0,240)}

/* =====================================================================
   db  ->  rows.  Map key -> {t: table, key, c: columns, r: references by app id}
   Same rules as 05_import.sql, so a record that did not change gives exactly the same row.
   ===================================================================== */
function toRows(d,ctx){
 const R=new Map(),bad=[],T=today();
 const put=(key,row)=>{row.key=key;R.set(key,row)};
 const athIds=new Set(arr(d.athletes).map(idOf).filter(Boolean)),teamIds=new Set(arr(d.teams).map(idOf).filter(Boolean));
 // teams + who is in which team
 const tm=new Set();
 arr(d.teams).forEach(t=>{const id=idOf(t);if(!id)return;
  put('teams|'+id,{t:'teams',id,c:{name:s(t.name).trim()||'(no name)',sport:s(t.sport),age_group:s(t.ageGroup),training_group:s(t.group),
   notes:s(t.notes),data:omit(t,['id','name','sport','ageGroup','group','notes','members'])},r:{}});
  arr(t.members).forEach(a=>{a=s(a);if(athIds.has(a))tm.add(id+'|'+a)})});
 // athletes
 arr(d.athletes).forEach(a=>{const id=idOf(a);if(!id)return;
  const st=ATH_STATUS.includes(a.status)?a.status:'Active';
  const data=omit(a,ATH_FIELDS);if(data.photo!==undefined)data.photo=phOut('a:'+id,data.photo);if(a.status!=null&&!ATH_STATUS.includes(a.status))data.legacy_status=a.status;
  const yr=num(a.year),dob=dt(a.dob),ht=num(a.height);
  // values the typed columns cannot hold are kept as they were, so nothing typed is lost
  if(s(a.year).trim()!==''&&(yr==null||String(Math.round(yr))!==s(a.year).trim()))data._raw_year=a.year;
  if(s(a.dob)!==''&&dob!==s(a.dob))data._raw_dob=a.dob;
  if(s(a.height).trim()!==''&&ht==null)data._raw_height=a.height;
  put('athletes|'+id,{t:'athletes',id,c:{name:s(a.name).trim()||'(no name)',sport:s(a.sport),position:s(a.position),pos_group:s(a.posGroup),
   school:s(a.school),batch_year:yr==null?null:Math.round(yr),dob,gender:s(a.gender),height_cm:ht,email:s(a.email),phone:s(a.phone),
   parent_name:s(a.parent),parent_phone:s(a.parentPhone),parent_email:s(a.parentEmail),status:st,...(ctx&&ctx.priv?{}:{medical:s(a.medical),notes:s(a.notes)}),data},r:{}});
  // Dec 12 part 3 (21_athlete_private_notes.sql): medical / injury notes and notes are saved in the staff-only table
  if(ctx&&ctx.priv)put('athlete_private|'+id,{t:'athlete_private',id,c:{medical:s(a.medical),notes:s(a.notes)},r:{athlete:id}});
  if(a.team!=null&&teamIds.has(s(a.team)))tm.add(s(a.team)+'|'+id)});
 tm.forEach(k=>{const [team,ath]=k.split('|');put('team_members|'+k,{t:'team_members',c:{},r:{team,athlete:ath}})});
 // academy lists
 ORG_LISTS.forEach(k=>{const v=d[k];if(v===undefined||v===null)return;
  if(!Array.isArray(v)){put('org_settings|'+k,{t:'org_settings',c:{key:k,value:v,members_can_read:false},r:{}});return}
  const kind=kindOf(k);
  v.forEach(x=>{const id=idOf(x)||scalarKey(ctx,kind,x);const o=isObj(x)?x:{};
   put('org_records|'+kind+'|'+id,{t:'org_records',id,c:{kind,name:s(first(o.name,o.title,o.subject,o.drill,'')),
    record_date:dt(first(o.date,o.start,o.at)),visibility:MEMBER_KINDS.includes(kind)?'members':'staff',data:x},
    r:{team:o.team!=null&&teamIds.has(s(o.team))?s(o.team):null}})})});
 // test results
 arr(d.results).forEach(x=>{const id=idOf(x);if(!id)return;const v=num(x.value);
  if(!athIds.has(s(x.athlete))||v==null){bad.push({coll:'results',id,ath:s(x.athlete),why:v==null?'value is not a number':'athlete not found'});return}
  put('test_results|'+id,{t:'test_results',id,c:{value:v,test_date:dt(x.date)||T,data:omit(x,['id','athlete','value','date'])},
   r:{athlete:s(x.athlete),test:x.test?s(x.test):null,session:x.session?s(x.session):null}})});
 // payments / fees
 arr(d.payments).forEach(x=>{const id=idOf(x);if(!id)return;
  if(!athIds.has(s(x.athlete))){bad.push({coll:'payments',id,ath:s(x.athlete),why:'athlete not found'});return}
  put('payments|'+id,{t:'payments',id,c:{amount:num(x.amount)??0,paid_on:dt(x.paidOn)||dt(x.paid)||(x.status==='Paid'?dt(x.date):null),
   status:s(x.status)||'Due',data:omit(x,['id','athlete','amount','status'])},r:{athlete:s(x.athlete)}})});
 // settings objects
 SET_KEYS.forEach(k=>{if(d[k]!==undefined&&d[k]!==null)put('org_settings|'+k,{t:'org_settings',c:{key:k,value:k==='motionCompute'?mcKeep(d[k]):d[k],members_can_read:k==='brand'||k==='org'},r:{}})});
 if(isObj(d.comms))put('org_settings|comms.prefs',{t:'org_settings',c:{key:'comms.prefs',value:d.comms.prefs===undefined||d.comms.prefs===null?{}:d.comms.prefs,members_can_read:false},r:{}});
 if(isObj(d.rc)){
  Object.entries(isObj(d.rc.prof)?d.rc.prof:{}).forEach(([aid,v])=>{
   if(!athIds.has(aid)){bad.push({coll:'rc.prof',id:aid,why:'athlete not found'});return}
   put('athlete_records|recruiting|prof:'+aid,{t:'athlete_records',id:'prof:'+aid,c:{kind:'recruiting',record_date:T,data:v},r:{athlete:aid}})});
  put('org_settings|rc',{t:'org_settings',c:{key:'rc',value:omit(d.rc,['prof']),members_can_read:false},r:{}})}
 // sprints waiting for a coach: same table and kind as approved sprints
 arr(d.speedPending).forEach(x=>{const id=idOf(x);if(!id)return;const ath=s(x.athlete);
  if(!athIds.has(ath)){bad.push({coll:'speedPending',id,ath,why:'athlete not found'});return}
  put('athlete_records|sprint|'+id,{t:'athlete_records',id,c:{kind:'sprint',record_date:dt(first(x.date,x.at))||T,data:x},r:{athlete:ath}})});
 // everything else, by shape
 Object.keys(d).forEach(k=>{if(HANDLED.has(k))return;const v=d[k];if(v===undefined||v===null)return;const kind=kindOf(k);
  if(Array.isArray(v)){
   v.forEach(x=>{const o=isObj(x)?x:null;const ath=o?(o.athlete!=null?s(o.athlete):o.aid!=null?s(o.aid):''):'';
    const id=idOf(x)||scalarKey(ctx,kind,x);
    if(ath!==''){
     if(!athIds.has(ath)){bad.push({coll:k,id,ath,why:'athlete not found'});return}
     put('athlete_records|'+kind+'|'+id,{t:'athlete_records',id,c:{kind,record_date:dt(first(o.date,o.start,o.at))||T,data:k==='photos'&&o&&isDU(o.img)?Object.assign({},o,{img:phOut('p:'+id,o.img)}):x},r:{athlete:ath}})}
    else put('org_records|'+kind+'|'+id,{t:'org_records',id,c:{kind,name:s(first(o&&o.name,o&&o.title,'')),record_date:dt(o?first(o.date,o.at):null),
     visibility:'staff',data:x},r:{team:null}})});
   return}
  const ents=isObj(v)?Object.entries(v):[];
  if(ents.length&&ents.every(([key,x])=>isObj(x)&&athIds.has(key.split('|')[0]))){
   // object keyed by athlete id (ltadSpec: {athleteId: {...}}, vbNotes: {"athleteId|date": {...}})
   ents.forEach(([key,x])=>{const p2=key.includes('|')?key.split('|')[1]:'';
    put('athlete_records|'+kind+'|'+key,{t:'athlete_records',id:key,c:{kind,record_date:dt(p2)||dt(x.date)||dt(x.at)||T,
     data:Object.assign({},x,{legacy_key:key})},r:{athlete:key.split('|')[0]}})});
   return}
  put('org_settings|'+k,{t:'org_settings',c:{key:k,value:v,members_can_read:false},r:{}})});
 return {rows:R,bad}}

/* =====================================================================
   rows  ->  db.   T = the rows read from each table (only rows this user may read).
   Returns {data, ctx}. ctx keeps the uuid of every row, needed when saving.
   ===================================================================== */
function fromRows(T){
 const ctx={ath:{},athApp:{},team:{},teamApp:{},orec:{},orecApp:{},scalar:{},priv:Array.isArray(T.athlete_private),shareReady:T.share_ready===true,details:Array.isArray(T.member_details),photos:T.photos_ready===true&&Array.isArray(T.member_details)};
 const priv={};arr(T.athlete_private).forEach(p=>{priv[p.athlete_id]=p});
 const d={};
 const byTime=(a,b)=>String(a.created_at||'').localeCompare(String(b.created_at||''))||String(a.legacy_id||a.id).localeCompare(String(b.legacy_id||b.id));
 const appId=r=>r.legacy_id||r.id;
 const clean=o=>{for(const k of Object.keys(o))if(o[k]===null||o[k]==='')delete o[k];return o};
 // teams
 const teams=arr(T.teams).slice().sort(byTime);
 ctx.teamBy={};   // v294 (79): who created a team; a coach with an open lock changes only their own
 teams.forEach(r=>{ctx.team[appId(r)]=r.id;ctx.teamApp[r.id]=appId(r);if(r.created_by)ctx.teamBy[appId(r)]=r.created_by});
 const athletes=arr(T.athletes).filter(r=>!r.deleted_at).slice().sort(byTime);
 athletes.forEach(r=>{ctx.ath[appId(r)]=r.id;ctx.athApp[r.id]=appId(r)});
 const members={};arr(T.team_members).slice().sort((a,b)=>String(a.added_at||'').localeCompare(String(b.added_at||''))||String(ctx.athApp[a.athlete_id]).localeCompare(String(ctx.athApp[b.athlete_id])))
  .forEach(m=>{const a=ctx.athApp[m.athlete_id];if(a)(members[m.team_id]=members[m.team_id]||[]).push(a)});
 d.teams=teams.map(r=>Object.assign(clean({id:appId(r),name:r.name,sport:r.sport,ageGroup:r.age_group,group:r.training_group,notes:r.notes}),
  r.data||{},{members:members[r.id]||[]}));
 d.athletes=athletes.map(r=>{const x=Object.assign(clean({id:appId(r),name:r.name,sport:r.sport,position:r.position,posGroup:r.pos_group,school:r.school,
  year:r.batch_year==null?null:Number(r.batch_year),dob:r.dob?String(r.dob).slice(0,10):null,gender:r.gender,height:r.height_cm==null?null:Number(r.height_cm),
  email:r.email,phone:r.phone,parent:r.parent_name,parentPhone:r.parent_phone,parentEmail:r.parent_email,status:r.status,
  medical:ctx.priv?(priv[r.id]||{}).medical:r.medical,notes:ctx.priv?(priv[r.id]||{}).notes:r.notes}),r.data||{});
  if(x.legacy_status!==undefined){x.status=x.legacy_status;delete x.legacy_status}
  ['year','dob','height'].forEach(k=>{if(x['_raw_'+k]!==undefined){x[k]=x['_raw_'+k];delete x['_raw_'+k]}});return x});
 const live=r=>!r.deleted_at&&ctx.athApp[r.athlete_id]!==undefined;
 // academy lists + records by kind
 const lists={},keyed={};
 const add=(coll,item,r)=>{(lists[coll]=lists[coll]||[]).push({item,r})};
 arr(T.org_records).filter(r=>!r.deleted_at).forEach(r=>{ctx.orec[r.kind+'|'+appId(r)]=r.id;ctx.orecApp[r.id]=appId(r);let x=r.data;
  if(isObj(x)){if(x.id==null)x=Object.assign({id:appId(r)},x)}else ctx.scalar[r.kind+'|'+JSON.stringify(x)]=appId(r);
  add(collOf(r.kind),x,r)});
 const prof={};
 arr(T.athlete_records).filter(live).forEach(r=>{let x=r.data;const aid=ctx.athApp[r.athlete_id];
  // v305: the athlete of a record is the one the server stored it under, never what the text inside the record says
  if(isObj(x))['athlete','aid'].forEach(k=>{if(x[k]!=null&&String(x[k])!==String(aid))x=Object.assign({},x,{[k]:aid})});
  if(r.kind==='recruiting'&&String(r.legacy_id||'').startsWith('prof:')){prof[String(r.legacy_id).slice(5)]=x;return}
  if(isObj(x)&&x.legacy_key!==undefined){const c=collOf(r.kind);(keyed[c]=keyed[c]||{})[x.legacy_key]=omit(x,['legacy_key']);return}
  if(isObj(x)&&x.id==null)x=Object.assign({id:appId(r)},x);else if(!isObj(x))ctx.scalar[r.kind+'|'+JSON.stringify(x)]=appId(r);
  add(collOf(r.kind),x,r)});
 Object.keys(lists).forEach(c=>{d[c]=lists[c].sort((a,b)=>byTime(a.r,b.r)).map(e=>e.item)});
 Object.keys(keyed).forEach(c=>{d[c]=keyed[c]});
 // a sprint counts only when it is not waiting for (or refused by) a coach
 d.speedPending=arr(d.speed).filter(x=>isObj(x)&&PENDING.includes(x.status));
 if(d.speed)d.speed=d.speed.filter(x=>!(isObj(x)&&PENDING.includes(x.status)));
 const orAppId=id=>ctx.orecApp[id]||null;
 d.results=arr(T.test_results).filter(live).slice().sort((a,b)=>String(a.test_date).localeCompare(String(b.test_date))||byTime(a,b))
  .map(r=>{const x=Object.assign({id:appId(r),athlete:ctx.athApp[r.athlete_id],value:Number(r.value),date:String(r.test_date).slice(0,10)},r.data||{});
   if(x.test===undefined&&r.test_id)x.test=orAppId(r.test_id);if(x.session===undefined&&r.session_id)x.session=orAppId(r.session_id);return x});
 d.payments=arr(T.payments).filter(live).slice().sort(byTime)
  .map(r=>Object.assign({id:appId(r),athlete:ctx.athApp[r.athlete_id],amount:Number(r.amount),status:r.status},r.data||{}));
 // settings
 arr(T.org_settings).forEach(r=>{if(r.key==='comms.prefs')d.comms={prefs:r.value};else if(r.key==='rc')d.rc=Object.assign({},isObj(r.value)?r.value:{});else d[r.key]=r.value});
 if(d.rc||Object.keys(prof).length){d.rc=d.rc||{};d.rc.prof=prof}
 // people (Stage 3b: written back with save_people). App user id = login id.
 const prof2={};arr(T.profiles).forEach(p=>prof2[p.id]=p);
 // Stage 4 step 1: title, bio, profile fields and phone from member_details / member_contacts (47); phone falls back to the login profile
 const mdet={},mcon={};arr(T.member_details).forEach(r=>mdet[r.user_id]=r);arr(T.member_contacts).forEach(r=>mcon[r.user_id]=r);ctx.detIds=[...new Set([...Object.keys(mdet),...Object.keys(mcon)])];
 const memberDetails=uid=>{if(!ctx.details)return {};const r=mdet[uid]||{},x=isObj(r.data)?r.data:{},o={};
  if(r.title)o.title=r.title;if(r.bio)o.bio=r.bio;D_DATA.forEach(k=>{if(x[k])o[k]=x[k]});if(mcon[uid]&&mcon[uid].phone)o.phone=mcon[uid].phone;if(ctx.photos&&r.photo)o.photo=r.photo;return o};
 const ust={Active:'Active',Pending:'Invited',Disabled:'Disabled',Removed:'Archived'};
 d.users=arr(T.org_members).slice().sort((a,b)=>String(a.joined_at||'').localeCompare(String(b.joined_at||''))).map(m=>{const p=prof2[m.user_id]||{};
  const nm=m.display_name||p.name||p.email||'';const pp=nm.split(/\s+/);
  return clean({id:m.user_id,authId:m.user_id,name:nm,first:pp[0],last:pp.slice(1).join(' '),email:String(p.email||'').toLowerCase(),phone:p.phone,
   role:m.role,status:ust[m.status]||'Archived',joined:String(m.joined_at||'').slice(0,10),...memberDetails(m.user_id)})});
 d.invites=arr(T.invites).map(i=>{const x=isObj(i.data)?i.data:{};return clean({id:i.legacy_id||i.id,email:i.email,role:i.role,token:i.token,status:i.status,
  expires:i.expires_on?String(i.expires_on).slice(0,10):null,athlete:i.athlete_id?ctx.athApp[i.athlete_id]:null,coach:i.coach_id,
  first:x.first,last:x.last,notes:x.notes,accepted:x.accepted,date:String(i.created_at||'').slice(0,10),created:String(i.created_at||'').slice(0,10)})});
 d.coachAsg=arr(T.coach_assignments).filter(c=>ctx.athApp[c.athlete_id]).map(c=>({id:c.legacy_id||c.id,coach:c.coach_id,athlete:ctx.athApp[c.athlete_id],
  status:c.status,notes:c.notes||'',date:c.assigned_on?String(c.assigned_on).slice(0,10):''}));
 const links=arr(T.athlete_links).filter(l=>ctx.athApp[l.athlete_id]).map(l=>({id:l.legacy_id||l.id,user:l.user_id,athlete:ctx.athApp[l.athlete_id],
  rel:l.relation,status:l.status,date:String(l.created_at||'').slice(0,10)}));
 d.athLinks=links.filter(l=>l.rel==='self');d.parentLinks=links.filter(l=>l.rel!=='self');
 // read only (Dec 12): who may record sprints, and whose name team-mates may see in rankings
 d.athPerms=arr(T.athlete_permissions).filter(p=>ctx.athApp[p.athlete_id]).map(p=>({id:'perm:'+ctx.athApp[p.athlete_id]+':'+p.perm,
  athlete:ctx.athApp[p.athlete_id],perm:p.perm,enabled:!!p.enabled,setAt:String(p.set_at||'').slice(0,19)}));
 d.rankPrefs=arr(T.ranking_prefs).filter(p=>ctx.athApp[p.athlete_id]).map(p=>({id:'rp:'+ctx.athApp[p.athlete_id],athlete:ctx.athApp[p.athlete_id],
  show:!!p.show_name,setRole:p.set_role||''}));
 if(d.rankings!==undefined&&!isObj(d.rankings))delete d.rankings;
 // read only (Dec 12 part 2): reports shared with an athlete (staff see this list; changed only by set_record_share)
 d.recShares=arr(T.record_shares).filter(x=>ctx.orecApp[x.record_id]&&ctx.athApp[x.athlete_id]).map(x=>{
  const o=arr(T.org_records).find(r=>r.id===x.record_id);return {id:'rs:'+x.record_id,kind:o?o.kind:'',record:ctx.orecApp[x.record_id],
  athlete:ctx.athApp[x.athlete_id],at:String(x.shared_at||'').slice(0,19)}});
 return {data:d,ctx}}

/* =====================================================================
   Write the differences between two row sets.  sb = Supabase client, org = academy id.
   Returns {written, denied:[{key,why}], failed:[{key,why}]}.
   ===================================================================== */
const ORDER=['teams','athletes','athlete_private','team_members','org_records','test_results','payments','athlete_records','org_settings'];
const SOFT=['athletes','test_results','payments','athlete_records','org_records'];   // these get deleted_at, not removed
const WITH_ATH=['test_results','payments','athlete_records'];
const CONFLICT={teams:'org_id,legacy_id',athletes:'org_id,legacy_id',athlete_private:'athlete_id',team_members:'team_id,athlete_id',org_records:'org_id,kind,legacy_id',
 test_results:'org_id,legacy_id',payments:'org_id,legacy_id',athlete_records:'org_id,kind,legacy_id',org_settings:'org_id,key'};
const denyErr=e=>e&&(e.code==='42501'||/row-level security|permission denied/i.test(String(e.message||'')));
function diffRows(base,now){const up=[],del=[];
 now.forEach((row,k)=>{const b=base.get(k);if(!b||!same(b.c,row.c)||!same(b.r,row.r))up.push({row,old:b||null})});
 base.forEach((row,k)=>{if(!now.has(k))del.push(row)});
 return {up,del}}
async function writeRows(sb,org,base,now,ctx){
 const out={written:0,denied:[],failed:[]};
 const {up,del}=diffRows(base,now);
 const stamp=new Date().toISOString();
 const tid=a=>a==null?null:ctx.team[a]||null,aid=a=>a==null?null:ctx.ath[a]||null;
 const orid=(kind,a)=>a==null?null:ctx.orec[kind+'|'+a]||null;
 const payload=row=>{const c=row.c,o={org_id:org};
  switch(row.t){
   case 'teams':return Object.assign(o,{legacy_id:row.id},c);
   case 'athletes':return Object.assign(o,{legacy_id:row.id},c,{deleted_at:null});
   case 'athlete_private':return Object.assign(o,{athlete_id:aid(row.r.athlete)},c);
   case 'team_members':return Object.assign(o,{team_id:tid(row.r.team),athlete_id:aid(row.r.athlete)});
   case 'org_records':return Object.assign(o,{legacy_id:row.id},c,{team_id:tid(row.r.team),deleted_at:null});
   case 'test_results':return Object.assign(o,{legacy_id:row.id,athlete_id:aid(row.r.athlete),test_id:orid('test',row.r.test),
    session_id:orid('session',row.r.session)},c,{deleted_at:null});
   case 'payments':return Object.assign(o,{legacy_id:row.id,athlete_id:aid(row.r.athlete)},c,{deleted_at:null});
   case 'athlete_records':return Object.assign(o,{legacy_id:row.id,athlete_id:aid(row.r.athlete)},c,{deleted_at:null});
   case 'org_settings':return Object.assign(o,c)}};
 const missingRef=(row,p)=>(row.t==='team_members'&&(!p.team_id||!p.athlete_id))||(row.t==='athlete_private'&&!p.athlete_id)||(WITH_ATH.includes(row.t)&&!p.athlete_id);
 const remember=(t,rows)=>arr(rows).forEach(r=>{if(t==='teams'){ctx.team[r.legacy_id]=r.id;ctx.teamApp[r.id]=r.legacy_id}
  else if(t==='athletes'){ctx.ath[r.legacy_id]=r.id;ctx.athApp[r.id]=r.legacy_id}else if(t==='org_records'){ctx.orec[r.kind+'|'+r.legacy_id]=r.id;ctx.orecApp[r.id]=r.legacy_id}});
 const sel={teams:'id,legacy_id',athletes:'id,legacy_id',org_records:'id,kind,legacy_id'};
 async function send(t,items){   // items: [{row,p}]
  const q=sb.from(t).upsert(items.map(i=>i.p),{onConflict:CONFLICT[t],ignoreDuplicates:t==='team_members'});
  const {data,error}=sel[t]?await q.select(sel[t]):await q;return {data,error}}
 // 1) records that moved to another athlete: the athlete of a saved row cannot change, so remove the old row first
 for(const {row,old} of up){if(!old||!WITH_ATH.includes(row.t)||old.r.athlete===row.r.athlete)continue;
  let q=sb.from(row.t).delete().eq('org_id',org).eq('legacy_id',old.id);if(row.t==='athlete_records')q=q.eq('kind',old.c.kind);
  const {error}=await q;if(error)(denyErr(error)?out.denied:out.failed).push({key:row.key,why:error.message})}
 // 2) add / change, table by table in an order that has the ids ready (teams and athletes before their records)
 for(const t of ORDER){
  const items=up.filter(u=>u.row.t===t).map(u=>({row:u.row,p:payload(u.row)}));
  const ok=items.filter(i=>{if(missingRef(i.row,i.p)){out.failed.push({key:i.row.key,why:'linked athlete or team was not saved'});return false}return true});
  for(let i=0;i<ok.length;i+=200){const chunk=ok.slice(i,i+200);let {data,error}=await send(t,chunk);
   if(!error){remember(t,data);out.written+=chunk.length;continue}
   // one row of the batch was refused: send them one by one so the others are still saved
   for(const it of chunk){const r1=await send(t,[it]);if(r1.error)(denyErr(r1.error)?out.denied:out.failed).push({key:it.row.key,why:r1.error.message});
    else{remember(t,r1.data);out.written++}}}}
 // 3) removed records (children first). An athlete removed in this save is archived, not deleted:
 //    keep their team places so a restore brings them back (readers skip archived athletes).
 const gone=new Set(del.filter(x=>x.t==='athletes').map(x=>x.id));
 for(const t of ORDER.slice().reverse()){
  if(t==='athlete_private')continue;   // goes with the athlete (archived athletes keep their notes)
  for(const row of del.filter(x=>x.t===t)){let q,expect=true;
   if(t==='team_members'&&gone.has(row.r.athlete))continue;
   if(t==='team_members'){const a=aid(row.r.athlete),b=tid(row.r.team);if(!a||!b)continue;q=sb.from(t).delete().eq('team_id',b).eq('athlete_id',a).select('team_id')}
   else if(t==='org_settings')q=sb.from(t).delete().eq('org_id',org).eq('key',row.c.key).select('key');
   else if(t==='teams')q=sb.from(t).delete().eq('org_id',org).eq('legacy_id',row.id).select('id');
   else{q=sb.from(t).update({deleted_at:stamp}).eq('org_id',org).eq('legacy_id',row.id);if(row.c.kind)q=q.eq('kind',row.c.kind);q=q.select('id')}
   const {data,error}=await q;
   if(error)(denyErr(error)?out.denied:out.failed).push({key:row.key,why:error.message});
   else if(expect&&!arr(data).length)out.denied.push({key:row.key,why:'not allowed or already removed'});
   else out.written++}}
 return out}

/* =====================================================================
   Read every table of one academy (only what this user may read)
   ===================================================================== */
async function readAll(sb,org){
 const page=async(t,cols,order,f)=>{const all=[];for(let from=0;;from+=1000){let q=sb.from(t).select(cols);if(org&&t!=='profiles')q=q.eq('org_id',org);
  if(f)q=f(q);const {data,error}=await q.order(order).range(from,from+999);if(error)throw error;all.push(...arr(data));if(arr(data).length<1000)break}return all};
 const live=q=>q.is('deleted_at',null);
 // tables added on Dec 12 (14_archive_speed_rankings.sql): read as empty if that file was not run yet
 const opt=(t,o)=>page(t,'*',o).catch(e=>/does not exist|schema cache|42P01|PGRST20/i.test(String(e&&(e.message||e.code)))?[]:Promise.reject(e));
 /* v262: every read starts at the same moment. Before, eight of them waited for each other, which made each refresh slow on mobile data */
 const pPerms=Promise.all([opt('athlete_permissions','athlete_id'),opt('ranking_prefs','athlete_id'),opt('record_shares','record_id')]);
 // is 18_share_reports_programs.sql on this project? (record_shares readable; staff only see rows, so ask the table, not the rows)
 const pShare=(async()=>{try{let qq=sb.from('record_shares').select('record_id');if(qq&&typeof qq.limit==='function')qq=qq.limit(1);const {error}=await qq;return !error||!/does not exist|schema cache|42P01|PGRST20/i.test(String(error.message||'')+' '+String(error.code||''))}catch(e){return false}})();
 // Dec 12 part 3 (21_athlete_private_notes.sql): staff-only notes; null = that file was not run yet (notes stay on the athlete row)
 // Stage 4 step 1 (47_member_details.sql): member title, bio, profile fields and phone; null = that file was not run yet
 const optN=(t,cols,o)=>page(t,cols,o).catch(e=>/does not exist|schema cache|42P01|PGRST20/i.test(String(e&&(e.message||e.code)))?null:Promise.reject(e));
 // Stage 4 step 2 (49_photos.sql): photos are files in the academy-photos bucket; false = that file was not run yet
 const pPhotos=Promise.resolve(sb.rpc('photos_ready',{})).then(({data,error})=>!error&&data===true,()=>false);
 const pDetails=pPhotos.then(ph=>optN('member_details','user_id,title,bio,data'+(ph?',photo':''),'user_id')),pContacts=optN('member_contacts','user_id,phone','user_id');
 const pPrivate=page('athlete_private','athlete_id,medical,notes','athlete_id').catch(e=>/does not exist|schema cache|42P01|PGRST20/i.test(String(e&&(e.message||e.code)))?null:Promise.reject(e));
 // Dec 12 part 2 (18_share_reports_programs.sql): shared reports and own programs for an athlete / parent (view-only copies)
 const pPortal=Promise.resolve(sb.rpc('portal_records',{})).then(({data,error})=>{if(error){if(/does not exist|schema cache|42883|PGRST20|PGRST202/i.test(String(error.message||'')+' '+String(error.code||'')))return [];throw error}return arr(data)});
 // v305 (83_security_hardening.sql): signed medical certificates for staff who may see the clearance, but not the doctor's notes; empty if that file was not run yet
 const pMed=org?Promise.resolve(sb.rpc('med_cert_summaries',{p_org:org})).then(({data,error})=>{if(error){if(/does not exist|schema cache|42883|PGRST20/i.test(String(error.message||'')+' '+String(error.code||'')))return [];throw error}return arr(data)}):Promise.resolve([]);
 const pMembers=page('org_members','user_id,role,status,display_name,joined_at','user_id');
 const pProfiles=pMembers.then(async L=>{const ids=L.map(m=>m.user_id),out=[];for(let i=0;i<ids.length;i+=100){const {data,error}=await sb.from('profiles').select('id,name,email,phone,last_login').in('id',ids.slice(i,i+100));if(error)throw error;out.push(...arr(data))}return out});
 const pMain=Promise.all([
  page('teams','*','id'),page('athletes','*','id',live),page('team_members','team_id,athlete_id,added_at','athlete_id'),
  page('test_results','*','id',live),page('payments','*','id',live),page('athlete_records','*','id',live),page('org_records','*','id',live),
  page('org_settings','key,value,members_can_read','key'),pMembers,
  page('invites','*','id'),page('coach_assignments','*','id'),page('athlete_links','*','id')]);
 const [[athlete_permissions,ranking_prefs,record_shares],share_ready,photos_ready,member_details,member_contacts,athlete_private,portal,medc,[teams,athletes,team_members,test_results,payments,athlete_records,org_records,org_settings,org_members,invites,coach_assignments,athlete_links],profiles]=
  await Promise.all([pPerms,pShare,pPhotos,pDetails,pContacts,pPrivate,pPortal,pMed,pMain,pProfiles]);
 {const have=new Set(athlete_records.map(r=>r.id));medc.forEach(r=>{if(r&&!have.has(r.id))athlete_records.push(Object.assign({deleted_at:null},r))})}
 const seen=new Set(org_records.map(r=>r.id));
 portal.forEach(r=>{if(r&&!seen.has(r.id)&&(!org||r.org_id===org)){seen.add(r.id);org_records.push({id:r.id,org_id:r.org_id,kind:r.kind,name:r.name||'',record_date:r.record_date,
  legacy_id:r.legacy_id,data:r.data,visibility:'staff',team_id:null,deleted_at:null,portal:r.source||'shared'})}});
 return {teams,athletes,team_members,test_results,payments,athlete_records,org_records,org_settings,org_members,profiles,invites,coach_assignments,athlete_links,athlete_permissions,ranking_prefs,record_shares,athlete_private,share_ready,member_details,member_contacts,photos_ready}}

const BMT={TEST_REFS:BMT_TEST_REFS,PEOPLE,PEOPLE_RO:PEOPLE,LOCAL_ONLY,RO_KEYS,toRows,fromRows,diffRows,writeRows,readAll,same,ctx:null,org:null};
BMT.ref=url=>{const m=/^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/i.exec(String(url||'').trim());return m?m[1].toLowerCase():''};
BMT.flag=()=>{try{return globalThis.localStorage&&localStorage.getItem('bm_tables')==='1'}catch(e){return false}};
BMT.on=()=>{try{if(typeof CLOUD_CFG==='undefined'||!CLOUD_CFG.url)return false;
 if(BMT.flag()&&BMT_TEST_REFS.includes(BMT.ref(CLOUD_CFG.url)))return true;   // test project, switched on on this device
 return !!(CLOUD_CFG.fromCode&&CLOUD_CFG.tables&&BMT.ref(CLOUD_CFG.url))}catch(e){return false}};   // production: "tables = on" in sk/config.sk
// keep a test-project address saved on this device (otherwise sk/config.sk would replace it with the live one)
BMT.keepLocalCfg=()=>BMT.flag()&&typeof CLOUD_CFG!=='undefined'&&BMT_TEST_REFS.includes(BMT.ref(CLOUD_CFG.url));

/* ---------- glue with the app's sync (uses app.js globals at call time) ---------- */
function rowsOf(d){PHBASE=true;try{return toRows(d||{},BMT.ctx).rows}finally{PHBASE=false}}   // the base: what the server holds now
async function version(){const {data,error}=await SB.rpc('bm_org_version',{p_org:BMT.org});if(error)throw error;return String(data||'')}
/* v293: the academy settings (org_settings) are saved by the Owner / Organization Admin; the server refuses them from any other login.
   But some values change by themselves or belong to one person: the counter of printed reports, "this test is already linked", which
   sensor belongs to which athlete, TV screens, kg / lb, own 3D Motion Lab choice. For a coach every print or download then ended in
   "1 change(s) not allowed for your role - undone", and a linked Live VBT test was saved again every few seconds. These values now stay
   on this device for that login and are never sent. A real change of an academy setting is still sent, refused and reported as before. */
const MY_META=['reports','protoSeeded','vbSt','dvPair','tv','spUnit','wUnit','annSeen','lw'],STAFF_SET=['coach','xp','ppdTpl','fcNormEdits','fcNormCustom'];
const noSet=()=>typeof CME!=='undefined'&&!!CME&&!!CME.id&&typeof isAdmin==='function'&&!isAdmin(CME);
const myKey=()=>'bm_mine_'+CME.id+'_'+BMT.org;
function myGet(){try{const o=JSON.parse(localStorage.getItem(myKey())||'{}');return isObj(o)?o:{}}catch(e){return {}}}
// before a save: remember my values here and give the base the same ones, so they count as saved
function myKeep(){if(!noSet()||!CBASE.data||!isObj(db.meta))return;const B=CBASE.data,o=myGet();let ch=false;if(!isObj(B.meta))B.meta={};
 MY_META.forEach(k=>{const v=db.meta[k];if(same(B.meta[k],v))return;ch=true;if(v===undefined){delete o[k];delete B.meta[k]}else{o[k]=cClone(v);B.meta[k]=cClone(v)}});
 const mine=isObj(db.motionPrefs)?db.motionPrefs[CME.id]:undefined,was=isObj(B.motionPrefs)?B.motionPrefs[CME.id]:undefined;
 if(isObj(mine)&&!same(mine,was)){ch=true;o.motionPref=cClone(mine);if(!isObj(B.motionPrefs))B.motionPrefs={};B.motionPrefs[CME.id]=cClone(mine)}
 if(ch)try{localStorage.setItem(myKey(),JSON.stringify(o))}catch(e){}}
// after a read: my own values lie over the academy's
function myOver(data){if(!noSet())return;const o=myGet();if(!Object.keys(o).length)return;data.meta=Object.assign({},isObj(data.meta)?data.meta:{});
 MY_META.forEach(k=>{if(o[k]!==undefined)data.meta[k]=k==='vbSt'?Object.assign({},data.meta.vbSt,o.vbSt):o[k]});if(isObj(o.motionPref))data.motionPrefs=Object.assign({},isObj(data.motionPrefs)?data.motionPrefs:{},{[CME.id]:o.motionPref})}
// a settings object that a page only filled with its starting values (the academy has none yet) is not a change by this person
const startSet=(k,v)=>k==='anCfg'?Object.values(isObj(v)?v:{}).every(x=>x==='Auto'):k==='rc'?!Object.values(isObj(v)?v:{}).some(x=>Array.isArray(x)&&x.length):true;
function mySkip(now,base){if(!noSet())return now;[...now.values()].forEach(r=>{if(r.t==='org_settings'&&!STAFF_SET.includes(r.c.key)&&!base.has(r.key)&&startSet(r.c.key,r.c.value))now.delete(r.key)});return now}
/* v294: settings the Owner can open for one coach (79_coach_locks.sql, js/coach-locks.js). They go through save_coach_setting: the server
   asks for the lock at every save and writes only that part of the settings, so a coach never sends the rest. What was dealt with here is
   taken out of the normal save. If the server does not have the function, the change goes the normal way and is refused as before. */
const LK_ROW={recruiting:['rc'],analytics:['anCfg'],load:['meta','load'],ready:['meta','ready']};
const lkNorm=(a,v)=>{v=isObj(v)?v:{};return a==='recruiting'?Object.assign({on:true,media:[],crm:[],posts:[]},v):a==='analytics'?Object.assign({vbt:'Auto',gps:'Auto',fd:'Auto',well:'Auto',test:'Auto',grow:'Auto'},v):v};
async function lockSave(now,base){const out={written:0,locked:[],failed:[]};if(!noSet()||typeof BMLock==='undefined'||!BMLock.server())return out;
 for(const a of Object.keys(LK_ROW)){const [key,sub]=LK_ROW[a],k='org_settings|'+key,n=now.get(k),b=base.get(k);if(!n)continue;
  const part=r=>{const v=r&&r.c.value;return sub?(isObj(v)?v[sub]:undefined):v},nv=part(n),bv=part(b);if(same(nv,bv))continue;
  if(!same(lkNorm(a,nv),lkNorm(a,bv))){const {error}=await SB.rpc('save_coach_setting',{p_org:BMT.org,p_area:a,p_value:isObj(nv)?nv:{}});
   if(error){const m=String(error.message||'')+' '+String(error.code||'');if(/PGRST202|Could not find the function|42883/i.test(m))return out;
    if(denyErr(error))out.locked.push(BMLock.name(a));else if(/22023|P0001/.test(m))out.failed.push(BMLock.name(a)+': '+error.message);else throw error}
   else out.written++}
  // this part counts as saved (or refused): the normal save must not send it
  const v=sub?omit(n.c.value,[sub]):bv;if(sub&&bv!==undefined)v[sub]=bv;
  if(v===undefined)now.delete(k);else now.set(k,Object.assign({},n,{c:Object.assign({},n.c,{value:v})}))}
 return out}
// read the academy and build the app's db shape. Device-only keys come from this device.
async function load(){
 // the version is asked first: if somebody saves while we read, the next check sees a newer version and reads again
 const pV=version();pV.catch(()=>{});const T=await readAll(SB,BMT.org);const ver=await pV;const {data,ctx}=fromRows(T);BMT.ctx=ctx;
 if(ctx.photos){await phIn(data);phAuto()}else PHRAW.clear();   // Stage 4 step 2: photo files -> pictures on this device
 const sd=seed();Object.keys(sd).forEach(k=>{if(Array.isArray(sd[k])&&data[k]===undefined)data[k]=[]});
 ORG_LISTS.forEach(k=>{if(data[k]===undefined)data[k]=[]});
 LOCAL_ONLY.forEach(k=>{if(k!=='__sc'&&db&&db[k]!==undefined)data[k]=cClone(db[k])});
 if(db&&isObj(db.comms))data.comms=Object.assign(omit(cClone(db.comms),['prefs']),data.comms||{});
 // Stage 4 step 1: "My profile" shows this login's saved details (title, bio, phone ...), so every device shows the same
 if(ctx.details&&typeof CME!=='undefined'&&CME&&CME.id){const mine=arr(data.users).find(u=>u&&u.id===CME.id);
  if(mine){const pr=data.profile=Object.assign({},isObj(data.profile)?data.profile:{});
   // who I am comes from my login and my member row, not from this device
   if(ctx.photos&&mine.photo)pr.photo=mine.photo;pr.first=mine.first||'';pr.last=mine.last||'';pr.pref='';pr.name=mine.name||pr.name||'';pr.email=CME.email||pr.email||'';pr.role=mine.role||CME.role||pr.role;
   if(arr(ctx.detIds).includes(CME.id))D_KEYS.forEach(k=>{pr[k]=mine[k]||''})}}
 myOver(data);bmSafeIds(data);return {remote:data,ver}}
// lists that only change through server functions: always show what the tables say.
// (Stage 3b: people are merged like any other list now, so an unsaved local change is not lost when someone else saves.)
function peopleFrom(remote){RO_KEYS.forEach(k=>{if(remote[k]===undefined)delete db[k];else db[k]=cClone(remote[k])})}

/* ---------- Stage 3b: people changes -> one save_people call ---------- */
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isU=v=>UUID_RE.test(String(v==null?'':v));
const USTW={Active:'Active',Invited:'Pending',Pending:'Pending',Inactive:'Disabled',Disabled:'Disabled',Archived:'Removed',Removed:'Removed'};
const INV_ST=['Pending','Accepted','Expired','Revoked'];
const M_KEYS=['id','authId','role','status','name','first','last','display','joined'];   // what a member row holds in table mode (email comes from the login)
const D_DATA=['dept','certs','spec','sports','groups','contact','avail'];               // Stage 4 step 1 (47): saved in member_details.data
const D_KEYS=['title','bio','phone',...D_DATA];                                          // saved with save_member_details
const noBlank=o=>{const r={};Object.keys(o).forEach(k=>{if(o[k]!==undefined&&o[k]!==null&&o[k]!=='')r[k]=o[k]});return r};
const uDisp=u=>String(u&&(u.display||[u.first,u.last].filter(Boolean).join(' ')||u.name)||'').trim();
function peopleChanges(base,now,ctx){
 const out={changes:[],local:[],extra:0,details:[]};const det=!!(ctx&&ctx.details);const B=isObj(base)?base:{},N=isObj(now)?now:{};
 const ath=a=>a==null||a===''?null:(ctx&&ctx.ath&&ctx.ath[String(a)])||null;
 const byId=L=>{const m=new Map();arr(L).forEach(x=>{const k=idOf(x);if(k)m.set(k,x)});return m};
 const each=(k,fn)=>{const b=byId(B[k]),n=byId(N[k]);
  n.forEach((x,id)=>{const o=b.get(id);if(!o)fn('add',id,x,null);else if(!same(o,x))fn('change',id,x,o)});
  b.forEach((o,id)=>{if(!n.has(id))fn('remove',id,null,o)})};
 const push=(t,op,id,row)=>out.changes.push({t,op,id,row:row||{}});
 // members: role, status and name of people who already have a login
 each('users',(op,id,x,o)=>{
  if(!isU(id)){if(op!=='remove')out.local.push({coll:'users',id,why:'needs a login: send an invite'});return}
  if(op==='remove'){push('member','remove',id);return}
  const row={};
  if(!o||x.role!==o.role)row.role=x.role;
  if(!o||x.status!==o.status)row.status=USTW[x.status]||'Disabled';
  if(!o||uDisp(x)!==uDisp(o))row.display_name=uDisp(x);
  const blank=v=>v==null||v==='';
  if(det){const d={user_id:id},dd={};D_KEYS.forEach(k=>{const a=o?o[k]:undefined,b=x[k];if(same(a,b)||(blank(a)&&blank(b)))return;
    const v=b==null?'':String(b);if(D_DATA.includes(k))dd[k]=v;else d[k]=v});if(Object.keys(dd).length)d.data=dd;
   // Stage 4 step 2 (49): the photo is sent as its file ref; a picture that could not be uploaded stays on this device
   if(ctx.photos){const a=phOut('m:'+id,o?o.photo:undefined,true),b=phOut('m:'+id,x.photo,false);
    if(!(same(a,b)||(blank(a)&&blank(b)))){if(blank(b)||isSB(b))d.photo=blank(b)?'':b;else out.extra++}}
   if(Object.keys(d).length>1)out.details.push(d)}
  if(o&&Object.keys(Object.assign({},x,o)).some(k=>!M_KEYS.includes(k)&&!(det&&(D_KEYS.includes(k)||(ctx.photos&&k==='photo')))&&!same(x[k],o[k])&&!(blank(x[k])&&blank(o[k]))))out.extra++;
  if(Object.keys(row).length)push('member',op==='add'?'change':op,id,row)});
 // Stage 4 step 2 (49): a member whose old picture was just moved to a file: only the photo link changes
 if(det&&ctx.photos){const b=byId(B.users),done=new Set(out.details.map(d=>d.user_id));
  byId(N.users).forEach((x,id)=>{const o=b.get(id);if(!o||done.has(id)||!isU(id)||!isDU(x.photo)||o.photo!==x.photo)return;
   const r=phOut('m:'+id,x.photo,false);if(isSB(r)&&phOut('m:'+id,o.photo,true)!==r)out.details.push({user_id:id,photo:r})})}
 // invites
 const invRow=x=>{const r={email:String(x.email||'').trim().toLowerCase(),role:x.role,status:INV_ST.includes(x.status)?x.status:'Pending',
  athlete_id:ath(x.athlete),coach_id:isU(x.coach)?x.coach:null,data:noBlank({first:x.first,last:x.last,notes:x.notes,accepted:x.accepted})};
  const e=dt(x.expires);if(e)r.expires_on=e;return r};
 each('invites',(op,id,x,o)=>{if(op==='remove'){push('invite','remove',id);return}
  if(x.athlete&&!ath(x.athlete)){out.local.push({coll:'invites',id,why:'its athlete is not saved yet, or you cannot see it'});return}
  const r=invRow(x);const tk=String(x.token||'');if(op==='add'||tk!==String(o.token||''))r.token=tk;else if(same(invRow(o),r))return;
  push('invite',op,id,r)});
 // coach assignments
 const caRow=x=>{const r={coach_id:x.coach,athlete_id:ath(x.athlete),status:x.status==='Active'?'Active':'Archived',notes:String(x.notes||'')};
  const d=dt(x.date);if(d)r.assigned_on=d;return r};
 each('coachAsg',(op,id,x,o)=>{if(op==='remove'){push('coach','remove',id);return}
  const r=caRow(x);
  if(op==='add'&&(!isU(x.coach)||!r.athlete_id)){out.local.push({coll:'coachAsg',id,why:!isU(x.coach)?'the coach needs a login':'its athlete is not saved yet, or you cannot see it'});return}
  if(op==='change'&&same(caRow(o),r))return;
  push('coach',op,id,r)});
 // athlete links (login = this athlete) and parent links (login = parent of this athlete)
 ['athLinks','parentLinks'].forEach(k=>each(k,(op,id,x,o)=>{if(op==='remove'){push('link','remove',id);return}
  const r={user_id:x.user,athlete_id:ath(x.athlete),relation:k==='athLinks'?'self':(x.rel==='guardian'?'guardian':'parent'),status:x.status==='Active'?'Active':'Archived'};
  if(op==='add'&&(!isU(x.user)||!r.athlete_id)){out.local.push({coll:k,id,why:!isU(x.user)?'the login does not exist yet: send an invite':'its athlete is not saved yet, or you cannot see it'});return}
  if(op==='change'&&(o.status==='Active')===(x.status==='Active'))return;
  push('link',op,id,r)}));
 // removes first, then changes (an archive frees the place), then adds; members before the links that need their role
 const R={remove:0,change:1,add:2},T={member:0,invite:1,coach:2,link:3};
 out.changes.sort((a,b)=>R[a.op]-R[b.op]||T[a.t]-T[b.t]);
 return out}
BMT.peopleChanges=peopleChanges;
async function saveDetails(rows){
 const {data,error}=await SB.rpc('save_member_details',{p_org:BMT.org,p_rows:rows});if(error)throw error;
 let d=data;if(typeof d==='string'){try{d=JSON.parse(d)}catch(e){}}return arr(d)}
async function savePeople(changes){
 const {data,error}=await SB.rpc('save_people',{p_org:BMT.org,p_changes:{changes}});if(error)throw error;
 let d=data;if(typeof d==='string'){try{d=JSON.parse(d)}catch(e){}}return arr(d)}
function keepLocal(){try{localStorage.setItem(KEY,Shubham.stringify(db))}catch(e){}try{if(typeof bmPendSync==='function')bmPendSync()}catch(e){}}
const ust={Active:'Active',Pending:'Pending',Disabled:'Disabled',Removed:'Disabled'};

/* Dec 12 part 5: a tab works only for the login it was opened with. All tabs of one browser share one sign-in, so when another tab
   signs in to a different account (or signs out), this tab stops syncing instead of showing or saving that account's data. */
BMT.stopped=false;
async function sameUser(){if(BMT.stopped)return false;if(typeof CME==='undefined'||!CME||!CME.id)return true;let u=null;
 // v205: a session the cloud could not refresh (maintenance, no internet) is not a sign-out: the next cloud call reports the downtime
 try{const {data,error}=await SB.auth.getSession();if(error&&!(data&&data.session)&&typeof bmCloudDown==='function'&&bmCloudDown(error))return true;
  u=data&&data.session&&data.session.user?data.session.user.id:null}catch(e){return true}
 if(u===CME.id)return true;BMT.switched(u);return false}
BMT.sameUser=sameUser;
BMT.switched=function(){if(BMT.stopped)return;BMT.stopped=true;try{BMT.msgReset()}catch(e){}try{clearTimeout(cPushT)}catch(e){}
 CSYNC={state:'Stopped',at:Date.now(),err:'This browser is now signed in to another account'};
 try{modal(`<h3 style="margin-top:0">Signed in to another account in this browser</h3><p>Another tab of this browser signed in to a different account, or signed out. This tab has stopped syncing, so it does not show or save that account's data. Nothing was changed.</p><p class="muted">To test several roles at the same time, use a separate browser or a private window for each login.</p><div class="row" style="justify-content:flex-end"><button class="btn pri" onclick="location.reload()">Reload</button></div>`)}catch(e){}
 try{const el=document.getElementById('cloudDot');if(el&&typeof cloudDot==='function')el.outerHTML=cloudDot()}catch(e){}};
// signing out in this tab: forget the last sync, so the next login never merges with the previous login's data
BMT.reset=function(){try{BMT.msgReset()}catch(e){}CBASE={data:null,ts:null};CDIRTY=false;CPEND=null;try{clearTimeout(cPushT)}catch(e){}
 if(typeof SC!=='undefined'){SC.full=null;SC.on=false}BMT.ctx=null;BMT.org=null;BMT.stopped=false;waitSeen=null};

BMT.me=async function(){BMT.stopped=false;
 if(!SB._bmAuthWatch&&SB.auth&&typeof SB.auth.onAuthStateChange==='function'){SB._bmAuthWatch=1;
  SB.auth.onAuthStateChange((ev,ses)=>{if(ev==='INITIAL_SESSION'||!CME||!CME.id||(typeof bmT==='function'&&!bmT()))return;const u=ses&&ses.user?ses.user.id:null;if(u!==CME.id)setTimeout(()=>{sameUser()},0)})}
 const {data:u,error:ue}=await SB.auth.getUser();if(ue&&bmCloudDown(ue))throw new Error('offline: '+(ue.message||ue.name));if(!u||!u.user){CME=null;return}
 const uid_=u.user.id;let tok='';try{tok=localStorage.getItem('bm_inv')||''}catch(e){}
 if(tok){try{await SB.rpc('accept_invite',{tok})}catch(e){}try{localStorage.removeItem('bm_inv')}catch(e){}}
 const {data:p,error}=await SB.from('profiles').select('id,name,email,phone,created_at,last_login').eq('id',uid_).maybeSingle();if(error)throw error;
 if(!p){CME=null;CSYNC.err='Your profile row is missing on this project.';return}
 const {data:ms,error:me}=await SB.from('org_members').select('org_id,role,status,display_name,joined_at').eq('user_id',uid_);
 if(me){CME=null;CSYNC.err='Table mode: this project does not have the academy tables ('+(me.message||me.code)+')';return}
 let pick='';try{pick=localStorage.getItem('bm_org')||''}catch(e){}
 // v203 (59): no active membership yet → ask the server to join every academy that invited this confirmed email
 // (the invite link may have been opened on another device, or the invite was closed before the person joined)
 let L=arr(ms);if(!L.some(x=>x.status==='Active')){try{const {data:j,error:je}=await SB.rpc('join_my_invites');
  if(!je&&j&&j.joined>0){const r2=await SB.from('org_members').select('org_id,role,status,display_name,joined_at').eq('user_id',uid_);if(!r2.error)L=arr(r2.data)}}catch(e){}}
 const m=L.find(x=>x.org_id===pick&&x.status==='Active')||L.find(x=>x.status==='Active')||L.find(x=>x.status==='Pending')||L[0];
 // name: academy name for this member, then the login profile, then the login's own details, then this device's profile.
 // If the login profile has no name yet, save the one found, so every device shows it (a member may update their own profile row).
 let dev={};try{dev=(Shubham.parse(localStorage.getItem(KEY)||'{}')||{}).profile||{}}catch(e){}
 const um=u.user.user_metadata||{};const nm=[m&&m.display_name,p.name,um.full_name,um.name,dev.name].map(x=>String(x||'').trim()).find(x=>x&&!x.includes('@'))||'';
 if(nm&&!String(p.name||'').trim()){try{await SB.from('profiles').update({name:nm}).eq('id',uid_)}catch(e){}}
 const base={id:uid_,user:uid_,name:nm||p.email,email:normEmail(p.email),phone:p.phone||'',created:String(p.created_at||'').slice(0,10),lastLogin:p.last_login||''};
 if(!m){CME=Object.assign(base,{role:'Viewer',status:'Pending',owner:false,org:null});return}
 BMT.org=m.org_id;
 CME=Object.assign(base,{role:m.role,status:ust[m.status]||'Disabled',owner:m.role==='Owner',org:m.org_id});
 if(CME.status!=='Active')return;
 try{localStorage.setItem('bm_cme_off',JSON.stringify({me:CME,uid:uid_,at:Date.now()}))}catch(e){}
 await cloudPull();cloudLive();BMT.msgStart();BMT.commLoad().then(ok=>{if(ok)msgRedraw()},()=>{});BMT.mcLoad().then(ok=>{if(ok)mcRedraw()},()=>{});
 if(isAdmin(CME))setTimeout(()=>{cloudProfiles().then(()=>{const n=(CPROF||[]).filter(a=>a.status==='Pending').length;if(n)toast(`👤 ${n} new account(s) waiting for your approval – Coaches & Users`);BMT.waitCheck()}).catch(()=>{})},1500)};

BMT.pull=async function(rerender){if(!SB||!CME||BMT.stopped)return;if(!BMT.org)BMT.org=CME.org;if(!(await sameUser()))return;
 const rs=typeof bmPendRestore==='function'?await bmPendRestore(false):false;   // v207: changes a reload left waiting on this device
 cPulling=true;CSYNC.state='Syncing…';
 try{const {remote,ver}=await load();if(!(await sameUser())){cPulling=false;return}
  if(CDIRTY&&CBASE.data)db=Object.assign(seed(),bmPendMerge(CBASE.data,db,remote));else db=Object.assign(seed(),remote);
  peopleFrom(remote);cSetBase(remote,ver);CPEND=null;keepLocal();CSYNC={state:'Synced',at:Date.now(),err:''};authDb();if(typeof bmDownClear==='function'&&!OFF.on)bmDownClear(true)}   // v184: a fresh read replaces any older waiting copy
 catch(e){CSYNC.err=String(e.message||e);CSYNC.state='Offline';if(typeof bmCloudDown==='function'&&bmCloudDown(e)){BMDOWN.on=true;BMDOWN.why=navigator.onLine===false?'net':'cloud';bmDownBar()}}
 cPulling=false;if(rs&&CDIRTY&&CSYNC.state==='Synced')setTimeout(()=>cloudPush(true),0);if(rerender){applyBrand();render();toast(CSYNC.err?'Sync failed: '+CSYNC.err:'Latest data loaded')}};

BMT.apply=function(remote,ts){if(!remote||typeof remote!=='object'||BMT.stopped)return;bmSafeIds(remote);
 if(CDIRTY||(CBASE.data&&!cEq(CBASE.data,db))){db=Object.assign(seed(),bmPendMerge(CBASE.data,db,remote));peopleFrom(remote);cSetBase(remote,ts);CDIRTY=true;keepLocal();cloudQueue()}
 else{db=Object.assign(seed(),remote);cSetBase(remote,ts);keepLocal()}
 CSYNC={state:'Synced',at:Date.now(),err:''};try{authDb()}catch(e){}applyBrand();render()};

/* v262 – the Refresh button: ask the server for its version first (one small question). Same version = this device already has
   everything, so the page is back at once; member names and photos, which the version does not cover, follow quietly. */
BMT.fresh=async function(){if(!SB||!CME||BMT.stopped||!CBASE.data||!CBASE.ts||CDIRTY||cPulling||CSYNC.state!=='Synced')return false;
 try{return (await version())===CBASE.ts&&!CDIRTY}catch(e){return false}};

BMT.push=async function(force){if(!SB||!CME||CME.status!=='Active'||!BMT.org||BMT.stopped)return;if(cloudPush._run){cloudPush._again=true;return}if(!(await sameUser()))return;cloudPush._run=true;
 let note='';
 try{myKeep();
  // 1) someone else saved since our last sync: merge their changes in first
  const v0=await version();
  if(v0!==CBASE.ts){const {remote,ver}=await load();if(!(await sameUser()))throw new Error('another account signed in in this browser');db=Object.assign(seed(),bmPendMerge(CBASE.data,db,remote));peopleFrom(remote);cSetBase(remote,ver);cloudPush._merged=true;keepLocal()}
  // 2) a big drop in a list is probably an accident: ask first (same as before)
  const loss=cBigLoss(CBASE.data,db);
  if(loss.length&&!cloudPush._ok){CSYNC={state:'Not saved – waiting for your OK',at:Date.now(),err:'large delete'};
   modal(`<h3 style="margin-top:0">⚠ Large delete – confirm before saving to the cloud</h3><p>This change removes a lot of data for everyone:</p><ul>${loss.map(x=>`<li>${esc(x)}</li>`).join('')}</ul><p class="muted">If you did not mean this, choose <b>Keep cloud data</b>: the cloud copy is loaded again and nothing is deleted.</p><div class="row" style="justify-content:flex-end;gap:6px"><button class="btn" onclick="closeModal();CDIRTY=false;cloudPull(true)">Keep cloud data</button><button class="btn pri danger" onclick="closeModal();cloudPush._ok=true;cloudPush(true)">Yes, delete and save</button></div>`)}
  else{
   // 3) write only what changed
   const snap=cClone(db);if(BMPEND.up)BMPEND.mine=cMine(CBASE.data,snap);
   // 3a) photos (49): upload the new pictures first, so the rows keep only the file ref
   let phr=null,phBefore=null;if(BMT.ctx&&BMT.ctx.photos){phBefore=phRefs(CBASE.data||{},true);phr=await phUpload(snap)}
   const nowT=toRows(snap,BMT.ctx);if(!(await sameUser()))throw new Error('another account signed in in this browser');const baseR=rowsOf(CBASE.data),nowR=mySkip(nowT.rows,baseR),lk=await lockSave(nowR,baseR),res=await writeRows(SB,BMT.org,baseR,nowR,BMT.ctx);
   // 3b) people: one server call; the server checks the role and writes the audit lines (after the athletes above, so new athletes have their id)
   const pc=peopleChanges(CBASE.data,snap,BMT.ctx);let pres=[],perr=null;
   if(pc.changes.length){try{pres=await savePeople(pc.changes)}catch(e){perr=e}}
   let dres=[],derr=null;if(pc.details.length){try{dres=await saveDetails(pc.details)}catch(e){derr=e}}
   BMT.lastPeople={sent:pc.changes,res:pres,local:pc.local,err:perr?String(perr.message||perr.code||perr):'',details:pc.details,dres,derr:derr?String(derr.message||derr.code||derr):''};
   // 4) read back: refused changes are undone here; records that cannot be stored stay on this device
   const {remote,ver}=await load();if(!(await sameUser()))throw new Error('another account signed in in this browser');const during=!cEq(snap,db);
   db=Object.assign(seed(),cMerge(snap,db,remote));peopleFrom(remote);
   nowT.bad.filter(b=>!(b.ath&&BMT.gone.has(b.ath))).forEach(b=>{const L=snap[b.coll];if(!Array.isArray(L)||!Array.isArray(db[b.coll]))return;
    if(!db[b.coll].some(x=>idOf(x)===b.id)){const x=L.find(y=>idOf(y)===b.id);if(x)db[b.coll].push(x)}});
   cSetBase(remote,ver);CDIRTY=during;cloudPush._ok=false;keepLocal();cloudPush._merged=true;
   if(phBefore)await phClean(phBefore,snap,remote,phr&&phr.made);
   if(phr&&phr.more)cloudPush._again=true;   // more old photos to move: next save in a moment
   const parts=[];
   if(phr&&phr.failed)parts.push(`${phr.failed} photo(s) not uploaded (${phr.why}); they are kept as before`);
   // v294: a refused team or setting names the lock instead of "not allowed for your role"
   if(typeof BMLock!=='undefined'&&BMLock.needs('teams')&&res.denied.some(x=>/^team(s|_members)\|/.test(x.key)))lk.locked.push(BMLock.name('teams'));
   const den=res.denied.filter(x=>!(lk.locked.length&&/^team(s|_members)\|/.test(x.key)));
   if(lk.locked.length){parts.push(`${lk.locked.join(', ')}: locked by the Owner – your change was undone`);BMLock.load()}
   if(lk.failed.length)parts.push(lk.failed.join(' · '));
   if(den.length)parts.push(`${den.length} change(s) not allowed for your role – undone`);
   if(res.failed.length)parts.push(`${res.failed.length} change(s) failed`);
   const kept=nowT.bad.filter(b=>!(b.ath&&BMT.gone.has(b.ath)));
   if(kept.length)parts.push(`${kept.length} record(s) kept on this device only (${kept[0].why})`);
   if(perr&&/PGRST202|Could not find the function/i.test(String(perr.code||'')+' '+String(perr.message||'')))parts.push('People changes were not saved: run 32_save_people.sql on the test project');
   else if(perr)parts.push('People changes failed: '+String(perr.message||perr));
   const pn=r=>pres.filter(x=>x&&x.result===r);
   if(pn('denied').length)parts.push(`${pn('denied').length} people change(s) not allowed for your role – undone`);
   if(pn('failed').length)parts.push(`${pn('failed').length} people change(s) failed (${pn('failed')[0].why||'error'})`);
   const nl=pc.local.length+pn('skipped').length;
   if(nl)parts.push(`${nl} new people change(s) not saved: ${(pc.local[0]||pn('skipped')[0]).why}`);
   if(derr&&/PGRST202|Could not find the function/i.test(String(derr.code||'')+' '+String(derr.message||'')))parts.push('Member details were not saved: run 47_member_details.sql on the test project');
   else if(derr)parts.push('Member details failed: '+String(derr.message||derr));
   const dn=r=>dres.filter(x=>x&&x.result===r);
   if(dn('denied').length)parts.push(`${dn('denied').length} member detail change(s) not allowed for your role – undone`);
   if(dn('failed').length)parts.push(`${dn('failed').length} member detail change(s) failed (${dn('failed')[0].why||'error'})`);
   if(pc.extra)note=BMT.ctx&&BMT.ctx.photos?'Saved. The photo could not be uploaded, so it stays on this device for now':BMT.ctx&&BMT.ctx.details?'Saved. The photo stays on this device until 49_photos.sql is run on the test project':'Saved. Title, bio, phone and photo stay on this device until 47_member_details.sql is run on the test project';
   CSYNC={state:parts.length?'Saved with problems':'Saved to cloud',at:Date.now(),err:parts.join(' · ')};
   BMT.last=res;bmDownClear(true);const shown=bmPendDone(parts);if(parts.length&&force!==false&&!shown)toast('Cloud: '+parts.join(' · '));else if(note&&!shown)toast(note)}}
 catch(e){if(!BMT.stopped){if(bmDownErr(e)){if(force!==false)toast(C_NOTYET)}else{CSYNC.err=String(e.message||e);CSYNC.state='Not saved';if(!bmRawErr(e)){if(force!==false)toast('Cloud save failed — '+CSYNC.err)}else bmDownMaybe(e).then(d=>{if(force!==false)toast(d?C_NOTYET:'Cloud save failed — '+CSYNC.err)})}}}
 cloudPush._run=false;bmPendSync();if(cloudPush._merged){cloudPush._merged=false;setTimeout(cRefreshView,0)}setTimeout(cApplyPending,0);
 if(cloudPush._again){cloudPush._again=false;setTimeout(()=>cloudPush(false),300)}
 const el=document.getElementById('cloudDot');if(el)el.outerHTML=cloudDot()};

BMT.check=async function(){if(!SB||!CME||CME.status!=='Active'||!BMT.org||cloudPush._run||BMT.check._run||OFF.on||BMT.stopped)return;BMT.check._run=true;
 try{if(!(await sameUser()))return;const v=await version();if(v&&v!==CBASE.ts){const {remote,ver}=await load();if(!(await sameUser()))return;
  if(cBusy()||cloudPush._run)CPEND={data:remote,ts:ver};else{CPEND=null;cApplyRemote(remote,ver);toast('Updated by another device')}}
  bmDownClear()}
 catch(e){bmDownMaybe(e)}finally{BMT.check._run=false}};

BMT.live=function(){if(!SB||SB._bmLive||!BMT.org)return;SB._bmLive=1;let t=null;const kick=()=>{clearTimeout(t);t=setTimeout(()=>cCheckRemote(),800)};
 const ch=SB.channel('bm_tables_'+BMT.org);
 ['teams','athletes','team_members','test_results','payments','athlete_records','org_records','org_settings','org_members','invites','coach_assignments','athlete_links',
  'athlete_permissions','ranking_prefs','record_shares','athlete_private','member_details','member_contacts']
  .forEach(tb=>ch.on('postgres_changes',{event:'*',schema:'public',table:tb,filter:'org_id=eq.'+BMT.org},tb==='org_members'?()=>{kick();setTimeout(BMT.waitCheck,1000)}:kick));
 ch.subscribe()};

// accounts panel (Owner / Organization Admin): the people of this academy and their role / status
BMT.profiles=async function(){if(!SB||!isAdmin(CME)||!BMT.org)return;
 const {data:ms,error}=await SB.from('org_members').select('user_id,role,status,display_name,joined_at').eq('org_id',BMT.org).order('joined_at');if(error){toast(cErr(error));return}
 const ids=arr(ms).map(m=>m.user_id);const P={};
 if(ids.length){const {data:ps}=await SB.from('profiles').select('id,name,email,phone,created_at,last_login').in('id',ids);arr(ps).forEach(p=>P[p.id]=p)}
 CPROF=arr(ms).map(m=>{const p=P[m.user_id]||{};return {id:m.user_id,user:m.user_id,name:m.display_name||p.name||p.email||'',email:normEmail(p.email),phone:p.phone||'',
  role:m.role,status:ust[m.status]||'Disabled',owner:m.role==='Owner',created:String(p.created_at||m.joined_at||'').slice(0,10),lastLogin:p.last_login||''}});
 await cLoginInfo();if(cur()==='coaches-users')render()};
/* v284: new sign-ups. While the app is open the Owner / Organization Admin hears about a new waiting account at once
   (live connection) or within a minute (small check), not only after the next sign-in. */
let waitSeen=null,waitOrg='';
BMT.waitCheck=async function(){if(!SB||!CME||CME.status!=='Active'||!isAdmin(CME)||!BMT.org||OFF.on||BMT.stopped||BMT.waitCheck._run)return;BMT.waitCheck._run=true;
 try{const org=BMT.org,{data,error}=await SB.from('org_members').select('user_id').eq('org_id',org).eq('status','Pending');if(error||BMT.org!==org)return;
  const ids=arr(data).map(x=>x.user_id),first=waitSeen===null||waitOrg!==org,fresh=first?[]:ids.filter(i=>!waitSeen.has(i)),same=!first&&!fresh.length&&ids.length===waitSeen.size;
  waitSeen=new Set(ids);waitOrg=org;if(first||same)return;
  await cloudProfiles();if(fresh.length){const n=fresh.map(i=>(arr(CPROF).find(x=>x.id===i)||{}).name).filter(Boolean).join(', ');toast(`👤 New account waiting for your approval${n?': '+n:''} – Coaches & Users`)}
  cRefreshView()}catch(e){}finally{BMT.waitCheck._run=false}};
if(typeof document!=='undefined'){setInterval(()=>{if(document.visibilityState==='visible')BMT.waitCheck()},60000);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')setTimeout(BMT.waitCheck,1500)})}
BMT.profUpd=async function(id,patch,msg){const m={};if(patch.role)m.role=patch.role;
 if(patch.status)m.status=['Active','Pending','Disabled','Removed'].includes(patch.status)?patch.status:'Disabled';
 if(Object.keys(m).length){const {data,error}=await SB.from('org_members').update(m).eq('org_id',BMT.org).eq('user_id',id).select('user_id');
  if(error){toast(cErr(error));return false}if(!arr(data).length){toast('Not allowed for your role');return false}}
 const pf=omit(patch,['role','status']);
 if(Object.keys(pf).length){const {error}=await SB.from('profiles').update(pf).eq('id',id);if(error){toast(cErr(error));return false}}
 const a=CPROF.find(x=>x.id===id);if(a)Object.assign(a,patch);if(msg)toast(msg);return true};

/* =====================================================================
   Dec 12: archive, Live Speed Track permission and approval, ranking privacy.
   The server functions check the role; the app only shows the buttons that make sense.
   ===================================================================== */
BMT.gone=new Set();                                          // athletes archived on this device since the page opened
const sbc=()=>BMT.sb||SB;                                     // BMT.sb: local tests only
const athUuid=a=>(BMT.ctx&&BMT.ctx.ath[String(a)])||null;
async function rpc(fn,args){const {data,error}=await sbc().rpc(fn,args);if(error)throw error;
 if(typeof data==='string'){try{return JSON.parse(data)}catch(e){}}return data}
// remove an athlete and everything recorded for them from db (in table mode this archives them on save)
BMT.dropAthlete=function(d,aid){aid=String(aid);const ids=new Set(arr(d.athletes).map(idOf).filter(Boolean));
 d.athletes=arr(d.athletes).filter(a=>idOf(a)!==aid);
 arr(d.teams).forEach(t=>{if(Array.isArray(t.members))t.members=t.members.filter(m=>String(m)!==aid)});
 Object.keys(d).forEach(k=>{if(['athletes','teams','rc','comms'].includes(k)||SET_KEYS.includes(k)||ORG_LISTS.includes(k)||PEOPLE.includes(k)||RO_KEYS.includes(k)||LOCAL_ONLY.includes(k))return;
  const v=d[k];
  if(Array.isArray(v)){d[k]=v.filter(x=>!(isObj(x)&&(s(x.athlete)===aid||(x.athlete==null&&s(x.aid)===aid))));return}
  const ents=isObj(v)?Object.entries(v):[];
  if(ents.length&&ents.every(([key,x])=>isObj(x)&&ids.has(key.split('|')[0])))ents.forEach(([key])=>{if(key.split('|')[0]===aid)delete v[key]})});
 if(isObj(d.rc)&&isObj(d.rc.prof))delete d.rc.prof[aid];
 BMT.gone.add(aid);return d};
BMT.archived=()=>rpc('archived_athletes',{p_org:BMT.org});
BMT.restore=id=>rpc('restore_athlete',{p_id:id});                                   // id = row uuid from BMT.archived()
BMT.setPerm=(aid,on)=>{const u=athUuid(aid);if(!u)return Promise.reject(new Error('Athlete not found'));
 return rpc('set_athlete_permission',{p_athlete:u,p_perm:'speed_record',p_on:!!on})};
// "Share with athlete" for one Sports Specific Test / Fitness Consultation report (Owner, Org Admin or the athlete's coach)
/* Dec 12 part 6: the call always SETS the value (shared = true or false), never flips it. Each press has its own request id
   (req): the server ignores the same request sent again. src says which tab and app version sent it (kept in the audit line).
   A test project that has not run 30_share_one_line.sql yet does not know req/src: then the same call goes without them. */
BMT.setShare=async(kind,rid,on,aid,req,src)=>{const c=BMT.ctx||{};const u=c.orec&&c.orec[kind+'|'+rid];if(!u)throw new Error('Save this report first');
 const a=aid?athUuid(aid):null;const base=Object.assign({p_record:u,p_on:on===true},a?{p_athlete:a}:{});
 if(!req)return rpc('set_record_share',base);
 try{return await rpc('set_record_share',Object.assign({},base,{p_req:String(req),p_src:String(src||'')}))}
 catch(e){if(/PGRST202|Could not find the function/i.test(String(e&&e.message||'')+' '+String(e&&e.code||'')))return rpc('set_record_share',base);throw e}};
// after a press: put the server's answer into this device's copy straight away (the read back may come later or fail)
BMT.markShared=(d,kind,rid,on,aid)=>{if(!d)return;const c=BMT.ctx||{};const u=c.orec&&c.orec[kind+'|'+rid];const L=arr(d.recShares).filter(x=>!(x.kind===kind&&x.record===String(rid)));
 if(on)L.push({id:'rs:'+(u||rid),kind,record:String(rid),athlete:aid||'',at:new Date().toISOString().slice(0,19)});d.recShares=L};
BMT.shareReady=()=>!!(BMT.ctx&&BMT.ctx.shareReady);
BMT.isShared=(d,kind,rid)=>arr(d&&d.recShares).some(x=>x.kind===kind&&x.record===String(rid));
BMT.hasPerm=(d,aid)=>arr(d&&d.athPerms).some(p=>p.athlete===String(aid)&&p.perm==='speed_record'&&p.enabled);
// an athlete sends one sprint: always "Pending" until a coach approves it (the server forces this too)
BMT.submitSprint=async function(rec){const u=athUuid(rec.athlete);if(!u)throw new Error('Athlete not found');
 const x=Object.assign({},rec,{status:'Pending'});delete x.approvedBy;delete x.reviewedBy;
 const {error}=await sbc().from('athlete_records').upsert({org_id:BMT.org,legacy_id:String(rec.id),athlete_id:u,kind:'sprint',
  record_date:dt(first(rec.date,rec.at))||today(),data:x},{onConflict:'org_id,kind,legacy_id',ignoreDuplicates:true});
 if(error)throw error;return true};
BMT.rankings=aid=>{const u=athUuid(aid);if(!u)return Promise.reject(new Error('Athlete not found'));return rpc('team_rankings_for',{p_athlete:u})};
BMT.setRankName=(aid,show)=>{const u=athUuid(aid);if(!u)return Promise.reject(new Error('Athlete not found'));return rpc('set_ranking_name',{p_athlete:u,p_show:!!show})};
BMT.setAcademyRankings=on=>rpc('set_academy_rankings',{p_org:BMT.org,p_on:!!on});
BMT.rankingsOn=d=>!(d&&isObj(d.rankings)&&d.rankings.enabled===false);
// 18 or older today (no date of birth = treated as under 18, same as the server)
BMT.isAdult=function(dob){const t=dt(dob);if(!t)return false;const n=new Date();const y=n.getFullYear()-18;
 const lim=`${y}-${String(n.getMonth()+1).padStart(2,'0')}-${String(n.getDate()).padStart(2,'0')}`;return t<=lim};
BMT.nameShown=(d,a)=>{const p=arr(d&&d.rankPrefs).find(x=>x.athlete===String(a&&a.id));return p?!!p.show:BMT.isAdult(a&&a.dob)};

/* ---------- Stage 4 step 3 (51): messages kept by the server ---------- */
// Every message goes through the server's checked functions: athletes and parents write only to staff, parents of under-18 athletes
// see their child's conversations, Owner / Organization Admin reading is in the audit log. The messages stay in this page's memory:
// they are never written into this device's saved copy and never sent with the academy's data.
const MSG={ready:null,data:null,ver:'',timer:null,seen:null,busy:null,org:null,uid:null,later:false};
BMT.msg=MSG;
BMT.msgOn=()=>!!(BMT.org&&MSG.data&&MSG.org===BMT.org&&typeof CME!=='undefined'&&CME&&MSG.uid===CME.id&&!BMT.stopped);
const mParse=d=>{if(typeof d==='string'&&/^[\[{]/.test(d.trim())){try{return JSON.parse(d)}catch(e){}}return d};
async function mrpc(f,a){const r=await SB.rpc(f,a||{});const {data,error}=r;if(error){const e=new Error(error.message||error.code||'error');e.code=error.code||'';e.status=r.status||error.status||0;throw e}return mParse(data)}
BMT.msgReset=()=>{try{BMT.commReset()}catch(e){}try{BMT.mcReset()}catch(e){}clearInterval(MSG.timer);MSG.timer=null;MSG.data=null;MSG.ver='';MSG.seen=null;MSG.ready=null;MSG.org=null;MSG.uid=null;MSG.later=false};
BMT.msgLoad=async function(){if(!SB||!BMT.org||BMT.stopped||typeof CME==='undefined'||!CME||CME.status!=='Active')return false;
 if(MSG.ready===null||MSG.org!==BMT.org){const org=BMT.org;MSG.ready=await Promise.resolve(SB.rpc('msgs_ready',{})).then(({data,error})=>!error&&data===true,()=>false);MSG.org=org}
 if(!MSG.ready){MSG.data=null;return false}
 if(MSG.busy)return MSG.busy;
 MSG.busy=(async()=>{try{const org=BMT.org,me=CME.id;const [d,v]=await Promise.all([mrpc('msg_inbox',{p_org:org}),mrpc('msg_version',{p_org:org})]);
   if(BMT.org!==org||!CME||CME.id!==me)return false;
   const ids=new Set();arr(d&&d.threads).forEach(t=>arr(t.messages).forEach(m=>ids.add(m.id)));
   // a message from someone else that arrived since the last look: one notification each
   if(MSG.seen&&MSG.uid===me)arr(d.threads).forEach(t=>arr(t.messages).forEach(m=>{if(MSG.seen.has(m.id)||m.sender===me)return;
    const who=(arr(t.members).find(x=>x.user_id===m.sender)||{}).name||'someone';try{if(typeof notify==='function'&&(!db.comms||!db.comms.prefs||db.comms.prefs.inapp!==false))notify(`New message from ${who}`,'inbox')}catch(e){}}));
   MSG.seen=ids;MSG.data={threads:arr(d&&d.threads),announcements:arr(d&&d.announcements),role:(d&&d.role)||''};MSG.ver=String(v||'');MSG.uid=me;MSG.org=org;return true}
  finally{MSG.busy=null}})();
 return MSG.busy};
function msgRedraw(){try{if(!globalThis.document||!document.getElementById||typeof cur!=='function'||cur()!=='communication')return;
 const m=document.getElementById('modal'),rf=document.getElementById('rf');
 const ib=rf&&rf.querySelector('[name=body]');if((m&&m.classList.contains('open'))||(ib&&ib.value.trim())){MSG.later=true;return}MSG.later=false;render()}catch(e){}}
// a cheap check every 15 seconds; the inbox is read again only when something changed for this login
BMT.msgPoll=async function(){if(!BMT.msgOn())return false;try{if(MSG.later)msgRedraw();const v=String(await mrpc('msg_version',{p_org:BMT.org})||'');if(v===MSG.ver)return false;
 if(!(await BMT.msgLoad()))return false;msgRedraw();return true}catch(e){return false}};
BMT.msgStart=async function(){clearInterval(MSG.timer);MSG.timer=null;let ok=false;try{ok=await BMT.msgLoad()}catch(e){ok=false}if(!ok)return false;
 MSG.timer=setInterval(()=>{if(!globalThis.document||document.hidden)return;BMT.msgPoll()},15000);msgRedraw();return true};
const mAfter=r=>BMT.msgLoad().catch(()=>false).then(()=>r);
BMT.msgDirect=(to,body)=>mrpc('msg_direct',{p_org:BMT.org,p_to:to,p_body:body});
BMT.msgDirectAthlete=(ath,body)=>mrpc('msg_direct_athlete',{p_org:BMT.org,p_athlete:ath,p_body:body});
BMT.msgGroup=(title,ids,body,aths)=>mrpc('msg_group',{p_org:BMT.org,p_title:title,p_members:ids,p_body:body,p_athletes:aths||[]});
BMT.msgPost=(t,body)=>mrpc('msg_post',{p_thread:t,p_body:body}).then(mAfter);
BMT.msgAnnounce=(aud,subject,body)=>mrpc('msg_announce',{p_org:BMT.org,p_audience:aud,p_subject:subject,p_body:body});
BMT.msgAnnDelete=id=>mrpc('msg_announce_delete',{p_id:id}).then(mAfter);
BMT.msgArchive=(t,on)=>mrpc('msg_archive',{p_thread:t,p_on:!!on}).then(mAfter);
// read: mark it here straight away (with the server's own time of the last message), then on the server
BMT.msgRead=t=>{const x=MSG.data&&MSG.data.threads.find(y=>y.id===t);if(x){const L=arr(x.messages);if(L.length)x.last_read_at=L[L.length-1].at}
 return mrpc('msg_read',{p_thread:t}).then(mAfter).catch(()=>false)};
BMT.msgAdminList=()=>mrpc('msg_admin_threads',{p_org:BMT.org}).then(arr);
BMT.msgAdminRead=t=>mrpc('msg_admin_read',{p_org:BMT.org,p_thread:t}).then(arr);

/* ---------- Stage 4 step 3b (55): templates, drafts, scheduled, Sent and Delivery kept by the server ---------- */
// Staff only. Templates: every coach / staff member of the academy. Drafts: only whoever wrote them. Scheduled, Sent, Delivery:
// whoever made them, plus Owner / Organization Admin. The lists sit on db.comms as non-enumerable properties, so they are
// never written into this device's saved copy. Every save() sends the changed items to the server (comm_save / comm_delete).
const COMM={on:false,org:null,uid:null,auto:false,items:null,snap:{},gen:0,q:null,missing:false,dueAt:0};
const CK={template:'templates',draft:'drafts',scheduled:'scheduled',sent:'sent',delivery:'delivery'};
BMT.comm=COMM;
BMT.commOn=()=>!!(COMM.on&&BMT.org&&COMM.org===BMT.org&&typeof CME!=='undefined'&&CME&&COMM.uid===CME.id&&!BMT.stopped);
BMT.commReset=()=>{COMM.appliedC=null;COMM.on=false;COMM.org=null;COMM.uid=null;COMM.items=null;COMM.snap={};COMM.gen++};
const cStrip=o=>{const x={};Object.keys(o||{}).forEach(k=>{if(k[0]!=='_')x[k]=o[k]});return x};
const cKey=o=>JSON.stringify(cStrip(o));
const cUpDone=org=>{try{return localStorage.getItem('bm_comm_up_'+org)==='1'}catch(e){return true}};
// one time per academy on this device: the items this device kept before 55 go to the server (as this login's)
async function commUpload(org,it){const c=db&&db.comms;let ok=true;
 if(isObj(c))for(const k of Object.keys(CK)){if(!Object.prototype.propertyIsEnumerable.call(c,CK[k]))continue;const have=new Set(it[k].map(o=>String(o.id)));
  for(const o of arr(c[CK[k]])){if(!isObj(o)||!o.id||have.has(String(o.id))||String(o.id).length>80)continue;
   if(k==='template'&&it.template.length&&/^tp_[1-4]$/.test(String(o.id)))continue;   // the four starter templates: only for an academy with none yet
   const x=cStrip(o);if(k==='scheduled'){const t=new Date(x.at);if(!isNaN(t))x.at=t.toISOString();if(!isObj(x.srv)&&typeof commPlan==='function'){try{const pl=commPlan(x,true);if(pl)x.srv=pl}catch(e){}}}
   try{await mrpc('comm_save',{p_org:org,p_kind:k,p_id:String(o.id),p_data:x})}catch(e){if(/fetch|network|offline|timeout/i.test(e.message))ok=false}}}
 if(ok)try{localStorage.setItem('bm_comm_up_'+org,'1')}catch(e){}
 return ok}
BMT.commLoad=async function(again){if(!SB||!BMT.org||BMT.stopped||typeof CME==='undefined'||!CME||CME.status!=='Active')return false;
 const org=BMT.org,me=CME.id;let d;
 try{d=await mrpc('comm_list',{p_org:org})}catch(e){COMM.on=false;COMM.missing=true;return false}
 COMM.missing=false;if(BMT.org!==org||!CME||CME.id!==me)return false;
 if(!isObj(d)||!d.staff){COMM.on=false;return false}
 const it={template:[],draft:[],scheduled:[],sent:[],delivery:[]};
 arr(d.items).forEach(x=>{if(!it[x.kind])return;const o=Object.assign({},isObj(x.data)?x.data:{},{id:x.id});
  if(x.kind==='scheduled'){o._status=x.status||'';o._note=x.note||''}o._mine=!!x.mine;o._by=x.by||'';it[x.kind].push(o)});
 ['draft','sent','delivery'].forEach(k=>it[k].reverse());   // newest first, as on the device
 if(!again&&!cUpDone(org)){if(!(await commUpload(org,it))){COMM.on=false;return false}return BMT.commLoad(true)}
 const last={};Object.keys(it).forEach(k=>last[k]=new Map(it[k].map(o=>[String(o.id),cKey(o)])));
 COMM.gen++;COMM.items=it;COMM.snap=Object.assign({},COMM.snap&&COMM.snap[COMM.gen-1]?{[COMM.gen-1]:COMM.snap[COMM.gen-1]}:{},{[COMM.gen]:last});
 COMM.auto=!!d.auto_send;COMM.org=org;COMM.uid=me;COMM.on=true;return true};
// put the server's lists on db.comms (again after db was read again)
BMT.commApply=function(c){if(!isObj(c)||!BMT.commOn()||c.__bmComm===COMM.gen)return false;
 Object.keys(CK).forEach(k=>Object.defineProperty(c,CK[k],{value:COMM.items[k],writable:true,enumerable:false,configurable:true}));
 Object.defineProperty(c,'__bmComm',{value:COMM.gen,writable:true,enumerable:false,configurable:true});COMM.appliedC=c;return true};
// after every save(): send what changed. The lists are read now, so a later reload of db loses nothing. A change made in a window
// opened before the lists were read again is compared with the lists it was made on, then the lists are read again.
BMT.commSync=function(c){if(isObj(c)&&c.__bmComm==null&&isObj(COMM.appliedC))c=COMM.appliedC;   // db was read again since: the lists the screen showed
 const g=isObj(c)?c.__bmComm:null,S=g!=null&&COMM.snap?COMM.snap[g]:null;if(!S||!BMT.commOn())return false;const org=BMT.org,jobs=[],stale=g!==COMM.gen;
 Object.keys(CK).forEach(k=>{const L=arr(c[CK[k]]),last=S[k]||new Map(),now=new Map();
  L.forEach(o=>{if(!isObj(o)||!o.id)return;const id=String(o.id),s=cKey(o);now.set(id,s);if(last.get(id)!==s)jobs.push(['comm_save',{p_org:org,p_kind:k,p_id:id,p_data:cStrip(o)}])});
  last.forEach((s,id)=>{if(!now.has(id))jobs.push(['comm_delete',{p_org:org,p_kind:k,p_id:id}])});
  S[k]=now;if(!stale)COMM.items[k]=L});
 if(!jobs.length)return false;
 COMM.q=Promise.resolve(COMM.q).then(async()=>{let bad='';for(const [f,a] of jobs){try{await mrpc(f,a)}catch(e){bad=e.message}}
  if(bad&&typeof toast==='function')toast('Not saved on the server: '+bad);
  if(bad||stale||jobs.some(j=>j[1].p_kind==='scheduled')){await BMT.commLoad().catch(()=>false);msgRedraw()}}).catch(()=>{});
 return true};
// send scheduled messages that are due (mine), or one now (p_id); the server checks every recipient as for a message sent by hand
BMT.commSendDue=async function(id){const r=await mrpc('msg_send_due',{p_org:BMT.org,p_id:id||null});await Promise.all([BMT.commLoad().catch(()=>false),BMT.msgLoad().catch(()=>false)]);return r};
BMT.commDue=async function(){if(!BMT.commOn()||COMM.busyDue||Date.now()-COMM.dueAt<20000)return false;const now=new Date();
 const L=arr(COMM.items&&COMM.items.scheduled).filter(s=>new Date(s.at)<=now);if(!L.length)return false;
 COMM.busyDue=true;COMM.dueAt=Date.now();try{if(L.some(s=>s._mine&&s._status==='waiting'))await BMT.commSendDue(null);else await BMT.commLoad();msgRedraw();return true}
 catch(e){return false}finally{COMM.busyDue=false}};
/* ---------- Stage 4 step 4 (57): 3D Motion Lab wallet, kept by the server ---------- */
// One balance per academy. Prices, running time, charges, deposits and monthly limits are on the server; the app shows them
// and asks the server to switch a server on / off. In org_settings the academy keeps only the machine's name, address, schedule
// and control address (motionCompute); every money field and the running state stay out of the saved copy.
const MCS={on:false,org:null,uid:null,st:null,pend:null,busy:null,at:0,timer:null};
BMT.mc=MCS;
BMT.mcOn=()=>!!(MCS.on&&MCS.st&&BMT.org&&MCS.org===BMT.org&&typeof CME!=='undefined'&&CME&&MCS.uid===CME.id&&!BMT.stopped);
function mcKeep(c){if(!isObj(c)||!BMT.mcOn())return c;const m=x=>isObj(x)?{label:s(x.label),url:s(x.url),sched:isObj(x.sched)?x.sched:undefined}:undefined;
 const o={gpu:m(c.gpu),cpu:m(c.cpu),hook:s(c.hook)};Object.keys(o).forEach(k=>{if(o[k]===undefined)delete o[k]});return o}
BMT.mcReset=()=>{clearInterval(MCS.timer);MCS.timer=null;MCS.on=false;MCS.org=null;MCS.uid=null;MCS.st=null;MCS.pend=null;MCS.busy=null};
BMT.mcLoad=async function(){if(!SB||!BMT.org||BMT.stopped||typeof CME==='undefined'||!CME||CME.status!=='Active')return false;
 if(MCS.busy)return MCS.busy;
 MCS.busy=(async()=>{const org=BMT.org,me=CME.id;try{let st;
   try{st=await mrpc('mc_state',{p_org:org})}catch(e){if(/mc_state|PGRST202|Could not find|does not exist/i.test(e.message)){MCS.on=false;MCS.st=null;return false}throw e}
   let pend=null;if(isObj(st)&&st.po){try{pend=await mrpc('mc_pending_all',{})}catch(e){pend=null}}
   if(BMT.org!==org||!CME||CME.id!==me)return false;
   MCS.st=isObj(st)?st:{ok:false};MCS.pend=pend;MCS.org=org;MCS.uid=me;MCS.on=true;MCS.at=Date.now();
   if(!MCS.timer)MCS.timer=setInterval(()=>{if(!globalThis.document||document.hidden||!BMT.mcOn())return;BMT.mcLoad().then(()=>mcRedraw(),()=>{})},30000);
   return true}finally{MCS.busy=null}})();
 return MCS.busy};
function mcRedraw(){try{if(!globalThis.document||typeof cur!=='function'||!/^(motion-access|motion-billing)$/.test(cur()))return;
 const m=document.getElementById('modal');if(m&&m.classList.contains('open'))return;const a=document.activeElement;if(a&&/INPUT|SELECT|TEXTAREA/.test(a.tagName))return;render()}catch(e){}}
BMT.mcRedraw=mcRedraw;
const mcAfter=r=>BMT.mcLoad().catch(()=>false).then(()=>r);
BMT.mcStart=(mode,hours)=>mrpc('mc_start',{p_org:BMT.org,p_mode:mode,p_hours:+hours||0}).then(mcAfter);
BMT.mcStop=(mode,why)=>mrpc('mc_stop',{p_org:BMT.org,p_mode:mode,p_why:String(why||'manual').slice(0,60)}).then(mcAfter);
BMT.mcUsage=(kind,qty,ref)=>mrpc('mc_usage',{p_org:BMT.org,p_kind:kind,p_qty:Math.max(0,+qty||0),p_ref:String(ref||'').slice(0,80)});
BMT.mcDeposit=(rupees,ref)=>mrpc('mc_deposit_request',{p_org:BMT.org,p_paise:Math.round((+rupees||0)*100),p_ref:String(ref||'')}).then(mcAfter);
BMT.mcDecide=(id,ok,note)=>mrpc('mc_deposit_decide',{p_id:id,p_ok:!!ok,p_note:String(note||'')}).then(mcAfter);
BMT.mcAdjust=(org,rupees,note)=>mrpc('mc_adjust',{p_org:org||BMT.org,p_paise:Math.round((+rupees||0)*100),p_note:String(note||'')}).then(mcAfter);
BMT.mcLimit=(uid,rupees)=>mrpc('mc_set_limit',{p_org:BMT.org,p_user:uid,p_paise:rupees===''||rupees==null?null:Math.round((+rupees||0)*100)}).then(mcAfter);
BMT.mcPrices=(all,p)=>mrpc('mc_set_prices',{p_org:all?null:BMT.org,p:p||{}}).then(mcAfter);

BMT.athUuid=athUuid;
BMT.teamUuid=id=>(BMT.ctx&&BMT.ctx.team&&BMT.ctx.team[String(id)])||null;
BMT.teamApp=u=>(BMT.ctx&&BMT.ctx.teamApp&&BMT.ctx.teamApp[u])||null;

globalThis.BMT=BMT;
globalThis.bmtOn=BMT.on;
if(typeof module!=='undefined'&&module.exports)module.exports=BMT;
})();
