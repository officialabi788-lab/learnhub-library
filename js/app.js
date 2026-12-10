import { firebaseConfig } from "./firebase-config.js";
import { issueCertificate } from "./certificate.js";

const FB_VER = "10.12.5";
const FB_BASE = `https://www.gstatic.com/firebasejs/${FB_VER}`;

const [
  { initializeApp },
  { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, updateProfile, onAuthStateChanged },
  { getFirestore, collection, doc, getDoc, getDocs, setDoc }
] = await Promise.all([
  import(`${FB_BASE}/firebase-app.js`),
  import(`${FB_BASE}/firebase-auth.js`),
  import(`${FB_BASE}/firebase-firestore.js`)
]);

const $ = (id) => document.getElementById(id);
const state = { app: null, auth: null, db: null, user: null, profileName: "", items: [], progress: {}, filter: "all", category: "all", current: null, mode: "signin" };
const esc = (s = "") => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function toast(message) {
  const el = $("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2800);
}

function message(text, error = false) {
  const el = $("auth-message");
  if (!el) return;
  el.textContent = text;
  el.style.color = error ? "#b42318" : "#65738c";
}

function setAuthMode(mode) {
  state.mode = mode;
  const signup = mode === "signup";
  if ($("name-wrap")) $("name-wrap").classList.toggle("hidden", !signup);
  if ($("auth-submit")) $("auth-submit").textContent = signup ? "Create account" : "Sign in";
  if ($("auth-toggle")) $("auth-toggle").textContent = signup ? "I already have an account" : "Create an account";
  if ($("password")) $("password").autocomplete = signup ? "new-password" : "current-password";
  message("");
}

async function init() {
  if ($("year")) $("year").textContent = new Date().getFullYear();
  if ($("auth-toggle")) $("auth-toggle").addEventListener("click", () => setAuthMode(state.mode === "signin" ? "signup" : "signin"));
  if ($("auth-form")) $("auth-form").addEventListener("submit", authSubmit);
  if ($("signout-btn")) $("signout-btn").addEventListener("click", () => signOut(state.auth));
  if ($("search")) $("search").addEventListener("input", renderLibrary);

  document.querySelectorAll(".filter").forEach(b => b.addEventListener("click", () => {
    state.filter = b.dataset.filter;
    document.querySelectorAll(".filter").forEach(x => x.classList.toggle("active", x === b));
    renderLibrary();
  }));

  if ($("viewer-close")) $("viewer-close").addEventListener("click", closeViewer);
  if ($("viewer")) $("viewer").addEventListener("click", e => { if (e.target === $("viewer")) closeViewer(); });
  if ($("finish-book")) $("finish-book").addEventListener("click", () => completeCurrent("ebook"));
  if ($("certificate-btn")) $("certificate-btn").addEventListener("click", downloadCurrentCertificate);

  await loadLibrary();

  if (!firebaseConfig) {
    if ($("auth-panel")) $("auth-panel").classList.add("config-warning");
    message("Firebase is not configured yet. The library can be browsed; account features activate after deployment configuration.", true);
    return;
  }

  try {
    state.app = initializeApp(firebaseConfig);
    state.auth = getAuth(state.app);
    state.db = getFirestore(state.app);
    onAuthStateChanged(state.auth, async user => {
      state.user = user;
      state.profileName = user?.displayName || user?.email || "";
      if ($("user-label")) $("user-label").textContent = user ? state.profileName : "Not signed in";
      if ($("signout-btn")) $("signout-btn").classList.toggle("hidden", !user);
      if ($("auth-panel")) $("auth-panel").classList.toggle("hidden", !!user);
      if (user) {
        await loadProgress();
        renderLibrary();
      } else {
        state.progress = {};
        renderLibrary();
      }
    });
    await verifyCertificateFromUrl();
  } catch (e) {
    message("Firebase setup error: " + e.message, true);
  }
}

async function authSubmit(e) {
  e.preventDefault();
  const email = $("email").value.trim();
  const password = $("password").value;
  try {
    if (state.mode === "signup") {
      const name = $("display-name").value.trim();
      if (!name) throw new Error("Enter your name.");
      const cred = await createUserWithEmailAndPassword(state.auth, email, password);
      await updateProfile(cred.user, { displayName: name });
      state.profileName = name;
    } else {
      await signInWithEmailAndPassword(state.auth, email, password);
    }
    message("Account ready.");
    $("auth-form").reset();
  } catch (err) {
    message(err.message, true);
  }
}

async function loadLibrary() {
  try {
    const r = await fetch("./data/library.json?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error("Library unavailable");
    const data = await r.json();
    const rawItems = Array.isArray(data) ? data : (Array.isArray(data.items) ? data.items : []);
    state.items = rawItems.map(item => ({
      ...item,
      type: item.type === "book" ? "ebook" : item.type
    }));
  } catch (e) {
    state.items = [];
    console.error(e);
  }
  if ($("stat-items")) $("stat-items").textContent = state.items.length;
  renderLibrary();
}

async function loadProgress() {
  try {
    const snap = await getDocs(collection(state.db, "users", state.user.uid, "progress"));
    state.progress = {};
    snap.forEach(d => state.progress[d.id] = d.data());
  } catch (e) {
    console.error("Progress load failed", e);
    toast("Could not load saved progress. Check Firestore rules.");
  }
}

function renderLibrary() {
  const q = ($("search")?.value || "").trim().toLowerCase();
  const categories = [...new Set(state.items.map(x => x.category).filter(Boolean))].sort();

  if ($("category-list")) {
    $("category-list").innerHTML = ["all", ...categories].map(c =>
      '<button class="category-chip ' + (state.category === c ? "active" : "") + '" data-category="' + esc(c) + '">' + (c === "all" ? "All categories" : esc(c)) + "</button>"
    ).join("");
    document.querySelectorAll("[data-category]").forEach(b => b.addEventListener("click", () => {
      state.category = b.dataset.category;
      renderLibrary();
    }));
  }

  const items = state.items.filter(x =>
    (state.filter === "all" || x.type === state.filter) &&
    (state.category === "all" || x.category === state.category) &&
    (!q || [x.title, x.category, x.description].join(" ").toLowerCase().includes(q))
  );

  if ($("library-count")) $("library-count").textContent = items.length + " resources";

  if ($("library-grid")) {
    $("library-grid").innerHTML = items.length ? items.map(item => {
      const p = state.progress[item.id] || {};
      const done = !!p.completed;
      const percent = Math.min(100, Math.round(p.percent || 0));
      return '<article class="resource-card">' +
        '<div class="card-art ' + (item.type === "ebook" ? "ebook" : "") + '">' +
        '<span class="type-tag">' + (item.type === "video" ? "VIDEO COURSE" : "E-BOOK") + '</span>' +
        (item.type === "video" ? "▶" : "▤") +
        '</div>' +
        '<div class="card-content">' +
        '<div class="card-meta">' + esc(item.category || "General") + (item.duration ? " • " + esc(item.duration) : "") + '</div>' +
        '<h3>' + esc(item.title) + '</h3>' +
        '<p>' + esc(item.description || "Explore this learning resource.") + '</p>' +
        '<div class="progress-line"><span style="width:' + percent + '%"></span></div>' +
        '<div class="card-bottom">' +
        '<span class="card-meta">' + (done ? "Completed" : percent + "% complete") + '</span>' +
        '<button class="btn btn-primary" data-open="' + esc(item.id) + '">' + (done ? "Review" : "Open") + ' →</button>' +
        '</div></div></article>';
    }).join("") : '<div class="empty-state">No resources match your search yet. Try another keyword or category.</div>';

    document.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => openResource(b.dataset.open)));
  }
}

function closeViewer() {
  const v = $("viewer");
  if (v && v.open) v.close();
  if ($("viewer-body")) $("viewer-body").innerHTML = "";
  state.current = null;
}

async function openResource(id) {
  const item = state.items.find(x => x.id === id);
  if (!item) return;
  state.current = item;
  $("viewer-kind").textContent = item.type === "video" ? "VIDEO COURSE" : "E-BOOK";
  $("viewer-title").textContent = item.title;
  $("viewer-body").innerHTML = "";

  if (item.type === "video") {
    const video = document.createElement("video");
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = item.url;
    video.addEventListener("timeupdate", () => trackVideo(video, item));
    video.addEventListener("ended", () => completeCurrent("video"));
    $("viewer-body").append(video);
  } else {
    const frame = document.createElement("iframe");
    const docsViewer = `https://docs.google.com/gview?embedded=true&url=${encodeURIComponent(item.url)}`;
    frame.src = docsViewer;
    frame.title = item.title;
    frame.setAttribute("allow", "fullscreen");
    $("viewer-body").append(frame);
  }

  const done = !!state.progress[id]?.completed;
  $("finish-book").classList.toggle("hidden", item.type !== "ebook" || done);
  $("certificate-btn").classList.toggle("hidden", !done);
  $("viewer-progress").textContent = done
    ? "Completed — certificate available"
    : item.type === "video"
      ? "Watch at least 95% to unlock your certificate."
      : "Read the book, then mark it as finished.";
  $("viewer").showModal();
}

let lastSave = 0;
async function trackVideo(video, item) {
  if (!video.duration || !Number.isFinite(video.duration)) return;
  const percent = Math.min(100, Math.floor(video.currentTime / video.duration * 100));
  if (percent >= 95) {
    await completeCurrent("video");
    return;
  }
  if (Date.now() - lastSave > 10000) {
    lastSave = Date.now();
    await saveProgress(item, { percent, completed: false });
    $("viewer-progress").textContent = "Progress: " + percent + "% — 95% unlocks your certificate.";
  }
}

async function saveProgress(item, data) {
  if (!state.user) {
    toast("Sign in to save progress and earn certificates.");
    return;
  }
  const current = state.progress[item.id] || {};
  const next = { ...current, ...data, itemId: item.id, title: item.title, updatedAt: new Date().toISOString() };
  state.progress[item.id] = next;
  try {
    await setDoc(doc(state.db, "users", state.user.uid, "progress", item.id), next, { merge: true });
    renderLibrary();
  } catch (e) {
    console.error(e);
    toast("Progress could not be saved. Check Firestore rules.");
  }
}

async function completeCurrent(type) {
  const item = state.current;
  if (!item || !state.user) {
    toast("Sign in to save completion.");
    return;
  }
  await saveProgress(item, { percent: 100, completed: true, completedAt: new Date().toISOString(), completionType: type });
  $("finish-book").classList.add("hidden");
  $("certificate-btn").classList.remove("hidden");
  $("viewer-progress").textContent = "Congratulations! Completed. Your certificate is ready.";
  toast("Congratulations! Certificate unlocked.");
}

async function downloadCurrentCertificate() {
  if (!state.current || !state.progress[state.current.id]?.completed) return;
  try {
    await issueCertificate({ app: state.app, user: state.user, studentName: state.profileName, item: state.current });
    toast("Your certificate has been downloaded.");
  } catch (e) {
    console.error(e);
    toast("Certificate error: " + e.message);
  }
}

async function verifyCertificateFromUrl() {
  const id = new URLSearchParams(location.search).get("verify");
  if (!id) return;
  try {
    const snap = await getDoc(doc(state.db, "certificates", id));
    if (snap.exists()) {
      const d = snap.data();
      toast("Certificate verified: " + d.studentName + " — " + d.title);
    } else {
      toast("Certificate ID not found.");
    }
  } catch (e) {
    toast("Unable to verify certificate.");
  }
}

init();
