import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = id => document.getElementById(id);
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });
let currentUser = null;
let busy = false;
let conversations = JSON.parse(localStorage.getItem("nova_conversations") || "[]");
let activeId = null;

function toast(message) {
  const el = $("toast"); el.textContent = message; el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 3200);
}
function save() { localStorage.setItem("nova_conversations", JSON.stringify(conversations.slice(-40))); }
function activeConversation() {
  let item = conversations.find(c => c.id === activeId);
  if (!item) {
    item = { id: crypto.randomUUID(), title: "Nouvelle discussion", messages: [] };
    conversations.unshift(item); activeId = item.id; save();
  }
  return item;
}
function renderHistory() {
  $("history").innerHTML = "";
  conversations.forEach(c => {
    const b = document.createElement("button"); b.className = "history-item"; b.textContent = c.title;
    b.onclick = () => { activeId = c.id; renderMessages(); $("sidebar").classList.remove("open"); };
    $("history").appendChild(b);
  });
}
function addMessage(role, text, persist = true) {
  const row = document.createElement("div"); row.className = "message " + role;
  const avatar = document.createElement("div"); avatar.className = "message-avatar"; avatar.textContent = role === "user" ? "E" : "✦";
  const bubble = document.createElement("div"); bubble.className = "bubble"; bubble.textContent = text;
  row.append(avatar, bubble); $("messages").appendChild(row);
  $("chatArea").scrollTop = $("chatArea").scrollHeight;
  if (persist) {
    const c = activeConversation(); c.messages.push({ role, text });
    if (role === "user" && c.messages.length === 1) c.title = text.slice(0, 38) || "Discussion";
    save(); renderHistory();
  }
}
function renderMessages() {
  $("messages").innerHTML = "";
  const c = activeConversation();
  $("welcome").hidden = c.messages.length > 0;
  c.messages.forEach(m => addMessage(m.role, m.text, false));
  renderHistory();
}
async function sendMessage(text) {
  const message = (text || $("prompt").value).trim();
  if (!message || busy) return;
  if (!currentUser) { toast("Connecte-toi avec Google pour discuter avec NOVA."); return; }
  $("prompt").value = ""; $("prompt").style.height = "auto";
  $("welcome").hidden = true; addMessage("user", message);
  busy = true; $("sendButton").disabled = true;
  const wait = document.createElement("div"); wait.className = "message"; wait.innerHTML = '<div class="message-avatar">✦</div><div class="bubble typing">NOVA réfléchit…</div>';
  $("messages").appendChild(wait); $("chatArea").scrollTop = $("chatArea").scrollHeight;
  try {
    const token = await currentUser.getIdToken();
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
      body: JSON.stringify({ message })
    });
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
$("sendButton").onclick = () => sendMessage();
$("prompt").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } });
$("prompt").addEventListener("input", () => { $("prompt").style.height = "auto"; $("prompt").style.height = Math.min($("prompt").scrollHeight, 150) + "px"; });
document.querySelectorAll(".suggestion").forEach(b => b.onclick = () => sendMessage(b.dataset.prompt));
$("newChat").onclick = () => { activeId = null; renderMessages(); $("sidebar").classList.remove("open"); };
$("menuButton").onclick = () => $("sidebar").classList.toggle("open");
$("signButton").onclick = async () => {
  if (currentUser) { await signOut(auth); return; }
  try { await signInWithPopup(auth, provider); }
  catch (error) {
    if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"].includes(error.code)) await signInWithRedirect(auth, provider);
    else toast(error.message || "Connexion Google impossible.");
  }
};
$("profileButton").onclick = async () => { if (currentUser) await signOut(auth); else $("signButton").click(); };
getRedirectResult(auth).catch(error => toast(error.message));
onAuthStateChanged(auth, user => {
  currentUser = user;
  $("signButton").textContent = user ? "Déconnexion" : "Connexion Google";
  $("userLabel").textContent = user ? (user.displayName || user.email || "Connecté") : "Non connecté";
  $("avatar").textContent = user ? (user.displayName || "N").slice(0,1).toUpperCase() : "N";
});
renderMessages();
fetch("/api/health").then(r => r.json()).then(data => {
  $("modelState").textContent = data.modelConfigured ? "NOVA MODEL · prêt" : "NOVA MODEL · à relier";
}).catch(() => $("modelState").textContent = "Serveur · indisponible");
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));