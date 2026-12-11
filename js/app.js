import { firebaseConfig } from "./firebase-config.js";
import { issueCertificate } from "./certificate.js";

const $ = id => document.getElementById(id);
const ADMIN_EMAIL = "mekumhb@gmail.com";
const FB = "https://www.gstatic.com/firebasejs/10.12.5";
const state = { items: [], user: null, profile: null, auth: null, db: null, progress: {}, filter: "all", category: "all", current: null, quiz: null, mode: "signin" };
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const toast = msg => { const el=$("toast"); if(!el)return; el.textContent=msg; el.classList.add("show"); setTimeout(()=>el.classList.remove("show"),3000); };
const say = (id,msg,bad=false) => { if($(id)){ $(id).textContent=msg; $(id).classList.toggle("error",bad); } };

async function loadCatalog() {
  const grid=$("library-grid");
  if(grid) grid.innerHTML='<div class="empty-state">Loading learning resources…</div>';
  try {
    const response=await fetch("./data/library.json?ts="+Date.now(),{cache:"no-store"});
    if(!response.ok) throw new Error("Catalogue request failed ("+response.status+")");
    const payload=await response.json();
    const rows=Array.isArray(payload)?payload:payload.items;
    if(!Array.isArray(rows)) throw new Error("The library index has an invalid format.");
    state.items=rows.filter(x=>x && x.id && x.title && x.url).map(x=>({...x,type:x.type==="book"?"ebook":x.type}));
    say("library-status",state.items.length+" resources available");
  } catch(err) {
    console.error("LearnHub catalogue:",err);
    state.items=[];
    if(grid) grid.innerHTML='<div class="empty-state">The learning library could not be loaded. Please refresh in a moment.</div>';
    say("library-status","Library temporarily unavailable",true);
  }
  render();
}

async function initFirebase() {
  if(!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId) {
    say("auth-message","Account services are not configured yet. Public resources remain available.",true);
    return;
  }
  try {
    const [{initializeApp},{getAuth, setPersistence, browserLocalPersistence, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, updateProfile, onAuthStateChanged},{getFirestore,doc,getDoc,setDoc,collection,getDocs}] =
      await Promise.all([import(FB+"/firebase-app.js"),import(FB+"/firebase-auth.js"),import(FB+"/firebase-firestore.js")]);
    state.app=initializeApp(firebaseConfig); state.auth=getAuth(state.app); state.db=getFirestore(state.app);
    Object.assign(state,{createUserWithEmailAndPassword,signInWithEmailAndPassword,signOut,updateProfile,onAuthStateChanged,setPersistence,browserLocalPersistence,doc,getDoc,setDoc,collection,getDocs});
    await setPersistence(state.auth,browserLocalPersistence);
    onAuthStateChanged(state.auth,async user=>{
      state.user=user; state.profile=null; state.progress={};
      if(user) {
        try {
          const ref=doc(state.db,"users",user.uid), snap=await getDoc(ref);
          state.profile=snap.exists()?snap.data():{uid:user.uid,fullName:user.displayName||"",email:user.email||"",role:"student"};
          if(!snap.exists()) await setDoc(ref,{...state.profile,createdAt:new Date().toISOString()},{merge:true});
          await loadProgress();
        } catch(e) { console.error(e); toast("Profile or progress could not be loaded. Check Firestore rules."); }
      }
      updateAccountUI(); render();
    });
    $("auth-form")?.addEventListener("submit",submitAuth);
    $("auth-toggle")?.addEventListener("click",()=>setAuthMode(state.mode==="signin"?"signup":"signin"));
    $("signout-btn")?.addEventListener("click",()=>state.signOut(state.auth));
  } catch(e) { console.error(e); say("auth-message","Firebase initialization failed: "+e.message,true); }
}

function updateAccountUI() {
  const name=state.profile?.fullName||state.user?.displayName||state.user?.email||"";
  if($("user-label")) $("user-label").textContent=state.user?name:"Not signed in";
  $("signout-btn")?.classList.toggle("hidden",!state.user);
  $("auth-panel")?.classList.toggle("hidden",!!state.user);
  $("admin-panel")?.classList.toggle("hidden",!isAdmin());
  if($("welcome-name")) $("welcome-name").textContent=name?name.split(" ")[0]:"there";
}
function isAdmin(){ return !!state.user && (state.user.email||"").toLowerCase()===ADMIN_EMAIL; }

function setAuthMode(mode) {
  state.mode=mode; const signup=mode==="signup";
  $("name-wrap")?.classList.toggle("hidden",!signup);
  if($("auth-submit")) $("auth-submit").textContent=signup?"Create account":"Sign in";
  if($("auth-toggle")) $("auth-toggle").textContent=signup?"I already have an account":"Create an account";
  say("auth-message","");
}
async function submitAuth(e) {
  e.preventDefault(); const email=$("email").value.trim(), password=$("password").value;
  try {
    if(state.mode==="signup") {
      const fullName=$("display-name").value.trim();
      if(fullName.length<2) throw new Error("Enter your full registered name.");
      const cred=await state.createUserWithEmailAndPassword(state.auth,email,password);
      await state.updateProfile(cred.user,{displayName:fullName});
      await state.setDoc(state.doc(state.db,"users",cred.user.uid),{uid:cred.user.uid,fullName,email:cred.user.email,role:"student",createdAt:new Date().toISOString()});
      say("auth-message","Account created successfully.");
    } else {
      await state.signInWithEmailAndPassword(state.auth,email,password);
      say("auth-message","Signed in successfully.");
    }
    $("auth-form").reset();
  } catch(err) { say("auth-message",friendlyAuthError(err),true); }
}
function friendlyAuthError(e) {
  const map={"auth/email-already-in-use":"An account already exists for this email.","auth/invalid-email":"Enter a valid email address.","auth/weak-password":"Choose a password with at least 6 characters.","auth/invalid-credential":"Email or password is incorrect.","auth/too-many-requests":"Too many attempts. Try again later."};
  return map[e.code]||e.message||"Authentication failed.";
}
async function loadProgress() {
  const snap=await state.getDocs(state.collection(state.db,"users",state.user.uid,"progress"));
  snap.forEach(d=>state.progress[d.id]=d.data());
}
async function saveProgress(item,data) {
  if(!state.user) { toast("Sign in to save your learning progress."); return false; }
  const next={...(state.progress[item.id]||{}),...data,itemId:item.id,title:item.title,updatedAt:new Date().toISOString()};
  try {
    await state.setDoc(state.doc(state.db,"users",state.user.uid,"progress",item.id),next,{merge:true});
    state.progress[item.id]=next; render(); return true;
  } catch(e) { console.error(e); toast("Progress save failed. Check Firestore rules."); return false; }
}
function render() {
  const q=($("search")?.value||"").trim().toLowerCase();
  const categories=[...new Set(state.items.map(x=>x.category).filter(Boolean))].sort();
  if($("category-list")) {
    $("category-list").innerHTML=["all",...categories].map(c=>'<button class="category-chip '+(state.category===c?"active":"")+'" data-category="'+esc(c)+'">'+(c==="all"?"All categories":esc(c))+"</button>").join("");
    document.querySelectorAll("[data-category]").forEach(b=>b.onclick=()=>{state.category=b.dataset.category;render();});
  }
  const items=state.items.filter(x=>(state.filter==="all"||x.type===state.filter)&&(state.category==="all"||x.category===state.category)&&(!q||[x.title,x.category,x.description].join(" ").toLowerCase().includes(q)));
  if($("stat-items")) $("stat-items").textContent=state.items.length;
  if($("library-count")) $("library-count").textContent=items.length+" resources";
  const grid=$("library-grid"); if(!grid)return;
  grid.innerHTML=items.length?items.map(item=>{
    const p=state.progress[item.id]||{},pct=Math.min(100,Math.max(0,Number(p.percent)||0));
    return '<article class="resource-card"><div class="card-art '+(item.type==="ebook"?"ebook":"")+'">'+(item.thumbnail?'<img src="'+esc(item.thumbnail)+'" alt="" loading="lazy">':(item.type==="video"?"▶":"▤"))+'<span class="type-tag">'+(item.type==="video"?"VIDEO COURSE":"E-BOOK")+'</span></div><div class="card-content"><div class="card-meta">'+esc(item.category||"General")+(item.duration?" · "+esc(item.duration):"")+'</div><h3>'+esc(item.title)+'</h3><p>'+esc(item.description||"Explore this learning resource.")+'</p><div class="progress-line"><span style="width:'+pct+'%"></span></div><div class="card-bottom"><span class="card-meta">'+(p.completed?"Completed":pct+"% complete")+'</span><button class="btn btn-primary" data-open="'+esc(item.id)+'">View course →</button></div></div></article>';
  }).join(""):'<div class="empty-state">No resources match your search. Try another category or keyword.</div>';
  document.querySelectorAll("[data-open]").forEach(b=>b.onclick=()=>openResource(b.dataset.open));
}
function openResource(id) {
  const item=state.items.find(x=>x.id===id); if(!item)return; state.current=item;
  $("viewer-kind").textContent=item.type==="video"?"VIDEO COURSE":"E-BOOK";
  $("viewer-title").textContent=item.title;
  const body=$("viewer-body"); body.innerHTML='<p>'+esc(item.description||"")+'</p><p><strong>Category:</strong> '+esc(item.category||"General")+' &nbsp; <strong>Estimated time:</strong> '+esc(item.duration||"Self-paced")+'</p><button id="start-course" class="btn btn-primary">Start course</button><div id="course-player" class="course-player"></div><div id="quiz-area"></div>';
  $("start-course").onclick=()=>startLearning(item);
  $("viewer-progress").textContent=state.progress[id]?.completed?"Completed": "Sign in to save progress and unlock assessments.";
  $("finish-book").classList.add("hidden"); $("certificate-btn").classList.toggle("hidden",!state.progress[id]?.completed);
  $("viewer").showModal();
}
function startLearning(item) {
  const player=$("course-player"); player.innerHTML="";
  if(item.type==="video") {
    const v=document.createElement("video"); v.controls=true; v.playsInline=true; v.preload="metadata"; v.src=item.url;
    v.addEventListener("timeupdate",async()=>{
      if(!v.duration)return; const pct=Math.floor(v.currentTime/v.duration*100);
      if(pct>=95 && !state.progress[item.id]?.contentCompleted) {
        await saveProgress(item,{percent:pct,contentCompleted:true}); unlockQuiz(item);
      } else if(Date.now()-(state.lastSave||0)>12000) {state.lastSave=Date.now();await saveProgress(item,{percent:pct});}
    });
    v.addEventListener("ended",()=>{saveProgress(item,{percent:100,contentCompleted:true});unlockQuiz(item);});
    player.append(v);
  } else {
    const frame=document.createElement("iframe"); frame.src="https://docs.google.com/gview?embedded=1&url="+encodeURIComponent(item.url); frame.title=item.title; frame.loading="lazy"; player.append(frame);
    const done=document.createElement("button"); done.className="btn btn-primary"; done.textContent="I've finished reading"; done.onclick=async()=>{await saveProgress(item,{percent:100,contentCompleted:true});unlockQuiz(item);}; player.append(done);
  }
  if(state.progress[item.id]?.contentCompleted) unlockQuiz(item);
}
async function unlockQuiz(item) {
  const area=$("quiz-area"); if(!area)return;
  area.innerHTML='<section class="quiz-card"><h3>Final assessment</h3><p>Course content completed. The quiz service must be configured by the administrator before a certificate can be issued.</p><p class="message">Assessment questions are not yet published for this course.</p></section>';
}
function closeViewer(){if($("viewer")?.open)$("viewer").close();$("viewer-body").innerHTML="";state.current=null;}
async function downloadCertificate() {
  const item=state.current; if(!item||!state.user)return;
  try { await issueCertificate({app:state.app,user:state.user,studentName:state.profile?.fullName||state.user.displayName,item}); toast("Certificate downloaded."); }
  catch(e){console.error(e);toast("Certificate failed: "+e.message);}
}
async function verifyCertificate() {
  const id=new URLSearchParams(location.search).get("verify"); if(!id||!state.db)return;
  try {const snap=await state.getDoc(state.doc(state.db,"certificates",id));toast(snap.exists()?"Certificate record found.":"Certificate ID not found.");}catch(e){toast("Certificate verification unavailable.");}
}
function wireUI() {
  $("year").textContent=new Date().getFullYear();
  $("search")?.addEventListener("input",render);
  document.querySelectorAll(".filter").forEach(b=>b.onclick=()=>{state.filter=b.dataset.filter;document.querySelectorAll(".filter").forEach(x=>x.classList.toggle("active",x===b));render();});
  $("viewer-close")?.addEventListener("click",closeViewer);
  $("viewer")?.addEventListener("click",e=>{if(e.target===$("viewer"))closeViewer();});
  $("certificate-btn")?.addEventListener("click",downloadCertificate);
  $("finish-book")?.addEventListener("click",()=>state.current&&saveProgress(state.current,{percent:100,contentCompleted:true}));
}
await loadCatalog();
wireUI();
await initFirebase();
if(state.db) await verifyCertificate();
