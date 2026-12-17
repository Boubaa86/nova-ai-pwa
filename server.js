const express = require("express");
const helmet = require("helmet");
const admin = require("firebase-admin");
const path = require("path");
const crypto = require("crypto");
const { createProxyMiddleware } = require("http-proxy-middleware");

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

// Firebase Auth same-origin reverse proxy.
// Chrome blocks the cross-site storage used by Firebase redirect auth otherwise.
app.use(createProxyMiddleware({
  pathFilter: "/__/auth",
  target: "https://nova-ai-b8bc3.firebaseapp.com",
  changeOrigin: true,
  secure: true,
  xfwd: true
}));

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "5mb" }));

let firebaseReady = false;
try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    firebaseReady = true;
  }
} catch (error) {
  console.error("Firebase Admin configuration error:", error.message);
}

const db = () => admin.firestore();
const keyHash = value => crypto.createHash("sha256").update(value).digest("hex");

async function requireFirebaseUser(req, res, next) {
  if (!firebaseReady) {
    return res.status(503).json({ error: "Authentification serveur non configurée. L'administrateur doit ajouter FIREBASE_SERVICE_ACCOUNT_JSON sur Render." });
  }
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({ error: "Connexion requise." });
  try {
    req.user = await admin.auth().verifyIdToken(token);
    next();
  } catch {
    res.status(401).json({ error: "Session invalide. Reconnecte-toi." });
  }
}

async function callNova(message, conversationId) {
  if (!process.env.NOVA_API_URL || !process.env.NOVA_API_KEY) {
    const error = new Error("Le modèle NOVA n'est pas encore relié. Configure NOVA_API_URL et NOVA_API_KEY sur l'hébergement.");
    error.status = 503;
    throw error;
  }
  const base = process.env.NOVA_API_URL.replace(/\/$/, "");
  const upstream = await fetch(base + "/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-NOVA-Key": process.env.NOVA_API_KEY,
      "bypass-tunnel-reminder": "true"
    },
    body: JSON.stringify({ message, conversation_id: conversationId }),
    signal: AbortSignal.timeout(60000)
  });
  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok) {
    const error = new Error(data.detail || data.error || "Le serveur NOVA a répondu avec une erreur.");
    error.status = upstream.status === 429 ? 429 : (upstream.status >= 500 ? 503 : 502);
    throw error;
  }
  const answer = data.response || data.reply || data.message || data.assistant;
  if (typeof answer !== "string") {
    const error = new Error("Réponse NOVA inattendue. Vérifie le format de l'API.");
    error.status = 502;
    throw error;
  }
  return { response: answer, model: data.model || "NOVA MODEL" };
}

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    app: "NOVA AI",
    modelConfigured: Boolean(process.env.NOVA_API_URL && process.env.NOVA_API_KEY),
    authenticationConfigured: firebaseReady,
    apiKeyServiceConfigured: firebaseReady,
    conversationSyncConfigured: firebaseReady,
    imageGenerationConfigured: Boolean(process.env.NOVA_API_URL && process.env.NOVA_API_KEY),
    imageGenerationEndToEndTested: false,
    webSearchConfigured: Boolean(process.env.TAVILY_API_KEY),
    webSearchMode: process.env.TAVILY_API_KEY ? "tavily" : "wikipedia-fallback",
    voiceConfigured: false,
    fileAnalysisConfigured: Boolean(process.env.NOVA_API_URL && process.env.NOVA_API_KEY),
    workspaceSyncConfigured: firebaseReady
  });
});


app.post("/api/generate", requireFirebaseUser, async (req, res) => {
  const prompt = typeof req.body.prompt === "string" ? req.body.prompt.trim() : "";
  if (!prompt) return res.status(400).json({ error: "Décris l'image à créer." });
  if (prompt.length > 1800) return res.status(413).json({ error: "Description trop longue (1 800 caractères maximum)." });
  if (!process.env.NOVA_API_URL || !process.env.NOVA_API_KEY) return res.status(503).json({ error: "Le service de création d'images n'est pas configuré." });
  try {
    const base = process.env.NOVA_API_URL.replace(/\/$/, "");
    const upstream = await fetch(base + "/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-NOVA-Key": process.env.NOVA_API_KEY },
      body: JSON.stringify({ prompt }),
      signal: AbortSignal.timeout(120000)
    });
    if (!upstream.ok) {
      const data = await upstream.json().catch(() => ({}));
      return res.status(upstream.status).json({ error: data.error || "La création d'image a échoué." });
    }
    const image = Buffer.from(await upstream.arrayBuffer());
    res.set("Content-Type", upstream.headers.get("content-type") || "image/png");
    res.set("Cache-Control", "no-store");
    res.send(image);
  } catch (error) {
    console.error("NOVA image generation error:", error.message);
    res.status(503).json({ error: "Impossible de joindre le générateur d'images." });
  }
});

// Espace personnel NOVA : les octets transitent par le serveur après vérification Firebase.
async function callStorageWorker(req, pathname, options = {}) {
  if (!process.env.NOVA_API_URL || !process.env.NOVA_API_KEY) {
    const error = new Error("Le stockage NOVA n'est pas configuré.");
    error.status = 503; throw error;
  }
  const base = process.env.NOVA_API_URL.replace(/\/$/, "");
  const url = new URL(base + pathname);
  for (const [key, value] of Object.entries(options.query || {})) url.searchParams.set(key, value);
  const headers = {
    "X-NOVA-Key": process.env.NOVA_API_KEY,
    "X-NOVA-User": req.user.uid
  };
  if (options.contentType) headers["Content-Type"] = options.contentType;
  const response = await fetch(url, {
    method: options.method || "GET",
    headers,
    body: options.body,
    signal: AbortSignal.timeout(120000)
  });
  return response;
}
app.get("/api/storage", requireFirebaseUser, async (req, res) => {
  try {
    const upstream = await callStorageWorker(req, "/storage/list");
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) return res.status(upstream.status).json({ error: data.error || "Espace personnel indisponible." });
    res.set("Cache-Control", "no-store").json(data);
  } catch (error) {
    res.status(error.status || 503).json({ error: error.message || "Stockage momentanément indisponible." });
  }
});
app.post("/api/storage/upload", requireFirebaseUser, express.raw({ type: "application/octet-stream", limit: "25mb" }), async (req, res) => {
  const name = String(req.query.name || "").trim().slice(0, 180);
  if (!name || name.includes("/") || name.includes("\\\\") || name === "." || name === "..") {
    return res.status(400).json({ error: "Nom de fichier invalide." });
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: "Fichier vide ou invalide." });
  try {
    const upstream = await callStorageWorker(req, "/storage/upload", {
      method: "POST",
      query: { name },
      contentType: req.headers["content-type"] || "application/octet-stream",
      body: req.body
    });
    const data = await upstream.json().catch(() => ({}));
    res.status(upstream.status).json(data);
  } catch (error) {
    res.status(error.status || 503).json({ error: error.message || "Envoi impossible." });
  }
});
app.get("/api/storage/download/:id", requireFirebaseUser, async (req, res) => {
  if (!/^[a-f0-9-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: "Identifiant de fichier invalide." });
  try {
    const upstream = await callStorageWorker(req, "/storage/download", { query: { id: req.params.id } });
    if (!upstream.ok) {
      const data = await upstream.json().catch(() => ({}));
      return res.status(upstream.status).json({ error: data.error || "Fichier introuvable." });
    }
    res.set("Content-Type", upstream.headers.get("content-type") || "application/octet-stream");
    res.set("Content-Disposition", upstream.headers.get("content-disposition") || "attachment");
    res.set("Cache-Control", "private, no-store");
    const bytes = Buffer.from(await upstream.arrayBuffer());
    res.send(bytes);
  } catch (error) {
    res.status(error.status || 503).json({ error: error.message || "Téléchargement impossible." });
  }
});
app.delete("/api/storage/:id", requireFirebaseUser, async (req, res) => {
  if (!/^[a-f0-9-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: "Identifiant de fichier invalide." });
  try {
    const upstream = await callStorageWorker(req, "/storage/delete", { method: "DELETE", query: { id: req.params.id } });
    const data = await upstream.json().catch(() => ({}));
    res.status(upstream.status).json(data);
  } catch (error) {
    res.status(error.status || 503).json({ error: error.message || "Suppression impossible." });
  }
});

// Conversations synchronisées dans Firestore, isolées par utilisateur Firebase.
app.get("/api/conversations", requireFirebaseUser, async (req, res) => {
  try {
    const snapshot = await db().collection("nova_conversations")
      .where("uid", "==", req.user.uid).limit(50).get();
    const conversations = snapshot.docs.map(doc => {
      const data = doc.data();
      return { id: data.id, title: data.title, messages: data.messages || [], pinned: Boolean(data.pinned), archived: Boolean(data.archived), updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() || null };
    }).sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    res.set("Cache-Control", "no-store");
    res.json({ conversations });
  } catch (error) {
    console.error("Conversation sync read error:", error.message);
    res.status(503).json({ error: "Synchronisation des conversations indisponible." });
  }
});

app.put("/api/conversations/:id", requireFirebaseUser, async (req, res) => {
  const id = String(req.params.id || "");
  const body = req.body || {};
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 80) : "Nouvelle discussion";
  const messages = body.messages;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return res.status(400).json({ error: "Identifiant de conversation invalide." });
  if (!Array.isArray(messages) || messages.length > 200) return res.status(400).json({ error: "Historique invalide ou trop long." });
  const cleanMessages = [];
  for (const item of messages) {
    if (!item || !["user", "assistant"].includes(item.role) || typeof item.text !== "string" || item.text.length > 8000) {
      return res.status(400).json({ error: "Un message de la conversation est invalide." });
    }
    cleanMessages.push({ role: item.role, text: item.text, createdAt: typeof item.createdAt === "string" ? item.createdAt.slice(0, 40) : null });
  }
  try {
    const ref = db().collection("nova_conversations").doc(req.user.uid + "_" + id);
    await ref.set({ uid: req.user.uid, id, title, messages: cleanMessages, pinned: Boolean(body.pinned), archived: Boolean(body.archived), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    res.json({ saved: true, id });
  } catch (error) {
    console.error("Conversation sync write error:", error.message);
    res.status(503).json({ error: "Impossible de sauvegarder cette conversation." });
  }
});

app.delete("/api/conversations/:id", requireFirebaseUser, async (req, res) => {
  const id = String(req.params.id || "");
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return res.status(400).json({ error: "Identifiant de conversation invalide." });
  try {
    await db().collection("nova_conversations").doc(req.user.uid + "_" + id).delete();
    res.json({ deleted: true });
  } catch (error) {
    console.error("Conversation delete error:", error.message);
    res.status(503).json({ error: "Impossible de supprimer cette conversation." });
  }
});

// Recherche Web gratuite de secours, utilisée si Tavily n'est pas configuré.
function decodeSearchHtml(value) {
  return String(value || "").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'")
    .replace(/&lt;/g,"<").replace(/&gt;/g,">")
    .replace(/&#x([0-9a-f]+);/gi,(_m,n)=>String.fromCodePoint(parseInt(n,16)))
    .replace(/&#(\d+);/g,(_m,n)=>String.fromCodePoint(Number(n)));
}
function stripSearchHtml(value) { return decodeSearchHtml(String(value || "").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim()); }
async function searchDuckDuckGo(query, limit=8) {
  const response=await fetch("https://html.duckduckgo.com/html/?q="+encodeURIComponent(query),{
    headers:{"User-Agent":"Mozilla/5.0 (compatible; NOVA-AI/1.0)"},signal:AbortSignal.timeout(12000)
  });
  if(!response.ok)throw new Error("Recherche Web indisponible ("+response.status+").");
  const html=await response.text();
  const anchors=[...html.matchAll(/<a\b[^>]*class=["'][^"']*result__a[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  const results=[];
  for(const match of anchors){
    try{
      let href=decodeSearchHtml(match[1]);if(href.startsWith("//"))href="https:"+href;
      let target=new URL(href);
      if(target.hostname.endsWith("duckduckgo.com")&&target.searchParams.has("uddg"))target=new URL(target.searchParams.get("uddg"));
      if(!["http:","https:"].includes(target.protocol)||/duckduckgo\.com$/i.test(target.hostname))continue;
      const offset=(match.index||0)+match[0].length,tail=html.slice(offset,offset+1800);
      const snippet=tail.match(/<(?:a|div|td)[^>]*class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|td)>/i);
      results.push({title:stripSearchHtml(match[2]).slice(0,240),url:target.toString(),snippet:stripSearchHtml(snippet?.[1]||"").slice(0,1000)});
      if(results.length>=limit)break;
    }catch{}
  }
  return results;
}

// Recherche intégrée : Tavily si configuré, DuckDuckGo gratuit en secours, puis Wikipédia.
app.post("/api/search", requireFirebaseUser, async (req, res) => {
  const query = typeof req.body.query === "string" ? req.body.query.trim().slice(0, 400) : "";
  const deep = Boolean(req.body.deep);
  if (!query) return res.status(400).json({ error: "Écris une question de recherche." });
  try {
    if (process.env.TAVILY_API_KEY) {
      const upstream = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: process.env.TAVILY_API_KEY,
          query,
          search_depth: deep ? "advanced" : "basic",
          include_answer: true,
          include_raw_content: false,
          max_results: deep ? 10 : 6
        }),
        signal: AbortSignal.timeout(20000)
      });
      const data = await upstream.json().catch(() => ({}));
      if (!upstream.ok) throw new Error(data.detail || data.error || "Le moteur de recherche a refusé la demande.");
      return res.set("Cache-Control", "no-store").json({
        mode: "web",
        answer: data.answer || "",
        results: (data.results || []).map(item => ({
          title: String(item.title || "").slice(0, 240),
          url: String(item.url || ""),
          snippet: String(item.content || "").slice(0, 1200),
          score: Number(item.score || 0)
        }))
      });
    }
    try {
      const queries = deep ? [query, query + " sources officielles", query + " études"] : [query];
      const pages = await Promise.all(queries.map(q => searchDuckDuckGo(q, deep ? 5 : 8).catch(() => [])));
      const unique = new Map();
      pages.forEach(page => page.forEach(item => { if (!unique.has(item.url)) unique.set(item.url,item); }));
      const webResults = [...unique.values()].slice(0, deep ? 12 : 8);
      if (webResults.length) {
        return res.set("Cache-Control","no-store").json({
          mode:"web-free", answer:"", results:webResults,
          notice:"Recherche Web gratuite DuckDuckGo. Les extraits sont des aperçus : ouvre les pages originales pour vérifier."
        });
      }
    } catch (searchError) { console.warn("NOVA free web search fallback:",searchError.message); }
    const url = new URL("https://en.wikipedia.org/w/api.php");
    url.search = new URLSearchParams({
      action: "query", list: "search", srsearch: query, format: "json",
      origin: "*", srlimit: deep ? "10" : "6"
    }).toString();
    const upstream = await fetch(url, {
      headers: { "User-Agent": "NOVA-AI/1.0 (integrated-search)" },
      signal: AbortSignal.timeout(15000)
    });
    if (!upstream.ok) throw new Error("La recherche encyclopédique est momentanément indisponible.");
    const data = await upstream.json();
    const results = (data.query?.search || []).map(item => ({
      title: String(item.title || ""),
      url: "https://en.wikipedia.org/?curid=" + encodeURIComponent(item.pageid),
      snippet: String(item.snippet || "").replace(/<[^>]*>/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    }));
    res.set("Cache-Control", "no-store").json({
      mode: "encyclopedia",
      answer: "",
      results,
      notice: "Recherche encyclopédique Wikipédia. Pour une recherche Web générale, configure TAVILY_API_KEY dans les variables secrètes Render."
    });
  } catch (error) {
    console.error("NOVA search error:", error.message);
    res.status(503).json({ error: error.message || "Recherche indisponible." });
  }
});

// Données de travail synchronisées par compte (assistants personnalisés, options de l'espace).
app.get("/api/workspace", requireFirebaseUser, async (req, res) => {
  try {
    const doc = await db().collection("nova_workspaces").doc(req.user.uid).get();
    res.set("Cache-Control", "no-store").json({ workspace: doc.exists ? (doc.data().workspace || {}) : {} });
  } catch (error) {
    console.error("Workspace read error:", error.message);
    res.status(503).json({ error: "Espace de travail indisponible." });
  }
});
app.put("/api/workspace", requireFirebaseUser, async (req, res) => {
  const workspace = req.body?.workspace;
  if (!workspace || typeof workspace !== "object" || Array.isArray(workspace) || JSON.stringify(workspace).length > 150000) {
    return res.status(400).json({ error: "Données de l'espace invalides ou trop volumineuses." });
  }
  try {
    await db().collection("nova_workspaces").doc(req.user.uid).set({
      workspace,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    res.json({ saved: true });
  } catch (error) {
    console.error("Workspace write error:", error.message);
    res.status(503).json({ error: "Impossible de sauvegarder l'espace de travail." });
  }
});


// Liens de partage en lecture seule. La personne qui possède le lien peut consulter la copie.
app.post("/api/share", requireFirebaseUser, async (req,res) => {
  const id=String(req.body?.id||"");
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(id))return res.status(400).json({error:"Identifiant de discussion invalide."});
  try{
    const source=await db().collection("nova_conversations").doc(req.user.uid+"_"+id).get();
    if(!source.exists||source.data().uid!==req.user.uid)return res.status(404).json({error:"Discussion introuvable."});
    const data=source.data(),safeMessages=[];let total=0;
    for(const item of (Array.isArray(data.messages)?data.messages:[]).slice(-160).reverse()){
      if(!item||!["user","assistant"].includes(item.role)||typeof item.text!=="string")continue;
      const text=item.text.slice(0,6000);if(total+text.length>500000)continue;
      safeMessages.push({role:item.role,text});total+=text.length;
    }
    safeMessages.reverse();
    const token=crypto.randomBytes(18).toString("base64url");
    await db().collection("nova_shared_conversations").doc(token).create({
      uid:req.user.uid,conversationId:id,title:String(data.title||"Discussion NOVA").slice(0,80),
      messages:safeMessages,createdAt:admin.firestore.FieldValue.serverTimestamp(),
      expiresAt:new Date(Date.now()+90*24*60*60*1000)
    });
    res.status(201).json({token,url:"/share/"+token,expiresInDays:90});
  }catch(error){console.error("Conversation share create error:",error.message);res.status(503).json({error:"Impossible de créer le lien de partage."});}
});
app.get("/api/share/:token", async (req,res) => {
  const token=String(req.params.token||"");
  if(!/^[A-Za-z0-9_-]{20,40}$/.test(token))return res.status(404).json({error:"Lien de partage invalide."});
  try{
    const doc=await db().collection("nova_shared_conversations").doc(token).get();
    if(!doc.exists)return res.status(404).json({error:"Ce lien de partage n'existe plus."});
    const data=doc.data();
    if(data.expiresAt?.toDate?.()&&data.expiresAt.toDate().getTime()<Date.now())return res.status(410).json({error:"Ce lien de partage a expiré."});
    res.set("Cache-Control","no-store");res.set("X-Robots-Tag","noindex, nofollow");
    res.json({title:String(data.title||"Discussion partagée"),messages:Array.isArray(data.messages)?data.messages:[],expiresAt:data.expiresAt?.toDate?.()?.toISOString?.()||null});
  }catch(error){console.error("Conversation share read error:",error.message);res.status(503).json({error:"Le partage est momentanément indisponible."});}
});
app.delete("/api/share/:token", requireFirebaseUser, async (req,res) => {
  const token=String(req.params.token||"");
  if(!/^[A-Za-z0-9_-]{20,40}$/.test(token))return res.status(404).json({error:"Lien de partage invalide."});
  try{
    const ref=db().collection("nova_shared_conversations").doc(token),doc=await ref.get();
    if(!doc.exists)return res.status(404).json({error:"Lien introuvable."});
    if(doc.data().uid!==req.user.uid)return res.status(403).json({error:"Tu ne peux révoquer que tes propres liens."});
    await ref.delete();res.json({revoked:true});
  }catch(error){console.error("Conversation share revoke error:",error.message);res.status(503).json({error:"Impossible de révoquer ce lien."});}
});

app.post("/api/chat", requireFirebaseUser, async (req, res) => {
  const message = typeof req.body.message === "string" ? req.body.message.trim() : "";
  if (!message) return res.status(400).json({ error: "Écris un message avant d'envoyer." });
  if (message.length > 8000) return res.status(413).json({ error: "Message trop long (8 000 caractères maximum)." });
  try {
    const result = await callNova(message, "nova-web-" + String(req.user.uid).slice(0, 40));
    res.json(result);
  } catch (error) {
    console.error("NOVA upstream error:", error.message);
    res.status(error.status || 502).json({ error: error.message || "Impossible de joindre NOVA." });
  }
});

// Une seule clé active par compte. La clé complète n'est montrée qu'une fois;
// seule son empreinte SHA-256 est conservée dans Firestore.
app.post("/api/keys", requireFirebaseUser, async (req, res) => {
  if (!firebaseReady) return res.status(503).json({ error: "Le service de clés API n'est pas configuré." });
  try {
    const existing = await db().collection("nova_api_keys").where("uid", "==", req.user.uid).limit(20).get();
    if (existing.docs.some(doc => doc.data().active)) return res.status(409).json({ error: "Tu as déjà une clé active. Révoque-la avant d'en créer une nouvelle." });
    const rawKey = "nova_" + crypto.randomBytes(32).toString("base64url");
    const hash = keyHash(rawKey);
    await db().collection("nova_api_keys").doc(hash).create({
      uid: req.user.uid,
      prefix: rawKey.slice(0, 13),
      active: true,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });
    res.status(201).json({ apiKey: rawKey, prefix: rawKey.slice(0, 13), message: "Copie cette clé maintenant. Elle ne sera plus affichée." });
  } catch (error) {
    console.error("API key creation error:", error.message);
    res.status(500).json({ error: "Impossible de créer la clé API pour le moment." });
  }
});

app.get("/api/keys", requireFirebaseUser, async (req, res) => {
  if (!firebaseReady) return res.status(503).json({ error: "Le service de clés API n'est pas configuré." });
  try {
    const snapshot = await db().collection("nova_api_keys").where("uid", "==", req.user.uid).limit(20).get();
    const active = snapshot.docs.find(doc => doc.data().active);
    res.json({ active: Boolean(active), prefix: active ? active.data().prefix : null });
  } catch {
    res.status(500).json({ error: "Impossible de consulter tes clés API." });
  }
});

app.delete("/api/keys", requireFirebaseUser, async (req, res) => {
  if (!firebaseReady) return res.status(503).json({ error: "Le service de clés API n'est pas configuré." });
  try {
    const snapshot = await db().collection("nova_api_keys").where("uid", "==", req.user.uid).limit(100).get();
    const activeDocs = snapshot.docs.filter(doc => doc.data().active);
    const batch = db().batch();
    activeDocs.forEach(doc => batch.update(doc.ref, { active: false, revokedAt: admin.firestore.FieldValue.serverTimestamp() }));
    await batch.commit();
    res.json({ revoked: activeDocs.length });
  } catch {
    res.status(500).json({ error: "Impossible de révoquer la clé API." });
  }
});

// API publique pour les développeurs. Authentification par clé NOVA personnelle.
app.post("/v1/chat", async (req, res) => {
  if (!firebaseReady) return res.status(503).json({ error: "API key service is not configured." });
  const header = req.headers.authorization || "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!supplied.startsWith("nova_")) return res.status(401).json({ error: "Missing or invalid NOVA API key." });
  try {
    const snapshot = await db().collection("nova_api_keys").doc(keyHash(supplied)).get();
    if (!snapshot.exists || !snapshot.data().active) return res.status(401).json({ error: "Invalid or revoked NOVA API key." });
    const message = typeof req.body.message === "string" ? req.body.message.trim() : "";
    if (!message) return res.status(400).json({ error: "message is required." });
    if (message.length > 8000) return res.status(413).json({ error: "message exceeds 8000 characters." });
    // Basic daily safety quota: 20 requests per issued API key.
    const day = new Date().toISOString().slice(0, 10);
    const usageRef = db().collection("nova_api_usage").doc(keyHash(supplied) + "_" + day);
    const withinQuota = await db().runTransaction(async transaction => {
      const usage = await transaction.get(usageRef);
      const count = usage.exists ? Number(usage.data().count || 0) : 0;
      if (count >= 20) return false;
      transaction.set(usageRef, { count: count + 1, uid: snapshot.data().uid, day });
      return true;
    });
    if (!withinQuota) return res.status(429).json({ error: "Daily API quota reached (20 requests). Try again tomorrow." });
    const result = await callNova(message, "nova-api-" + snapshot.data().uid.slice(0, 40));
    res.json(result);
  } catch (error) {
    console.error("Public API error:", error.message);
    res.status(error.status || 502).json({ error: error.message || "NOVA API error." });
  }
});

app.use(express.static(path.join(ROOT, "public"), { extensions: ["html"] }));
app.get("/share/:token", (_req,res) => res.sendFile(path.join(ROOT,"public","share.html")));
app.get("*", (_req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));

app.listen(PORT, () => console.log("NOVA AI listening on port " + PORT));
