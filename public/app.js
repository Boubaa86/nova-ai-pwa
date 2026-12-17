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
let showArchived = false;
let webSearchEnabled = false;
let pendingAttachmentText = "";
let pendingAttachmentName = "";
let hubDataContext = "";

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
  const visible = conversations.filter(c => showArchived ? Boolean(c.archived) : !c.archived).sort((a,b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  visible.filter(c => !query || (c.title + " " + (c.messages || []).map(m => m.text).join(" ")).toLocaleLowerCase().includes(query)).forEach(c => {
    const item = document.createElement("div"); item.className = "history-row";
    const b = document.createElement("button"); b.className = "history-item" + (c.id === activeId ? " active" : ""); b.textContent = c.title;
    b.onclick = () => { activeId = c.id; renderMessages(); $("sidebar").classList.remove("open"); };
    const actions = document.createElement("div"); actions.className = "history-actions";
    const pin = document.createElement("button"); pin.type="button"; pin.title=c.pinned?"Désépingler":"Épingler"; pin.textContent=c.pinned?"★":"☆";
    pin.onclick = event => { event.stopPropagation(); c.pinned=!c.pinned; syncConversation(c); renderHistory(); };
    const archive = document.createElement("button"); archive.type="button"; archive.title=c.archived?"Désarchiver":"Archiver"; archive.textContent=c.archived?"↶":"▣";
    archive.onclick = event => { event.stopPropagation(); c.archived=!c.archived; if(c.archived && activeId===c.id) activeId=conversations.find(x=>!x.archived&&x.id!==c.id)?.id||null; syncConversation(c); renderMessages(); };
    const share = document.createElement("button"); share.type="button"; share.title="Partager"; share.textContent="↗";
    share.onclick = async event => { event.stopPropagation(); try { const r=await fetch(apiUrl("/api/share"),{method:"POST",headers:await authHeaders(),body:JSON.stringify({id:c.id})}); const d=await r.json().catch(()=>({})); if(!r.ok)throw new Error(d.error||"Partage impossible."); const link=new URL(d.url,location.origin).href; try{await navigator.clipboard.writeText(link);toast("Lien de partage copié. Expiration dans 90 jours.");}catch{window.prompt("Copie ce lien :",link);} }catch(error){toast(error.message);} };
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
    actions.append(pin,archive,share,rename,remove); item.append(b,actions); $("history").appendChild(item);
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
  const message = rawMessage || (pendingAttachmentText ? "Analyse le fichier joint." : "");
  let requestMessage = hubMemoryContext() + message;
  const activeAssistantId = localStorage.getItem("nova_active_assistant_v1");
  const activeAssistant = hubRead("nova_custom_assistants_v1", []).find(item => item.id === activeAssistantId);
  if (activeAssistant?.instructions) requestMessage = "ASSISTANT PERSONNALISÉ : " + activeAssistant.name + "\nInstructions : " + activeAssistant.instructions + "\n\nMission de l'utilisateur :\n" + requestMessage;
  if (pendingAttachmentText) requestMessage += "\n\n[FICHIER JOINT : " + pendingAttachmentName + "]\n" + pendingAttachmentText.slice(0, 6200);
  if (novaSettings.language === "en") requestMessage = "Please answer in English.\n\n" + requestMessage;
  if (novaSettings.language === "es") requestMessage = "Responde en español.\n\n" + requestMessage;
  if (novaSettings.learning) requestMessage = "Explique progressivement, avec des mots simples, des exemples et une petite vérification de compréhension.\n\n" + requestMessage;
  if (!message || busy) return;
  if (!navigator.onLine) {
    $("prompt").value = ""; $("prompt").style.height = "auto";
    $("welcome").hidden = true; addMessage("user", message);
    addMessage("assistant", hubOfflineReply(message));
    return;
  }
  if (!currentUser) { toast("Connecte-toi pour discuter avec NOVA."); return; }
  $("prompt").value = ""; $("prompt").style.height = "auto";
  const displayMessage = message + (pendingAttachmentText ? "\n📎 " + pendingAttachmentName : "");
  $("welcome").hidden = true; addMessage("user", displayMessage);
  pendingAttachmentText = ""; pendingAttachmentName = ""; $("attachButton").classList.remove("active");
  busy = true; $("sendButton").disabled = true;
  const wait = document.createElement("div"); wait.className = "message"; wait.innerHTML = '<div class="message-avatar">✦</div><div class="bubble typing">NOVA réfléchit…</div>';
  $("messages").appendChild(wait); $("chatArea").scrollTop = $("chatArea").scrollHeight;
  let searchSourceResults = [];
  try {
    if (webSearchEnabled) {
      const searchResponse = await fetch(apiUrl("/api/search"), { method:"POST", headers:await authHeaders(), body:JSON.stringify({query:message,deep:false}) });
      const searchData = await searchResponse.json().catch(()=>({}));
      if (!searchResponse.ok) throw new Error(searchData.error || "Recherche Web indisponible.");
      searchSourceResults = searchData.results || [];
      requestMessage += "\n\nRÉSULTATS WEB (aperçus, pas lecture intégrale) :\n" + searchSourceResults.map((item,i)=>(i+1)+". "+item.title+"\n"+item.snippet+"\nSource : "+item.url).join("\n\n");
      webSearchEnabled=false; $("webSearchButton").classList.remove("active"); $("webSearchButton").setAttribute("aria-pressed","false");
    }
    const response = await fetch(apiUrl("/api/chat"), { method: "POST", headers: await authHeaders(), body: JSON.stringify({ message: requestMessage }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Erreur de connexion.");
    addMessage("assistant", data.response || "Je n'ai pas reçu de réponse.");
    if (searchSourceResults.length) addMessage("assistant", "Sources à vérifier :\n" + searchSourceResults.map((item,i)=>(i+1)+". "+item.title+" — "+item.url).join("\n"));
    if (novaSettings.voiceOutput && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(data.response || "");
      utterance.lang = novaSettings.language === "en" ? "en-US" : novaSettings.language === "es" ? "es-ES" : "fr-FR";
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
$("archivedToggle").onclick=()=>{showArchived=!showArchived;$("archivedToggle").textContent=showArchived?"Voir les discussions actives":"Voir les archives";renderHistory();};
$("sendButton").onclick = () => sendMessage();
$("webSearchButton").onclick=()=>{webSearchEnabled=!webSearchEnabled;$("webSearchButton").classList.toggle("active",webSearchEnabled);$("webSearchButton").setAttribute("aria-pressed",String(webSearchEnabled));toast(webSearchEnabled?"Recherche Web activée pour le prochain message.":"Recherche Web désactivée.");};
$("attachButton").onclick=()=>$("novaAttachInput").click();
$("novaAttachInput").addEventListener("change",async event=>{
  const file=event.target.files?.[0];event.target.value="";if(!file)return;
  if(file.size>2*1024*1024){toast("Fichier limité à 2 Mo.");return;}
  try{let text="";
    if(file.type==="application/pdf"||file.name.toLowerCase().endsWith(".pdf")){
      const pdfjs=await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs");pdfjs.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
      const pdf=await pdfjs.getDocument({data:await file.arrayBuffer()}).promise,pages=[];for(let i=1;i<=Math.min(pdf.numPages,12);i++){const page=await pdf.getPage(i),content=await page.getTextContent();pages.push(content.items.map(item=>item.str).join(" "));}text=pages.join("\n\n");
    }else text=await file.text();
    if(!text.trim())throw new Error("Aucun texte lisible dans ce fichier.");
    pendingAttachmentText=text.slice(0,6200);pendingAttachmentName=file.name;$("attachButton").classList.add("active");if(!$("prompt").value.trim())$("prompt").value="Résume ce fichier et explique ses points importants.";toast("Fichier prêt : "+file.name+". Envoie ta question.");
  }catch(error){toast(error.message||"Lecture du fichier impossible.");}
});
$("micButton").onclick=()=>{
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;if(!Recognition){toast("Dictée non prise en charge ici. Essaie le micro du clavier.");return;}
  const rec=new Recognition();rec.lang=novaSettings.language==="en"?"en-US":novaSettings.language==="es"?"es-ES":"fr-FR";rec.interimResults=false;rec.maxAlternatives=1;$("micButton").classList.add("active");
  rec.onresult=e=>{$("prompt").value=e.results[0][0].transcript;$("prompt").dispatchEvent(new Event("input"));$("micButton").classList.remove("active");sendMessage();};
  rec.onerror=()=>{$("micButton").classList.remove("active");toast("Le micro n'a pas pu démarrer.");};rec.onend=()=> $("micButton").classList.remove("active");try{rec.start();}catch{$("micButton").classList.remove("active");toast("Impossible de démarrer le micro.");}
};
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
  if (user) { $("authDialog").close(); await loadCloudWorkspace(); await loadCloudConversations(); if (pendingApiPanel) { pendingApiPanel = false; openApiPanel(); } if (pendingHubPrompt) { const nextPrompt = pendingHubPrompt; pendingHubPrompt = ""; sendMessage(nextPrompt); } }
  else { conversations = JSON.parse(localStorage.getItem("nova_conversations") || "[]"); activeId = null; renderMessages(); }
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
function hubRead(key, fallback) {
  try { const value = JSON.parse(localStorage.getItem(key) || "null"); return Array.isArray(value) ? value : fallback; }
  catch { return fallback; }
}
const HUB_ASSISTANTS_KEY = "nova_custom_assistants_v1";
let workspaceSyncTimer = null;
function workspaceSnapshot() {
  return { memory:hubRead(HUB_MEMORY_KEY,[]), projects:hubRead(HUB_PROJECTS_KEY,[]), tasks:hubRead(HUB_TASKS_KEY,[]), assistants:hubRead(HUB_ASSISTANTS_KEY,[]) };
}
async function syncWorkspaceNow() {
  if (!currentUser) return;
  try { const r=await fetch(apiUrl("/api/workspace"),{method:"PUT",headers:await authHeaders(),body:JSON.stringify(workspaceSnapshot())}); if(!r.ok)throw new Error("Synchronisation refusée ("+r.status+")."); }
  catch(error) { console.warn("NOVA workspace sync:",error.message); }
}
function scheduleWorkspaceSync() { if(!currentUser)return; clearTimeout(workspaceSyncTimer); workspaceSyncTimer=setTimeout(syncWorkspaceNow,800); }
async function loadCloudWorkspace() {
  if(!currentUser)return;
  try {
    const r=await fetch(apiUrl("/api/workspace"),{headers:await authHeaders()}),d=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(d.error||"Espace cloud indisponible.");
    const keys={memory:HUB_MEMORY_KEY,projects:HUB_PROJECTS_KEY,tasks:HUB_TASKS_KEY,assistants:HUB_ASSISTANTS_KEY};
    for(const [field,key] of Object.entries(keys)){
      const local=hubRead(key,[]),remote=Array.isArray(d[field])?d[field]:[];
      const merged=field==="memory"?[...new Set([...remote,...local])]:[...remote,...local.filter(item=>!remote.some(x=>x.id?x.id===item.id:JSON.stringify(x)===JSON.stringify(item)))];
      if(merged.length)localStorage.setItem(key,JSON.stringify(merged.slice(0,field==="tasks"?100:50)));
    }
    scheduleWorkspaceSync();
  } catch(error) { console.warn("NOVA workspace load:",error.message); }
}
function hubWrite(key, value) { localStorage.setItem(key, JSON.stringify(value)); scheduleWorkspaceSync(); }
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
    ["memory","◉","NOVA MEMORY","Gérer les informations que NOVA peut utiliser dans tes demandes.","Mémoire locale"],
    ["live","♫","NOVA LIVE","Dicter des messages et écouter les réponses à voix haute.","Voix de l&apos;appareil"],
    ["files","▤","NOVA FILES","Importer un document texte et demander une analyse.","Importer un fichier"],
    ["market","▦","MARKETPLACE","Des outils prêts à l'emploi : traduction, cours, rédaction, maths…","100 outils guidés"],
    ["projects","▣","NOVA PROJECTS","Créer des espaces de travail avec objectifs et notes synchronisés.","Gérer les projets"],
    ["assistants","✦","MES ASSISTANTS","Créer tes propres assistants spécialisés.","Créer un assistant"],
    ["data","▤","NOVA DATA","Analyser localement un tableau CSV et ses statistiques.","Analyse de données"],
    ["whiteboard","▧","TABLEAU BLANC","Dessiner et exporter tes idées en PNG.","Ouvrir le tableau"],
    ["code-runner","</>","JAVASCRIPT LAB","Tester JavaScript dans une fenêtre isolée.","Exécuter du code"],
    ["connectors","⇄","CONNECTEURS","Gérer les connexions disponibles.","Voir les connexions"],
    ["automation","◷","NOVA AUTOMATION","Organiser des tâches et rappels lorsque NOVA reste ouvert.","Liste de tâches"],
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
function parseCsvRows(text) {
  const first=(text.split(/\r?\n/,1)[0]||""),delimiter=[",",";","\t"].sort((a,b)=>first.split(b).length-first.split(a).length)[0];
  const rows=[];let row=[],cell="",quoted=false;
  for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='"'&&quoted&&text[i+1]==='"'){cell+='"';i++;}else if(ch==='"')quoted=!quoted;else if(ch===delimiter&&!quoted){row.push(cell);cell="";}else if((ch==="\n"||ch==="\r")&&!quoted){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(cell);rows.push(row);row=[];cell="";}else cell+=ch;}
  row.push(cell);if(row.some(v=>v.trim()))rows.push(row);return rows;
}
async function hubRunWebSearch(query,deep){
  const box=$("hubSearchResults");box.textContent="Recherche sur le Web…";
  try{
    const r=await fetch(apiUrl("/api/search"),{method:"POST",headers:await authHeaders(),body:JSON.stringify({query,deep})}),d=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(d.error||"Recherche indisponible.");
    const results=d.results||[];
    box.innerHTML=results.map((item,i)=>'<article class="hub-search-result"><small>'+hubEscape(item.domain)+'</small><a href="'+hubEscape(item.url)+'" target="_blank" rel="noopener noreferrer"><b>'+(i+1)+'. '+hubEscape(item.title)+'</b></a><p>'+hubEscape(item.snippet||"Aucun extrait disponible.")+'</p></article>').join("");
    const ask=document.createElement("button");ask.className="hub-primary";ask.textContent="Synthétiser avec NOVA";
    ask.onclick=()=>hubLaunch("Compare ces résultats Web, précise les dates, distingue les faits des extraits et indique les limites.\n\n"+results.map((item,i)=>(i+1)+". "+item.title+"\n"+item.snippet+"\n"+item.url).join("\n\n"));box.appendChild(ask);
  }catch(error){box.textContent=error.message||"Recherche impossible.";}
}
function hubOpenModule(name) {
  if (name === "agents") return hubAgents();
  if (name === "search") return hubPanel("DEEP SEARCH","Recherche des pages publiques et compare les extraits trouvés. Ouvre les sources originales pour vérifier.",'<form id="hubSearchForm" class="hub-form"><label>Question ou sujet</label><input id="hubSearchQuery" required maxlength="300" placeholder="Ex. Découvertes récentes sur Mars"><label class="hub-check"><input id="hubSearchDeep" type="checkbox" checked> Recherche approfondie (plusieurs requêtes)</label><button class="hub-primary">⌕ Rechercher sur le Web</button></form><div id="hubSearchResults" class="hub-search-results"></div><div class="hub-note">Les résultats sont des aperçus DuckDuckGo, pas la lecture intégrale des pages.</div>');
  if (name === "studio") return hubPanel("NOVA STUDIO","Crée une image ou prépare les éléments d&apos;un projet vidéo, audio ou graphique.",'<div class="hub-form"><label>Décris ce que tu veux créer</label><textarea id="hubStudioPrompt" rows="3" maxlength="1800" placeholder="Ex. Un logo cosmique cyan pour NOVA AI…"></textarea><div class="hub-actions"><button class="hub-primary" data-studio-image="1">✧ Générer une image</button><button class="hub-secondary" data-studio-story="1">Créer un storyboard</button><button class="hub-secondary" data-studio-audio="1">Préparer un brief audio</button></div></div><div class="hub-note">La génération d&apos;image utilise le service déjà présent dans NOVA. La vidéo et la musique ne sont pas encore générées directement : NOVA peut préparer un storyboard ou un brief prêt à produire.</div>');
  if (name === "code") return hubPanel("NOVA CODE","Choisis une mission de programmation. NOVA ouvrira une conversation dédiée à ton besoin.",'<div class="hub-action-list"><button data-code-task="new">＋ Créer une application</button><button data-code-task="debug">⌁ Corriger un bug</button><button data-code-task="explain">▤ Expliquer du code</button><button data-code-task="test">✓ Écrire des tests</button><button data-code-task="review">⌕ Vérifier la sécurité et la qualité</button></div><label class="hub-label">Précise ton langage ou ton projet</label><input id="hubCodeContext" placeholder="Ex. JavaScript, Python, site NOVA…"><button class="hub-primary" data-code-custom="1">Lancer NOVA CODE →</button>');
  if (name === "memory") {
    const memories = hubRead(HUB_MEMORY_KEY, []);
    return hubPanel("NOVA MEMORY","Cette mémoire est enregistrée localement dans ce navigateur. Tu peux modifier ou supprimer chaque élément.",'<form id="hubMemoryForm" class="hub-form"><label>Information à mémoriser</label><input id="hubMemoryInput" maxlength="240" required placeholder="Ex. Je préfère les explications courtes"><button class="hub-primary">＋ Ajouter à ma mémoire</button></form><label class="hub-label">Mes éléments (' + memories.length + ')</label><div class="hub-saved-list">' + (memories.length ? memories.map((m,i) => '<div><span>' + hubEscape(m) + '</span><button data-memory-delete="' + i + '" aria-label="Supprimer">×</button></div>').join("") : '<p class="hub-note">Aucune mémoire enregistrée. Ajoute une préférence ou un objectif.</p>') + '</div><label class="hub-check"><input id="hubMemoryUse" type="checkbox"' + (localStorage.getItem("nova_memory_enabled") === "false" ? "" : " checked") + '> Utiliser ces éléments dans mes prochaines demandes à NOVA</label><div class="hub-note">Les éléments ne quittent pas cet appareil tant que tu ne les inclus pas dans un message. Cette mémoire locale est distincte d&apos;une mémoire synchronisée sur tous les appareils.</div>');
  }
  if (name === "live") return hubPanel("NOVA LIVE","Utilise la reconnaissance vocale et la lecture vocale de ton navigateur. La disponibilité dépend de ton appareil et de ton navigateur.",'<div class="hub-voice-card"><div class="hub-voice-orb">♫</div><strong id="hubVoiceStatus">Prêt à écouter</strong><p>Appuie sur le micro, parle, puis relis et envoie ton message à NOVA.</p><button class="hub-primary" id="hubVoiceStart">🎙 Démarrer la dictée</button><button class="hub-secondary" id="hubVoiceRead">▶ Lire la dernière réponse de NOVA</button><button class="hub-secondary" id="hubVoiceStop">■ Arrêter la lecture</button></div><div class="hub-note">La voix utilise les fonctions intégrées du navigateur. Aucun appel vocal en direct bidirectionnel n&apos;est encore connecté au serveur.</div>');
  if (name === "files") return hubPanel("NOVA FILES","Importe un document texte ou un PDF contenant du texte. Le contenu n'est envoyé à NOVA qu'après ta demande.",'<div class="hub-file-drop"><strong id="hubFileName">Aucun fichier sélectionné</strong><p>TXT, MD, CSV, JSON, HTML, JS, CSS, PY, LOG et PDF texte · 2 Mo max.</p><button class="hub-secondary" id="hubChooseFile">Choisir un fichier</button><button class="hub-primary" id="hubAnalyzeFile" disabled>Analyser avec NOVA →</button></div><div class="hub-note">Les images, fichiers Word, classeurs Excel et PDF scannés sans texte ne sont pas interprétés ici.</div>');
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
  if (name === "assistants") {
    const list=hubRead(HUB_ASSISTANTS_KEY,[]);
    return hubPanel("MES ASSISTANTS","Crée un assistant spécialisé avec ses propres consignes. Synchronisation sur ton compte lorsque tu es connecté.",'<form id="hubAssistantForm" class="hub-form"><label>Nom</label><input id="hubAssistantName" maxlength="60" required placeholder="Ex. Coach de maths"><label>Description (facultatif)</label><input id="hubAssistantDescription" maxlength="180" placeholder="À quoi sert-il ?"><label>Consignes</label><textarea id="hubAssistantInstructions" rows="4" maxlength="3000" required placeholder="Explique les exercices pas à pas avec des exemples…"></textarea><button class="hub-primary">＋ Créer mon assistant</button></form><div class="hub-saved-list">'+(list.length?list.map((a,i)=>'<div class="hub-project-row"><span><b>'+hubEscape(a.name)+'</b><small>'+hubEscape(a.description||a.instructions.slice(0,90))+'</small></span><button data-assistant-run="'+i+'">Utiliser</button><button data-assistant-delete="'+i+'">×</button></div>').join(""):'<p class="hub-note">Aucun assistant personnalisé pour le moment.</p>')+'</div>');
  }
  if (name === "connectors") return hubPanel("CONNECTEURS","Services réellement disponibles.",'<div class="hub-action-list"><button id="hubConnectDrive">Connecter Google Drive</button></div><div class="hub-note">Google Drive est disponible après autorisation. Gmail, calendrier, Slack et autres applications ne sont pas encore reliés à NOVA.</div>');
  if (name === "whiteboard") {
    hubPanel("TABLEAU BLANC","Dessine avec ton doigt ou ta souris, puis télécharge ton tableau en PNG.",'<div class="hub-whiteboard-tools"><button class="hub-secondary" id="hubBoardClear">Effacer</button><button class="hub-primary" id="hubBoardDownload">Télécharger PNG</button></div><canvas id="hubWhiteboard" width="1000" height="560" class="hub-whiteboard" aria-label="Tableau blanc interactif"></canvas>');
    const canvas=$("hubWhiteboard"),ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.strokeStyle="#15283a";ctx.lineWidth=4;ctx.lineCap="round";let drawing=false;
    const pos=e=>{const r=canvas.getBoundingClientRect();return{x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height};};
    canvas.addEventListener("pointerdown",e=>{drawing=true;canvas.setPointerCapture(e.pointerId);const p=pos(e);ctx.beginPath();ctx.moveTo(p.x,p.y);});
    canvas.addEventListener("pointermove",e=>{if(!drawing)return;const p=pos(e);ctx.lineTo(p.x,p.y);ctx.stroke();});
    canvas.addEventListener("pointerup",()=>drawing=false);canvas.addEventListener("pointercancel",()=>drawing=false);
    $("hubBoardClear").onclick=()=>{ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);};
    $("hubBoardDownload").onclick=()=>{const a=document.createElement("a");a.href=canvas.toDataURL("image/png");a.download="nova-tableau.png";a.click();};return;
  }
  if (name === "code-runner") return hubPanel("JAVASCRIPT LAB","Exécute du JavaScript dans une iframe isolée du reste de NOVA. N'y colle que du code que tu comprends.",'<label class="hub-label" for="hubCodeEditor">Code JavaScript</label><textarea id="hubCodeEditor" rows="9" class="hub-code-editor" spellcheck="false">console.log("Bonjour depuis NOVA !");\nconst total = [2,4,6].reduce((a,b)=>a+b,0);\nconsole.log("Total :", total);</textarea><button class="hub-primary" id="hubCodeRun">▶ Exécuter</button><iframe id="hubCodeOutput" class="hub-code-output" sandbox="allow-scripts" title="Résultat JavaScript"></iframe><div class="hub-note">JavaScript uniquement : pas de Python ni de commandes système.</div>');
  if (name === "data") return hubPanel("NOVA DATA","Analyse localement un fichier CSV : dimensions, valeurs manquantes et statistiques des colonnes numériques.",'<input id="hubDataFileInput" type="file" accept=".csv,text/csv"><p id="hubDataStatus" class="hub-note">Choisis un CSV (2 Mo maximum).</p><pre id="hubDataReport" class="hub-file-preview"></pre><button class="hub-primary" id="hubDataAsk" disabled>Analyser avec NOVA</button>');
  if (name === "projects") {
    const projects = hubRead(HUB_PROJECTS_KEY, []);
    return hubPanel("NOVA PROJECTS","Crée un espace par projet. Les projets sont sauvegardés dans le navigateur de cet appareil.",'<form id="hubProjectForm" class="hub-form"><label>Nom du projet</label><input id="hubProjectName" required maxlength="70" placeholder="Ex. Mon jeu vidéo"><label>Objectif ou description</label><textarea id="hubProjectDesc" rows="2" maxlength="500" placeholder="Ce que tu veux construire…"></textarea><button class="hub-primary">＋ Créer le projet</button></form><div class="hub-saved-list">' + (projects.length ? projects.map((p,i) => '<div class="hub-project-row"><span><b>' + hubEscape(p.name) + '</b><small>' + hubEscape(p.desc || "Aucune description") + '</small></span><button data-project-open="' + i + '">Ouvrir</button><button data-project-delete="' + i + '">×</button></div>').join("") : '<p class="hub-note">Aucun projet pour le moment. Crée ton premier espace ci-dessus.</p>') + '</div>');
  }
  if (name === "settings") return hubPanel("PARAMÈTRES NOVA","Contrôle les données enregistrées localement sur cet appareil.",'<div class="hub-setting-row"><span><b>Utiliser la mémoire locale</b><small>Ajouter tes éléments mémorisés au contexte de tes prochaines demandes.</small></span><input id="hubMemorySetting" type="checkbox"' + (localStorage.getItem("nova_memory_enabled") === "false" ? "" : " checked") + '></div><div class="hub-action-list"><button data-hub-export="1">↓ Exporter mes données NOVA</button><button data-clear-memory="1">Effacer la mémoire locale</button><button data-clear-projects="1">Effacer les projets</button><button data-clear-tasks="1">Effacer les tâches</button></div><div class="hub-note">L&apos;export contient l&apos;historique local, la mémoire, les projets et les tâches. Les suppressions locales ne suppriment pas les conversations déjà synchronisées sur le serveur.</div>');
  if (name === "model") return hubPanel("NOVA MODEL · PERSONNALISÉ","Ton modèle entraîné est basé sur Qwen2.5-1.5B-Instruct avec un adaptateur LoRA. Le paquet d'entraînement existe, mais il n'est pas encore déployé comme moteur de production dans cette application.",'<div class="hub-model-card"><div class="hub-model-orb">✦</div><div><b>NOVA MODEL 1.0</b><small>Qwen2.5-1.5B-Instruct · LoRA r=16 · alpha=32</small><span class="hub-model-status">Entraîné · déploiement à finaliser</span></div></div><div class="hub-note">Le serveur en production utilise actuellement un modèle de secours Cloudflare. Je ne vais pas afficher « modèle personnalisé actif » tant que le serveur ne confirme pas qu&apos;il charge réellement tes poids LoRA.</div><div class="hub-action-list"><button data-launch-prompt="Aide-moi à préparer le déploiement de mon modèle NOVA Qwen2.5-1.5B LoRA : inventorie les fichiers nécessaires, le format d&apos;export et les tests à effectuer sans remplacer le modèle de secours avant validation.">Préparer le déploiement du modèle personnalisé</button><button data-launch-prompt="Explique-moi comment convertir proprement mon adaptateur Qwen2.5-1.5B LoRA en un format utilisable pour une inférence locale hors ligne, avec les contraintes de mémoire et de compatibilité.">Préparer l&apos;export hors ligne</button></div><div class="hub-note">Pour le vrai mode IA hors ligne personnalisé, il faut exporter les poids complets dans un format compatible navigateur/appareil puis les télécharger une fois. Le fichier modèle n&apos;est pas encore inclus dans le dépôt.</div>');
  if (name === "offline") return hubPanel("NOVA OFFLINE","Le shell de l'application et ces outils locaux fonctionnent sans réseau. Le modèle neuronal personnalisé hors ligne sera activé après export et intégration de ses poids.",'<div class="hub-offline-status"><span class="hub-offline-dot"></span><b>' + (navigator.onLine ? "Connexion disponible" : "Tu es hors ligne") + '</b><small>Application et outils locaux disponibles.</small></div><div class="hub-form"><label>Outil local</label><select id="hubOfflineTool"><option value="count">Compter les mots et caractères</option><option value="upper">Mettre en majuscules</option><option value="lower">Mettre en minuscules</option><option value="checklist">Transformer en checklist</option><option value="clean">Nettoyer les espaces</option></select><textarea id="hubOfflineText" rows="4" placeholder="Écris ou colle ton texte ici…"></textarea><button class="hub-primary" id="hubOfflineRun">Exécuter sans Internet</button><pre class="hub-file-preview" id="hubOfflineResult">Le résultat apparaîtra ici.</pre></div><div class="hub-note">Limite actuelle : ces outils sont locaux et ne remplacent pas un grand modèle de langage. Le modèle Qwen personnalisé doit encore être exporté en format d&apos;inférence compatible.</div>');
  if (name === "automation") {
    const tasks = hubRead(HUB_TASKS_KEY, []);
    return hubPanel("NOVA AUTOMATION","Crée des tâches et dates de rappel. Les rappels sont vérifiés quand NOVA est ouvert ; les notifications en arrière-plan ne sont pas encore activées.",'<form id="hubTaskForm" class="hub-form"><label>Nouvelle tâche</label><input id="hubTaskName" required maxlength="140" placeholder="Ex. Vérifier la nouvelle version"><label>Date et heure (facultatif)</label><input id="hubTaskDate" type="datetime-local"><button class="hub-primary">＋ Ajouter à ma liste</button></form><div class="hub-saved-list">' + (tasks.length ? tasks.map((t,i) => '<div class="hub-task-row"><label><input type="checkbox" data-task-done="' + i + '"' + (t.done ? ' checked' : '') + '> <span class="' + (t.done ? 'is-done' : '') + '">' + hubEscape(t.name) + '<small>' + hubEscape(t.date ? new Date(t.date).toLocaleString() : "Sans échéance") + '</small></span></label><button data-task-delete="' + i + '">×</button></div>').join("") : '<p class="hub-note">Ta liste est vide. Ajoute une première tâche.</p>') + '</div><button class="hub-secondary" data-launch-prompt="Aide-moi à transformer mon objectif en plan d’action avec des étapes réalistes, des priorités et des échéances.">Faire planifier un objectif par NOVA</button>');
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
function hubStartVoice() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) { $("hubVoiceStatus").textContent = "Dictée non prise en charge par ce navigateur. Utilise le micro du clavier."; return; }
  const recognition = new Recognition(); recognition.lang = "fr-FR"; recognition.interimResults = false; recognition.maxAlternatives = 1;
  $("hubVoiceStatus").textContent = "Je t'écoute…";
  recognition.onresult = event => { $("prompt").value = event.results[0][0].transcript; $("prompt").dispatchEvent(new Event("input")); $("hubVoiceStatus").textContent = "Dictée ajoutée au champ de message."; };
  recognition.onerror = event => { $("hubVoiceStatus").textContent = "Micro : " + event.error; };
  recognition.onend = () => { if ($("hubVoiceStatus").textContent === "Je t'écoute…") $("hubVoiceStatus").textContent = "Écoute terminée."; };
  try { recognition.start(); } catch (error) { $("hubVoiceStatus").textContent = error.message || "Impossible de démarrer le micro."; }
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
  toast("Rappel NOVA : " + due[0].name + (due.length > 1 ? " (+" + (due.length - 1) + ")" : ""));
}
$("novaHubButton").onclick = () => { hubHome(); $("novaHubDialog").showModal(); hubCheckReminders(); };
$("novaHubClose").onclick = () => $("novaHubDialog").close();
$("novaHubHome").onclick = hubHome;
$("novaHubContent").addEventListener("click", event => {
  const button = event.target.closest("button"); if (!button) return;
  if (button.dataset.openModule) return hubOpenModule(button.dataset.openModule);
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
  if(button.id==="hubConnectDrive")return connectGoogleDrive();
  if(button.dataset.assistantRun!==undefined){const a=hubRead(HUB_ASSISTANTS_KEY,[])[Number(button.dataset.assistantRun)];if(!a)return;localStorage.setItem("nova_active_assistant_v1",a.id);return hubLaunch("J'utilise l'assistant « "+a.name+" ». Voici ma mission : ");}
  if(button.dataset.assistantDelete!==undefined){const list=hubRead(HUB_ASSISTANTS_KEY,[]);list.splice(Number(button.dataset.assistantDelete),1);hubWrite(HUB_ASSISTANTS_KEY,list);if(!list.some(a=>a.id===localStorage.getItem("nova_active_assistant_v1")))localStorage.removeItem("nova_active_assistant_v1");return hubOpenModule("assistants");}
  if(button.id==="hubCodeRun"){
    const code=JSON.stringify($("hubCodeEditor").value).replace(/</g,"\\u003c");
    $("hubCodeOutput").srcdoc='<!doctype html><meta charset="utf-8"><pre id="out" style="white-space:pre-wrap;font:13px monospace"></pre><script>const out=document.getElementById("out");const log=(...args)=>out.textContent+=args.map(x=>typeof x==="object"?JSON.stringify(x):String(x)).join(" ")+"\\n";console.log=log;console.error=(...args)=>log("ERREUR:",...args);try{const result=(new Function('+code+'))();if(result!==undefined)log("Résultat :",result);}catch(e){log("Erreur :",e.message);}<\\/script>';return;
  }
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
  if (button.id === "hubAnalyzeFile") return hubLaunch("Analyse le fichier « " + hubFileName + " ». Fais un résumé, explique les éléments importants, repère les erreurs éventuelles et réponds à mes questions.\n\nCONTENU DU FICHIER :\n" + hubFileText.slice(0,6200));
  if (button.id === "hubDataAsk") return hubLaunch("Analyse ces données CSV. Résume les tendances, les valeurs manquantes, les limites des statistiques et les graphiques utiles.\n\n"+hubDataContext);
  if (button.id === "hubVoiceStart") return hubStartVoice();
  if (button.id === "hubVoiceRead") return hubReadLastAnswer();
  if (button.id === "hubVoiceStop") { if (window.speechSynthesis) window.speechSynthesis.cancel(); $("hubVoiceStatus").textContent = "Lecture arrêtée."; return; }
});
$("novaHubContent").addEventListener("submit", event => {
  event.preventDefault();
  if (event.target.id === "hubSearchForm") {
    const q = $("hubSearchQuery").value.trim(); if (!q) return;
    hubRunWebSearch(q, $("hubSearchDeep").checked);
  }
  if (event.target.id === "hubMemoryForm") {
    const value = $("hubMemoryInput").value.trim(); if (!value) return;
    const items = hubRead(HUB_MEMORY_KEY, []); if (!items.includes(value)) items.push(value);
    hubWrite(HUB_MEMORY_KEY, items.slice(-50)); hubOpenModule("memory");
  }
  if(event.target.id==="hubAssistantForm"){
    const list=hubRead(HUB_ASSISTANTS_KEY,[]),name=$("hubAssistantName").value.trim(),instructions=$("hubAssistantInstructions").value.trim();
    if(!name||!instructions)return;
    list.unshift({id:crypto.randomUUID(),name,description:$("hubAssistantDescription").value.trim(),instructions});
    hubWrite(HUB_ASSISTANTS_KEY,list.slice(0,30));hubOpenModule("assistants");toast("Assistant personnalisé enregistré.");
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
  if(event.target.id==="hubDataFileInput"){
    const file=event.target.files?.[0];if(!file)return;
    if(file.size>2*1024*1024){$("hubDataStatus").textContent="Fichier limité à 2 Mo.";return;}
    file.text().then(text=>{
      const rows=parseCsvRows(text);if(rows.length<2){$("hubDataStatus").textContent="Le CSV doit contenir un en-tête et au moins une ligne.";return;}
      const headers=rows[0],data=rows.slice(1).filter(row=>row.some(v=>v.trim())),report=["Lignes : "+data.length,"Colonnes : "+headers.length,""];
      headers.forEach((head,index)=>{const values=data.map(row=>(row[index]||"").trim()),numbers=values.map(v=>Number(v.replace(",","."))).filter(v=>v!==""&&Number.isFinite(v)),missing=values.filter(v=>!v).length;
        if(numbers.length)report.push(head+" : "+numbers.length+" numériques · min "+Math.min(...numbers)+" · max "+Math.max(...numbers)+" · moyenne "+(numbers.reduce((a,b)=>a+b,0)/numbers.length).toFixed(2)+" · vides "+missing);
        else report.push(head+" : "+new Set(values.filter(Boolean)).size+" valeurs distinctes · vides "+missing);
      });
      hubDataContext="Fichier CSV : "+file.name+"\n"+report.join("\n")+"\nAperçu :\n"+rows.slice(0,8).map(row=>row.join(" | ")).join("\n");
      $("hubDataStatus").textContent=file.name+" · "+data.length+" lignes · "+headers.length+" colonnes";$("hubDataReport").textContent=report.join("\n");$("hubDataAsk").disabled=false;
    }).catch(()=>{$("hubDataStatus").textContent="Lecture du CSV impossible.";});
  }
  if (event.target.id === "hubTaskDate") return;
  if (event.target.id === "hubMemorySetting") { localStorage.setItem("nova_memory_enabled", event.target.checked ? "true" : "false"); toast(event.target.checked ? "Mémoire locale activée." : "Mémoire locale désactivée."); return; }
  if (event.target.id === "hubMemoryUse") { localStorage.setItem("nova_memory_enabled", event.target.checked ? "true" : "false"); return; }
  if (event.target.dataset.taskDone !== undefined) {
    const tasks = hubRead(HUB_TASKS_KEY, []); const task = tasks[Number(event.target.dataset.taskDone)];
    if (task) task.done = event.target.checked; hubWrite(HUB_TASKS_KEY,tasks); hubOpenModule("automation");
  }
});
$("novaHubFileInput").addEventListener("change", async event => {
  const file = event.target.files?.[0]; event.target.value = ""; if (!file) return;
  if (file.size > 2 * 1024 * 1024) { toast("Fichier trop volumineux : limite 2 Mo."); return; }
  try {
    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
      const pdf = await pdfjs.getDocument({data: await file.arrayBuffer()}).promise; const pages=[];
      for(let pageNo=1;pageNo<=Math.min(pdf.numPages,12);pageNo++){const page=await pdf.getPage(pageNo);const content=await page.getTextContent();pages.push(content.items.map(item=>item.str).join(" "));}
      hubFileText=pages.join("\n\n");
    } else hubFileText = await file.text();
    hubFileName = file.name;
    if (!hubFileText.trim()) throw new Error("Aucun texte lisible. Les PDF scannés sans texte ne sont pas reconnus.");
    hubPanel("NOVA FILES","Fichier prêt à analyser.",'<div class="hub-file-drop"><strong>' + hubEscape(file.name) + '</strong><p>' + file.size + ' octets · aperçu limité aux 2 000 premiers caractères</p><pre class="hub-file-preview">' + hubEscape(hubFileText.slice(0,2000)) + '</pre><button class="hub-primary" id="hubAnalyzeFile">Analyser avec NOVA →</button><button class="hub-secondary" data-hub-home="1">Retour aux outils</button></div>');
  } catch (error) { hubFileText = ""; toast(error.message || "Lecture du fichier impossible."); }
});
if ($("sendButton") && !$("sendButton").dataset.memoryHooked) {
  $("sendButton").dataset.memoryHooked = "1";
}
hubCheckReminders();
setInterval(hubCheckReminders,30000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)hubCheckReminders();});


const SETTINGS_KEY = "nova_preferences_v1";
const defaultSettings = {language:"fr",enterSend:true,suggestions:true,reducedMotion:false,theme:"dark",accent:"cyan",textSize:"medium",learning:false,voiceOutput:false,voiceRate:"1",notifications:false};
function readSettings() {
  try { return {...defaultSettings,...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}")}; }
  catch { return {...defaultSettings}; }
}
let novaSettings = readSettings();
function applySettings() {
  document.documentElement.lang = novaSettings.language === "en" ? "en" : novaSettings.language === "es" ? "es" : "fr";
  const systemLight = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  document.documentElement.dataset.theme = novaSettings.theme === "system" ? (systemLight ? "light" : "dark") : novaSettings.theme;
  document.documentElement.dataset.accent = novaSettings.accent;
  document.documentElement.dataset.textSize = novaSettings.textSize;
  document.documentElement.dataset.reducedMotion = String(Boolean(novaSettings.reducedMotion));
  const welcome = $("welcome");
  if (welcome) welcome.classList.toggle("settings-hide-suggestions", !novaSettings.suggestions);
}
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
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
