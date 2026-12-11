import { firebaseConfig } from "./firebase-config.js";
import { API_BASE } from "./api-config.js";
import { downloadCertificatePdf } from "./certificate.js";

const $ = id => document.getElementById(id);
const ADMIN_EMAIL = "mekumhb@gmail.com";
const FB = "https://www.gstatic.com/firebasejs/10.12.5";
const state = {
  items: [], user: null, profile: null, auth: null, db: null, progress: {},
  filter: "all", category: "all", current: null, sessionId: null,
  quiz: null, quizPassed: false, mode: "signin", lastHeartbeat: 0
};
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const toast = message => { const el=$("toast"); if(!el)return; el.textContent=message; el.classList.add("show"); setTimeout(()=>el.classList.remove("show"),3200); };
const say = (id,message,bad=false) => { const el=$(id); if(el){el.textContent=message;el.classList.toggle("error",bad);} };
const isAdmin = () => !!state.user && state.user.email?.toLowerCase()===ADMIN_EMAIL && state.user.emailVerified;

async function api(path, options={}) {
  if (!API_BASE) throw new Error("The LearnHub API address has not been configured yet.");
  const headers = { "Content-Type":"application/json", ...(options.headers||{}) };
  if (state.user) headers.Authorization = "Bearer " + await state.user.getIdToken();
  const response = await fetch(API_BASE.replace(/\/$/,"") + path, {...options, headers});
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error || "Request failed ("+response.status+").");
  return data;
}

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
  populateAdminCourses();
}

async function initFirebase() {
  if(!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId) {
    say("auth-message","Firebase account services are not configured. Public resources remain available.",true);
    return;
  }
  try {
    const [{initializeApp},{getAuth,setPersistence,browserLocalPersistence,createUserWithEmailAndPassword,signInWithEmailAndPassword,signOut,updateProfile,onAuthStateChanged,sendEmailVerification},{getFirestore,doc,getDoc,setDoc}] =
      await Promise.all([import(FB+"/firebase-app.js"),import(FB+"/firebase-auth.js"),import(FB+"/firebase-firestore.js")]);
    state.app=initializeApp(firebaseConfig); state.auth=getAuth(state.app); state.db=getFirestore(state.app);
    Object.assign(state,{createUserWithEmailAndPassword,signInWithEmailAndPassword,signOut,updateProfile,onAuthStateChanged,sendEmailVerification,setPersistence,browserLocalPersistence,doc,getDoc,setDoc});
    await setPersistence(state.auth,browserLocalPersistence);
    onAuthStateChanged(state.auth,async user=>{
      state.user=user; state.profile=null; state.progress={};
      if(user) {
        try {
          const ref=doc(state.db,"users",user.uid), snap=await getDoc(ref);
          state.profile=snap.exists()?snap.data():{uid:user.uid,fullName:user.displayName||"",email:user.email||"",role:"student"};
          if(!snap.exists()) await setDoc(ref,{...state.profile,createdAt:new Date().toISOString()},{merge:true});
          await loadProgress();
        } catch(e) { console.error(e); toast("Your profile or learning progress could not be loaded: "+e.message); }
      }
      updateAccountUI(); renderDashboard();
      if(isAdmin()) loadAdmin();
    });
    $("auth-form")?.addEventListener("submit",submitAuth);
    $("auth-toggle")?.addEventListener("click",()=>setAuthMode(state.mode==="signin"?"signup":"signin"));
    $("signout-btn")?.addEventListener("click",()=>state.signOut(state.auth));
    $("verify-email-btn")?.addEventListener("click",async()=>{try{await state.sendEmailVerification(state.user);toast("Verification email sent. Open the email, verify your account, then sign out and sign in again.");}catch(e){toast(e.message);}});
  } catch(e) { console.error(e); say("auth-message","Firebase initialization failed: "+e.message,true); }
}

function updateAccountUI() {
  const name=state.profile?.fullName||state.user?.displayName||state.user?.email||"";
  if($("user-label")) $("user-label").textContent=state.user?name:"Not signed in";
  $("signout-btn")?.classList.toggle("hidden",!state.user);
  $("verify-email-btn")?.classList.toggle("hidden",!state.user||state.user.emailVerified);
  $("auth-panel")?.classList.toggle("hidden",!!state.user);
  $("dashboard")?.classList.toggle("hidden",!state.user);
  $("admin-panel")?.classList.toggle("hidden",!isAdmin());
  if(state.user && state.user.email?.toLowerCase()===ADMIN_EMAIL && !state.user.emailVerified) {
    say("auth-message","Verify the administrator email address before opening the admin console.",true);
  }
  if($("dashboard-name")) $("dashboard-name").textContent=(name||"learner").split(" ")[0];
}
function setAuthMode(mode) {
  state.mode=mode; const signup=mode==="signup";
  $("name-wrap")?.classList.toggle("hidden",!signup);
  if($("auth-submit")) $("auth-submit").textContent=signup?"Create account":"Sign in";
  if($("auth-toggle")) $("auth-toggle").textContent=signup?"I already have an account":"Create an account";
  say("auth-message","");
}
async function submitAuth(event) {
  event.preventDefault();
  const email=$("email").value.trim(), password=$("password").value;
  try {
    if(state.mode==="signup") {
      const fullName=$("display-name").value.trim();
      if(fullName.length<2) throw new Error("Enter your full registered name.");
      const cred=await state.createUserWithEmailAndPassword(state.auth,email,password);
      await state.updateProfile(cred.user,{displayName:fullName});
      await state.setDoc(state.doc(state.db,"users",cred.user.uid),{uid:cred.user.uid,fullName,email:cred.user.email,role:"student",createdAt:new Date().toISOString()});
      await state.sendEmailVerification(cred.user);
      say("auth-message","Account created. Check your email for a verification link, then sign in.");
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
  const data=await api("/api/progress");
  state.progress={};
  for(const item of data.items||[]) state.progress[item.itemId]=item;
}
async function refreshProgress() {
  await loadProgress(); render(); renderDashboard();
}
function render() {
  const q=($("search")?.value||"").trim().toLowerCase();
  const categories=[...new Set(state.items.map(x=>x.category).filter(Boolean))].sort();
  if($("category-list")) {
    $("category-list").innerHTML=["all",...categories].map(c=>'<button class="category-chip '+(state.category===c?"active":"")+'" data-category="'+esc(c)+'" type="button">'+(c==="all"?"All categories":esc(c))+"</button>").join("");
    document.querySelectorAll("[data-category]").forEach(b=>b.onclick=()=>{state.category=b.dataset.category;render();});
  }
  const items=state.items.filter(x=>(state.filter==="all"||x.type===state.filter)&&(state.category==="all"||x.category===state.category)&&(!q||[x.title,x.category,x.description].join(" ").toLowerCase().includes(q)));
  if($("stat-items")) $("stat-items").textContent=state.items.length;
  if($("library-count")) $("library-count").textContent=items.length+" resources";
  const grid=$("library-grid"); if(!grid)return;
  grid.innerHTML=items.length?items.map(item=>{
    const p=state.progress[item.id]||{},pct=Math.min(100,Math.max(0,Number(p.percent)||0));
    return '<article class="resource-card"><div class="card-art '+(item.type==="ebook"?"ebook":"")+'">'+(item.thumbnail?'<img src="'+esc(item.thumbnail)+'" alt="" loading="lazy">':(item.type==="video"?"▶":"▤"))+'<span class="type-tag">'+(item.type==="video"?"VIDEO COURSE":"E-BOOK")+'</span></div><div class="card-content"><div class="card-meta">'+esc(item.category||"General")+(item.duration?" · "+esc(item.duration):"")+'</div><h3>'+esc(item.title)+'</h3><p>'+esc(item.description||"Explore this learning resource.")+'</p><div class="progress-line"><span style="width:'+pct+'%"></span></div><div class="card-bottom"><span class="card-meta">'+(p.passed?"Assessment passed":p.contentCompleted?"Content completed":pct+"% complete")+'</span><button class="btn btn-primary" data-open="'+esc(item.id)+'" type="button">View course →</button></div></div></article>';
  }).join(""):'<div class="empty-state">No resources match your search. Try another category or keyword.</div>';
  document.querySelectorAll("[data-open]").forEach(b=>b.onclick=()=>openResource(b.dataset.open));
}
function renderDashboard() {
  if(!state.user)return;
  const entries=Object.values(state.progress);
  const completed=entries.filter(x=>x.contentCompleted).length;
  const passed=entries.filter(x=>x.passed).length;
  if($("dash-enrolled")) $("dash-enrolled").textContent=entries.length;
  if($("dash-completed")) $("dash-completed").textContent=completed;
  if($("dash-passed")) $("dash-passed").textContent=passed;
  if($("dash-certificates")) $("dash-certificates").textContent=entries.filter(x=>x.certificateId).length;
  const grid=$("dashboard-grid"); if(!grid)return;
  const recent=entries.slice().sort((a,b)=>String(b.updatedAt||"").localeCompare(String(a.updatedAt||""))).slice(0,6);
  grid.innerHTML=recent.length?recent.map(p=>{
    const item=state.items.find(x=>x.id===p.itemId);
    if(!item)return "";
    return '<article class="dashboard-card"><div><span class="card-meta">'+esc(item.category||"General")+'</span><h3>'+esc(item.title)+'</h3><div class="progress-line"><span style="width:'+Math.min(100,Number(p.percent)||0)+'%"></span></div><p>'+(p.passed?"Assessment passed":p.contentCompleted?"Ready for assessment":"Learning in progress")+'</p></div><button class="btn btn-primary" data-dash-open="'+esc(item.id)+'" type="button">Continue</button></article>';
  }).join(""):'<p class="empty-state">Your learning activity will appear here after you start a resource.</p>';
  document.querySelectorAll("[data-dash-open]").forEach(b=>b.onclick=()=>openResource(b.dataset.dashOpen));
}
async function openResource(id) {
  const item=state.items.find(x=>x.id===id); if(!item)return;
  if(!state.user){toast("Create an account or sign in to start learning.");$("auth-panel").scrollIntoView({behavior:"smooth"});return;}
  state.current=item; state.quiz=null; state.quizPassed=!!state.progress[id]?.passed;
  $("viewer-kind").textContent=item.type==="video"?"VIDEO COURSE":"E-BOOK";
  $("viewer-title").textContent=item.title;
  $("viewer-body").innerHTML='<p>'+esc(item.description||"")+'</p><p><strong>Category:</strong> '+esc(item.category||"General")+' &nbsp; <strong>Estimated time:</strong> '+esc(item.duration||"Self-paced")+'</p><button id="start-course" class="btn btn-primary" type="button">Start / resume learning</button><div id="course-player" class="course-player"></div><div id="quiz-area"></div>';
  $("start-course").onclick=()=>startLearning(item);
  $("viewer-progress").textContent=state.progress[id]?.contentCompleted?"Learning material completed. Take the final assessment.":"Your progress is saved to your student account.";
  $("finish-book").classList.add("hidden");
  $("certificate-btn").classList.toggle("hidden",!state.quizPassed);
  $("viewer").showModal();
  if(state.progress[id]?.contentCompleted) loadQuiz(item);
}
async function startLearning(item) {
  try {
    const session=await api("/api/progress/start",{method:"POST",body:JSON.stringify({itemId:item.id})});
    state.sessionId=session.sessionId;
    const player=$("course-player"); player.innerHTML="";
    if(item.type==="video") {
      const video=document.createElement("video");
      video.controls=true; video.playsInline=true; video.preload="metadata"; video.src=item.url;
      video.addEventListener("timeupdate",async()=>{
        if(!video.duration||Date.now()-state.lastHeartbeat<10000)return;
        state.lastHeartbeat=Date.now();
        try {
          const result=await api("/api/progress/heartbeat",{method:"POST",body:JSON.stringify({sessionId:state.sessionId,currentTime:video.currentTime,duration:video.duration})});
          if(result.contentCompleted){await refreshProgress();say("viewer-progress","Learning material completed. Final assessment unlocked.");await loadQuiz(item);}
          else say("viewer-progress","Learning progress: "+result.percent+"%");
        } catch(e){console.warn("Progress heartbeat:",e.message);}
      });
      video.addEventListener("ended",async()=>{
        try {
          const result=await api("/api/progress/heartbeat",{method:"POST",body:JSON.stringify({sessionId:state.sessionId,currentTime:video.currentTime,duration:video.duration})});
          if(result.contentCompleted){await refreshProgress();await loadQuiz(item);}
          else toast("Continue watching until at least 95% is complete.");
        }catch(e){toast(e.message);}
      });
      player.append(video);
    } else {
      const frame=document.createElement("iframe");
      frame.src="https://docs.google.com/gview?embedded=1&url="+encodeURIComponent(item.url);
      frame.title=item.title; frame.loading="lazy"; player.append(frame);
      $("finish-book").classList.remove("hidden");
    }
    if(state.progress[item.id]?.contentCompleted) await loadQuiz(item);
  } catch(e){toast(e.message);}
}
async function finishBook() {
  if(!state.current||!state.sessionId)return;
  try {
    await api("/api/progress/book-complete",{method:"POST",body:JSON.stringify({itemId:state.current.id,sessionId:state.sessionId})});
    await refreshProgress(); say("viewer-progress","E-book marked finished. Final assessment unlocked.");
    $("finish-book").classList.add("hidden"); await loadQuiz(state.current);
  }catch(e){toast(e.message);}
}
async function loadQuiz(item) {
  const area=$("quiz-area"); if(!area)return;
  try {
    const quiz=await api("/api/quizzes/"+encodeURIComponent(item.id));
    state.quiz=quiz;
    area.innerHTML='<section class="quiz-card"><div class="quiz-heading"><div><span class="eyebrow">FINAL ASSESSMENT</span><h3>'+esc(quiz.title)+'</h3><p>10 questions · 70% required to pass</p></div><span class="count-pill">10 marks</span></div><form id="student-quiz-form">'+quiz.questions.map((q,i)=>'<fieldset class="quiz-question"><legend>'+(i+1)+'. '+esc(q.question)+'</legend>'+q.options.map((option,j)=>'<label class="quiz-option"><input type="radio" name="answer-'+i+'" value="'+j+'" required><span>'+esc(option)+'</span></label>').join("")+'</fieldset>').join("")+'<button class="btn btn-primary" type="submit">Submit assessment</button></form><div id="quiz-result" class="message" role="status"></div></section>';
    $("student-quiz-form").addEventListener("submit",submitQuiz);
  }catch(e){area.innerHTML='<section class="quiz-card"><h3>Final assessment</h3><p>'+esc(e.message)+'</p></section>';}
}
async function submitQuiz(event) {
  event.preventDefault();
  const answers=state.quiz.questions.map((_,i)=>{const checked=document.querySelector('input[name="answer-'+i+'"]:checked');return checked?Number(checked.value):-1;});
  try {
    const result=await api("/api/quizzes/"+encodeURIComponent(state.current.id)+"/submit",{method:"POST",body:JSON.stringify({answers})});
    state.quizPassed=result.passed;
    state.progress[state.current.id]={...(state.progress[state.current.id]||{}),passed:result.passed,score:result.score};
    say("quiz-result","Your score: "+result.score+"% ("+result.correct+"/"+result.total+"). "+(result.passed?"Congratulations — you passed! You can now download your certificate.":"You need at least 70%. Review the material and try again."),!result.passed);
    $("certificate-btn").classList.toggle("hidden",!result.passed);
    await refreshProgress();
  }catch(e){say("quiz-result",e.message,true);}
}
async function downloadCertificate() {
  if(!state.current||!state.quizPassed)return;
  try {
    const result=await api("/api/certificates/issue",{method:"POST",body:JSON.stringify({courseId:state.current.id})});
    await downloadCertificatePdf(result.certificate);
    await refreshProgress();
    toast("Verified certificate downloaded.");
  }catch(e){toast(e.message);}
}
async function verifyCertificate() {
  const id=new URLSearchParams(location.search).get("verify");
  if(!id)return;
  $("verification-panel").classList.remove("hidden");
  try {
    const result=await api("/api/certificates/"+encodeURIComponent(id));
    const c=result.certificate;
    $("verification-result").innerHTML='<div class="verification-valid"><strong>Valid LearnHub certificate</strong><dl><dt>Learner</dt><dd>'+esc(c.studentName)+'</dd><dt>Course / book</dt><dd>'+esc(c.title)+'</dd><dt>Score</dt><dd>'+esc(c.score)+'%</dd><dt>Completed</dt><dd>'+esc(c.completedAt?new Date(c.completedAt).toLocaleDateString():"")+'</dd><dt>Verification ID</dt><dd>'+esc(c.certificateId)+'</dd></dl></div>';
  }catch(e){$("verification-result").innerHTML='<p class="verification-invalid">'+esc(e.message)+'</p>';}
}
function populateAdminCourses() {
  const select=$("admin-course"); if(!select)return;
  const current=select.value;
  select.innerHTML='<option value="">Choose a resource</option>'+state.items.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.title)+'</option>').join("");
  if(state.items.some(item=>item.id===current))select.value=current;
}
async function loadAdmin() {
  try {
    const [overview,students]=await Promise.all([api("/api/admin/overview"),api("/api/admin/students")]);
    $("admin-students-count").textContent=overview.students;
    $("admin-attempts-count").textContent=overview.attempts;
    $("admin-certificates-count").textContent=overview.certificates;
    $("admin-students-list").innerHTML=students.students.length?students.students.map(s=>'<tr><td>'+esc(s.fullName||"—")+'</td><td>'+esc(s.email||"—")+'</td></tr>').join(""):'<tr><td colspan="2">No students yet.</td></tr>';
  }catch(e){toast("Admin data: "+e.message);}
}
async function loadAdminQuiz() {
  const id=$("admin-course").value;if(!id)return;
  try {
    const result=await api("/api/admin/quizzes/"+encodeURIComponent(id));
    if(result.quiz){$("admin-quiz-title").value=result.quiz.title;$("admin-quiz-json").value=JSON.stringify(result.quiz.questions.map(q=>({question:q.question,options:q.options,correctIndex:q.correctIndex})),null,2);}
    else {$("admin-quiz-title").value="Final Assessment";$("admin-quiz-json").value="";}
  }catch(e){say("admin-quiz-message",e.message,true);}
}
async function saveAdminQuiz(event) {
  event.preventDefault();
  try {
    const questions=JSON.parse($("admin-quiz-json").value);
    const result=await api("/api/admin/quizzes",{method:"POST",body:JSON.stringify({courseId:$("admin-course").value,title:$("admin-quiz-title").value,questions})});
    say("admin-quiz-message","Assessment saved successfully ("+result.questionCount+" questions).");
  }catch(e){say("admin-quiz-message",e instanceof SyntaxError?"Questions JSON is not valid. Check commas and quotation marks.":e.message,true);}
}
function wireUI() {
  $("year").textContent=new Date().getFullYear();
  $("search")?.addEventListener("input",render);
  document.querySelectorAll(".filter").forEach(b=>b.onclick=()=>{state.filter=b.dataset.filter;document.querySelectorAll(".filter").forEach(x=>x.classList.toggle("active",x===b));render();});
  $("viewer-close")?.addEventListener("click",closeViewer);
  $("viewer")?.addEventListener("click",e=>{if(e.target===$("viewer"))closeViewer();});
  $("certificate-btn")?.addEventListener("click",downloadCertificate);
  $("finish-book")?.addEventListener("click",finishBook);
  $("admin-course")?.addEventListener("change",loadAdminQuiz);
  $("quiz-admin-form")?.addEventListener("submit",saveAdminQuiz);
}
function closeViewer(){if($("viewer")?.open)$("viewer").close();$("viewer-body").innerHTML="";state.current=null;state.sessionId=null;state.quiz=null;}
await loadCatalog();
wireUI();
await initFirebase();
await verifyCertificate();
