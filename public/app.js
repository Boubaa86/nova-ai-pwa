import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut, setPersistence, browserLocalPersistence, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, linkWithRedirect } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = id => document.getElementById(id);
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });
provider.addScope("https://www.googleapis.com/auth/drive.file");
let driveAccessToken = null;
let driveTokenExpiresAt = 0;
let driveFolderId = null;
const API_BASE = (window.NOVA_API_BASE_URL || "").replace(/\/$/, "");
const apiUrl = path => API_BASE + path;
let currentUser = null;
window.novaGetAuthToken = async () => currentUser ? currentUser.getIdToken() : null;
let pendingApiPanel = false;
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
    const labPrefs = (() => { try { return JSON.parse(localStorage.getItem("nova_labs_settings") || "{}"); } catch { return {}; } })();
    const activeAssistant = (labPrefs.assistants || []).find(item => item.id === labPrefs.activeAssistant);
    const contextParts = [];
    if (activeAssistant) contextParts.push("Consignes de l'assistant personnalisé (" + activeAssistant.name + ") : " + activeAssistant.instructions);
    if (labPrefs.learningMode) contextParts.push("MODE APPRENTISSAGE : explique progressivement, pose des questions utiles, donne des indices avant la solution complète et adapte-toi au niveau de l'utilisateur.");
    if (labPrefs.memory) contextParts.push("Mémoire locale fournie par l'utilisateur (à utiliser seulement si pertinente) : " + labPrefs.memory);
    const enrichedMessage = contextParts.length ? contextParts.join("\n\n") + "\n\nDemande : " + message : message;
    const response = await fetch(apiUrl("/api/chat"), { method: "POST", headers: await authHeaders(), body: JSON.stringify({ message: enrichedMessage }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Erreur de connexion.");
    addMessage("assistant", data.response || "Je n'ai pas reçu de réponse.");
    if ((novaSettings.voiceOutput || labPrefs.voiceOutput) && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(data.response || "");
      utterance.lang = novaSettings.language === "en" ? "en-US" : "fr-FR";
      utterance.rate = Number(novaSettings.voiceRate || 1);
      window.speechSynthesis.speak(utterance);
    }
    $("modelState").textContent = data.model || "NOVA MODEL";
  } catch (error) {
    addMessage("assistant", "Je n'arrive pas à répondre pour le moment. " + error.message);
  } finally {
    wait.remove(); busy = false; $("sendButton").disabled = false; $("prompt").focus();
  }
}

window.novaSendMessage = sendMessage;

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
    addMessage("assistant", "Image générée : " + prompt);
    const row = document.createElement("div"); row.className = "message assistant";
    const avatar = document.createElement("div"); avatar.className = "message-avatar"; avatar.textContent = "✦";
    const bubble = document.createElement("div"); bubble.className = "bubble image-bubble";
    const caption = document.createElement("div"); caption.textContent = "Voici ton image créée par NOVA.";
    const img = document.createElement("img"); img.src = imageUrl; img.alt = prompt; img.className = "generated-image";
    const actions = document.createElement("div"); actions.className = "generated-image-actions";
    const download = document.createElement("a"); download.className = "generated-image-download"; download.href = imageUrl;
    download.download = "nova-image-" + new Date().toISOString().replace(/[:.]/g, "-") + ".jpg";
    download.textContent = "↓ Télécharger l’image";
    actions.appendChild(download);
    bubble.append(caption, img, actions); row.append(avatar, bubble); $("messages").appendChild(row);
    $("chatArea").scrollTop = $("chatArea").scrollHeight;
    toast("Image créée ! Tu peux maintenant la télécharger.");
  } catch (error) { addMessage("assistant", "Je n'ai pas pu créer l'image. " + error.message); }
  finally { wait.remove(); busy = false; $("sendButton").disabled = false; $("generateButton").disabled = false; $("prompt").focus(); }
}

function formatStorageSize(bytes) {
  if (bytes < 1024) return bytes + " o";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " Ko";
  return (bytes / (1024 * 1024)).toFixed(1) + " Mo";
}
async function connectGoogleDrive() {
  if (!currentUser) { toast("Connecte-toi d'abord à NOVA."); return; }
  try {
    $("storageConnectButton").disabled = true;
    $("storageStatus").textContent = "Connexion sécurisée à Google Drive…";
    await setPersistence(auth, browserLocalPersistence);
    if (currentUser.providerData.some(p => p.providerId === "google.com")) {
      await signInWithRedirect(auth, provider);
    } else {
      await linkWithRedirect(currentUser, provider);
    }
  } catch (error) {
    $("storageStatus").textContent = error.message || "Connexion à Google Drive impossible.";
    $("storageConnectButton").disabled = false;
  }
}
async function driveRequest(path, options = {}) {
  if (!driveAccessToken || Date.now() >= driveTokenExpiresAt) throw new Error("Reconnecte Google Drive pour accéder à ton cloud.");
  const requestUrl = path.startsWith("https://") ? path : "https://www.googleapis.com/drive/v3" + path;
  const response = await fetch(requestUrl, {
    ...options,
    headers: { ...(options.headers || {}), "Authorization": "Bearer " + driveAccessToken }
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) { driveAccessToken = null; driveTokenExpiresAt = 0; }
    throw new Error(data.error?.message || (response.status === 403 ? "Autorise l'accès Google Drive et vérifie que l'API Google Drive est activée." : "Google Drive a refusé la demande (" + response.status + ")."));
  }
  return response;
}
async function getDriveFolder() {
  if (driveFolderId) return driveFolderId;
  const q = encodeURIComponent("name = 'NOVA AI' and mimeType = 'application/vnd.google-apps.folder' and trashed = false");
  const found = await driveRequest("/files?q=" + q + "&pageSize=10&fields=files(id,name)");
  const data = await found.json();
  if (data.files?.length) driveFolderId = data.files[0].id;
  else {
    const created = await driveRequest("/files?fields=id,name", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "NOVA AI", mimeType: "application/vnd.google-apps.folder" })
    });
    driveFolderId = (await created.json()).id;
  }
  return driveFolderId;
}
async function listDriveFiles() {
  const folderId = await getDriveFolder();
  const q = encodeURIComponent("'" + folderId + "' in parents and trashed = false");
  const response = await driveRequest("/files?q=" + q + "&pageSize=1000&orderBy=name&fields=files(id,name,size,mimeType,createdTime)");
  return (await response.json()).files || [];
}
async function loadPersonalStorage() {
  const status = $("storageStatus"), list = $("storageFileList");
  status.textContent = "Chargement de ton espace cloud…";
  list.innerHTML = "";
  $("storageUploadButton").disabled = true;
  $("storageConnectButton").hidden = Boolean(driveAccessToken && Date.now() < driveTokenExpiresAt);
  $("storageConnectButton").disabled = false;
  try {
    if (!driveAccessToken || Date.now() >= driveTokenExpiresAt) throw new Error("Connecte Google Drive pour activer ton espace cloud.");
    const files = await listDriveFiles();
    const used = files.reduce((total, file) => total + Number(file.size || 0), 0);
    const quota = 500 * 1024 * 1024;
    $("storageUsage").textContent = formatStorageSize(used) + " utilisés sur 500 Mo · " + formatStorageSize(Math.max(0, quota - used)) + " disponibles";
    $("storageMeterFill").style.width = Math.min(100, used / quota * 100) + "%";
    status.textContent = files.length ? "Tes fichiers privés dans Google Drive" : "Ton espace cloud est vide. Ajoute ton premier fichier !";
    $("storageUploadButton").disabled = used >= quota;
    $("storageConnectButton").hidden = true;
    for (const file of files) {
      const row = document.createElement("div"); row.className = "storage-file";
      const symbol = document.createElement("span"); symbol.className = "storage-file-icon"; symbol.textContent = "▤";
      const info = document.createElement("div"); info.className = "storage-file-info";
      const name = document.createElement("strong"); name.textContent = file.name;
      const size = document.createElement("small"); size.textContent = formatStorageSize(Number(file.size || 0));
      info.append(name, size);
      const download = document.createElement("button"); download.type = "button"; download.title = "Télécharger"; download.textContent = "↓";
      download.onclick = () => downloadPersonalFile(file);
      const remove = document.createElement("button"); remove.type = "button"; remove.title = "Supprimer"; remove.textContent = "×";
      remove.onclick = () => deletePersonalFile(file);
      row.append(symbol, info, download, remove); list.appendChild(row);
    }
  } catch (error) {
    status.textContent = error.message;
    $("storageUsage").textContent = "Limite NOVA : 500 Mo par compte Google";
    $("storageMeterFill").style.width = "0%";
    $("storageConnectButton").hidden = false;
    $("storageUploadButton").disabled = true;
  }
}
async function uploadPersonalFile(file) {
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) { toast("Un fichier ne peut pas dépasser 25 Mo."); return; }
  if (file.size === 0) { toast("Ce fichier est vide."); return; }
  $("storageUploadButton").disabled = true;
  $("storageStatus").textContent = "Envoi de " + file.name + " vers Google Drive…";
  try {
    const files = await listDriveFiles();
    const used = files.reduce((total, item) => total + Number(item.size || 0), 0);
    if (used + file.size > 500 * 1024 * 1024) throw new Error("Ton espace NOVA de 500 Mo est plein. Supprime un fichier avant d'en ajouter un autre.");
    const folderId = await getDriveFolder();
    const metadata = { name: file.name, parents: [folderId] };
    const body = new FormData();
    body.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
    body.append("file", file);
    await driveRequest("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,mimeType", { method: "POST", body });
    toast("Fichier enregistré dans ton Google Drive !");
    await loadPersonalStorage();
  } catch (error) {
    $("storageStatus").textContent = error.message;
    $("storageUploadButton").disabled = false;
  }
}
async function downloadPersonalFile(file) {
  try {
    const response = await driveRequest("/files/" + encodeURIComponent(file.id) + "?alt=media");
    const blob = await response.blob(), url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (error) { toast(error.message); }
}
async function deletePersonalFile(file) {
  if (!confirm("Supprimer définitivement « " + file.name + " » de ton espace NOVA ?")) return;
  try {
    await driveRequest("/files/" + encodeURIComponent(file.id), { method: "DELETE" });
    toast("Fichier supprimé.");
    await loadPersonalStorage();
  } catch (error) { toast(error.message); }
}
async function openPersonalStorage() {
  if (!currentUser) { toast("Connecte-toi pour accéder à ton espace personnel."); return; }
  try {
    const response = await fetch(apiUrl("/api/plugins"), { headers: await authHeaders(), cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Impossible de vérifier les plugins.");
    const plugin = (data.plugins || []).find(item => item.id === "personal_cloud");
    if (!plugin?.enabled) { toast("Active le plugin Espace personnel dans le Centre de plugins."); return; }
    $("storageDialog").showModal();
    loadPersonalStorage();
  } catch (error) { toast(error.message || "Espace personnel indisponible."); }
}
function openApiPanel() {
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
    $("apiStatus").textContent = data.active ? "Une clé API est déjà active : " + data.prefix + "… · quota : 20 appels par jour." : "Aucune clé active pour le moment. Quota : 20 appels par jour.";
    $("apiCreateButton").hidden = data.active;
    $("apiRevokeButton").hidden = !data.active;
    $("apiUsage").hidden = false;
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
    $("apiUsage").hidden = false;
    $("apiStatus").textContent = "Ta clé est prête. Copie-la maintenant : elle ne sera plus affichée. Quota : 20 appels par jour.";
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
$("storageConnectButton").onclick = connectGoogleDrive;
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
  if (!currentUser) { pendingApiPanel = true; openAuthDialog(); return; }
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
    const googleCredential = GoogleAuthProvider.credentialFromResult(result);
    if (googleCredential?.accessToken) {
      driveAccessToken = googleCredential.accessToken;
      driveTokenExpiresAt = Date.now() + 3500 * 1000;
      driveFolderId = null;
    }
    $("userLabel").textContent = "Connexion réussie : " + (result.user.displayName || result.user.email || "Google");
    toast(googleCredential?.accessToken ? "Google et Google Drive sont connectés !" : "Bienvenue sur NOVA AI !");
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
  if (user) { $("authDialog").close(); await loadCloudConversations(); if (pendingApiPanel) { pendingApiPanel = false; openApiPanel(); } }
  else { conversations = JSON.parse(localStorage.getItem("nova_conversations") || "[]"); activeId = null; renderMessages(); }
});

async function prepareAgentPlan(event) {
  event.preventDefault();
  const task = $("agentTask").value.trim();
  if (!task) return;
  if (!currentUser) { toast("Connecte-toi pour utiliser NOVA Agent."); openAuthDialog(); return; }
  const button = $("agentPlanButton");
  const resultBox = $("agentResult");
  button.disabled = true;
  button.textContent = "NOVA prépare…";
  resultBox.textContent = "Analyse de ta mission…";
  try {
    const response = await fetch(apiUrl("/api/agent/plan"), {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({ task })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Planification impossible.");
    resultBox.replaceChildren();
    const title = document.createElement("h3"); title.textContent = data.title;
    const summary = document.createElement("p"); summary.textContent = data.summary;
    const list = document.createElement("ol"); list.className = "agent-steps";
    for (const step of data.steps) {
      const item = document.createElement("li");
      const heading = document.createElement("strong"); heading.textContent = step.title;
      const detail = document.createElement("p"); detail.textContent = step.detail;
      const approval = document.createElement("small"); approval.textContent = step.needsApproval ? "Ton accord sera nécessaire" : "Étape préparatoire";
      item.append(heading, detail, approval); list.append(item);
    }
    const notice = document.createElement("p"); notice.className = "agent-notice"; notice.textContent = data.notice;
    resultBox.append(title, summary, list, notice);
  } catch (error) {
    resultBox.textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = "✦ Préparer le plan";
  }
}
$("agentOpenButton")?.addEventListener("click", () => {
  $("agentDialog").showModal();
  $("agentTask").focus();
});
$("agentClose")?.addEventListener("click", () => $("agentDialog").close());
$("agentDialog")?.addEventListener("click", event => {
  if (event.target === $("agentDialog")) $("agentDialog").close();
});
$("agentForm")?.addEventListener("submit", prepareAgentPlan);


const SETTINGS_KEY = "nova_preferences_v1";
const defaultSettings = {language:"fr",enterSend:true,suggestions:true,reducedMotion:false,theme:"dark",accent:"cyan",textSize:"medium",learning:false,voiceOutput:false,voiceRate:"1",notifications:false};
function readSettings(){try{return {...defaultSettings,...JSON.parse(localStorage.getItem(SETTINGS_KEY)||"{}")};}catch{return {...defaultSettings};}}
let novaSettings=readSettings();
function applySettings(){
 document.documentElement.dataset.theme=novaSettings.theme;
 document.documentElement.dataset.accent=novaSettings.accent;
 document.documentElement.dataset.textSize=novaSettings.textSize;
 document.documentElement.dataset.reducedMotion=String(Boolean(novaSettings.reducedMotion));
 const welcome=$("welcome"); if(welcome) welcome.classList.toggle("settings-hide-suggestions",!novaSettings.suggestions);
}
function saveSettings(){
 localStorage.setItem(SETTINGS_KEY,JSON.stringify(novaSettings));
 applySettings();
 $("settingsSaved").textContent="Enregistré ✓";
}
function openSettings(){
 const fields={settingLanguage:"language",settingEnterSend:"enterSend",settingSuggestions:"suggestions",settingReducedMotion:"reducedMotion",settingTheme:"theme",settingAccent:"accent",settingTextSize:"textSize",settingLearning:"learning",settingVoiceOutput:"voiceOutput",settingVoiceRate:"voiceRate",settingNotifications:"notifications"};
 for(const [id,key] of Object.entries(fields)){const el=$(id);if(el){if(el.type==="checkbox")el.checked=Boolean(novaSettings[key]);else el.value=novaSettings[key];}}
 $("settingsAccount").textContent=currentUser?.email||currentUser?.displayName||"Non connecté";
 fetch(apiUrl("/api/health")).then(r=>r.json()).then(d=>$("settingsServer").textContent=d.modelConfigured?"Connecté · "+(d.model||"NOVA AI"):"Modèle à configurer").catch(()=>$("settingsServer").textContent="Indisponible");
 $("settingsDialog").showModal();
}
$("settingsOpen")?.addEventListener("click",openSettings);
$("settingsClose")?.addEventListener("click",()=>$("settingsDialog").close());
$("settingsDone")?.addEventListener("click",()=>$("settingsDialog").close());
$("settingsDialog")?.addEventListener("click",e=>{if(e.target===$("settingsDialog"))$("settingsDialog").close();});
document.querySelectorAll("[data-settings-tab]").forEach(button=>button.addEventListener("click",()=>{
 document.querySelectorAll("[data-settings-tab]").forEach(b=>b.classList.toggle("active",b===button));
 document.querySelectorAll("[data-settings-panel]").forEach(panel=>panel.classList.toggle("active",panel.dataset.settingsPanel===button.dataset.settingsTab));
}));
const settingMap={settingLanguage:"language",settingEnterSend:"enterSend",settingSuggestions:"suggestions",settingReducedMotion:"reducedMotion",settingTheme:"theme",settingAccent:"accent",settingTextSize:"textSize",settingLearning:"learning",settingVoiceOutput:"voiceOutput",settingVoiceRate:"voiceRate",settingNotifications:"notifications"};
for(const [id,key] of Object.entries(settingMap))$(id)?.addEventListener("change",e=>{novaSettings[key]=e.target.type==="checkbox"?e.target.checked:e.target.value;saveSettings();});
$("settingsNotificationTest")?.addEventListener("click",async()=>{
 if(!("Notification" in window)){toast("Les notifications ne sont pas prises en charge ici.");return;}
 try{const permission=await Notification.requestPermission();novaSettings.notifications=permission==="granted";$("settingNotifications").checked=novaSettings.notifications;saveSettings();if(novaSettings.notifications)new Notification("NOVA AI",{body:"Les notifications sont activées."});else toast("Autorisation de notification refusée.");}catch{toast("Impossible d'activer les notifications.");}
});
$("settingsExport")?.addEventListener("click",()=>{
 const blob=new Blob([JSON.stringify({exportedAt:new Date().toISOString(),conversations},null,2)],{type:"application/json"});
 const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="nova-conversations.json";a.click();URL.revokeObjectURL(url);
});
$("settingsClearHistory")?.addEventListener("click",()=>{
 if(!confirm("Effacer toutes les discussions enregistrées localement sur cet appareil ?"))return;
 conversations=[];activeId=null;localStorage.removeItem("nova_conversations");renderMessages();toast("Historique local effacé.");
});
$("prompt")?.addEventListener("keydown",event=>{
 if(event.key==="Enter"&&!event.shiftKey&&novaSettings.enterSend){event.preventDefault();sendMessage();}
});
applySettings();

renderMessages();
fetch(apiUrl("/api/health")).then(r => r.json()).then(data => {
  $("modelState").textContent = data.modelConfigured ? "NOVA AI · prête" : "NOVA AI · à relier";
}).catch(() => $("modelState").textContent = "Serveur · indisponible");
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
