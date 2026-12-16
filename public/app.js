import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut, setPersistence, browserLocalPersistence, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = id => document.getElementById(id);
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });
const API_BASE = (window.NOVA_API_BASE_URL || "").replace(/\/$/, "");
const apiUrl = path => API_BASE + path;
let currentUser = null;
let busy = false;
let conversations = JSON.parse(localStorage.getItem("nova_conversations") || "[]");
let activeId = null;

function toast(message) {
  const el = $("toast"); el.textContent = message; el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 3200);
}
function save() {
  localStorage.setItem("nova_conversations", JSON.stringify(conversations.slice(-40)));
  const item = conversations.find(c => c.id === activeId);
  if (currentUser && item && item.messages.length > 0) syncConversation(item);
}
let cloudSyncQueue = Promise.resolve();
function syncConversation(item) {
  const snapshot = { title: item.title, messages: item.messages.slice(-200) };
  cloudSyncQueue = cloudSyncQueue.catch(() => {}).then(async () => {
    const response = await fetch(apiUrl("/api/conversations/" + encodeURIComponent(item.id)), {
      method: "PUT", headers: await authHeaders(), body: JSON.stringify(snapshot)
    });
    if (!response.ok) throw new Error("Synchronisation refusée (" + response.status + ").");
  }).catch(error => console.warn("NOVA cloud sync:", error.message));
  return cloudSyncQueue;
}
async function loadCloudConversations() {
  try {
    const response = await fetch(apiUrl("/api/conversations"), { headers: await authHeaders() });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Synchronisation indisponible.");
    const merged = new Map((data.conversations || []).map(c => [c.id, c]));
    for (const local of conversations) if (local.messages?.length && !merged.has(local.id)) merged.set(local.id, local);
    conversations = [...merged.values()].sort((a,b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))).slice(0,40);
    localStorage.setItem("nova_conversations", JSON.stringify(conversations));
    renderMessages();
  } catch (error) { console.warn("NOVA cloud history:", error.message); }
}

function activeConversation() {
  return conversations.find(c => c.id === activeId) || null;
}
function ensureConversation() {
  let item = activeConversation();
  if (!item) {
    item = { id: crypto.randomUUID(), title: "Nouvelle discussion", messages: [] };
    conversations.unshift(item);
    activeId = item.id;
  }
  return item;
}
function renderHistory() {
  $("history").innerHTML = "";
  const query = ($("historySearch")?.value || "").trim().toLocaleLowerCase();
  conversations.filter(c => !query || (c.title + " " + (c.messages || []).map(m => m.text).join(" ")).toLocaleLowerCase().includes(query)).forEach(c => {
    const item = document.createElement("div"); item.className = "history-row";
    const b = document.createElement("button"); b.className = "history-item" + (c.id === activeId ? " active" : ""); b.textContent = c.title;
    b.onclick = () => { activeId = c.id; renderMessages(); $("sidebar").classList.remove("open"); };
    const actions = document.createElement("div"); actions.className = "history-actions";
    const rename = document.createElement("button"); rename.type = "button"; rename.title = "Renommer"; rename.setAttribute("aria-label","Renommer"); rename.textContent = "✎";
    rename.onclick = event => { event.stopPropagation(); const title = window.prompt("Nouveau nom de la discussion :", c.title); if (title && title.trim()) { c.title = title.trim().slice(0,80); save(); renderHistory(); } };
    const remove = document.createElement("button"); remove.type = "button"; remove.title = "Supprimer"; remove.setAttribute("aria-label","Supprimer"); remove.textContent = "×";
    remove.onclick = async event => {
      event.stopPropagation();
      if (!window.confirm("Supprimer cette conversation ?")) return;
      conversations = conversations.filter(x => x.id !== c.id);
      if (activeId === c.id) activeId = conversations[0]?.id || null;
      localStorage.setItem("nova_conversations", JSON.stringify(conversations));
      if (currentUser) { try { await fetch(apiUrl("/api/conversations/" + encodeURIComponent(c.id)), { method:"DELETE", headers: await authHeaders() }); } catch (e) { console.warn(e); } }
      renderMessages();
    };
    actions.append(rename,remove); item.append(b,actions); $("history").appendChild(item);
  });
}
function addMessage(role, text, persist = true) {
  const row = document.createElement("div"); row.className = "message " + role;
  const avatar = document.createElement("div"); avatar.className = "message-avatar"; avatar.textContent = role === "user" ? "E" : "✦";
  const bubble = document.createElement("div"); bubble.className = "bubble"; bubble.textContent = text;
  row.append(avatar, bubble); $("messages").appendChild(row);
  $("chatArea").scrollTop = $("chatArea").scrollHeight;
  if (persist) {
    const c = ensureConversation(); c.messages.push({ role, text });
    if (role === "user" && c.messages.length === 1) c.title = text.slice(0, 38) || "Discussion";
    save(); renderHistory();
  }
}
function renderMessages() {
  $("messages").innerHTML = "";
  const c = activeConversation();
  $("welcome").hidden = Boolean(c && c.messages.length > 0);
  (c?.messages || []).forEach(m => addMessage(m.role, m.text, false));
  renderHistory();
}
async function authHeaders() {
  if (!currentUser) throw new Error("Connecte-toi d'abord.");
  return { "Content-Type": "application/json", "Authorization": "Bearer " + await currentUser.getIdToken() };
}
async function sendMessage(text) {
  const message = (text || $("prompt").value).trim();
  if (!message || busy) return;
  if (!currentUser) { toast("Connecte-toi pour discuter avec NOVA."); return; }
  $("prompt").value = ""; $("prompt").style.height = "auto";
  $("welcome").hidden = true; addMessage("user", message);
  busy = true; $("sendButton").disabled = true;
  const wait = document.createElement("div"); wait.className = "message"; wait.innerHTML = '<div class="message-avatar">✦</div><div class="bubble typing">NOVA réfléchit…</div>';
  $("messages").appendChild(wait); $("chatArea").scrollTop = $("chatArea").scrollHeight;
  try {
    const response = await fetch(apiUrl("/api/chat"), { method: "POST", headers: await authHeaders(), body: JSON.stringify({ message }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Erreur de connexion.");
    addMessage("assistant", data.response || "Je n'ai pas reçu de réponse.");
    $("modelState").textContent = data.model || "NOVA MODEL";
  } catch (error) {
    addMessage("assistant", "Je n'arrive pas à répondre pour le moment. " + error.message);
  } finally {
    wait.remove(); busy = false; $("sendButton").disabled = false; $("prompt").focus();
  }
}


async function generateImage() {
  const prompt = $("prompt").value.trim();
  if (!prompt || busy) { if (!prompt) toast("Décris l'image que tu veux créer."); return; }
  if (!currentUser) { toast("Connecte-toi pour créer une image."); return; }
  $("prompt").value = ""; $("prompt").style.height = "auto";
  $("welcome").hidden = true; addMessage("user", "Crée une image : " + prompt);
  busy = true; $("sendButton").disabled = true; $("generateButton").disabled = true;
  const wait = document.createElement("div"); wait.className = "message";
  wait.innerHTML = '<div class="message-avatar">✦</div><div class="bubble typing">NOVA imagine ton image…</div>';
  $("messages").appendChild(wait); $("chatArea").scrollTop = $("chatArea").scrollHeight;
  try {
    const response = await fetch(apiUrl("/api/generate"), {
      method: "POST", headers: await authHeaders(), body: JSON.stringify({ prompt })
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "La génération a échoué.");
    }
    const blob = await response.blob();
    const imageUrl = URL.createObjectURL(blob);
    const row = document.createElement("div"); row.className = "message assistant";
    const avatar = document.createElement("div"); avatar.className = "message-avatar"; avatar.textContent = "✦";
    const bubble = document.createElement("div"); bubble.className = "bubble image-bubble";
    const caption = document.createElement("div"); caption.textContent = "Voici ton image créée par NOVA.";
    const img = document.createElement("img"); img.src = imageUrl; img.alt = prompt; img.className = "generated-image";
    bubble.append(caption, img); row.append(avatar, bubble); $("messages").appendChild(row);
    $("chatArea").scrollTop = $("chatArea").scrollHeight;
    toast("Image créée !");
  } catch (error) { addMessage("assistant", "Je n'ai pas pu créer l'image. " + error.message); }
  finally { wait.remove(); busy = false; $("sendButton").disabled = false; $("generateButton").disabled = false; $("prompt").focus(); }
}

function formatStorageSize(bytes) {
  if (bytes < 1024) return bytes + " o";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " Ko";
  return (bytes / (1024 * 1024)).toFixed(1) + " Mo";
}
async function loadPersonalStorage() {
  const status = $("storageStatus");
  const list = $("storageFileList");
  status.textContent = "Chargement de ton espace…";
  list.innerHTML = "";
  $("storageUploadButton").disabled = true;
  try {
    const response = await fetch(apiUrl("/api/storage"), { headers: await authHeaders() });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Stockage indisponible.");
    const used = data.used || 0, quota = data.quota || 524288000;
    $("storageUsage").textContent = formatStorageSize(used) + " utilisés sur 500 Mo · " + formatStorageSize(Math.max(0, quota - used)) + " disponibles";
    $("storageMeterFill").style.width = Math.min(100, used / quota * 100) + "%";
    status.textContent = (data.files || []).length ? "Tes fichiers privés" : "Ton espace est vide. Ajoute ton premier fichier !";
    $("storageUploadButton").disabled = used >= quota;
    for (const file of data.files || []) {
      const row = document.createElement("div"); row.className = "storage-file";
      const symbol = document.createElement("span"); symbol.className = "storage-file-icon"; symbol.textContent = "▤";
      const info = document.createElement("div"); info.className = "storage-file-info";
      const name = document.createElement("strong"); name.textContent = file.name;
      const size = document.createElement("small"); size.textContent = formatStorageSize(file.size);
      info.append(name, size);
      const download = document.createElement("button"); download.type = "button"; download.title = "Télécharger"; download.textContent = "↓";
      download.onclick = () => downloadPersonalFile(file);
      const remove = document.createElement("button"); remove.type = "button"; remove.title = "Supprimer"; remove.textContent = "×";
      remove.onclick = () => deletePersonalFile(file);
      row.append(symbol, info, download, remove); list.appendChild(row);
    }
  } catch (error) {
    status.textContent = error.message;
    $("storageUsage").textContent = "500 Mo par compte";
    $("storageMeterFill").style.width = "0%";
    $("storageUploadButton").disabled = true;
  }
}
async function uploadPersonalFile(file) {
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) { toast("Un fichier ne peut pas dépasser 25 Mo."); return; }
  if (file.size === 0) { toast("Ce fichier est vide."); return; }
  $("storageUploadButton").disabled = true;
  $("storageStatus").textContent = "Envoi de " + file.name + "…";
  try {
    const url = apiUrl("/api/storage/upload") + "?name=" + encodeURIComponent(file.name);
    const response = await fetch(url, { method: "POST", headers: { "Authorization": "Bearer " + await currentUser.getIdToken(), "Content-Type": "application/octet-stream" }, body: file });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Envoi impossible.");
    toast("Fichier ajouté à ton espace !");
    await loadPersonalStorage();
  } catch (error) {
    $("storageStatus").textContent = error.message;
    $("storageUploadButton").disabled = false;
  }
}
async function downloadPersonalFile(file) {
  try {
    const response = await fetch(apiUrl("/api/storage/download/" + encodeURIComponent(file.id)), { headers: await authHeaders() });
    if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || "Téléchargement impossible."); }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (error) { toast(error.message); }
}
async function deletePersonalFile(file) {
  if (!confirm("Supprimer définitivement « " + file.name + " » ?")) return;
  try {
    const response = await fetch(apiUrl("/api/storage/" + encodeURIComponent(file.id)), { method: "DELETE", headers: await authHeaders() });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Suppression impossible.");
    toast("Fichier supprimé.");
    await loadPersonalStorage();
  } catch (error) { toast(error.message); }
}
function openPersonalStorage() {
  if (!currentUser) { toast("Connecte-toi pour accéder à ton espace personnel."); return; }
  $("storageDialog").showModal();
  loadPersonalStorage();
}
function openApiPanel() {
  $("apiPanel").hidden = false;
  $("apiKeyResult").hidden = true;
  $("apiKeyValue").value = "";
  $("apiStatus").textContent = "Vérification de ta clé…";
  $("apiCreateButton").disabled = true;
  $("apiRevokeButton").hidden = true;
  $("apiDialog").showModal();
  refreshApiKeyStatus();
}
async function refreshApiKeyStatus() {
  try {
    const response = await fetch(apiUrl("/api/keys"), { headers: await authHeaders() });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Service indisponible.");
    $("apiStatus").textContent = data.active ? "Une clé API est déjà active : " + data.prefix + "…" : "Aucune clé active pour le moment.";
    $("apiCreateButton").hidden = data.active;
    $("apiRevokeButton").hidden = !data.active;
    $("apiCreateButton").disabled = false;
  } catch (error) {
    $("apiStatus").textContent = error.message;
    $("apiCreateButton").hidden = true;
  }
}
async function createApiKey() {
  $("apiCreateButton").disabled = true;
  $("apiStatus").textContent = "Création sécurisée en cours…";
  try {
    const response = await fetch(apiUrl("/api/keys"), { method: "POST", headers: await authHeaders(), body: "{}" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Création impossible.");
    $("apiKeyValue").value = data.apiKey;
    $("apiKeyResult").hidden = false;
    $("apiStatus").textContent = "Ta clé est prête. Copie-la maintenant : elle ne sera plus affichée.";
    $("apiCreateButton").hidden = true;
    $("apiRevokeButton").hidden = false;
  } catch (error) {
    $("apiStatus").textContent = error.message;
    $("apiCreateButton").disabled = false;
  }
}
async function revokeApiKey() {
  if (!confirm("Révoquer ta clé API ? Les applications qui l'utilisent ne pourront plus appeler NOVA.")) return;
  $("apiRevokeButton").disabled = true;
  try {
    const response = await fetch(apiUrl("/api/keys"), { method: "DELETE", headers: await authHeaders() });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Révocation impossible.");
    $("apiKeyResult").hidden = true;
    $("apiKeyValue").value = "";
    toast("Clé API révoquée.");
    await refreshApiKeyStatus();
  } catch (error) { $("apiStatus").textContent = error.message; }
  finally { $("apiRevokeButton").disabled = false; }
}

$("authClose").onclick = () => $("authDialog").close();
$("authGoogle").onclick = signInGoogle;
$("emailAuthForm").addEventListener("submit", submitEmailAuth);
$("authModeToggle").onclick = () => setEmailAuthMode(emailAuthMode === "login" ? "signup" : "login");
$("authForgot").onclick = resetEmailPassword;
$("personalSpaceButton").onclick = openPersonalStorage;
$("storageClose").onclick = () => $("storageDialog").close();
$("storageUploadButton").onclick = () => $("storageFileInput").click();
$("storageFileInput").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (file) await uploadPersonalFile(file);
});
$("historySearch").addEventListener("input", renderHistory);
$("sendButton").onclick = () => sendMessage();
$("generateButton").onclick = () => generateImage();
$("prompt").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } });
$("prompt").addEventListener("input", () => { $("prompt").style.height = "auto"; $("prompt").style.height = Math.min($("prompt").scrollHeight, 150) + "px"; });
document.querySelectorAll(".suggestion").forEach(b => b.onclick = () => sendMessage(b.dataset.prompt));
$("newChat").onclick = () => { activeId = null; renderMessages(); $("sidebar").classList.remove("open"); };
$("menuButton").onclick = () => $("sidebar").classList.toggle("open");
function openAuthDialog() {
  $("authError").textContent = "";
  $("authDialog").showModal();
}
async function signInGoogle() {
  try {
    $("authGoogle").disabled = true;
    $("authGoogle").textContent = "Ouverture de Google…";
    await setPersistence(auth, browserLocalPersistence);
    sessionStorage.setItem("nova_google_redirect_pending", "1");
    await signInWithRedirect(auth, provider);
  } catch (error) {
    sessionStorage.removeItem("nova_google_redirect_pending");
    $("authError").textContent = error.message || "Connexion Google impossible.";
    $("authGoogle").disabled = false;
    $("authGoogle").innerHTML = '<span class="google-g">G</span> Continuer avec Google';
  }
}
let emailAuthMode = "login";
function setEmailAuthMode(mode) {
  emailAuthMode = mode;
  const create = mode === "signup";
  $("authTitle").textContent = create ? "Créer ton compte" : "Connecte-toi à NOVA";
  $("authSubtitle").textContent = create ? "Crée ton compte pour retrouver tes discussions et tes fichiers." : "Retrouve tes discussions et ton espace personnel sur tous tes appareils.";
  $("authSubmit").textContent = create ? "Créer mon compte" : "Se connecter";
  $("authModeText").textContent = create ? "Tu as déjà un compte ?" : "Pas encore de compte ?";
  $("authModeToggle").textContent = create ? "Se connecter" : "Créer un compte";
  $("authForgot").hidden = create;
  $("authPassword").autocomplete = create ? "new-password" : "current-password";
  $("authError").textContent = "";
}
async function submitEmailAuth(event) {
  event.preventDefault();
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;
  $("authSubmit").disabled = true;
  $("authError").textContent = "";
  try {
    await setPersistence(auth, browserLocalPersistence);
    if (emailAuthMode === "signup") await createUserWithEmailAndPassword(auth, email, password);
    else await signInWithEmailAndPassword(auth, email, password);
    $("authDialog").close();
    $("authPassword").value = "";
    toast(emailAuthMode === "signup" ? "Compte NOVA créé !" : "Connexion réussie !");
  } catch (error) {
    const messages = {
      "auth/email-already-in-use":"Cette adresse e-mail possède déjà un compte.",
      "auth/invalid-email":"Cette adresse e-mail n'est pas valide.",
      "auth/weak-password":"Choisis un mot de passe plus solide (6 caractères minimum).",
      "auth/invalid-credential":"Adresse e-mail ou mot de passe incorrect.",
      "auth/user-not-found":"Aucun compte ne correspond à cette adresse.",
      "auth/too-many-requests":"Trop de tentatives. Réessaie plus tard.",
      "auth/operation-not-allowed":"La connexion par e-mail n'est pas encore activée dans Firebase."
    };
    $("authError").textContent = messages[error.code] || error.message || "Connexion impossible.";
  } finally { $("authSubmit").disabled = false; }
}
async function resetEmailPassword() {
  const email = $("authEmail").value.trim();
  if (!email) { $("authError").textContent = "Entre ton adresse e-mail avant de demander un lien de réinitialisation."; return; }
  try {
    await sendPasswordResetEmail(auth, email);
    $("authError").textContent = "Si un compte existe pour cette adresse, un e-mail de réinitialisation va être envoyé.";
  } catch (error) {
    $("authError").textContent = error.code === "auth/invalid-email" ? "Adresse e-mail invalide." : "Impossible d'envoyer le lien pour le moment.";
  }
}
$("signButton").onclick = async () => {
  if (currentUser) {
    try { await signOut(auth); }
    catch (error) { toast(error.message || "Déconnexion impossible."); }
  } else openAuthDialog();
};
$("profileButton").onclick = async () => { if (currentUser) await signOut(auth); else openAuthDialog(); };
$("apiAccessButton").onclick = () => {
  if (!currentUser) { toast("Connecte-toi pour demander une clé API."); return; }
  openApiPanel();
};
$("apiDialogClose").onclick = () => $("apiDialog").close();
$("apiCreateButton").onclick = createApiKey;
$("apiRevokeButton").onclick = revokeApiKey;
$("apiCopyButton").onclick = async () => {
  try { await navigator.clipboard.writeText($("apiKeyValue").value); toast("Clé copiée."); }
  catch { $("apiKeyValue").select(); toast("Sélectionne puis copie la clé."); }
};
getRedirectResult(auth).then(result => {
  const wasRedirecting = sessionStorage.getItem("nova_google_redirect_pending") === "1";
  if (wasRedirecting) sessionStorage.removeItem("nova_google_redirect_pending");
  if (result && result.user) {
    $("userLabel").textContent = "Connexion réussie : " + (result.user.displayName || result.user.email || "Google");
    toast("Bienvenue sur NOVA AI !");
  } else if (wasRedirecting) {
    $("userLabel").textContent = "Google n'a pas confirmé la connexion";
    toast("Google est revenu sans confirmer la connexion. Vérifie les paramètres Firebase et les cookies tiers Chrome.");
  }
}).catch(error => {
  sessionStorage.removeItem("nova_google_redirect_pending");
  console.error("Erreur de retour Google :", error);
  $("userLabel").textContent = "Erreur Google : " + (error.code || "inconnue");
  toast((error.code ? error.code + " — " : "") + (error.message || "La connexion Google a échoué."));
});
onAuthStateChanged(auth, async user => {
  currentUser = user;
  $("signButton").textContent = user ? "Déconnexion" : "Se connecter";
  $("userLabel").textContent = user ? (user.displayName || user.email || "Connecté") : "Non connecté";
  $("avatar").textContent = user ? (user.displayName || "N").slice(0,1).toUpperCase() : "N";
  if (user) { $("authDialog").close(); await loadCloudConversations(); }
  else { conversations = JSON.parse(localStorage.getItem("nova_conversations") || "[]"); activeId = null; renderMessages(); }
});
renderMessages();
fetch(apiUrl("/api/health")).then(r => r.json()).then(data => {
  $("modelState").textContent = data.modelConfigured ? "NOVA AI · prête" : "NOVA AI · à relier";
}).catch(() => $("modelState").textContent = "Serveur · indisponible");
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
