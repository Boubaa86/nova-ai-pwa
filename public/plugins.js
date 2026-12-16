import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, getApps, getApp, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const $ = id => document.getElementById(id);
let user = null;
let plugins = [];

function showToast(message) {
  const toast = $("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 3000);
}

async function headers() {
  if (!user) throw new Error("Connecte-toi pour gérer tes plugins.");
  return {
    "Content-Type": "application/json",
    "Authorization": "Bearer " + await user.getIdToken()
  };
}

function render() {
  const list = $("pluginsList");
  if (!list) return;
  list.replaceChildren();
  const active = plugins.filter(p => p.enabled).length;
  $("pluginsSummary").textContent = active + " plugin(s) activé(s) · " + plugins.length + " dans le catalogue";
  for (const plugin of plugins) {
    const card = document.createElement("article");
    card.className = "plugin-card" + (plugin.enabled ? " is-enabled" : "");
    const top = document.createElement("div"); top.className = "plugin-card-top";
    const icon = document.createElement("div"); icon.className = "plugin-icon";
    icon.textContent = ({image_creator:"✧",personal_cloud:"▣",web_search:"⌕",file_analysis:"▤",code_interpreter:"⌘",weather:"☼",nova_agent:"⚡",voice_advanced:"◖",video_vision:"▣",deep_research:"⌕",nova_studio:"▤",assistant_builder:"✦",smart_memory:"♡",scheduled_tasks:"◷",data_analysis:"▥",learning_mode:"✎"})[plugin.id] || "✦";
    const heading = document.createElement("div"); heading.className = "plugin-heading";
    const name = document.createElement("strong"); name.textContent = plugin.name;
    const category = document.createElement("small"); category.textContent = plugin.category;
    heading.append(name, category);
    const badge = document.createElement("span"); badge.className = "plugin-badge " + (plugin.available ? "available" : "coming");
    badge.textContent = plugin.badge;
    top.append(icon, heading, badge);
    const description = document.createElement("p"); description.className = "plugin-description"; description.textContent = plugin.description;
    const bottom = document.createElement("div"); bottom.className = "plugin-card-bottom";
    const status = document.createElement("span"); status.className = "plugin-status";
    status.textContent = plugin.available ? (plugin.enabled ? "Activé" : "Désactivé") : plugin.action;
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "plugin-toggle" + (plugin.enabled ? " on" : "");
    toggle.textContent = plugin.enabled ? "Désactiver" : "Activer";
    toggle.disabled = !plugin.available;
    toggle.setAttribute("aria-label", (plugin.enabled ? "Désactiver " : "Activer ") + plugin.name);
    toggle.addEventListener("click", () => updatePlugin(plugin.id, !plugin.enabled, toggle));
    bottom.append(status, toggle);
    card.append(top, description, bottom);
    list.append(card);
  }
}

async function loadPlugins() {
  $("pluginsSummary").textContent = "Chargement du catalogue…";
  $("pluginsList").replaceChildren();
  try {
    const response = await fetch("/api/plugins", { headers: await headers(), cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Catalogue indisponible.");
    plugins = data.plugins || [];
    render();
  } catch (error) {
    $("pluginsSummary").textContent = error.message;
  }
}

async function updatePlugin(id, enabled, button) {
  button.disabled = true;
  try {
    const response = await fetch("/api/plugins/" + encodeURIComponent(id), {
      method: "PUT",
      headers: await headers(),
      body: JSON.stringify({ enabled })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Modification impossible.");
    const plugin = plugins.find(item => item.id === id);
    if (plugin) plugin.enabled = data.enabled;
    render();
    showToast(enabled ? "Plugin activé." : "Plugin désactivé.");
  } catch (error) {
    showToast(error.message);
    button.disabled = false;
  }
}

$("pluginsAccessButton")?.addEventListener("click", () => {
  if (!user) {
    showToast("Connecte-toi pour gérer tes plugins.");
    $("signButton")?.click();
    return;
  }
  $("pluginsDialog").showModal();
  loadPlugins();
});
$("pluginsDialogClose")?.addEventListener("click", () => $("pluginsDialog").close());
$("pluginsDialog")?.addEventListener("click", event => {
  if (event.target === $("pluginsDialog")) $("pluginsDialog").close();
});
onAuthStateChanged(auth, nextUser => { user = nextUser; });
