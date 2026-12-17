import { getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = id => document.getElementById(id);
const firebaseApp = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const dialog = $("novaUltimateDialog");
const content = $("novaUltimateContent");
const FILE_LIMIT = 12 * 1024 * 1024;
let researchResults = [];
let lastFileText = "";
let lastFileName = "";
let recognition = null;

function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  }[ch]));
}
function readArray(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) ? value : [];
  } catch { return []; }
}
function writeArray(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}
function note(message) {
  if (typeof window.NOVA_toast === "function") window.NOVA_toast(message);
  else {
    const el = $("toast");
    if (el) { el.textContent = message; el.classList.add("show"); }
  }
}
function panel(title, description, body) {
  content.innerHTML = '<button class="ultimate-back" type="button" data-ultimate-home>← Tous les outils</button>' +
    '<div class="ultimate-panel-head"><div class="eyebrow">NOVA ULTIMATE</div><h3>' + esc(title) + '</h3><p>' + esc(description) + '</p></div>' + body;
}
function sendToNova(message) {
  if (typeof window.NOVA_sendMessage !== "function") {
    note("Le chat NOVA n'est pas encore prêt. Recharge la page.");
    return;
  }
  dialog.close();
  window.NOVA_sendMessage(message);
}
async function authHeaders() {
  const user = auth.currentUser;
  if (!user) throw new Error("Connecte-toi à NOVA pour utiliser cette fonction.");
  return {
    "Content-Type":"application/json",
    "Authorization":"Bearer " + await user.getIdToken()
  };
}
function home() {
  const cards = [
    ["research","⌕","Recherche Web","Chercher des sources et préparer un rapport.","Recherche + sources"],
    ["files","▤","Analyse de documents","Importer PDF, Word, Excel, CSV, code et texte.","PDF · DOCX · XLSX"],
    ["code","〈/〉","Exécuter du JavaScript","Tester du code dans un espace isolé.","Bac à sable"],
    ["data","▥","Analyse de données","Statistiques, aperçu CSV et export des résultats.","Tableaux + stats"],
    ["whiteboard","✎","Tableau blanc","Dessiner, annoter et exporter une image.","Canvas"],
    ["agents","✦","Mes assistants IA","Créer et utiliser tes propres assistants spécialisés.","Assistants personnalisés"],
    ["history","◷","Historique avancé","Épingler, archiver, restaurer et partager tes discussions.","Organisation"],
    ["voice","🎙","Mode vocal","Dicter un message puis écouter la réponse de NOVA.","Micro + synthèse vocale"]
  ];
  content.innerHTML = '<div class="ultimate-intro"><strong>Un espace pour les fonctions avancées de NOVA.</strong><span>Les fonctions déjà disponibles dans NOVA LAB restent conservées : projets, mémoire, tâches, agents guidés et génération d’images.</span></div>' +
    '<div class="ultimate-grid">' + cards.map(c =>
      '<button class="ultimate-card" data-ultimate-panel="' + c[0] + '"><span class="ultimate-icon">' + c[1] + '</span><strong>' + c[2] + '</strong><span>' + c[3] + '</span><small>' + c[4] + '　↗</small></button>'
    ).join("") + '</div>' +
    '<div class="ultimate-notice"><strong>À savoir</strong><span>La recherche utilise Tavily si la clé est configurée. Sinon, NOVA tente DuckDuckGo gratuitement, puis Wikipédia si la recherche Web ne répond pas. La voix en direct bidirectionnelle, l’analyse visuelle des images, la génération vidéo/audio et les connecteurs externes demandent des services spécialisés qui ne sont pas encore reliés.</span></div>';
}
async function runSearch(query, deep) {
  const results = $("ultimateSearchResults");
  const status = $("ultimateSearchStatus");
  results.innerHTML = "";
  status.textContent = "Recherche en cours…";
  try {
    const response = await fetch("/api/search", {
      method:"POST", headers: await authHeaders(),
      body: JSON.stringify({ query, deep })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Recherche impossible.");
    researchResults = data.results || [];
    status.textContent = data.mode === "web"
      ? "Recherche Web Tavily · " + researchResults.length + " sources"
      : data.mode === "web-free"
        ? "Recherche Web gratuite DuckDuckGo · " + researchResults.length + " sources"
        : "Recherche Wikipédia · " + researchResults.length + " résultats";
    if (data.notice) status.textContent += " — " + data.notice;
    if (data.answer) results.insertAdjacentHTML("beforeend", '<div class="ultimate-answer"><strong>Réponse synthétique</strong><p>' + esc(data.answer) + '</p></div>');
    results.insertAdjacentHTML("beforeend", researchResults.map((item, index) =>
      '<article class="ultimate-source"><strong>' + (index + 1) + '. ' + esc(item.title) + '</strong><p>' + esc(item.snippet) + '</p><a href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">Ouvrir la source ↗</a></article>'
    ).join("") || '<p>Aucun résultat disponible pour cette recherche.</p>');
    $("ultimateResearchAsk").hidden = !researchResults.length;
  } catch (error) {
    status.textContent = error.message || "Recherche indisponible.";
  }
}
function openResearch() {
  panel("Recherche Web","Recherche authentifiée, résultats liés à leurs sources et préparation d'un rapport.", 
    '<form id="ultimateSearchForm" class="ultimate-form"><label for="ultimateSearchQuery">Que veux-tu rechercher ?</label><input id="ultimateSearchQuery" required maxlength="400" placeholder="Ex. dernières avancées sur les océans"><label class="ultimate-check"><input id="ultimateDeepSearch" type="checkbox" checked> Recherche approfondie (plus de résultats)</label><button class="ultimate-primary">Rechercher</button></form><p id="ultimateSearchStatus" class="ultimate-status">Prêt.</p><div id="ultimateSearchResults" class="ultimate-results"></div><button id="ultimateResearchAsk" class="ultimate-primary" hidden>Analyser les sources avec NOVA →</button>');
}
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i=0;i<text.length;i++) {
    const ch = text[i], next = text[i+1];
    if (ch === '"' && quoted && next === '"') { cell += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { row.push(cell); cell = ""; }
    else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && next === "\n") i++;
      row.push(cell); if (row.some(v => v !== "")) rows.push(row);
      row = []; cell = "";
    } else cell += ch;
  }
  row.push(cell); if (row.some(v => v !== "")) rows.push(row);
  return rows;
}
function dataReport(rows) {
  if (!rows.length) return "Le fichier ne contient aucune ligne.";
  const headers = rows[0].map((h,i) => h || "Colonne " + (i+1));
  const body = rows.slice(1);
  const fields = headers.map((name, col) => {
    const values = body.map(r => r[col] == null ? "" : String(r[col]).trim()).filter(Boolean);
    const nums = values.map(Number).filter(Number.isFinite);
    let summary = values.length + " valeurs remplies";
    if (nums.length >= Math.max(2, Math.ceil(values.length * 0.7))) {
      const sum = nums.reduce((a,b) => a+b,0);
      summary += " · min " + nums.reduce((a,b)=>Math.min(a,b),Infinity) + " · max " + nums.reduce((a,b)=>Math.max(a,b),-Infinity) + " · moyenne " + (sum/nums.length).toFixed(2);
    }
    return {name,summary};
  });
  return "Lignes de données : " + body.length + "\nColonnes : " + headers.length + "\n\n" +
    fields.map(f => "• " + f.name + " : " + f.summary).join("\n") +
    "\n\nAperçu :\n" + rows.slice(0,6).map(r => r.map(v => String(v ?? "")).join(" | ")).join("\n");
}
async function readFile(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  if (file.size > FILE_LIMIT) throw new Error("Limite de 12 Mo par document.");
  if (["txt","md","csv","json","html","xml","js","css","py","log","ts","sql","yaml","yml"].includes(ext)) {
    const text = await file.text();
    return {text, type:ext};
  }
  if (ext === "pdf") {
    const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
    const doc = await pdfjs.getDocument({data: await file.arrayBuffer()}).promise;
    const pages = [];
    for (let i=1;i<=Math.min(doc.numPages,40);i++) {
      const page = await doc.getPage(i);
      const text = await page.getTextContent();
      pages.push(text.items.map(item => item.str).join(" "));
    }
    return {text:pages.join("\n").slice(0,30000),type:"pdf"};
  }
  if (ext === "docx") {
    const mammoth = await import("https://cdn.jsdelivr.net/npm/mammoth@1.9.0/+esm");
    const result = await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()});
    return {text:result.value,type:"docx"};
  }
  if (["xlsx","xls"].includes(ext)) {
    const XLSX = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
    const book = XLSX.read(await file.arrayBuffer(),{type:"array"});
    const text = book.SheetNames.map(name => "FEUILLE : " + name + "\n" + XLSX.utils.sheet_to_csv(book.Sheets[name])).join("\n\n");
    return {text,type:"spreadsheet"};
  }
  if (["png","jpg","jpeg","webp","gif"].includes(ext)) throw new Error("Le modèle NOVA actuel ne sait pas encore analyser visuellement les images. Tu peux toutefois importer un PDF ou un document contenant du texte.");
  throw new Error("Format non pris en charge. Utilise TXT, PDF, DOCX, XLSX, CSV, JSON ou un fichier de code.");
}
function openFiles() {
  panel("Analyse de documents","Extraction locale du texte des PDF, documents Word, classeurs Excel et fichiers de code, puis analyse par NOVA.", 
    '<div class="ultimate-form"><label for="ultimateFile">Choisir un document (12 Mo maximum)</label><input id="ultimateFile" type="file" accept=".txt,.md,.csv,.json,.html,.xml,.js,.css,.py,.log,.ts,.sql,.yaml,.yml,.pdf,.docx,.xlsx,.xls"><p id="ultimateFileStatus" class="ultimate-status">Aucun document sélectionné.</p><pre id="ultimateFilePreview" class="ultimate-preview"></pre><button id="ultimateFileAnalyze" class="ultimate-primary" disabled>Analyser avec NOVA →</button></div><p class="ultimate-hint">L’extraction du contenu est faite dans ton navigateur. Le texte utile sera envoyé au modèle uniquement quand tu lances l’analyse. Les documents scannés sans couche texte ne seront pas reconnus.</p>');
}
function openCode() {
  panel("Exécuteur JavaScript","Teste du JavaScript dans une iframe isolée, sans accès direct au contenu de NOVA.", 
    '<label class="ultimate-label" for="ultimateCode">Ton code JavaScript</label><textarea id="ultimateCode" class="ultimate-editor" spellcheck="false">const total = [4, 8, 15, 16, 23, 42].reduce((a, b) => a + b, 0);\nconsole.log("Total :", total);</textarea><div class="ultimate-actions"><button id="ultimateRunCode" class="ultimate-primary">▶ Exécuter</button><button id="ultimateClearCode" class="ultimate-secondary">Effacer</button></div><pre id="ultimateCodeOutput" class="ultimate-preview">Le résultat apparaîtra ici.</pre><p class="ultimate-hint">Cet espace exécute uniquement JavaScript dans un bac à sable. Python, Node.js, les paquets et l’accès aux fichiers ne sont pas disponibles ici.</p>');
}
function runCode() {
  const code = $("ultimateCode").value;
  const output = $("ultimateCodeOutput");
  output.textContent = "Exécution…";
  const safeCode = code.replace(/<\/script/gi, "<\\/script");
  const src = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'"><pre id="out"></pre><script>const out=document.getElementById("out");const console={log:(...v)=>out.textContent+=v.map(x=>typeof x==="object"?JSON.stringify(x):String(x)).join(" ")+"\\n",warn:(...v)=>out.textContent+="AVERTISSEMENT : "+v.join(" ")+"\\n",error:(...v)=>out.textContent+="ERREUR : "+v.join(" ")+"\\n"};try{\n' + safeCode + '\n}catch(e){out.textContent+="Erreur : "+e.message;}<\/script>';
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox","allow-scripts");
  frame.className = "ultimate-sandbox";
  frame.srcdoc = src;
  output.replaceChildren(frame);
}
function openData() {
  panel("Analyse de données","Importe un CSV pour obtenir rapidement les dimensions du tableau et des statistiques simples.", 
    '<div class="ultimate-form"><label for="ultimateCsv">Fichier CSV</label><input id="ultimateCsv" type="file" accept=".csv,text/csv"><p id="ultimateDataStatus" class="ultimate-status">Aucun fichier sélectionné.</p><div id="ultimateDataReport" class="ultimate-preview"></div><button id="ultimateDataAsk" class="ultimate-primary" hidden>Demander une analyse approfondie à NOVA →</button><button id="ultimateDataDownload" class="ultimate-secondary" hidden>Télécharger le rapport TXT</button></div><p class="ultimate-hint">Les statistiques rapides sont calculées localement dans ton navigateur. Pour des analyses plus avancées, le tableau extrait peut être envoyé à NOVA.</p>');
}
function openWhiteboard() {
  panel("Tableau blanc","Dessine, annote et exporte ton travail sous forme d’image PNG.", 
    '<div class="ultimate-actions"><label class="ultimate-label">Couleur <input id="ultimateInk" type="color" value="#16d9f5"></label><label class="ultimate-label">Épaisseur <input id="ultimateSize" type="range" min="1" max="18" value="4"></label><button id="ultimateClearBoard" class="ultimate-secondary">Effacer</button><button id="ultimateSaveBoard" class="ultimate-primary">Exporter PNG ↓</button></div><canvas id="ultimateCanvas" class="ultimate-canvas" width="1200" height="700"></canvas><p class="ultimate-hint">Le dessin reste dans cette page. Exporte-le avant de fermer le tableau blanc.</p>');
  const canvas = $("ultimateCanvas"), ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  let drawing = false;
  const point = event => {
    const rect = canvas.getBoundingClientRect();
    return {x:(event.clientX-rect.left)*canvas.width/rect.width,y:(event.clientY-rect.top)*canvas.height/rect.height};
  };
  canvas.onpointerdown = event => { drawing=true; canvas.setPointerCapture(event.pointerId); const p=point(event); ctx.beginPath(); ctx.moveTo(p.x,p.y); };
  canvas.onpointermove = event => {
    if (!drawing) return;
    const p=point(event); ctx.strokeStyle=$("ultimateInk").value; ctx.lineWidth=Number($("ultimateSize").value);
    ctx.lineTo(p.x,p.y); ctx.stroke();
  };
  canvas.onpointerup = canvas.onpointercancel = () => { drawing=false; };
}
function agentsKey() { return auth.currentUser ? "nova_custom_agents_v1_" + auth.currentUser.uid : "nova_custom_agents_v1_local"; }
async function openAgents() {
  let agents = readArray(agentsKey());
  if (auth.currentUser) {
    try {
      const response = await fetch("/api/workspace", {headers:await authHeaders()});
      if (response.ok) {
        const data = await response.json();
        const remote = Array.isArray(data.workspace?.customAgents) ? data.workspace.customAgents : [];
        const byKey = new Map(remote.concat(agents).map(a => [String(a.name || "") + "|" + String(a.prompt || ""), a]));
        agents = [...byKey.values()].slice(-30);
        writeArray(agentsKey(), agents);
      }
    } catch { }
  }
  panel("Mes assistants IA","Crée un assistant spécialisé avec son propre rôle et ses consignes.", 
    '<form id="ultimateAgentForm" class="ultimate-form"><label for="ultimateAgentName">Nom de l’assistant</label><input id="ultimateAgentName" required maxlength="50" placeholder="Ex. Coach de sciences"><label for="ultimateAgentPrompt">Instructions</label><textarea id="ultimateAgentPrompt" required maxlength="1800" rows="5" placeholder="Tu es un assistant patient qui explique..."></textarea><button class="ultimate-primary">＋ Enregistrer l’assistant</button></form><div class="ultimate-agent-list">' +
    (agents.length ? agents.map((a,i)=>'<div class="ultimate-agent-row"><div><strong>'+esc(a.name)+'</strong><small>'+esc(a.prompt.slice(0,110))+'</small></div><button data-agent-use="'+i+'" class="ultimate-secondary">Utiliser</button><button data-agent-delete="'+i+'" class="ultimate-danger">×</button></div>').join("") : '<p class="ultimate-hint">Aucun assistant personnalisé pour le moment.</p>') + '</div><p class="ultimate-hint">Les assistants sont enregistrés sur cet appareil et synchronisés dans ton espace cloud lorsque tu es connecté à NOVA.</p>');
}
function openHistory() {
  const conversations = readArray("nova_conversations");
  const active = typeof window.NOVA_getActiveConversation === "function" ? window.NOVA_getActiveConversation() : null;
  const knownShares = readArray("nova_share_tokens_v1").filter(link => link.conversationId === active?.id);
  const latestShare = knownShares[knownShares.length - 1];
  panel("Historique avancé","Gère tes discussions épinglées et archivées ou partage leur contenu.", 
    '<div class="ultimate-current"><strong>Discussion ouverte</strong><p>' + esc(active?.title || "Aucune discussion sélectionnée") + '</p><div class="ultimate-actions"><button id="ultimateShareCurrent" class="ultimate-primary" ' + (active ? "" : "disabled") + '>Partager / créer un lien</button><button id="ultimateRevokeShare" class="ultimate-danger" ' + (active && latestShare ? "" : "disabled") + '>Révoquer le dernier lien</button><button id="ultimatePinCurrent" class="ultimate-secondary" ' + (active ? "" : "disabled") + '>' + (active?.pinned ? "Désépingler" : "Épingler") + '</button><button id="ultimateArchiveCurrent" class="ultimate-secondary" ' + (active ? "" : "disabled") + '>' + (active?.archived ? "Restaurer" : "Archiver") + '</button></div>' + (latestShare ? '<p class="ultimate-hint">Dernier lien : <a href="' + esc(latestShare.url) + '" target="_blank" rel="noopener noreferrer">Ouvrir la copie partagée ↗</a></p>' : '') + '<p class="ultimate-hint">Les liens sont accessibles à toute personne qui les possède, expirent après 90 jours et peuvent être révoqués. Ne partage pas de données confidentielles.</p></div><h4>Discussions archivées</h4>' +
    (conversations.filter(c=>c.archived).map(c=>'<div class="ultimate-agent-row"><div><strong>'+esc(c.title)+'</strong><small>'+((c.messages||[]).length)+' messages</small></div><button class="ultimate-secondary" data-restore-chat="'+esc(c.id)+'">Restaurer</button></div>').join("") || '<p class="ultimate-hint">Aucune discussion archivée.</p>'));
}
function openVoice() {
  panel("Mode vocal","Dicte un message à NOVA avec la reconnaissance vocale du navigateur. Les réponses peuvent être lues avec le réglage de voix.", 
    '<div class="ultimate-voice"><div class="ultimate-voice-orb">♫</div><p id="ultimateVoiceStatus">Prêt.</p><div class="ultimate-actions"><button id="ultimateVoiceStart" class="ultimate-primary">🎙 Écouter et envoyer</button><button id="ultimateVoiceStop" class="ultimate-secondary">Arrêter</button></div></div><p class="ultimate-hint">Ce n’est pas encore une conversation audio temps réel : la dictée et la réponse vocale fonctionnent par étapes, selon les capacités du navigateur.</p>');
}
function shareText(text) {
  if (navigator.share) navigator.share({title:"Conversation NOVA AI",text}).catch(()=>{});
  else if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(()=>note("Conversation copiée.")).catch(()=>note("Impossible de copier le texte."));
  else note("Le partage n'est pas disponible dans ce navigateur.");
}
function saveHistoryMeta(id, field, value) {
  if (typeof window.NOVA_updateConversation === "function") {
    window.NOVA_updateConversation(id, { [field]: value });
    return;
  }
  const items = readArray("nova_conversations");
  const item = items.find(c=>c.id===id);
  if (!item) return;
  item[field]=value;
  localStorage.setItem("nova_conversations",JSON.stringify(items));
  if (typeof window.NOVA_syncConversation === "function") window.NOVA_syncConversation(item);
}
$("novaUltimateButton")?.addEventListener("click",()=>{home();dialog.showModal();});
$("novaUltimateClose")?.addEventListener("click",()=>dialog.close());
$("novaUltimateHome")?.addEventListener("click",home);
content.addEventListener("click",async event=>{
  const button=event.target.closest("button"); if(!button)return;
  if(button.hasAttribute("data-ultimate-home"))return home();
  if(button.dataset.ultimatePanel){
    const name=button.dataset.ultimatePanel;
    if(name==="research")return openResearch();
    if(name==="files")return openFiles();
    if(name==="code")return openCode();
    if(name==="data")return openData();
    if(name==="whiteboard")return openWhiteboard();
    if(name==="agents")return openAgents();
    if(name==="history")return openHistory();
    if(name==="voice")return openVoice();
  }
  if(button.id==="ultimateResearchAsk"){
    const sources=researchResults.map((r,i)=>(i+1)+". "+r.title+"\n"+r.url+"\n"+r.snippet).join("\n\n");
    return sendToNova("Réalise un rapport de recherche à partir des sources ci-dessous. Sépare les faits confirmés, les points incertains et les limites. Cite les liens dans le texte et n'invente aucune information.\n\nSOURCES :\n"+sources);
  }
  if(button.id==="ultimateFileAnalyze"){
    if(!lastFileText)return;
    return sendToNova("Analyse le document « "+lastFileName+" ». Fais un résumé, explique les éléments importants, repère les erreurs éventuelles et réponds à mes questions. Le contenu ci-dessous peut être partiel.\n\nCONTENU EXTRAIT :\n"+lastFileText.slice(0,6500));
  }
  if(button.id==="ultimateRunCode")return runCode();
  if(button.id==="ultimateClearCode"){ $("ultimateCode").value=""; $("ultimateCodeOutput").textContent="Zone effacée."; return; }
  if(button.id==="ultimateClearBoard"){ const c=$("ultimateCanvas"),x=c.getContext("2d");x.fillStyle="#ffffff";x.fillRect(0,0,c.width,c.height);return; }
  if(button.id==="ultimateSaveBoard"){
    const a=document.createElement("a");a.href=$("ultimateCanvas").toDataURL("image/png");a.download="nova-tableau-blanc.png";a.click();return;
  }
  if(button.id==="ultimateDataAsk"){
    return sendToNova("Analyse ces données CSV. Cherche les tendances, anomalies, comparaisons et conclusions prudentes. Explique les calculs et indique les limites.\n\n"+lastFileText.slice(0,6500));
  }
  if(button.id==="ultimateDataDownload"){
    const blob=new Blob([$("ultimateDataReport").textContent],{type:"text/plain;charset=utf-8"});
    const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="nova-analyse-donnees.txt";a.click();URL.revokeObjectURL(url);return;
  }
  if(button.dataset.agentUse!==undefined){
    const agent=readArray(agentsKey())[Number(button.dataset.agentUse)];
    if(agent)return sendToNova("Tu es "+agent.name+". Voici tes instructions :\n"+agent.prompt+"\n\nAide-moi avec cette mission : ");
  }
  if(button.dataset.agentDelete!==undefined){
    const agents=readArray(agentsKey());agents.splice(Number(button.dataset.agentDelete),1);writeArray(agentsKey(),agents);return openAgents();
  }
  if(button.id==="ultimateShareCurrent"){
    const item=typeof window.NOVA_getActiveConversation==="function"?window.NOVA_getActiveConversation():null;
    if(!item)return;
    try{
      button.disabled=true;button.textContent="Création du lien…";
      const response=await fetch("/api/share",{method:"POST",headers:await authHeaders(),body:JSON.stringify({id:item.id})});
      const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Partage impossible.");
      const links=readArray("nova_share_tokens_v1");links.push({conversationId:item.id,token:data.token,url:new URL(data.url,location.origin).href});
      localStorage.setItem("nova_share_tokens_v1",JSON.stringify(links.slice(-50)));
      const url=new URL(data.url,location.origin).href;
      if(navigator.share){try{await navigator.share({title:item.title||"Discussion NOVA",url});}catch(error){if(error.name!=="AbortError")throw error;}}
      else if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(url);
      else window.prompt("Copie ce lien public :",url);
      note("Lien de partage prêt. Il expire dans 90 jours.");openHistory();
    }catch(error){note(error.message||"Impossible de créer le lien.");}
    finally{button.disabled=false;button.textContent="Partager / créer un lien";}
  }
  if(button.id==="ultimateRevokeShare"){
    const item=typeof window.NOVA_getActiveConversation==="function"?window.NOVA_getActiveConversation():null;if(!item)return;
    const links=readArray("nova_share_tokens_v1").filter(link=>link.conversationId===item.id),latest=links[links.length-1];
    if(!latest){note("Aucun lien enregistré sur cet appareil.");return;}
    if(!confirm("Révoquer le dernier lien ? Les personnes qui le possèdent ne pourront plus ouvrir cette copie."))return;
    try{
      const response=await fetch("/api/share/"+encodeURIComponent(latest.token),{method:"DELETE",headers:await authHeaders()});
      const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Révocation impossible.");
      localStorage.setItem("nova_share_tokens_v1",JSON.stringify(readArray("nova_share_tokens_v1").filter(link=>link.token!==latest.token)));
      note("Lien révoqué.");openHistory();
    }catch(error){note(error.message||"Impossible de révoquer ce lien.");}
  }
  if(button.id==="ultimatePinCurrent"||button.id==="ultimateArchiveCurrent"){
    const item=typeof window.NOVA_getActiveConversation==="function"?window.NOVA_getActiveConversation():null;
    if(!item)return;
    const field=button.id==="ultimatePinCurrent"?"pinned":"archived";
    saveHistoryMeta(item.id,field,!item[field]);return openHistory();
  }
  if(button.dataset.restoreChat){
    saveHistoryMeta(button.dataset.restoreChat,"archived",false);return openHistory();
  }
  if(button.id==="ultimateVoiceStart"){
    const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!Speech){$("ultimateVoiceStatus").textContent="Reconnaissance vocale non prise en charge. Utilise le micro du clavier.";return;}
    recognition=new Speech();recognition.lang="fr-FR";recognition.interimResults=false;recognition.maxAlternatives=1;
    $("ultimateVoiceStatus").textContent="Je t'écoute…";
    recognition.onresult=e=>{const phrase=e.results?.[0]?.[0]?.transcript||"";$("ultimateVoiceStatus").textContent="Message envoyé à NOVA.";if(phrase)sendToNova(phrase);};
    recognition.onerror=e=>$("ultimateVoiceStatus").textContent="Micro : "+e.error;
    try{recognition.start();}catch(e){$("ultimateVoiceStatus").textContent=e.message||"Impossible de démarrer le micro.";}
  }
  if(button.id==="ultimateVoiceStop"&&recognition){recognition.stop();$("ultimateVoiceStatus").textContent="Écoute arrêtée.";}
});
content.addEventListener("submit",async event=>{
  event.preventDefault();
  if(event.target.id==="ultimateSearchForm")return runSearch($("ultimateSearchQuery").value.trim(),$("ultimateDeepSearch").checked);
  if(event.target.id==="ultimateAgentForm"){
    const name=$("ultimateAgentName").value.trim(),prompt=$("ultimateAgentPrompt").value.trim();
    if(!name||!prompt)return;
    const agents=readArray(agentsKey());agents.unshift({name,prompt,createdAt:new Date().toISOString()});
    const saved=agents.slice(0,30);writeArray(agentsKey(),saved);
    if(auth.currentUser){
      try{
        const headers=await authHeaders();
        const current=await fetch("/api/workspace",{headers});
        const data=current.ok?await current.json():{workspace:{}};
        const response=await fetch("/api/workspace",{method:"PUT",headers,body:JSON.stringify({workspace:{...(data.workspace||{}),customAgents:saved}})});
        if(!response.ok)note("Assistant enregistré sur cet appareil, synchronisation cloud indisponible.");
      }catch{note("Assistant enregistré sur cet appareil. Vérifie ta connexion pour synchroniser.");}
    }
    return openAgents();
  }
});
content.addEventListener("change",async event=>{
  if(event.target.id==="ultimateFile"){
    const file=event.target.files?.[0];if(!file)return;
    $("ultimateFileAnalyze").disabled=true;$("ultimateFilePreview").textContent="Extraction du document…";$("ultimateFileStatus").textContent=file.name;
    try{
      const data=await readFile(file);lastFileText=data.text||"";lastFileName=file.name;
      if(!lastFileText.trim())throw new Error("Aucun texte lisible dans ce document.");
      $("ultimateFilePreview").textContent=lastFileText.slice(0,2200)+(lastFileText.length>2200?"\n…":"");
      $("ultimateFileStatus").textContent="Extraction terminée · "+lastFileText.length+" caractères · "+data.type.toUpperCase();
      $("ultimateFileAnalyze").disabled=false;
    }catch(error){lastFileText="";$("ultimateFileStatus").textContent=error.message||"Lecture impossible.";$("ultimateFilePreview").textContent="";}
  }
  if(event.target.id==="ultimateCsv"){
    const file=event.target.files?.[0];if(!file)return;
    if(file.size>FILE_LIMIT){$("ultimateDataStatus").textContent="Limite de 12 Mo.";return;}
    lastFileText=await file.text();lastFileName=file.name;
    const rows=parseCsv(lastFileText),report=dataReport(rows);
    $("ultimateDataReport").textContent=report;
    $("ultimateDataStatus").textContent=rows.length+" lignes reconnues · "+(rows[0]?.length||0)+" colonnes";
    $("ultimateDataAsk").hidden=false;$("ultimateDataDownload").hidden=false;
  }
});
dialog?.addEventListener("click",event=>{if(event.target===dialog)dialog.close();});
