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
  const snapshot = { title: item.title, messages: item.messages.slice(-200), pinned: Boolean(item.pinned), archived: Boolean(item.archived) };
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
    conversations = [...merged.values()].sort((a,b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))).slice(0,40);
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
  conversations.filter(c => !c.archived && (!query || (c.title + " " + (c.messages || []).map(m => m.text).join(" ")).toLocaleLowerCase().includes(query)))
    .sort((a,b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
    .forEach(c => {
      const item = document.createElement("div"); item.className = "history-row";
      const b = document.createElement("button"); b.className = "history-item" + (c.id === activeId ? " active" : ""); b.textContent = (c.pinned ? "★ " : "") + c.title;
      b.onclick = () => { activeId = c.id; renderMessages(); $("sidebar").classList.remove("open"); };
      const actions = document.createElement("div"); actions.className = "history-actions";
      const pin = document.createElement("button"); pin.type = "button"; pin.title = c.pinned ? "Désépingler" : "Épingler"; pin.setAttribute("aria-label",pin.title); pin.textContent = c.pinned ? "★" : "☆";
      pin.onclick = event => { event.stopPropagation(); c.pinned = !c.pinned; save(); if (currentUser) syncConversation(c); renderHistory(); };
      const archive = document.createElement("button"); archive.type = "button"; archive.title = "Archiver"; archive.setAttribute("aria-label","Archiver"); archive.textContent = "▣";
      archive.onclick = event => { event.stopPropagation(); c.archived = true; if (activeId === c.id) activeId = conversations.find(x => x.id !== c.id && !x.archived)?.id || null; localStorage.setItem("nova_conversations",JSON.stringify(conversations)); if (currentUser) syncConversation(c); renderMessages(); };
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
      actions.append(pin,archive,rename,remove); item.append(b,actions); $("history").appendChild(item);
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
  const rawMessage = (text || $("prompt").value).trim();
  const message = rawMessage;
  let requestMessage = hubMemoryContext() + rawMessage;
  if (novaSettings.language === "en") requestMessage = "Please answer in English.\n\n" + requestMessage;
  if (novaSettings.language === "es") requestMessage = "Responde en español.\n\n" + requestMessage;
  if (novaSettings.learning) requestMessage = "Explique progressivement, avec des mots simples, des exemples et une petite vérification de compréhension.\n\n" + requestMessage;
  if (!message || busy) return null;
  if (!navigator.onLine) {
    $("prompt").value = ""; $("prompt").style.height = "auto";
    $("welcome").hidden = true; addMessage("user", message);
    const offlineAnswer = hubOfflineReply(message);
    addMessage("assistant", offlineAnswer);
    return offlineAnswer;
  }
  if (!currentUser) { toast("Connecte-toi pour discuter avec NOVA."); return null; }
  $("prompt").value = ""; $("prompt").style.height = "auto";
  $("welcome").hidden = true; addMessage("user", message);
  busy = true; $("sendButton").disabled = true;
  const wait = document.createElement("div"); wait.className = "message"; wait.innerHTML = '<div class="message-avatar">✦</div><div class="bubble typing">NOVA réfléchit…</div>';
  $("messages").appendChild(wait); $("chatArea").scrollTop = $("chatArea").scrollHeight;
  try {
    const data = window.NOVA_AGENT
      ? await window.NOVA_AGENT.run({ message: requestMessage, headers: await authHeaders(), apiUrl, onProgress: label => { const node=wait.querySelector(".typing"); if(node)node.textContent=label; } })
      : await (async()=>{const response=await fetch(apiUrl("/api/chat"),{method:"POST",headers:await authHeaders(),body:JSON.stringify({message:requestMessage})});const value=await response.json().catch(()=>({}));if(!response.ok)throw new Error(value.error||"Erreur de connexion.");return value;})();
    if (!data || !data.response) throw new Error("NOVA n'a pas renvoyé de résultat.");
    addMessage("assistant", data.response || "Je n'ai pas reçu de réponse.");
    if (novaSettings.voiceOutput && !hubLiveActive && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(data.response || "");
      utterance.lang = novaSettings.language === "en" ? "en-US" : novaSettings.language === "es" ? "es-ES" : "fr-FR";
      utterance.rate = Number(novaSettings.voiceRate || 1);
      window.speechSynthesis.speak(utterance);
    }
    $("modelState").textContent = data.model || "NOVA MODEL";
    return data.response || "Je n'ai pas reçu de réponse.";
  } catch (error) {
    addMessage("assistant", "Je n'arrive pas à répondre pour le moment. " + error.message);
    return null;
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
function openPersonalStorage() {
  if (!currentUser) { toast("Connecte-toi pour accéder à ton espace personnel."); return; }
  $("storageDialog").showModal();
  loadPersonalStorage();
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
$("prompt").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && novaSettings.enterSend) { e.preventDefault(); sendMessage(); } });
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
  if (user) {
    $("authDialog").close();
    if (hubCloudSyncEnabled()) await hubLoadCloudWorkspace();
    await loadCloudConversations();
    if (pendingApiPanel) { pendingApiPanel = false; openApiPanel(); }
    if (pendingHubPrompt) { const nextPrompt = pendingHubPrompt; pendingHubPrompt = ""; sendMessage(nextPrompt); }
  } else {
    hubWorkspaceReady = false;
    conversations = JSON.parse(localStorage.getItem("nova_conversations") || "[]");
    activeId = null; renderMessages();
  }
});

// NOVA LAB — functional workspace
function hubOfflineReply(message) {
  const text = message.trim();
  if (/^(bonjour|salut|coucou|hello)\b/i.test(text)) return "Salut ! NOVA est en mode hors ligne. Je peux encore t'aider avec les outils locaux : compter les mots, transformer du texte ou créer une checklist. Le modèle IA personnalisé n'est pas encore embarqué sur cet appareil.";
  if (/compte|nombre de mots/i.test(text)) return "Ouvre NOVA LAB → NOVA OFFLINE → « Compter les mots et caractères », puis colle ton texte.";
  if (/check.?list|liste de tâches/i.test(text)) return "Ouvre NOVA LAB → NOVA OFFLINE → « Transformer en checklist » et colle tes lignes.";
  if (/aide|que peux-tu faire/i.test(text)) return "Hors ligne, NOVA garde l'interface et les outils locaux : comptage, majuscules/minuscules, nettoyage d'espaces et checklists. Pour les réponses génératives, reconnecte-toi. Le modèle Qwen personnalisé sera disponible hors ligne après son export et son intégration.";
  return "Tu es hors ligne. Je ne peux pas appeler le modèle NOVA actuellement. Tu peux utiliser NOVA LAB → NOVA OFFLINE pour transformer du texte sans Internet, ou te reconnecter pour discuter avec le modèle IA.";
}

let pendingHubPrompt = "";
let hubFileText = "";
let hubFileName = "";
const HUB_MEMORY_KEY = "nova_memory_v1";
const HUB_PROJECTS_KEY = "nova_projects_v1";
const HUB_TASKS_KEY = "nova_tasks_v1";
const HUB_CLOUD_SYNC_KEY = "nova_cloud_workspace_sync_v1";
let hubWorkspaceReady = false;
let hubWorkspaceSyncTimer = null;
let hubWorkspaceQueue = Promise.resolve();
function hubRead(key, fallback) {
  try { const value = JSON.parse(localStorage.getItem(key) || "null"); return Array.isArray(value) ? value : fallback; }
  catch { return fallback; }
}
function hubCloudSyncEnabled() { return localStorage.getItem(HUB_CLOUD_SYNC_KEY) === "true"; }
function mergeHubItems(remote, local, limit) {
  const values = [], seen = new Set();
  for (const item of [...(Array.isArray(remote) ? remote : []), ...(Array.isArray(local) ? local : [])]) {
    const key = typeof item === "string" ? item : JSON.stringify(item);
    if (!key || seen.has(key)) continue;
    seen.add(key); values.push(item);
  }
  return values.slice(-limit);
}
async function hubLoadCloudWorkspace() {
  if (!currentUser || !hubCloudSyncEnabled()) return;
  hubWorkspaceReady = false;
  try {
    const response = await fetch(apiUrl("/api/workspace"), { headers: await authHeaders() });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Synchronisation cloud indisponible.");
    const remote = data.workspace || {};
    const merged = {
      memory: mergeHubItems(remote.hubMemory, hubRead(HUB_MEMORY_KEY, []), 50),
      projects: mergeHubItems(remote.hubProjects, hubRead(HUB_PROJECTS_KEY, []), 50),
      tasks: mergeHubItems(remote.hubTasks, hubRead(HUB_TASKS_KEY, []), 100)
    };
    localStorage.setItem(HUB_MEMORY_KEY, JSON.stringify(merged.memory));
    localStorage.setItem(HUB_PROJECTS_KEY, JSON.stringify(merged.projects));
    localStorage.setItem(HUB_TASKS_KEY, JSON.stringify(merged.tasks));
    hubWorkspaceReady = true;
    await hubSyncCloudWorkspace();
  } catch (error) {
    hubWorkspaceReady = false;
    console.warn("NOVA cloud workspace:", error.message);
    toast("Synchronisation de l'espace NOVA indisponible. Tes données locales sont conservées.");
  }
}
function hubScheduleCloudSync() {
  if (!currentUser || !hubCloudSyncEnabled() || !hubWorkspaceReady) return;
  clearTimeout(hubWorkspaceSyncTimer);
  hubWorkspaceSyncTimer = setTimeout(hubSyncCloudWorkspace, 900);
}
async function hubSyncCloudWorkspace() {
  if (!currentUser || !hubCloudSyncEnabled() || !hubWorkspaceReady) return;
  hubWorkspaceQueue = hubWorkspaceQueue.catch(() => {}).then(async () => {
    const latestResponse = await fetch(apiUrl("/api/workspace"), { headers: await authHeaders() });
    const latest = await latestResponse.json().catch(() => ({}));
    if (!latestResponse.ok) throw new Error(latest.error || "Lecture cloud impossible.");
    const workspace = {
      ...(latest.workspace || {}),
      hubMemory: hubRead(HUB_MEMORY_KEY, []).slice(-50),
      hubProjects: hubRead(HUB_PROJECTS_KEY, []).slice(-50),
      hubTasks: hubRead(HUB_TASKS_KEY, []).slice(-100)
    };
    const response = await fetch(apiUrl("/api/workspace"), {
      method: "PUT", headers: await authHeaders(), body: JSON.stringify({ workspace })
    });
    if (!response.ok) throw new Error("Écriture cloud refusée (" + response.status + ").");
  }).catch(error => {
    console.warn("NOVA cloud workspace save:", error.message);
    toast("Échec de synchronisation : les données restent sur cet appareil.");
  });
  return hubWorkspaceQueue;
}
function hubWrite(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
  hubScheduleCloudSync();
}
function hubEscape(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
}
function hubLaunch(prompt) {
  $("novaHubDialog").close();
  if (!currentUser) { pendingHubPrompt = prompt; openAuthDialog(); toast("Connecte-toi pour lancer cette action avec NOVA."); return; }
  sendMessage(prompt);
}
function hubHome() {
  const cards = [
    ["agents","✦","NOVA AGENTS","Des assistants spécialisés pour tes missions.","6 agents prêts"],
    ["search","⌕","DEEP SEARCH","Recherche guidée avec Google et analyse des sources que tu fournis.","Recherche + rapport"],
    ["studio","✧","NOVA STUDIO","Images, concepts créatifs, storyboards et briefs audio/vidéo.","Créer maintenant"],
    ["code","</>","NOVA CODE","Créer, corriger, expliquer et tester du code avec NOVA.","Atelier développeur"],
    ["python","🐍","PYTHON RUNNER","Exécuter du vrai code Python directement dans ton navigateur.","Exécution Python"],
    ["memory","◉","NOVA MEMORY","Gérer les informations que NOVA peut utiliser dans tes demandes.","Mémoire locale"],
    ["live","♫","NOVA LIVE","Dicter des messages et écouter les réponses à voix haute.","Voix de l&apos;appareil"],
    ["files","▤","NOVA FILES","Importer un document texte et demander une analyse.","Importer un fichier"],
    ["market","▦","MARKETPLACE","Des outils prêts à l'emploi : traduction, cours, rédaction, maths…","100 outils guidés"],
    ["projects","▣","NOVA PROJECTS","Créer des espaces de travail avec objectifs et notes.","Gérer les projets"],
    ["automation","◷","NOVA AUTOMATION","Organiser des tâches et des rappels visibles dans NOVA.","Liste de tâches"],
    ["model","◈","NOVA MODEL","État du modèle personnalisé Qwen + LoRA et options locales.","Modèle IA"],
    ["offline","⌁","NOVA OFFLINE","Outils locaux utilisables sans connexion Internet.","Mode hors ligne"],
    ["settings","⚙","PARAMÈTRES NOVA","Contrôler la mémoire locale, exporter ou effacer tes données.","Confidentialité"]
  ];
  $("novaHubContent").innerHTML = '<div class="hub-intro"><strong>Que veux-tu faire ?</strong><span>Choisis un espace : chaque carte ouvre un outil utilisable.</span></div><div class="hub-grid">' +
    cards.map(c => '<button class="hub-card" data-open-module="' + c[0] + '"><span class="hub-card-icon">' + c[1] + '</span><strong>' + c[2] + '</strong><span>' + c[3] + '</span><small>' + c[4] + '　↗</small></button>').join("") +
    '</div><div class="hub-extra"><strong>Plus d' + "'" + 'options</strong><span>Exporter tes données, ouvrir une recherche externe, lancer un outil rapide ou créer un projet.</span><button type="button" data-open-module="market">Explorer les outils intégrés →</button><button type="button" data-hub-export="1">Exporter mes données NOVA ↓</button></div>';
}
function hubPanel(title, subtitle, body) {
  $("novaHubContent").innerHTML = '<button class="hub-back" type="button" data-hub-home="1">← Tous les espaces</button><div class="hub-panel-head"><div class="eyebrow">NOVA LAB</div><h3>' + title + '</h3><p>' + subtitle + '</p></div>' + body;
}
function hubAgents() {
  const agents = [
    ["prof","🎓","Professeur","Explique les cours simplement, pose des questions et corrige tes réponses."],
    ["dev","💻","Développeur","Conçoit des applications, écrit du code et explique les corrections."],
    ["research","🔎","Chercheur","Structure une recherche, compare les arguments et prépare un rapport."],
    ["writer","✍️","Rédacteur","Aide à écrire, reformuler et améliorer des textes."],
    ["creative","🎨","Directeur artistique","Imagine des concepts, identités visuelles et storyboards."],
    ["planner","🧭","Chef de projet","Découpe un objectif en étapes, priorités et tâches."]
  ];
  hubPanel("NOVA AGENTS","Choisis un agent puis donne-lui une mission. Il utilise le moteur de conversation NOVA.",'<div class="hub-agent-grid">' +
    agents.map(a => '<button class="hub-agent" data-agent="' + a[0] + '"><b>' + a[1] + ' ' + a[2] + '</b><span>' + a[3] + '</span><small>Lancer cet agent →</small></button>').join("") +
    '</div>');
}
let hubPythonWorker = null;
let hubPythonReady = false;
let hubPythonPending = null;
let hubPythonTimer = null;
const HUB_PYTHON_WORKER = String.raw`
importScripts("https://cdn.jsdelivr.net/pyodide/v0.27.7/full/pyodide.js");
let pyodide;
let busy = false;
let output = "";
async function boot() {
  pyodide = await loadPyodide({
    stdout: text => { output += text + "\n"; self.postMessage({type:"stdout", text}); },
    stderr: text => { output += text + "\n"; self.postMessage({type:"stderr", text}); }
  });
  self.fetch = () => Promise.reject(new Error("Accès réseau désactivé dans l'exécuteur Python."));
  self.WebSocket = undefined;
  self.EventSource = undefined;
  self.importScripts = () => { throw new Error("Chargement de scripts externes désactivé."); };
  self.postMessage({type:"ready"});
}
self.onmessage = async event => {
  if (event.data?.type !== "run" || !pyodide || busy) return;
  busy = true; output = "";
  try {
    const result = await pyodide.runPythonAsync(String(event.data.code || ""));
    let value = "";
    if (result !== undefined && result !== null && String(result) !== "None") value = String(result);
    if (result && typeof result.destroy === "function") result.destroy();
    self.postMessage({type:"done", output, value});
  } catch (error) {
    self.postMessage({type:"error", output, error:String(error)});
  } finally { busy = false; }
};
boot().catch(error => self.postMessage({type:"boot-error", error:String(error)}));
`;
function hubPythonPanel() {
  const sample = 'print("Bonjour depuis NOVA !")\n\n# Calculer une moyenne\nnotes = [15, 18, 12, 16]\nmoyenne = sum(notes) / len(notes)\nprint("Moyenne :", moyenne)';
  return hubPanel("PYTHON RUNNER","Écris du Python et exécute-le réellement dans un moteur CPython WebAssembly, directement sur ton appareil.",'<div class="hub-python-toolbar"><span>🐍 Python 3 · Pyodide</span><span id="hubPythonState">Moteur non chargé</span></div><label class="hub-label" for="hubPythonCode">Ton code Python</label><textarea id="hubPythonCode" class="hub-python-editor" spellcheck="false" autocapitalize="off" autocomplete="off">'+hubEscape(sample)+'</textarea><div class="hub-actions"><button class="hub-primary" id="hubPythonRun">▶ Exécuter le code</button><button class="hub-secondary" id="hubPythonClear">Effacer la sortie</button><button class="hub-secondary" id="hubPythonExample">Recharger l’exemple</button></div><label class="hub-label">Résultat</label><pre class="hub-python-output" id="hubPythonOutput" aria-live="polite">Le résultat apparaîtra ici.</pre><div class="hub-note">Le code s’exécute dans un Web Worker isolé dans ton navigateur : il n’est pas envoyé au serveur NOVA. Limite de 10 secondes par exécution. La bibliothèque standard Python est disponible. Pas d’installation de paquets ni d’accès réseau dans ce mode.</div>');
}
function hubPythonState(text) { const el=$("hubPythonState"); if(el) el.textContent=text; }
function hubPythonOutput(text, append=false) {
  const el=$("hubPythonOutput"); if(!el)return;
  el.textContent=append ? (el.textContent==="Le résultat apparaîtra ici." ? "" : el.textContent)+text : text;
}
function hubPythonStop(message) {
  if(hubPythonWorker) hubPythonWorker.terminate();
  hubPythonWorker=null; hubPythonReady=false;
  clearTimeout(hubPythonTimer); hubPythonTimer=null;
  if(hubPythonPending){hubPythonPending.reject(new Error(message||"Exécution interrompue."));hubPythonPending=null;}
}
function hubPythonCreateWorker() {
  const blob=new Blob([HUB_PYTHON_WORKER],{type:"text/javascript"});
  const url=URL.createObjectURL(blob);
  const worker=new Worker(url);
  URL.revokeObjectURL(url);
  hubPythonWorker=worker;
  worker.onmessage=event=>{
    const data=event.data||{};
    if(data.type==="ready"){hubPythonReady=true;hubPythonState("Prêt · Python 3");if(hubPythonPending){clearTimeout(hubPythonTimer);hubPythonTimer=null;hubPythonPending.resolve();hubPythonPending=null;}return;}
    if(data.type==="stdout"||data.type==="stderr"){hubPythonOutput(data.text+"\n",true);return;}
    if(data.type==="done"){
      clearTimeout(hubPythonTimer);hubPythonTimer=null;
      const result=(data.output||"")+(data.value ? (data.output && !data.output.endsWith("\n") ? "\n" : "")+data.value : "");
      hubPythonOutput(result || "Exécution terminée (aucune sortie).");
      hubPythonState("Terminé");
      if(hubPythonPending){hubPythonPending.resolve();hubPythonPending=null;}
    }
    if(data.type==="error"){
      clearTimeout(hubPythonTimer);hubPythonTimer=null;
      hubPythonOutput((data.output||"")+(data.error||"Erreur Python"));
      hubPythonState("Erreur Python");
      if(hubPythonPending){hubPythonPending.reject(new Error(data.error||"Erreur Python"));hubPythonPending=null;}
    }
    if(data.type==="boot-error"){
      hubPythonState("Erreur de chargement");
      hubPythonOutput(data.error||"Impossible de charger Python.");
      if(hubPythonPending){hubPythonPending.reject(new Error(data.error||"Chargement impossible"));hubPythonPending=null;}
    }
  };
  worker.onerror=event=>{
    hubPythonState("Worker arrêté");
    hubPythonOutput(event.message||"Erreur du moteur Python.");
    if(hubPythonPending){hubPythonPending.reject(new Error(event.message||"Worker arrêté"));hubPythonPending=null;}
  };
  return worker;
}
async function hubPythonRun() {
  const code=$("hubPythonCode")?.value||"";
  if(!code.trim())return toast("Écris du code Python avant de lancer.");
  if(code.length>12000)return toast("Le code est trop long (12 000 caractères maximum).");
  const button=$("hubPythonRun");
  if(button)button.disabled=true;
  hubPythonOutput("Chargement de Python…");
  hubPythonState("Chargement du moteur…");
  try{
    if(!hubPythonWorker)hubPythonCreateWorker();
    if(!hubPythonReady){
      await new Promise((resolve,reject)=>{
        hubPythonPending={resolve,reject};
        hubPythonTimer=setTimeout(()=>{hubPythonStop("Le chargement de Python dépasse le délai autorisé.");reject(new Error("Délai de chargement dépassé."));},45000);
      });
    }
    hubPythonOutput("");
    hubPythonState("Exécution…");
    await new Promise((resolve,reject)=>{
      hubPythonPending={resolve,reject};
      hubPythonTimer=setTimeout(()=>{
        hubPythonStop("Temps maximal de 10 secondes dépassé.");
        hubPythonOutput("Temps maximal de 10 secondes dépassé. Le moteur a été arrêté.");
        hubPythonState("Arrêté · délai dépassé");
        reject(new Error("Temps maximal dépassé."));
      },10000);
      hubPythonWorker.postMessage({type:"run",code});
    });
  }catch(error){
    if(!String(error.message).includes("Temps maximal"))toast("Python : "+error.message);
  }finally{if(button)button.disabled=false;}
}
function hubOpenModule(name) {
  if (name === "agents") return hubAgents();
  if (name === "search") return hubPanel("DEEP SEARCH","Le moteur de recherche Web intégré n&apos;est pas encore connecté. Cette version ouvre une recherche Google réelle et NOVA peut ensuite analyser les liens ou extraits que tu lui donnes.",'<form id="hubSearchForm" class="hub-form"><label>Ta question de recherche</label><input id="hubSearchQuery" required maxlength="300" placeholder="Ex. Les dernières découvertes sur Mars"><button class="hub-primary">Rechercher sur Google ↗</button></form><div class="hub-note">Après la recherche, copie les liens ou les passages importants dans NOVA pour obtenir un rapport structuré avec comparaison des sources. NOVA ne prétendra pas avoir lu une page que tu ne lui as pas fournie.</div><button class="hub-secondary" data-launch-prompt="Aide-moi à préparer une recherche approfondie. Propose des mots-clés, des critères pour évaluer les sources et un plan de rapport.">Préparer ma recherche avec NOVA</button>');
  if (name === "studio") return hubPanel("NOVA STUDIO","Crée une image ou prépare les éléments d&apos;un projet vidéo, audio ou graphique.",'<div class="hub-form"><label>Décris ce que tu veux créer</label><textarea id="hubStudioPrompt" rows="3" maxlength="1800" placeholder="Ex. Un logo cosmique cyan pour NOVA AI…"></textarea><div class="hub-actions"><button class="hub-primary" data-studio-image="1">✧ Générer une image</button><button class="hub-secondary" data-studio-story="1">Créer un storyboard</button><button class="hub-secondary" data-studio-audio="1">Préparer un brief audio</button></div></div><div class="hub-note">La génération d&apos;image utilise le service déjà présent dans NOVA. La vidéo et la musique ne sont pas encore générées directement : NOVA peut préparer un storyboard ou un brief prêt à produire.</div>');
  if (name === "code") return hubPanel("NOVA CODE","Choisis une mission de programmation. NOVA ouvrira une conversation dédiée à ton besoin.",'<div class="hub-action-list"><button data-code-task="new">＋ Créer une application</button><button data-code-task="debug">⌁ Corriger un bug</button><button data-code-task="explain">▤ Expliquer du code</button><button data-code-task="test">✓ Écrire des tests</button><button data-code-task="review">⌕ Vérifier la sécurité et la qualité</button></div><label class="hub-label">Précise ton langage ou ton projet</label><input id="hubCodeContext" placeholder="Ex. JavaScript, Python, site NOVA…"><button class="hub-primary" data-code-custom="1">Lancer NOVA CODE →</button>');
  if (name === "python") return hubPythonPanel();
  if (name === "memory") {
    const memories = hubRead(HUB_MEMORY_KEY, []);
    return hubPanel("NOVA MEMORY","Mémoire locale par défaut. Tu peux autoriser sa synchronisation cloud dans NOVA LAB → Paramètres.",'<form id="hubMemoryForm" class="hub-form"><label>Information à mémoriser</label><input id="hubMemoryInput" maxlength="240" required placeholder="Ex. Je préfère les explications courtes"><button class="hub-primary">＋ Ajouter à ma mémoire</button></form><label class="hub-label">Mes éléments (' + memories.length + ')</label><div class="hub-saved-list">' + (memories.length ? memories.map((m,i) => '<div><span>' + hubEscape(m) + '</span><button data-memory-delete="' + i + '" aria-label="Supprimer">×</button></div>').join("") : '<p class="hub-note">Aucune mémoire enregistrée. Ajoute une préférence ou un objectif.</p>') + '</div><label class="hub-check"><input id="hubMemoryUse" type="checkbox"' + (localStorage.getItem("nova_memory_enabled") === "false" ? "" : " checked") + '> Utiliser ces éléments dans mes prochaines demandes à NOVA</label><div class="hub-note">Les éléments ne quittent pas cet appareil tant que tu ne les inclus pas dans un message. Cette mémoire locale est distincte d&apos;une mémoire synchronisée sur tous les appareils.</div>');
  }
  if (name === "live") return hubPanel("NOVA LIVE","Conversation vocale continue : parle, NOVA répond à voix haute, puis reprend l'écoute automatiquement.",'<div class="hub-voice-card"><div class="hub-voice-orb" id="hubVoiceOrb">♫</div><strong id="hubVoiceStatus" aria-live="polite">Prêt à discuter</strong><p id="hubVoiceTranscript">Appuie sur Démarrer, autorise le micro, puis parle naturellement. NOVA écoutera à nouveau après chaque réponse.</p><button class="hub-primary" id="hubVoiceStart">🎙 Démarrer la conversation</button><button class="hub-secondary" id="hubVoiceRead">▶ Lire la dernière réponse</button><button class="hub-secondary" id="hubVoiceStop">■ Terminer la conversation</button></div><div class="hub-note">Mode vocal gratuit du navigateur : la reconnaissance vocale est fournie par le navigateur, puis le texte est envoyé à NOVA. La réponse est lue par la voix de ton appareil. Garde cette page ouverte. Ce mode fonctionne tour par tour, pas comme un flux audio natif ultra-faible latence.</div>');
  if (name === "files") return hubPanel("NOVA FILES","Importe un fichier texte, code, CSV ou JSON. Son contenu sera envoyé à NOVA uniquement lorsque tu appuieras sur Analyser.",'<div class="hub-file-drop"><strong id="hubFileName">Aucun fichier sélectionné</strong><p>Formats pris en charge : TXT, MD, CSV, JSON, HTML, JS, CSS, PY et LOG · 200 Ko max.</p><button class="hub-secondary" id="hubChooseFile">Choisir un fichier</button><button class="hub-primary" id="hubAnalyzeFile" disabled>Analyser avec NOVA →</button></div><div class="hub-note">Les PDF et images ne sont pas encore extraits automatiquement dans cette version.</div>');
  if (name === "market") {
    const groups = {
      "Éducation": "Fiche de révision|Quiz progressif|Flashcards|Professeur de maths|Professeur de français|Professeur d'anglais|Professeur d'histoire|Professeur de sciences|Entraînement oral|Plan de révision",
      "Écriture": "Rédaction guidée|Correction orthographique|Reformulation|Résumé court|Résumé détaillé|Lettre formelle|E-mail professionnel|Histoire courte|Créateur de personnages|Dialogue",
      "Développement": "Générateur HTML|Générateur CSS|Assistant JavaScript|Assistant Python|Débogueur|Revue de code|Générateur de tests|Documentation API|Conception base de données|Architecture logicielle",
      "Création": "Idées de logo|Identité visuelle|Storyboard vidéo|Script vidéo|Miniature vidéo|Concept de jeu|Design de personnage|Niveaux de jeu|Univers fictif|Palette de couleurs",
      "Recherche": "Question de recherche|Mots-clés|Évaluer une source|Comparer des sources|Rapport structuré|Chronologie|Analyse de données|Tableau comparatif|Vérification d'affirmation|Glossaire",
      "Organisation": "Chef de projet|Liste de tâches|Planning hebdomadaire|Objectifs SMART|Compte rendu|Préparer une réunion|Prise de décision|Gestion des risques|Suivi d'avancement|Routine personnelle",
      "Vie quotidienne": "Recette avec ingrédients|Liste de courses|Organiser un voyage|Préparer une sortie|Apprendre une langue|Explication administrative|Comparateur de choix|Budget simple|Checklist événement|Idées cadeaux",
      "Jeux": "Stratégie de jeu|Équilibrage|Lore de jeu|Conception de quête|Économie virtuelle|Dialogue PNJ|Plan de test QA|Notes de mise à jour|Idées de modes|Animation communauté",
      "Productivité": "Nettoyer des notes|Extraire les actions|Préparer un entretien|Brainstorming|Parcours d'apprentissage|Créer une FAQ|Checklist qualité|Plan de lancement|Analyse de feedback|Plan d'amélioration",
      "Outils créatifs": "Prompt image|Brief musical|Présentation visuelle|Affiche|Poésie|Titres accrocheurs|Description produit|Plan d'article|Script podcast|Plan de campagne"
    };
    const catalog = Object.entries(groups).flatMap(([category, names]) => names.split("|").map(name => ({category,name})));
    hubPanel("MARKETPLACE · 100 OUTILS","100 assistants guidés : chaque outil lance une mission concrète dans NOVA.",'<div class="hub-market-tools"><input id="hubToolSearch" type="search" placeholder="Rechercher un outil…"><div class="hub-tool-count">100 outils disponibles · 10 catégories</div><div class="hub-tool-grid" id="hubToolGrid"></div></div><div class="hub-note">Ces outils utilisent réellement le chat NOVA. Le résultat dépend du modèle connecté et des informations fournies.</div>');
    const grid = $("hubToolGrid"), search = $("hubToolSearch");
    const renderTools = () => {
      const q = search.value.trim().toLocaleLowerCase();
      const matches = catalog.map((tool,index)=>({tool,index})).filter(({tool})=>(tool.category+" "+tool.name).toLocaleLowerCase().includes(q));
      grid.innerHTML = matches.map(({tool,index})=>'<button class="hub-tool" data-tool-index="'+index+'"><small>'+hubEscape(tool.category)+'</small><b>'+hubEscape(tool.name)+'</b><span>Lancer →</span></button>').join("") || '<p class="hub-note">Aucun outil trouvé.</p>';
    };
    search.addEventListener("input", renderTools);
    renderTools();
    grid.addEventListener("click", event => {
      const button = event.target.closest("[data-tool-index]"); if (!button) return;
      const tool = catalog[Number(button.dataset.toolIndex)]; if (!tool) return;
      const guide = "Tu es l'assistant NOVA spécialisé : "+tool.name+". Catégorie : "+tool.category+". Aide l'utilisateur à réaliser cette tâche concrètement. Commence par demander les informations indispensables, une question à la fois, puis produis un résultat clair, structuré et directement utilisable. Signale les limites et n'invente aucune information.";
      hubLaunch(guide);
    });
    return;
  }
  if (name === "projects") {
    const projects = hubRead(HUB_PROJECTS_KEY, []);
    return hubPanel("NOVA PROJECTS","Crée un espace par projet. Les projets sont sauvegardés dans le navigateur de cet appareil.",'<form id="hubProjectForm" class="hub-form"><label>Nom du projet</label><input id="hubProjectName" required maxlength="70" placeholder="Ex. Mon jeu vidéo"><label>Objectif ou description</label><textarea id="hubProjectDesc" rows="2" maxlength="500" placeholder="Ce que tu veux construire…"></textarea><button class="hub-primary">＋ Créer le projet</button></form><div class="hub-saved-list">' + (projects.length ? projects.map((p,i) => '<div class="hub-project-row"><span><b>' + hubEscape(p.name) + '</b><small>' + hubEscape(p.desc || "Aucune description") + '</small></span><button data-project-open="' + i + '">Ouvrir</button><button data-project-delete="' + i + '">×</button></div>').join("") : '<p class="hub-note">Aucun projet pour le moment. Crée ton premier espace ci-dessus.</p>') + '</div>');
  }
  if (name === "settings") return hubPanel("PARAMÈTRES NOVA","Choisis comment NOVA conserve et synchronise tes informations personnelles.",'<div class="hub-setting-row"><span><b>Utiliser la mémoire</b><small>Ajouter tes éléments mémorisés au contexte de tes prochaines demandes.</small></span><input id="hubMemorySetting" type="checkbox"' + (localStorage.getItem("nova_memory_enabled") === "false" ? "" : " checked") + '></div><label class="hub-check"><input id="hubCloudSync" type="checkbox"' + (hubCloudSyncEnabled() ? " checked" : "") + '> Synchroniser mes souvenirs, projets et tâches avec mon compte NOVA</label><div class="hub-note">Quand cette option est activée et que tu es connecté, ces données sont enregistrées dans ton espace Firebase pour les retrouver sur tes autres appareils. Désactiver la synchronisation arrête les prochains envois mais ne supprime pas les copies déjà enregistrées dans le cloud.</div><div class="hub-action-list"><button data-hub-export="1">↓ Exporter mes données NOVA</button><button data-clear-memory="1">Effacer la mémoire locale</button><button data-clear-projects="1">Effacer les projets locaux</button><button data-clear-tasks="1">Effacer les tâches locales</button></div><div class="hub-note">Les suppressions locales ne suppriment pas les données cloud déjà synchronisées.</div>');
  if (name === "model") return hubPanel("NOVA MODEL · PERSONNALISÉ","Ton modèle entraîné est basé sur Qwen2.5-1.5B-Instruct avec un adaptateur LoRA. Le paquet d'entraînement existe, mais il n'est pas encore déployé comme moteur de production dans cette application.",'<div class="hub-model-card"><div class="hub-model-orb">✦</div><div><b>NOVA MODEL 1.0</b><small>Qwen2.5-1.5B-Instruct · LoRA r=16 · alpha=32</small><span class="hub-model-status">Entraîné · déploiement à finaliser</span></div></div><div class="hub-note">Le serveur en production utilise actuellement un modèle de secours Cloudflare. Je ne vais pas afficher « modèle personnalisé actif » tant que le serveur ne confirme pas qu&apos;il charge réellement tes poids LoRA.</div><div class="hub-action-list"><button data-launch-prompt="Aide-moi à préparer le déploiement de mon modèle NOVA Qwen2.5-1.5B LoRA : inventorie les fichiers nécessaires, le format d&apos;export et les tests à effectuer sans remplacer le modèle de secours avant validation.">Préparer le déploiement du modèle personnalisé</button><button data-launch-prompt="Explique-moi comment convertir proprement mon adaptateur Qwen2.5-1.5B LoRA en un format utilisable pour une inférence locale hors ligne, avec les contraintes de mémoire et de compatibilité.">Préparer l&apos;export hors ligne</button></div><div class="hub-note">Pour le vrai mode IA hors ligne personnalisé, il faut exporter les poids complets dans un format compatible navigateur/appareil puis les télécharger une fois. Le fichier modèle n&apos;est pas encore inclus dans le dépôt.</div>');
  if (name === "offline") return hubPanel("NOVA OFFLINE","Le shell de l'application et ces outils locaux fonctionnent sans réseau. Le modèle neuronal personnalisé hors ligne sera activé après export et intégration de ses poids.",'<div class="hub-offline-status"><span class="hub-offline-dot"></span><b>' + (navigator.onLine ? "Connexion disponible" : "Tu es hors ligne") + '</b><small>Application et outils locaux disponibles.</small></div><div class="hub-form"><label>Outil local</label><select id="hubOfflineTool"><option value="count">Compter les mots et caractères</option><option value="upper">Mettre en majuscules</option><option value="lower">Mettre en minuscules</option><option value="checklist">Transformer en checklist</option><option value="clean">Nettoyer les espaces</option></select><textarea id="hubOfflineText" rows="4" placeholder="Écris ou colle ton texte ici…"></textarea><button class="hub-primary" id="hubOfflineRun">Exécuter sans Internet</button><pre class="hub-file-preview" id="hubOfflineResult">Le résultat apparaîtra ici.</pre></div><div class="hub-note">Limite actuelle : ces outils sont locaux et ne remplacent pas un grand modèle de langage. Le modèle Qwen personnalisé doit encore être exporté en format d&apos;inférence compatible.</div>');
  if (name === "automation") {
    const tasks = hubRead(HUB_TASKS_KEY, []);
    return hubPanel("NOVA AUTOMATION","Crée des tâches et dates de rappel. NOVA vérifie les échéances tant que l'application est ouverte. Les rappels lorsque l'application est fermée ne sont pas encore activés.",'<form id="hubTaskForm" class="hub-form"><label>Nouvelle tâche</label><input id="hubTaskName" required maxlength="140" placeholder="Ex. Vérifier la nouvelle version"><label>Date et heure (facultatif)</label><input id="hubTaskDate" type="datetime-local"><button class="hub-primary">＋ Ajouter à ma liste</button></form><div class="hub-saved-list">' + (tasks.length ? tasks.map((t,i) => '<div class="hub-task-row"><label><input type="checkbox" data-task-done="' + i + '"' + (t.done ? ' checked' : '') + '> <span class="' + (t.done ? 'is-done' : '') + '">' + hubEscape(t.name) + '<small>' + hubEscape(t.date ? new Date(t.date).toLocaleString() : "Sans échéance") + '</small></span></label><button data-task-delete="' + i + '">×</button></div>').join("") : '<p class="hub-note">Ta liste est vide. Ajoute une première tâche.</p>') + '</div><button class="hub-secondary" data-launch-prompt="Aide-moi à transformer mon objectif en plan d’action avec des étapes réalistes, des priorités et des échéances.">Faire planifier un objectif par NOVA</button>');
  }
}
function hubMemoryContext() {
  if (localStorage.getItem("nova_memory_enabled") === "false") return "";
  const memories = hubRead(HUB_MEMORY_KEY, []);
  return memories.length ? "Contexte personnel fourni par l'utilisateur (mémoire locale NOVA) : " + memories.join(" ; ") + "\n\n" : "";
}
function hubExport() {
  const data = {
    exportedAt: new Date().toISOString(),
    conversations: conversations,
    memory: hubRead(HUB_MEMORY_KEY, []),
    projects: hubRead(HUB_PROJECTS_KEY, []),
    tasks: hubRead(HUB_TASKS_KEY, [])
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = "nova-export-" + new Date().toISOString().slice(0,10) + ".json"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast("Export NOVA téléchargé.");
}
let hubLiveRecognition = null;
let hubLiveActive = false;
let hubLiveProcessing = false;
let hubLiveRestartTimer = null;
function hubLiveStatus(message) {
  const status = $("hubVoiceStatus");
  if (status) status.textContent = message;
}
function hubLiveLang() {
  return novaSettings.language === "en" ? "en-US" : novaSettings.language === "es" ? "es-ES" : "fr-FR";
}
function hubLiveSpeak(text) {
  return new Promise(resolve => {
    if (!("speechSynthesis" in window) || !text || !hubLiveActive) return resolve();
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = hubLiveLang();
    utterance.rate = Number(novaSettings.voiceRate || 1);
    utterance.onend = resolve;
    utterance.onerror = resolve;
    window.speechSynthesis.speak(utterance);
  });
}
function hubLiveRestart() {
  if (!hubLiveActive || hubLiveProcessing || !hubLiveRecognition) return;
  clearTimeout(hubLiveRestartTimer);
  hubLiveRestartTimer = setTimeout(() => {
    if (!hubLiveActive || hubLiveProcessing || !hubLiveRecognition) return;
    try {
      hubLiveRecognition.lang = hubLiveLang();
      hubLiveRecognition.start();
      hubLiveStatus("Je t'écoute…");
    } catch (error) {
      if (error.name !== "InvalidStateError") hubLiveStatus("Micro : " + (error.message || "redémarrage impossible."));
    }
  }, 450);
}
function hubStopVoice() {
  hubLiveActive = false;
  hubLiveProcessing = false;
  clearTimeout(hubLiveRestartTimer);
  if (hubLiveRecognition) {
    const old = hubLiveRecognition;
    hubLiveRecognition = null;
    try { old.stop(); } catch {}
  }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  hubLiveStatus("Conversation terminée.");
  const start = $("hubVoiceStart");
  if (start) start.disabled = false;
}
function hubStartVoice() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    hubLiveStatus("La reconnaissance vocale n'est pas prise en charge ici. Essaie Chrome sur Android ou ordinateur.");
    return;
  }
  if (!currentUser) {
    hubLiveStatus("Connecte-toi à NOVA avant de démarrer la conversation vocale.");
    return;
  }
  if (hubLiveActive) return;
  if (!("speechSynthesis" in window)) {
    hubLiveStatus("La lecture vocale n'est pas prise en charge par ce navigateur.");
    return;
  }
  hubLiveActive = true;
  hubLiveProcessing = false;
  const recognition = new Recognition();
  hubLiveRecognition = recognition;
  recognition.lang = hubLiveLang();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.onresult = async event => {
    let transcript = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      if (event.results[i].isFinal) transcript += event.results[i][0].transcript + " ";
    }
    transcript = transcript.trim();
    const preview = $("hubVoiceTranscript");
    if (preview && transcript) preview.textContent = "Tu as dit : " + transcript;
    if (!transcript || hubLiveProcessing || !hubLiveActive) return;
    hubLiveProcessing = true;
    hubLiveStatus("NOVA réfléchit…");
    try { recognition.stop(); } catch {}
    const answer = await sendMessage(transcript);
    if (answer && hubLiveActive) {
      hubLiveStatus("NOVA répond…");
      await hubLiveSpeak(answer);
    }
    if (hubLiveActive) {
      hubLiveProcessing = false;
      hubLiveRestart();
    }
  };
  recognition.onerror = event => {
    if (!hubLiveActive) return;
    if (["not-allowed", "service-not-allowed", "audio-capture"].includes(event.error)) {
      const message = event.error === "not-allowed" ? "Autorise l'accès au micro dans ton navigateur." : "Micro indisponible : " + event.error;
      hubStopVoice();
      hubLiveStatus(message);
      return;
    }
    if (event.error !== "no-speech" && event.error !== "aborted") hubLiveStatus("Micro : " + event.error);
  };
  recognition.onend = () => {
    if (hubLiveActive && !hubLiveProcessing) hubLiveRestart();
  };
  const start = $("hubVoiceStart");
  if (start) start.disabled = true;
  hubLiveStatus("Connexion au micro…");
  try { recognition.start(); }
  catch (error) {
    const message = error.message || "Impossible de démarrer le micro.";
    hubStopVoice();
    hubLiveStatus(message);
  }
}
function hubReadLastAnswer() {
  const item = activeConversation();
  const answer = item?.messages?.filter(m => m.role === "assistant").slice(-1)[0]?.text;
  if (!answer) { $("hubVoiceStatus").textContent = "Aucune réponse à lire dans cette discussion."; return; }
  if (!("speechSynthesis" in window)) { $("hubVoiceStatus").textContent = "Lecture vocale non prise en charge."; return; }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(answer); utterance.lang = "fr-FR"; utterance.rate = 1;
  window.speechSynthesis.speak(utterance); $("hubVoiceStatus").textContent = "Lecture de la réponse…";
}
function hubCheckReminders() {
  const now = Date.now(), tasks = hubRead(HUB_TASKS_KEY, []);
  const due = tasks.filter(t => !t.done && t.date && new Date(t.date).getTime() <= now && !t.notified);
  if (!due.length) return;
  due.forEach(t => t.notified = true); hubWrite(HUB_TASKS_KEY, tasks);
  const title = "Rappel NOVA : " + due[0].name + (due.length > 1 ? " (+" + (due.length - 1) + ")" : "");
  let notificationsEnabled = false;
  try {
    const preferences = JSON.parse(localStorage.getItem("nova_preferences_v1") || "{}");
    notificationsEnabled = preferences.notifications === true && "Notification" in window && Notification.permission === "granted";
  } catch {}
  if (notificationsEnabled) {
    try { new Notification("NOVA AI", { body: title, tag: "nova-reminder-" + now }); }
    catch { toast(title); }
  } else toast(title);
}
$("novaHubButton")?.addEventListener("click", () => { hubHome(); $("novaHubDialog").showModal(); hubCheckReminders(); });
$("novaHubDialog").addEventListener("close", () => { if (hubLiveActive) hubStopVoice(); if (hubPythonWorker) { hubPythonStop("Exécution arrêtée à la fermeture de NOVA LAB."); } });
document.addEventListener("visibilitychange", () => { if (document.hidden && hubLiveActive) hubStopVoice(); });
setInterval(() => { if (!document.hidden) hubCheckReminders(); }, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) hubCheckReminders(); });
$("novaHubClose").onclick = () => $("novaHubDialog").close();
$("novaHubHome").onclick = hubHome;
$("novaHubContent").addEventListener("click", event => {
  const button = event.target.closest("button"); if (!button) return;
  if (button.dataset.openModule) return hubOpenModule(button.dataset.openModule);
  if (button.id === "hubPythonRun") return hubPythonRun();
  if (button.id === "hubPythonClear") { hubPythonOutput("Sortie effacée."); return; }
  if (button.id === "hubPythonExample") { $("hubPythonCode").value='print("Bonjour depuis NOVA !")\\n\\n# Calculer une moyenne\\nnotes = [15, 18, 12, 16]\\nmoyenne = sum(notes) / len(notes)\\nprint("Moyenne :", moyenne)'; hubPythonOutput("Le résultat apparaîtra ici."); return; }
  if (button.id === "hubOfflineRun") {
    const value = $("hubOfflineText").value, mode = $("hubOfflineTool").value;
    let result = "";
    if (mode === "count") result = "Mots : " + (value.trim() ? value.trim().split(/\s+/).length : 0) + "\nCaractères : " + value.length + "\nLignes : " + (value ? value.split(/\r?\n/).length : 0);
    if (mode === "upper") result = value.toLocaleUpperCase("fr-FR");
    if (mode === "lower") result = value.toLocaleLowerCase("fr-FR");
    if (mode === "clean") result = value.split(/\s+/).filter(Boolean).join(" ");
    if (mode === "checklist") result = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => "☐ " + line).join("\n");
    $("hubOfflineResult").textContent = result || "Ajoute du texte pour obtenir un résultat.";
    return;
  }
  if (button.dataset.hubHome) return hubHome();
  if (button.dataset.hubExport) return hubExport();
  if (button.dataset.clearMemory) { if (confirm("Effacer tous les éléments de mémoire locale ?")) { hubWrite(HUB_MEMORY_KEY, []); hubOpenModule("memory"); } return; }
  if (button.dataset.clearProjects) { if (confirm("Effacer tous les projets enregistrés sur cet appareil ?")) { hubWrite(HUB_PROJECTS_KEY, []); hubOpenModule("projects"); } return; }
  if (button.dataset.clearTasks) { if (confirm("Effacer toutes les tâches enregistrées sur cet appareil ?")) { hubWrite(HUB_TASKS_KEY, []); hubOpenModule("automation"); } return; }
  if (button.dataset.agent) {
    const prompts = {
      prof:"Tu es NOVA PROF, un professeur patient. Explique simplement, vérifie ma compréhension avec une question à la fois et adapte le niveau à ma réponse.",
      dev:"Tu es NOVA DEV, un ingénieur logiciel. Propose une solution complète, explique les fichiers à modifier et vérifie les risques de régression.",
      research:"Tu es NOVA RESEARCH. Aide-moi à structurer une recherche, distinguer faits et hypothèses, comparer les sources que je fournis et rédiger un rapport.",
      writer:"Tu es NOVA WRITER. Aide-moi à écrire un texte clair adapté au public et au ton demandés.",
      creative:"Tu es NOVA CREATIVE DIRECTOR. Propose plusieurs concepts visuels, une direction artistique et des prompts de production détaillés.",
      planner:"Tu es NOVA PROJECT MANAGER. Transforme mon objectif en étapes, livrables, priorités et liste de tâches."
    };
    return hubLaunch(prompts[button.dataset.agent] + "\n\nVoici ma mission : ");
  }
  if (button.dataset.launchPrompt) return hubLaunch(button.dataset.launchPrompt);
  if (button.dataset.studioImage) {
    const value = $("hubStudioPrompt").value.trim(); if (!value) return toast("Décris ton image d'abord.");
    $("prompt").value = value; $("novaHubDialog").close(); generateImage(); return;
  }
  if (button.dataset.studioStory) {
    const value = $("hubStudioPrompt").value.trim(); if (!value) return toast("Décris ton projet d'abord.");
    return hubLaunch("Crée un storyboard détaillé en scènes, cadrages, mouvements, textes à l'écran et ambiance pour : " + value);
  }
  if (button.dataset.studioAudio) {
    const value = $("hubStudioPrompt").value.trim(); if (!value) return toast("Décris ton projet d'abord.");
    return hubLaunch("Prépare un brief musical et sonore complet (émotion, tempo indicatif, instruments, structure, transitions, ambiance) pour : " + value);
  }
  if (button.dataset.codeTask) {
    const tasks = { new:"Aide-moi à créer une application. Commence par clarifier le résultat, puis propose l'architecture et le code.", debug:"Aide-moi à corriger ce bug. Demande-moi le message d'erreur et le code concerné, puis trouve la cause.", explain:"Explique le code que je vais coller, ligne par ligne et avec des exemples.", test:"Écris des tests pertinents pour le code que je vais fournir et explique comment les lancer.", review:"Fais une revue de code : bugs, sécurité, performance, accessibilité et améliorations." };
    return hubLaunch(tasks[button.dataset.codeTask]);
  }
  if (button.dataset.codeCustom) return hubLaunch("NOVA CODE : aide-moi sur ce projet/langage : " + ($("hubCodeContext").value.trim() || "propose-moi un projet de départ") + ". Demande les détails nécessaires et accompagne-moi étape par étape.");
  if (button.dataset.memoryDelete !== undefined) {
    const values = hubRead(HUB_MEMORY_KEY, []); values.splice(Number(button.dataset.memoryDelete),1); hubWrite(HUB_MEMORY_KEY,values); return hubOpenModule("memory");
  }
  if (button.dataset.marketTool) {
    const prompts = {
      translate:"Agis comme un traducteur. Demande le texte et la langue cible, puis traduis en expliquant les expressions difficiles.",
      tutor:"Agis comme un coach scolaire. Demande la matière et le sujet, explique au niveau collège puis propose un petit exercice.",
      writer:"Agis comme un atelier d&apos;écriture. Demande le type de texte, le public et le ton, puis aide à produire une version soignée.",
      math:"Agis comme un assistant de mathématiques. Résous les problèmes étape par étape, explique chaque opération et vérifie le résultat.",
      ideas:"Aide-moi à trouver 10 idées originales pour mon sujet, puis classe-les par difficulté et coût.",
      summary:"Aide-moi à résumer un texte ou un cours que je vais coller. Fais une synthèse, les notions clés et une fiche de révision.",
      presentation:"Aide-moi à préparer un diaporama : propose le plan, le contenu de chaque diapositive et des idées visuelles.",
      plan:"Aide-moi à organiser un objectif en étapes, priorités, durée estimée et checklist."
    };
    return hubLaunch(prompts[button.dataset.marketTool]);
  }
  if (button.dataset.projectOpen !== undefined) {
    const project = hubRead(HUB_PROJECTS_KEY, [])[Number(button.dataset.projectOpen)];
    if (project) return hubLaunch("Nous travaillons sur mon projet « " + project.name + " ». Description : " + (project.desc || "non précisée") + ". Aide-moi à avancer et demande ce qu'il faut faire ensuite.");
  }
  if (button.dataset.projectDelete !== undefined) {
    const projects = hubRead(HUB_PROJECTS_KEY, []); projects.splice(Number(button.dataset.projectDelete),1); hubWrite(HUB_PROJECTS_KEY,projects); return hubOpenModule("projects");
  }
  if (button.dataset.taskDelete !== undefined) {
    const tasks = hubRead(HUB_TASKS_KEY, []); tasks.splice(Number(button.dataset.taskDelete),1); hubWrite(HUB_TASKS_KEY,tasks); return hubOpenModule("automation");
  }
  if (button.id === "hubChooseFile") return $("novaHubFileInput").click();
  if (button.id === "hubAnalyzeFile") return hubLaunch("Analyse le fichier « " + hubFileName + " ». Fais un résumé, explique les éléments importants, repère les erreurs éventuelles et réponds à mes questions.\n\nCONTENU DU FICHIER :\n" + hubFileText);
  if (button.id === "hubVoiceStart") return hubStartVoice();
  if (button.id === "hubVoiceRead") return hubReadLastAnswer();
  if (button.id === "hubVoiceStop") return hubStopVoice();
});
$("novaHubContent").addEventListener("submit", event => {
  event.preventDefault();
  if (event.target.id === "hubSearchForm") {
    const q = $("hubSearchQuery").value.trim(); if (!q) return;
    window.open("https://www.google.com/search?q=" + encodeURIComponent(q), "_blank", "noopener");
    toast("Recherche Google ouverte. Reviens avec les sources à analyser.");
  }
  if (event.target.id === "hubMemoryForm") {
    const value = $("hubMemoryInput").value.trim(); if (!value) return;
    const items = hubRead(HUB_MEMORY_KEY, []); if (!items.includes(value)) items.push(value);
    hubWrite(HUB_MEMORY_KEY, items.slice(-50)); hubOpenModule("memory");
  }
  if (event.target.id === "hubProjectForm") {
    const projects = hubRead(HUB_PROJECTS_KEY, []);
    projects.unshift({ name:$("hubProjectName").value.trim(), desc:$("hubProjectDesc").value.trim(), createdAt:new Date().toISOString() });
    hubWrite(HUB_PROJECTS_KEY,projects.slice(0,50)); hubOpenModule("projects"); toast("Projet enregistré sur cet appareil.");
  }
  if (event.target.id === "hubTaskForm") {
    const tasks = hubRead(HUB_TASKS_KEY, []);
    tasks.unshift({ name:$("hubTaskName").value.trim(), date:$("hubTaskDate").value || "", done:false, notified:false });
    hubWrite(HUB_TASKS_KEY,tasks.slice(0,100)); hubOpenModule("automation"); toast("Tâche ajoutée.");
  }
});
$("novaHubContent").addEventListener("change", event => {
  if (event.target.id === "hubTaskDate") return;
  if (event.target.id === "hubMemorySetting") { localStorage.setItem("nova_memory_enabled", event.target.checked ? "true" : "false"); toast(event.target.checked ? "Mémoire activée." : "Mémoire désactivée."); return; }
  if (event.target.id === "hubCloudSync") {
    localStorage.setItem(HUB_CLOUD_SYNC_KEY, event.target.checked ? "true" : "false");
    if (event.target.checked) {
      if (!currentUser) toast("Connecte-toi pour activer la synchronisation cloud.");
      else { hubLoadCloudWorkspace(); toast("Synchronisation cloud activée."); }
    } else {
      hubWorkspaceReady = false; clearTimeout(hubWorkspaceSyncTimer);
      toast("Synchronisation arrêtée. Les copies déjà enregistrées dans le cloud ne sont pas supprimées.");
    }
    return;
  }
  if (event.target.id === "hubMemoryUse") { localStorage.setItem("nova_memory_enabled", event.target.checked ? "true" : "false"); return; }
  if (event.target.dataset.taskDone !== undefined) {
    const tasks = hubRead(HUB_TASKS_KEY, []); const task = tasks[Number(event.target.dataset.taskDone)];
    if (task) task.done = event.target.checked; hubWrite(HUB_TASKS_KEY,tasks); hubOpenModule("automation");
  }
});
$("novaHubFileInput").addEventListener("change", async event => {
  const file = event.target.files?.[0]; event.target.value = ""; if (!file) return;
  if (file.size > 200 * 1024) { toast("Fichier trop volumineux : limite 200 Ko."); return; }
  try {
    hubFileText = await file.text(); hubFileName = file.name;
    if (!hubFileText.trim()) throw new Error("Le fichier ne contient pas de texte lisible.");
    hubPanel("NOVA FILES","Fichier prêt à analyser.",'<div class="hub-file-drop"><strong>' + hubEscape(file.name) + '</strong><p>' + file.size + ' octets · aperçu limité aux 2 000 premiers caractères</p><pre class="hub-file-preview">' + hubEscape(hubFileText.slice(0,2000)) + '</pre><button class="hub-primary" id="hubAnalyzeFile">Analyser avec NOVA →</button><button class="hub-secondary" data-hub-home="1">Retour aux outils</button></div>');
  } catch (error) { hubFileText = ""; toast(error.message || "Lecture du fichier impossible."); }
});
if ($("sendButton") && !$("sendButton").dataset.memoryHooked) {
  $("sendButton").dataset.memoryHooked = "1";
}
hubCheckReminders();


const SETTINGS_KEY = "nova_preferences_v1";
const defaultSettings = {language:"fr",enterSend:true,suggestions:true,reducedMotion:false,theme:"dark",accent:"cyan",textSize:"medium",learning:false,voiceOutput:false,voiceRate:"1",notifications:false};
function readSettings() {
  try { return {...defaultSettings,...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}")}; }
  catch { return {...defaultSettings}; }
}
let novaSettings = readSettings();
function applySettings() {
  document.documentElement.lang = novaSettings.language === "en" ? "en" : novaSettings.language === "es" ? "es" : "fr";
  document.documentElement.dataset.theme = novaSettings.theme === "system" ? (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : novaSettings.theme;
  document.documentElement.dataset.accent = novaSettings.accent;
  document.documentElement.dataset.textSize = novaSettings.textSize;
  document.documentElement.dataset.reducedMotion = String(Boolean(novaSettings.reducedMotion));
  const welcome = $("welcome");
  if (welcome) welcome.classList.toggle("settings-hide-suggestions", !novaSettings.suggestions);
}
if (window.matchMedia) window.matchMedia("(prefers-color-scheme: light)").addEventListener?.("change", () => { if (novaSettings.theme === "system") applySettings(); });
function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(novaSettings));
  applySettings();
  $("settingsSaved").textContent = "Enregistré ✓";
}
function openSettings() {
  const fields = {settingLanguage:"language",settingEnterSend:"enterSend",settingSuggestions:"suggestions",settingReducedMotion:"reducedMotion",settingTheme:"theme",settingAccent:"accent",settingTextSize:"textSize",settingLearning:"learning",settingVoiceOutput:"voiceOutput",settingVoiceRate:"voiceRate",settingNotifications:"notifications"};
  for (const [id,key] of Object.entries(fields)) {
    const el = $(id);
    if (el) { if (el.type === "checkbox") el.checked = Boolean(novaSettings[key]); else el.value = novaSettings[key]; }
  }
  $("settingsAccount").textContent = currentUser?.email || currentUser?.displayName || "Non connecté";
  fetch(apiUrl("/api/health")).then(r => r.json()).then(d => {
    $("settingsServer").textContent = d.modelConfigured ? "Connecté · " + (d.model || "NOVA AI") : "Modèle à configurer";
  }).catch(() => $("settingsServer").textContent = "Indisponible");
  $("settingsDialog").showModal();
}
$("settingsOpen")?.addEventListener("click", openSettings);
$("settingsClose")?.addEventListener("click", () => $("settingsDialog").close());
$("settingsDone")?.addEventListener("click", () => $("settingsDialog").close());
$("settingsDialog")?.addEventListener("click", e => { if (e.target === $("settingsDialog")) $("settingsDialog").close(); });
document.querySelectorAll("[data-settings-tab]").forEach(button => button.addEventListener("click", () => {
  document.querySelectorAll("[data-settings-tab]").forEach(b => b.classList.toggle("active", b === button));
  document.querySelectorAll("[data-settings-panel]").forEach(panel => panel.classList.toggle("active", panel.dataset.settingsPanel === button.dataset.settingsTab));
}));
const settingMap = {settingLanguage:"language",settingEnterSend:"enterSend",settingSuggestions:"suggestions",settingReducedMotion:"reducedMotion",settingTheme:"theme",settingAccent:"accent",settingTextSize:"textSize",settingLearning:"learning",settingVoiceOutput:"voiceOutput",settingVoiceRate:"voiceRate",settingNotifications:"notifications"};
for (const [id,key] of Object.entries(settingMap)) $(id)?.addEventListener("change", e => {
  novaSettings[key] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
  saveSettings();
});
$("settingsNotificationTest")?.addEventListener("click", async () => {
  if (!("Notification" in window)) { toast("Les notifications ne sont pas prises en charge ici."); return; }
  try {
    const permission = await Notification.requestPermission();
    novaSettings.notifications = permission === "granted";
    $("settingNotifications").checked = novaSettings.notifications;
    saveSettings();
    if (novaSettings.notifications) new Notification("NOVA AI", {body:"Les notifications sont activées."});
    else toast("Autorisation de notification refusée.");
  } catch { toast("Impossible d'activer les notifications."); }
});
$("settingsExport")?.addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({exportedAt:new Date().toISOString(),conversations}, null, 2)], {type:"application/json"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = "nova-conversations.json"; a.click();
  URL.revokeObjectURL(url);
});
$("settingsClearHistory")?.addEventListener("click", () => {
  if (!confirm("Effacer toutes les discussions enregistrées localement sur cet appareil ?")) return;
  conversations = []; activeId = null; localStorage.removeItem("nova_conversations"); renderMessages(); toast("Historique local effacé.");
});
applySettings();

renderMessages();
fetch(apiUrl("/api/health")).then(r => r.json()).then(data => {
  $("modelState").textContent = data.modelConfigured ? "NOVA AI · prête" : "NOVA AI · à relier";
}).catch(() => $("modelState").textContent = "Serveur · indisponible");
window.NOVA_sendMessage = sendMessage;
window.NOVA_generateImage = generateImage;
window.NOVA_getActiveConversation = activeConversation;
window.NOVA_refreshHistory = renderHistory;
window.NOVA_syncConversation = syncConversation;
window.NOVA_updateConversation = (id, changes) => {
  const item = conversations.find(c => c.id === id);
  if (!item) return null;
  Object.assign(item, changes || {});
  localStorage.setItem("nova_conversations", JSON.stringify(conversations));
  if (currentUser && item.messages?.length) syncConversation(item);
  renderHistory();
  return item;
};
window.NOVA_toast = toast;
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
