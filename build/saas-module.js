/* ================= Online version: Supabase sign-in, subscription, support access ================= */
const CFG=window.NOTEBOOK_CONFIG||{};
let SB=null,PROFILE=null,UID=null;
/* Downloads on a normal website. */
dl={save:async({filename,data})=>{const u=URL.createObjectURL(new Blob([data],{type:/\.json$/.test(filename)?"application/json":"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=u;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),3000);return{status:"saved"}}};
const dbErr=e=>({code:e?.code==="42501"?"subscription_ended":e?.code||e?.message||"network"});
function sbBackend(sb,uid){const q=async p=>{const r=await p;if(r.error)throw dbErr(r.error);return r.data};return{
  async getAccounts(){const p=await q(sb.from("profiles").select("*").eq("id",uid).single());
    return[{id:uid+":personal",name:p.name||String(p.email||"").split("@")[0]||"Me",salt:p.pin_salt||uid,hash:p.pin_hash||null,biz:p.has_biz?uid+":biz":null,profile:p}]},
  async setAccounts(list){const a=list[0];await q(sb.from("profiles").update({name:String(a.name).slice(0,60),pin_hash:a.hash||null,pin_salt:a.salt,has_biz:!!a.biz}).eq("id",uid))},
  async getLedger(id){const[c,m]=await Promise.all([q(sb.from("ledgers").select("core").eq("id",id).maybeSingle()),q(sb.from("ledger_months").select("ym,list").eq("ledger_id",id))]);
    const o={};(m||[]).forEach(r=>o[r.ym]=clean(r.list||[]));return{core:c?clean(c.core):null,months:o}},
  async saveCore(id,core){await q(sb.from("ledgers").upsert({id,user_id:id.split(":")[0],core,updated_at:new Date().toISOString()}))},
  async saveMonth(id,ym,list){await q(sb.from("ledger_months").upsert({ledger_id:id,ym,user_id:id.split(":")[0],list,updated_at:new Date().toISOString()}))},
  async delMonth(id,ym){await q(sb.from("ledger_months").delete().eq("ledger_id",id).eq("ym",ym))},
  async delAcct(id){await q(sb.from("ledgers").delete().eq("id",id))},
  watch(id,cb){const ch=sb.channel("ledger-"+id).on("postgres_changes",{event:"UPDATE",schema:"public",table:"ledgers",filter:`id=eq.${id}`},p=>{if(p?.new?.core)cb(p.new.core)}).subscribe();return()=>{try{sb.removeChannel(ch)}catch{}}}}}
function saveErrText(e){return e?.code==="subscription_ended"?"Your subscription has ended, so changes can't be saved. Renew to keep saving.":e?.code==="network"?"You seem to be offline. Your change will be saved when you retry.":`Your last change was not saved (${e?.code||"unknown error"}). Keep this page open and retry.`}
function accessInfo(p){const t=Date.now(),paid=!!p?.paid_until&&Date.parse(p.paid_until)>t,trial=!!p?.trial_ends&&Date.parse(p.trial_ends)>t,end=paid?Date.parse(p.paid_until):Date.parse(p?.trial_ends||0);
  return{ok:p?.role==="admin"||!!p?.vip||paid||trial,paid,trial,vip:!!p?.vip,admin:p?.role==="admin",end,daysLeft:Math.max(0,Math.ceil((end-t)/864e5))}}
const fmtDay=ms=>{const d=new Date(ms);return `${MON[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`};
async function refreshProfile(){const r=await SB.from("profiles").select("*").eq("id",UID).single();if(!r.error&&r.data){PROFILE=r.data;if(S.accounts[0])S.accounts[0].profile=r.data}return PROFILE}
function gateMsg(m,bad=true){const e=$("#sb-msg");if(e){e.textContent=m;e.hidden=false;e.className=bad?"err":"muted small"}}

/* ---------- offline copy ----------
   The last loaded records stay on this device, so MIYA opens without internet.
   Changes made offline wait in an outbox and sync automatically when the connection returns. */
let isOffline=false;
const OFF={k:(...p)=>"miya:"+UID+":"+p.join(":"),
  get(k){try{return JSON.parse(localStorage.getItem(k)||"null")}catch{return null}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}},
  netErr:e=>!navigator.onLine||e instanceof TypeError||/fetch|network|load failed|timeout/i.test(String(e?.message||e||"")),
  clear(uid){try{Object.keys(localStorage).filter(k=>k.startsWith("miya:"+uid+":")).forEach(k=>localStorage.removeItem(k));localStorage.removeItem("miya:last")}catch{}}};
function setOffline(v){if(isOffline===v)return;isOffline=v;if(S.core)render()}
const withTimeout=(p,ms)=>Promise.race([p,new Promise((_,no)=>setTimeout(()=>no(new TypeError("network timeout")),ms))]);
function offlineBackend(b){
  const led=id=>OFF.get(OFF.k("led",id))||{core:null,months:{}},putLed=(id,f)=>{const l=led(id);f(l);OFF.set(OFF.k("led",id),l)};
  const outbox=()=>OFF.get(OFF.k("outbox"))||[];
  const queue=op=>{const q=outbox(),key=op.kind+"|"+op.id+"|"+(op.ym||"");const i=q.findIndex(x=>x.key===key);if(i>=0)q.splice(i,1);q.push({...op,key});OFF.set(OFF.k("outbox"),q);setOffline(true)};
  const run=op=>op.kind==="core"?b.saveCore(op.id,op.core):op.kind==="month"?b.saveMonth(op.id,op.ym,op.list):b.delMonth(op.id,op.ym);
  let flushing=null;
  async function flush(){if(flushing)return flushing;flushing=(async()=>{const q=outbox();if(!q.length){setOffline(false);return true}
      while(q.length){try{await withTimeout(run(q[0]),10000);q.shift();OFF.set(OFF.k("outbox"),q)}catch(e){if(OFF.netErr(e)){setOffline(true);return false}throw e}}
      setOffline(false);return true})();try{return await flushing}finally{flushing=null}}
  const write=async(op,local)=>{local();if(outbox().length){queue(op);flush().catch(()=>{});return}
    try{await withTimeout(run(op),10000)}catch(e){if(OFF.netErr(e)){queue(op);return}throw e}};
  return{...b,flush,pending:()=>outbox().length,
    async getAccounts(){try{const a=await withTimeout(b.getAccounts(),8000);OFF.set(OFF.k("acct"),a);try{localStorage.setItem("miya:last",UID)}catch{}return a}
      catch(e){const c=OFF.get(OFF.k("acct"));if(c&&OFF.netErr(e)){setOffline(true);return c}throw e}},
    async getLedger(id){try{if(!(await flush()))throw new TypeError("offline");const l=await withTimeout(b.getLedger(id),10000);OFF.set(OFF.k("led",id),l);return l}
      catch(e){const c=led(id);if(c.core&&OFF.netErr(e)){setOffline(true);return c}throw e}},
    saveCore:(id,core)=>write({kind:"core",id,core},()=>putLed(id,l=>{l.core=core})),
    saveMonth:(id,ym,list)=>write({kind:"month",id,ym,list},()=>putLed(id,l=>{l.months[ym]=list})),
    delMonth:(id,ym)=>write({kind:"del",id,ym},()=>putLed(id,l=>{delete l.months[ym]}))}}
addEventListener("online",()=>{if(backend?.flush)backend.flush().then(ok=>{if(ok&&S.mode==="live")toast("Back online. Your changes are synced.")},e=>{saveErr=saveErrText(e);render()})});
addEventListener("offline",()=>setOffline(true));
async function boot(){
  if(!window.supabase||!CFG.SUPABASE_URL||/YOUR-/.test(CFG.SUPABASE_URL+CFG.SUPABASE_ANON_KEY)){S.ready=true;showGate("setup");return}
  SB=supabase.createClient(CFG.SUPABASE_URL,CFG.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  /* Miya: admins and VIPs get the AI chat (when MIYA_CHAT is on); everyone else gets the free built-in Miya. If the AI is unavailable, fall back to built-in. */
  sample={json:async(turns,opts)=>{const a=PROFILE?accessInfo(PROFILE):{},last=String(turns[turns.length-1]?.content||"");
    if(CFG.MIYA_CHAT&&(a.admin||a.vip)){try{return await askMiya(turns,opts)}catch(e){if(e?.code==="cancelled")throw e;console.warn("AI Miya unavailable, using built-in Miya",e?.code)}}
    return miyaLocal(last)}};
  SB.auth.onAuthStateChange(ev=>{if(ev==="PASSWORD_RECOVERY")showGate("reset")});
  const{data:{session}}=await SB.auth.getSession();S.ready=true;
  if(/type=recovery/.test(location.hash))return showGate("reset");
  if(!session){const last=(()=>{try{return localStorage.getItem("miya:last")}catch{return null}})();
    if(last&&!navigator.onLine){UID=last;const acct=OFF.get(OFF.k("acct"));if(acct)return afterLogin({id:last})}
    return showGate("signin")}
  await afterLogin(session.user)}
async function afterLogin(user){UID=user.id;backend=offlineBackend(sbBackend(SB,UID));S.local=false;
  try{S.accounts=await backend.getAccounts()}catch{showGate("signin");gateMsg("Could not load your account. Check your internet and try again.");return}
  PROFILE=S.accounts[0].profile;SB.from("profiles").update({last_seen:new Date().toISOString()}).eq("id",UID).then(()=>{},()=>{});
  const qs=new URLSearchParams(location.search);if(qs.has("paid")){history.replaceState(null,"",location.pathname);if(qs.get("paid")==="1")return waitForPayment()}
  continueIn();setTimeout(()=>{if(S.mode==="live"&&!anyOpen())famInvites()},1800)}
function continueIn(){const a=S.accounts[0];if(!accessInfo(PROFILE).ok)return showGate("paywall");if(a.hash)return showGate("pin",a);openAcct(a)}
async function openAcct(a,book="personal"){try{const lid=book==="biz"?a.biz:a.id;let l=await backend.getLedger(lid);
    if(!l.core){const c=newCore();await backend.saveCore(lid,clean(c));l={core:c,months:{}}}
    await enter(a,fix(l.core),l.months||{},book,lid);$("#gate").hidden=true}
  catch(e){console.error(e);toast("Could not open your records. Check your internet and try again.")}}
async function switchBook(b){if(b==="fam")return switchFamily();if(S.mode!=="live"){toast("Create an account to keep a separate Business book.");return}if(b===S.book)return;
  try{await settle();const a=S.acct;if(b==="biz"&&!a.biz){a.biz=a.id.replace(/:personal$/,":biz");await backend.setAccounts(S.accounts);const c=newCore();c.mascot=S.core.mascot;c.cats=[...c.cats.filter(x=>!["pamilya","luho"].includes(x.id)),{id:"supplies",name:"Supplies"},{id:"staff",name:"Staff and wages"},{id:"marketing",name:"Marketing"}];await backend.saveCore(a.biz,clean(c))}
    const lid=b==="biz"?a.biz:a.id,l=await backend.getLedger(lid);await enter(a,fix(l.core||newCore()),l.months||{},b,lid);toast(b==="biz"?"Business book":"Personal book")}
  catch{toast("Could not switch books. Try again.")}}
async function signOut(){try{await settle()}catch{}if(backend?.pending?.()){try{await backend.flush()}catch{}if(backend?.pending?.()&&!confirm("Some changes haven't synced yet because you're offline. Sign out anyway and lose them?"))return}try{const sub=await pushSub();if(sub){await SB.from("push_subs").delete().eq("endpoint",sub.endpoint);await sub.unsubscribe()}const c=await caches.open("miya-reminders");await c.delete("schedule")}catch{}unwatch();unwatch=()=>{};try{await SB.auth.signOut()}catch{}OFF.clear(UID);
  S.acct=null;S.core=null;S.tx=[];S.mode="demo";S.book="personal";S.lid=null;PROFILE=null;UID=null;chatTurns=[];$("#main").innerHTML="";showGate("signin")}
function leave(){signOut()}

/* ---------- phone notifications ----------
   The phone signs up with the miya-push function. The app saves the next 30 days of reminders on the phone (for the
   notification text) and on the server (so it knows which mornings to wake the phone). */
const PUSH_URL=()=>CFG.SUPABASE_URL+"/functions/v1/miya-push";
const pushSupported=()=>"serviceWorker"in navigator&&"PushManager"in window&&"Notification"in window;
const isIOS=()=>/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
const isInstalled=()=>matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;
const u8=b64=>{const s=atob(b64.replace(/-/g,"+").replace(/_/g,"/")+"===".slice((b64.length+3)%4));return Uint8Array.from(s,c=>c.charCodeAt(0))};
async function pushSub(){if(!pushSupported())return null;const r=await navigator.serviceWorker.getRegistration();return r?await r.pushManager.getSubscription():null}
async function pushOn(){
  if(!pushSupported())return isIOS()&&!isInstalled()?pushHelp():alertBox("Notifications aren't supported in this browser. Try Chrome on Android, or Safari on iPhone after adding MIYA to your Home Screen.");
  if(isIOS()&&!isInstalled())return pushHelp();
  const perm=await Notification.requestPermission();if(perm!=="granted")return alertBox("Notifications are blocked. Turn them on for MIYA in your phone's Settings, then try again.");
  try{const reg=await navigator.serviceWorker.ready,k=await fetch(PUSH_URL()+"/key").then(r=>r.json());
    const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:u8(k.publicKey)}),j=sub.toJSON();
    const r=await SB.from("push_subs").upsert({endpoint:j.endpoint,user_id:UID,p256dh:j.keys.p256dh,auth:j.keys.auth,schedule:[],updated_at:new Date().toISOString()});if(r.error)throw r.error;
    lastSched="";await syncSchedule(true);toast("Reminders are on. You'll get bill reminders at 8 AM.");A.notif()}
  catch(e){console.error(e);alertBox("Couldn't turn on reminders. Check your internet and try again.")}}
async function pushOff(){try{const sub=await pushSub();if(sub){await SB.from("push_subs").delete().eq("endpoint",sub.endpoint);await sub.unsubscribe()}toast("Reminders are off on this phone.")}catch{toast("Couldn't turn reminders off. Try again.")}A.notif()}
async function pushTest(){try{const{data:{session}}=await SB.auth.getSession();const r=await fetch(PUSH_URL()+"/test",{method:"POST",headers:{Authorization:"Bearer "+session.access_token}}).then(r=>r.json());
    toast(r.sent?"Test sent. It should appear in a few seconds.":r.error||"Couldn't send a test.")}catch{toast("Couldn't send a test. Check your internet.")}}
function pushHelp(){openSheet("Turn on reminders",[],`On iPhone, reminders only work when MIYA is on your Home Screen.<br><br><b>1.</b> In Safari, tap the <b>Share</b> button.<br><b>2.</b> Tap <b>Add to Home Screen</b>.<br><b>3.</b> Open MIYA from the new icon, then come back here to turn on reminders.`)}
function alertBox(m){openSheet("Reminders",[],esc(m))}
let lastSched="",schedTimer=0;
async function syncSchedule(force){if(S.mode!=="live"||!UID||!pushSupported())return;const sched=reminderSchedule(),js=JSON.stringify(sched);
  try{const c=await caches.open("miya-reminders");await c.put("schedule",new Response(js,{headers:{"Content-Type":"application/json"}}))}catch{}
  if(!force&&js===lastSched)return;const sub=await pushSub();if(!sub)return;
  const r=await SB.from("push_subs").update({schedule:sched,updated_at:new Date().toISOString()}).eq("endpoint",sub.endpoint);if(!r.error)lastSched=js}
const _render=render;render=function(){_render();clearTimeout(schedTimer);schedTimer=setTimeout(()=>syncSchedule().catch(()=>{}),1500)};
/* Pull down to refresh: sync anything waiting, then reload your records from the server. */
window.pullRefresh=async()=>{if(S.mode!=="live"||!S.acct)return;try{await settle();if(backend?.flush)await backend.flush();const tab=S.tab;await openAcct(S.acct,S.book);S.tab=tab;render();toast(isOffline?"You're offline. Showing what's saved on this phone.":"Up to date")}catch{toast("Couldn't refresh. Check your internet.")}};
/* ---------- family book: one shared book for the household ---------- */
window.FAMILY_ON=true;window.RECEIPTS_ON=true;let FAM=null;
async function famLoad(){try{const r=await SB.rpc("fam_info");FAM=r.error?null:r.data}catch{FAM=null}return FAM}
async function switchFamily(){if(S.mode!=="live"){toast("Create an account to share a family book.");return}if(S.book==="fam")return;
  try{await settle();await famLoad();let lid=FAM?.ledger;
    if(!lid){if(!confirm("Create a family book? It's a separate book you can share with up to 7 family members. Your Personal book stays private."))return;
      lid=UID+":fam";const c=newCore();c.mascot=S.core.mascot;c.wallets=[{id:uid(),name:"Household cash",type:"gastos",open:0,target:0}];c.onboarded=true;await backend.saveCore(lid,clean(c));await famLoad()}
    const l=await backend.getLedger(lid);await enter(S.acct,fix(l.core||newCore()),l.months||{},"fam",lid);
    toast(FAM?.owner?"Family book. Invite family in Settings › Family sharing.":`${FAM?.ownerName||"Family"}'s family book`)}
  catch(e){console.error(e);toast(/subscription|access/i.test(e?.message||"")?"Your subscription has ended. Renew to use the family book.":"Couldn't open the family book. Try again.")}}
async function famSheet(){await famLoad();const f=FAM||{},own=f.owner,mem=f.members||[],pend=f.pending||[];
  const items=[];if(!f.ledger)items.push(["Create a family book","book","fam","people"]);
  if(own)items.push(["Invite someone by email","famInvite","","plus"]);
  for(const x of mem)items.push([`${x.name}${x.email?` (${x.email})`:""}${own?" · remove":""}`,own?"famRemove":"noop",x.id,"user",own?1:0]);
  for(const e of pend)items.push([`${e} · invited, cancel`,"famCancel",e,"close",1]);
  if(f.ledger&&!own)items.push(["Leave this family book","famLeave",f.ledger,"close",1]);
  openSheet("Family sharing",items,f.ledger?(own?`You own this family book. ${mem.length?`${mem.length} member${mem.length===1?"":"s"}.`:"No members yet."} Members can add and edit records in the <b>Family</b> book only. Your <b>Personal</b> and <b>Business</b> books stay private.`:`You're in <b>${esc(f.ownerName||"a")}</b>'s family book. Your own books stay private.`):"Share one book with your household: groceries, bills, allowance. Everyone signs in with their own MIYA account.")}
async function famInvites(){await famLoad();const inv=FAM?.invites||[];if(!inv.length)return;const i=inv[0];
  openSheet(`${i.from} invited you`,[["Join their family book","famJoin",i.ledger,"people"],["Not now","noop","","close"]],`Join <b>${esc(i.from)}</b>'s family book to track household money together. They won't see your Personal or Business books.`)}

/* ---------- receipt photos (everyone) + AI reading (admin and VIP) ---------- */
let PENDING_PHOTO=null;
const rcPath=(t)=>`${(S.lid||UID).split(":")[0]}/${t.id}.jpg`;
function pickImage(){return new Promise(ok=>{const i=document.createElement("input");i.type="file";i.accept="image/*";i.setAttribute("capture","environment");i.onchange=()=>ok(i.files?.[0]||null);i.click()})}
async function shrinkImage(file,max=1600,q=.72){const url=URL.createObjectURL(file);try{const img=await new Promise((ok,no)=>{const im=new Image();im.onload=()=>ok(im);im.onerror=no;im.src=url});
  const k=Math.min(1,max/Math.max(img.width,img.height)),cv=document.createElement("canvas");cv.width=Math.round(img.width*k);cv.height=Math.round(img.height*k);cv.getContext("2d").drawImage(img,0,0,cv.width,cv.height);
  return await new Promise(ok=>cv.toBlob(ok,"image/jpeg",q))}finally{URL.revokeObjectURL(url)}}
async function uploadReceipt(t,blob){const path=rcPath(t);const r=await SB.storage.from("receipts").upload(path,blob,{upsert:true,contentType:"image/jpeg"});if(r.error)throw r.error;t.photo=path;changed();return path}
const blobB64=b=>new Promise(ok=>{const fr=new FileReader();fr.onload=()=>ok(String(fr.result).split(",")[1]);fr.readAsDataURL(b)});
async function readReceiptAI(blob){const a=PROFILE?accessInfo(PROFILE):{};if(!CFG.MIYA_CHAT||!(a.admin||a.vip))return null;
  const{data:{session}}=await SB.auth.getSession();const r=await fetch(CFG.SUPABASE_URL+"/functions/v1/ask-miya",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token,apikey:CFG.SUPABASE_ANON_KEY},
    body:JSON.stringify({receipt:{data:await blobB64(blob),type:"image/jpeg"},cats:S.core.cats.map(c=>[c.id,c.name])})});
  if(!r.ok)return null;const j=await r.json();try{return JSON.parse(String(j.text||"").replace(/^```json|```$/g,"").trim())}catch{return null}}
async function scanReceipt(){const f=await pickImage();if(!f)return;toast("Getting the photo ready…");let blob;try{blob=await shrinkImage(f)}catch{return toast("Couldn't open that photo.")}
  PENDING_PHOTO=blob;let pre={};const ai=await readReceiptAI(blob).catch(()=>null);
  if(ai&&(ai.total||ai.store)){pre={amt:ai.total?Math.round(+ai.total*100):undefined,note:[ai.store,ai.items].filter(Boolean).join(" · ").slice(0,80)||undefined,date:/^\d{4}-\d{2}-\d{2}$/.test(ai.date||"")&&ai.date<=today()?ai.date:undefined,cat:S.core.cats.some(c=>c.id===ai.category)?ai.category:undefined};
    for(const k in pre)if(pre[k]===undefined)delete pre[k];toast(`${S.core.mascot||"Miya"} read the receipt. Check it, then save.`)}
  else toast("Photo attached. Type the amount, then save.");
  txForm(null,pre);const d=$("#dlg"),stop=()=>{PENDING_PHOTO=null;d.removeEventListener("close",stop)};d.addEventListener("close",()=>setTimeout(stop,0),{once:true})}
const _addTx=addTx;addTx=function(t){const x=_addTx(t);if(PENDING_PHOTO&&t.type!=="xfer"&&!t.rec&&!t.ref){const b=PENDING_PHOTO;PENDING_PHOTO=null;uploadReceipt(x,b).then(()=>toast("Receipt photo saved"),()=>toast("Saved, but the photo didn't upload. Try again from the record."))}return x};
async function viewReceipt(id){const t=S.tx.find(x=>x.id===id);if(!t?.photo)return;const r=await SB.storage.from("receipts").download(t.photo);if(r.error)return toast("Couldn't load the photo. Check your internet.");
  const url=URL.createObjectURL(r.data),d=$("#dlg");current=null;d.innerHTML=`<h2>Receipt</h2><p class="small muted">${esc(t.note||"")} · ${peso(t.amt)} · ${dShort(t.date)}</p><img src="${url}" alt="Receipt photo for ${esc(t.note||"record")}" style="width:100%;border-radius:16px;margin-top:10px">
    <div class="actions"><button class="btn dng left" data-a="rcRemove" data-id="${t.id}">Remove photo</button><button class="btn" data-a="rcReplace" data-id="${t.id}">Replace</button><button class="btn pri" data-a="frmClose">Close</button></div>`;if(!d.open)d.showModal()}

/* ---------- invite friends: both get a free month when they subscribe ---------- */
try{const r=new URLSearchParams(location.search).get("ref");if(r&&/^[A-Za-z0-9]{4,12}$/.test(r))localStorage.setItem("miya:ref",r.toUpperCase())}catch{}
async function inviteSheet(){const r=await SB.rpc("my_referrals");if(r.error)return toast("Couldn't load your invite link.");const d=r.data||{},link=`${location.origin}${location.pathname}?ref=${d.code}`;
  openSheet("Invite friends, get free months",[["Share my invite link","refShare",link,"share"],["Copy link","refCopy",link,"copy"]],
    `Send your link to friends. When a friend <b>subscribes for the first time</b>, you both get <b>1 free month</b>.<br><br>Your code: <b class="num">${esc(d.code||"")}</b><br>Friends joined: <b>${d.joined||0}</b> · Free months earned: <b>${d.rewarded||0}</b>`)}
/* ---------- payments ---------- */
async function startCheckout(months){const r=await SB.functions.invoke("create-checkout",{body:{months}});
  if(r.error||!r.data?.url){let m="Could not start the payment. Try again.";try{m=(await r.error.context.json()).error||m}catch{}return m}
  location.href=r.data.url;return null}
function manualPayForm(){const p=CFG.PRICE_PESOS||99,num=CFG.GCASH_NUMBER||"",who=CFG.GCASH_NAME||"",rc=CFG.RECEIPT_TO||num;
  openForm({title:"Notebook Premium",submit:"I've sent the payment",
  note:`1) Send the amount by GCash to ${who} · ${num}. 2) Send a screenshot of your receipt and your sign-in email (${PROFILE?.email||""}) to ${rc}. Your months are added within 24 hours after we check it.`,
  fields:[{id:"months",label:"How long",type:"select",value:"1",options:[1,3,6,12].map(m=>[String(m),`${m} month${m>1?"s":""} · ₱${(p*m).toLocaleString("en-PH")}`])}],
  onSave:v=>{const m=+v.months;toast(`Thank you! Send your receipt for ₱${(p*m).toLocaleString("en-PH")} to ${rc}. We'll add your months once it's checked.`);if(navigator.clipboard)navigator.clipboard.writeText(num).catch(()=>{});return "skip"}})}
function payForm(){if(CFG.PAY_MODE==="manual")return manualPayForm();const p=CFG.PRICE_PESOS||99;openForm({title:"Notebook Premium",submit:"Continue to payment",note:"Pay with GCash, Maya or card through PayMongo. Paying again adds more months on top of what you have.",
  fields:[{id:"months",label:"How long",type:"select",value:"1",options:[1,3,6,12].map(m=>[String(m),`${m} month${m>1?"s":""} · ₱${(p*m).toLocaleString("en-PH")}`])}],
  onSave:async v=>{const err=await startCheckout(+v.months);if(err)return fail(err);return false}})}
async function latestPaymentPaid(){const r=await SB.from("payments").select("status,created_at").order("created_at",{ascending:false}).limit(1);return r.data?.[0]?.status==="paid"}
async function waitForPayment(){showGate("paying");
  for(let i=0;i<30;i++){if(i)await new Promise(r=>setTimeout(r,3000));if(await latestPaymentPaid()){await refreshProfile();toast(`Thank you! Premium is active until ${fmtDay(accessInfo(PROFILE).end)}.`);return continueIn()}}
  showGate("paying",null,true)}

/* ---------- optional Miya chat through your own server ---------- */
async function askMiya(turns,opts={}){const{data:{session}}=await SB.auth.getSession();let r;
  try{r=await fetch(`${CFG.SUPABASE_URL}/functions/v1/ask-miya`,{method:"POST",signal:opts.signal,headers:{"Content-Type":"application/json",Authorization:`Bearer ${session?.access_token||""}`,apikey:CFG.SUPABASE_ANON_KEY},body:JSON.stringify({messages:turns})})}
  catch(e){throw{code:e?.name==="AbortError"?"cancelled":"upstream_error"}}
  const o=await r.json().catch(()=>({}));if(!r.ok)throw{code:o.code||"upstream_error"};const m=String(o.text||"").match(/\{[\s\S]*\}/);if(!m)throw{code:"invalid_json"};
  try{return JSON.parse(m[0])}catch{throw{code:"invalid_json"}}}

/* ---------- banners and sign-in screens ---------- */
function banners(){let h="";if(S.mode==="live"&&isOffline&&!saveErr)h+=`<div class="banner"><p><b>You're offline.</b> Changes are saved on this phone and will sync when you're back online.</p></div>`;if(S.mode==="live"&&saveErr)h+=`<div class="banner bad"><p><b>Not saved.</b> ${esc(saveErr)}</p><button class="btn pri sm" data-a="retrySave">Retry</button>${/subscription/.test(saveErr)?`<button class="btn sm" data-a="subscribe">Renew</button>`:""}</div>`;
  else if(S.mode==="demo")h+=`<div class="banner"><p><b>This is sample data.</b> Create a free account to track your own money.</p><button class="btn pri sm" data-a="switch">Sign up free</button></div>`;
  else if(PROFILE&&!accessInfo(PROFILE).admin&&!accessInfo(PROFILE).vip){const a=accessInfo(PROFILE);
    if(!a.paid&&a.trial&&a.daysLeft<=5)h+=`<div class="banner"><p>Your free trial ends in <b>${dn(a.daysLeft)}</b>.</p><button class="btn pri sm" data-a="subscribe">Subscribe</button></div>`;
    else if(a.paid&&a.daysLeft<=3)h+=`<div class="banner"><p>Premium ends in <b>${dn(a.daysLeft)}</b>.</p><button class="btn pri sm" data-a="subscribe">Renew</button></div>`}
  return h}
function showGate(mode,acct,timedOut){const g=$("#gate");g.hidden=false;$("#dock").hidden=true;$("#side").hidden=true;
  const BRAND=`MIYA<span style="display:block;font-size:.42em;font-weight:600;letter-spacing:.04em;opacity:.75;margin-top:4px">Money In Your Account</span>`;
  const wrap=h=>`<div class="scene">${SCENE}</div>${h}`,head=(t,p)=>`${dog()}<h1>${t}</h1>${p?`<p class="muted" style="text-align:center">${p}</p>`:""}`,msg=`<p id="sb-msg" class="err" hidden></p>`;
  const fld=(id,label,type="text",extra="")=>`<div class="fld"><label for="${id}">${label}</label><input id="${id}" type="${type}" ${extra}></div>`;
  if(mode==="setup")g.innerHTML=wrap(`<div class="gatebox">${head("Almost ready","This copy of Notebook isn't connected to its server yet. The owner needs to fill in config.js. See SETUP.md.")}<button class="btn" data-a="seeDemo">View sample</button></div>`);
  if(mode==="signin"||mode==="signup")g.innerHTML=wrap(`<form class="gatebox" id="sbf" data-mode="${mode}" novalidate>${head(BRAND,mode==="signup"?`Track your money, bills and goals. ${CFG.TRIAL_DAYS||14} days free, then ₱${CFG.PRICE_PESOS||99} a month.`:"Welcome back! Sign in to your account.")}
    <div class="panel form" style="margin:0">${mode==="signup"?fld("sb-name","Your name","text",'maxlength="40" autocomplete="name"'):""}${fld("sb-email","Email","email",'maxlength="120" autocomplete="email"')}${fld("sb-pass","Password","password",`minlength="8" maxlength="72" autocomplete="${mode==="signup"?"new-password":"current-password"}"`)}
    ${mode==="signup"?`<p class="small muted">By signing up you agree to the <a href="privacy.html" target="_blank" rel="noopener">privacy notice</a>.</p>`:""}${msg}
    <button class="btn pri">${mode==="signup"?"Create account":"Sign in"}</button></div>
    <button type="button" class="btn txt" data-a="gate" data-id="${mode==="signup"?"signin":"signup"}">${mode==="signup"?"I already have an account":"New here? Create an account"}</button>
    ${mode==="signin"?`<button type="button" class="btn txt" data-a="gate" data-id="forgot">Forgot password?</button>`:""}<button type="button" class="btn txt" data-a="seeDemo">View sample</button></form>`);
  if(mode==="forgot")g.innerHTML=wrap(`<form class="gatebox" id="sbf" data-mode="forgot" novalidate>${head("Reset password","We'll email you a link to set a new password.")}<div class="panel form" style="margin:0">${fld("sb-email","Email","email",'maxlength="120" autocomplete="email"')}${msg}<button class="btn pri">Send reset link</button></div><button type="button" class="btn txt" data-a="gate" data-id="signin">Back to sign in</button></form>`);
  if(mode==="reset")g.innerHTML=wrap(`<form class="gatebox" id="sbf" data-mode="reset" novalidate>${head("New password")}<div class="panel form" style="margin:0">${fld("sb-pass","New password (at least 8 characters)","password",'minlength="8" maxlength="72" autocomplete="new-password"')}${msg}<button class="btn pri">Save password</button></div></form>`);
  if(mode==="verify")g.innerHTML=wrap(`<div class="gatebox">${head("Check your email","We sent you a link to confirm your account. Open it on this device, then sign in.")}<button class="btn pri" data-a="gate" data-id="signin">Back to sign in</button></div>`);
  if(mode==="paywall"){const a=accessInfo(PROFILE);g.innerHTML=wrap(`<div class="gatebox">${head(a.end?"Your free time is up":"Go Premium",`Hi ${esc(S.accounts[0]?.name||"")}! Your records are safe. Subscribe to keep using Notebook: ₱${CFG.PRICE_PESOS||99} a month, paid with GCash${CFG.PAY_MODE==="manual"?"":", Maya or card"}.`)}
    <button class="btn pri" data-a="subscribe">Subscribe</button><button class="btn" data-a="backup">Download my records</button><button class="btn txt" data-a="signOut">Sign out</button></div>`)}
  if(mode==="paying")g.innerHTML=wrap(`<div class="gatebox">${head(timedOut?"Still confirming":"Confirming your payment…",timedOut?"PayMongo hasn't confirmed it yet. This can take a few minutes. If you were charged, Premium will turn on by itself.":"This usually takes a few seconds.")}${timedOut?`<button class="btn pri" data-a="checkPay">Check again</button><button class="btn txt" data-a="signOut">Sign out</button>`:""}</div>`);
  if(mode==="pin")g.innerHTML=wrap(`<form class="gatebox" id="pinf" data-id="${acct.id}" novalidate>${dog()}<h1>${esc(acct.name)}</h1><div class="panel form" style="margin:0"><div class="fld"><label for="pin-in">PIN</label><input id="pin-in" maxlength="6" type="password" inputmode="numeric" autocomplete="off"></div><p class="err" id="pin-err" hidden></p><div class="actions"><button type="button" class="btn" data-a="signOut">Sign out</button><button class="btn pri">Open</button></div></div></form>`);
  g.querySelector("input")?.focus()}
document.addEventListener("submit",async e=>{const f=e.target;if(f.id!=="sbf")return;e.preventDefault();const mode=f.dataset.mode,btn=f.querySelector(".btn.pri");
  const email=$("#sb-email")?.value.trim(),pass=$("#sb-pass")?.value||"";btn.disabled=true;
  try{if(mode!=="reset"&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email||""))return gateMsg("Enter a valid email address.");
    if((mode==="signin"||mode==="signup"||mode==="reset")&&pass.length<8)return gateMsg("The password needs at least 8 characters.");
    const back=location.origin+location.pathname;
    if(mode==="signin"){const{data,error}=await SB.auth.signInWithPassword({email,password:pass});if(error)return gateMsg(/confirm/i.test(error.message)?"Confirm your email first. Check your inbox for the link.":"Wrong email or password.");return afterLogin(data.user)}
    if(mode==="signup"){const name=$("#sb-name").value.trim();const ref=(()=>{try{return localStorage.getItem("miya:ref")||""}catch{return""}})();const{data,error}=await SB.auth.signUp({email,password:pass,options:{data:{name,...(ref?{ref}:{})},emailRedirectTo:back}});if(error)return gateMsg(error.message);if(!data.session)return showGate("verify");return afterLogin(data.user)}
    if(mode==="forgot"){await SB.auth.resetPasswordForEmail(email,{redirectTo:back});return gateMsg("If that email has an account, a reset link is on its way.",false)}
    if(mode==="reset"){const{data,error}=await SB.auth.updateUser({password:pass});if(error)return gateMsg(error.message);history.replaceState(null,"",location.pathname);toast("Password saved");return afterLogin(data.user)}}
  catch(err){console.error(err);gateMsg("Something went wrong. Check your internet and try again.")}
  finally{if(btn.isConnected)btn.disabled=false}});

/* ---------- account, subscription and support access ---------- */
Object.assign(A,{
  gate:m=>showGate(m),signOut:()=>signOut(),gateList:()=>signOut(),checkPay:()=>waitForPayment(),
  seeDemo:()=>{$("#gate").hidden=true;loadDemo();render()},
  switch:()=>{if(S.mode!=="live")return showGate("signup");A.settings()},
  subscribe:()=>{if(!SB||!UID)return showGate("signup");payForm()},
  backup:async()=>{try{const out={};for(const id of[S.accounts[0].id,S.accounts[0].biz].filter(Boolean))out[id.split(":")[1]]=await backend.getLedger(id);await dl.save({filename:`notebook-backup-${today()}.json`,data:JSON.stringify(out,null,1)})}catch{toast("Could not download your records. Try again.")}},
  famSheet:()=>famSheet(),famInvite:()=>openForm({title:"Invite to your family book",submit:"Send invite",note:"They'll see the invite the next time they open MIYA with this email. Tell them to sign up if they don't have an account yet.",fields:[{id:"email",label:"Their email",ph:"name@example.com"}],
      onSave:async v=>{const r=await SB.rpc("fam_invite",{p_email:v.email});if(r.error)return fail(r.error.message);toast("Invite sent. Ask them to open MIYA.");setTimeout(famSheet,300)}}),
  famRemove:async id=>{if(!confirm("Remove this person from your family book? They won't see it anymore."))return;const r=await SB.from("ledger_members").delete().eq("ledger_id",UID+":fam").eq("user_id",id);toast(r.error?"Couldn't remove. Try again.":"Removed");famSheet()},
  famCancel:async e=>{const r=await SB.from("ledger_invites").delete().eq("ledger_id",UID+":fam").eq("email",e);toast(r.error?"Couldn't cancel.":"Invite cancelled");famSheet()},
  famLeave:async lid=>{if(!confirm("Leave this family book? You'll lose access to its records."))return;const r=await SB.from("ledger_members").delete().eq("ledger_id",lid).eq("user_id",UID);if(r.error)return toast("Couldn't leave. Try again.");FAM=null;toast("You left the family book");if(S.book==="fam"){S.book="";await switchBook("personal")}},
  famJoin:async lid=>{const r=await SB.rpc("fam_accept",{lid});if(r.error)return toast(r.error.message);await famLoad();toast("Joined! Tap Family at the top to open it.");render()},
  noop:()=>{},inviteSheet:()=>inviteSheet(),
  refShare:async link=>{try{if(navigator.share){await navigator.share({title:"MIYA money tracker",text:"Track your money with MIYA! Use my link and we both get a free month when you subscribe:",url:link});return}}catch{return}A.refCopy(link)},
  refCopy:link=>{navigator.clipboard?.writeText(link).then(()=>toast("Link copied"),()=>toast(link))},
  scanReceipt:()=>scanReceipt(),rcView:id=>viewReceipt(id),
  rcRemove:async id=>{const t=S.tx.find(x=>x.id===id);if(!t?.photo)return;await SB.storage.from("receipts").remove([t.photo]).catch(()=>{});delete t.photo;changed();closeForm();toast("Photo removed")},
  rcReplace:async id=>{const t=S.tx.find(x=>x.id===id);const f=await pickImage();if(!f||!t)return;try{await uploadReceipt(t,await shrinkImage(f));toast("Photo replaced");viewReceipt(id)}catch{toast("Couldn't upload the photo.")}},
  notif:async()=>{const sub=await pushSub().catch(()=>null),on=!!sub&&Notification.permission==="granted";
    openSheet("Bill reminders",on?[["Send a test reminder","pushTest","","bell"],["Turn off on this phone","pushOff","","close",1]]:[["Turn on reminders","pushOn","","bell"]],
    on?"<b>On.</b> At 8 AM, MIYA reminds you about bills due in a few days, due today, or overdue. Amounts follow your <b>Hide amounts</b> setting.":"Get a notification at 8 AM when a bill is coming up, due today or overdue, even when MIYA is closed."+(isIOS()&&!isInstalled()?"<br><br>On iPhone, first add MIYA to your Home Screen.":""))},
  pushOn:()=>pushOn(),pushOff:()=>pushOff(),pushTest:()=>pushTest(),
  subInfo:()=>{const a=accessInfo(PROFILE);openSheet("Subscription",[...(a.vip?[]:[[a.paid?"Add more months":"Subscribe","subscribe","","coin"]]),["Payment history","payHistory","","cal"]],
    a.admin?"You are an admin.":a.vip?"<b>VIP account.</b> You have full access for free. Enjoy!":a.paid?`Premium until <b>${fmtDay(a.end)}</b> (${dn(a.daysLeft)} left).`:a.trial?`Free trial until <b>${fmtDay(a.end)}</b> (${dn(a.daysLeft)} left).`:"Your free trial has ended.")},
  payHistory:async()=>{const r=await SB.from("payments").select("amount,months,status,created_at,paid_at").order("created_at",{ascending:false}).limit(30);const d=$("#dlg");current=null;
    d.innerHTML=`<h2>Payments</h2><div style="margin-top:8px">${(r.data||[]).filter(p=>p.status==="paid").map(p=>`<div class="row"><div class="grow"><div class="name">${p.months} month${p.months>1?"s":""}</div><div class="small muted">${fmtDay(Date.parse(p.paid_at||p.created_at))}</div></div><span class="amt num">${peso(p.amount)}</span></div>`).join("")||`<p class="muted">No payments yet.</p>`}</div><div class="actions" style="margin-top:10px"><button class="btn" data-a="frmClose">Close</button></div>`;if(!d.open)d.showModal()},
  support:()=>{const on=PROFILE?.support_until&&Date.parse(PROFILE.support_until)>Date.now();
    openForm({title:"Support access",note:on?`Support can view your records until ${new Date(PROFILE.support_until).toLocaleString("en-PH")}. Every view is logged.`:"Off. Nobody else can see your records. Turn this on only when you ask for help, so support can look at your records. Every look is logged and shown to you.",
      fields:[{id:"hours",label:"Let support view my records for",type:"select",value:on?"":"0",options:[...(on?[["","Keep as is"]]:[]),["0","Off"],["24","24 hours"],["72","3 days"],["168","7 days"]]}],
      onSave:async v=>{if(v.hours==="")return "skip";const r=await SB.rpc("set_support_access",{hours:+v.hours});if(r.error)return fail("Could not change support access. Try again.");await refreshProfile();toast(+v.hours?"Support access is on":"Support access is off");return "skip"}})},
  accessLog:async()=>{const r=await SB.from("access_log").select("action,at").order("at",{ascending:false}).limit(40);const d=$("#dlg");current=null;
    d.innerHTML=`<h2>Who viewed my account</h2><p class="small muted" style="margin-top:4px">Support can only view your records while you allow it.</p><div style="margin-top:8px">${(r.data||[]).map(x=>`<div class="row"><div class="grow"><div class="name">${esc(x.action)}</div><div class="small muted">${new Date(x.at).toLocaleString("en-PH")}</div></div></div>`).join("")||`<p class="muted">Nobody has viewed your records.</p>`}</div><div class="actions" style="margin-top:10px"><button class="btn" data-a="frmClose">Close</button></div>`;if(!d.open)d.showModal()},
  settings:()=>{const live=S.mode==="live";openSheet("Settings",[...(live?[["Name and PIN","editAcct","","user"],["Subscription","subInfo","","coin"],["Bill reminders on this phone","notif","","bell"],["Family sharing","famSheet","","people"],["Invite friends, get free months","inviteSheet","","gift"],["Support access","support","","shield"],["Who viewed my account","accessLog","","eye"]]:[]),
      ["Appearance","theme","","sun"],["Weather sky","wxSheet","","pin"],["Arrange Home","homeEdit","","list"],["Rename "+(S.core?.mascot||"Miya"),"mascotName","","heart"],[S.hide?"Show amounts":"Hide amounts","hide","",S.hide?"eye":"eyeoff"],["Categories and budgets","fin","budgets","pie"],["Recently deleted","goTrash","","trash"],
      ...(live?[["Save all records as CSV","csvAll","","csv"],["Download a backup","backup","","csv"]]:[]),...(live&&S.acct?.hash?[["Lock now","lockNow","","lock"]]:[]),...(PROFILE?.role==="admin"?[["Admin dashboard","adminPage","","spark"]]:[]),
      ...(live?[["Sign out","signOut","","user"],["Delete my account","delAcct","","trash",1]]:[["Sign up or sign in","switch","","user"]])],
      live?`Signed in as <b>${esc(PROFILE?.email||S.acct.name)}</b>`:"You are viewing sample data.")},
  adminPage:()=>{location.href="admin.html"},
  delAcct:()=>openForm({title:"Delete my account",note:"This deletes your login and every record, in both Personal and Business. It cannot be undone. Download a backup first if you want to keep a copy.",submit:"Delete forever",fields:[{id:"yes",label:"Type DELETE to confirm"}],
    onSave:async v=>{if(v.yes.trim()!=="DELETE")return fail("Type DELETE in capital letters.");const r=await SB.functions.invoke("delete-account",{body:{confirm:"DELETE"}});if(r.error)return fail("Could not delete the account. Try again.");toast("Your account was deleted");await signOut();return "skip"}})
});
