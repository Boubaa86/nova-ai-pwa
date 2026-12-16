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
app.use(express.json({ limit: "32kb" }));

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
    webSearchConfigured: false,
    encyclopediaSearchConfigured: true,
    weatherConfigured: true,
    voiceConfigured: false,
    fileAnalysisConfigured: false
  });
});


function requireEnabledPlugin(pluginId) {
  return async (req, res, next) => {
    try {
      const ref = db().collection("nova_user_plugins").doc(req.user.uid);
      const snapshot = await ref.get();
      const enabled = snapshot.exists && Array.isArray(snapshot.data().enabled)
        ? snapshot.data().enabled
        : ["image_creator", "personal_cloud"];
      if (!enabled.includes(pluginId)) return res.status(403).json({ error: "Ce plugin est désactivé dans ton Centre de plugins." });
      next();
    } catch (error) {
      console.error("Plugin permission check error:", error.message);
      res.status(503).json({ error: "Impossible de vérifier les autorisations du plugin." });
    }
  };
}

app.post("/api/generate", requireFirebaseUser, requireEnabledPlugin("image_creator"), async (req, res) => {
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
      return { id: data.id, title: data.title, messages: data.messages || [], updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() || null };
    }).sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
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
    await ref.set({ uid: req.user.uid, id, title, messages: cleanMessages, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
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

// NOVA Agent v0.1 : planificateur de missions avec validation humaine.
 // Cette première version prépare un plan ; elle n'exécute aucune action externe automatiquement.
app.post("/api/agent/plan", requireFirebaseUser, async (req, res) => {
  const task = typeof req.body.task === "string" ? req.body.task.trim() : "";
  if (!task) return res.status(400).json({ error: "Décris la mission à préparer." });
  if (task.length > 3000) return res.status(413).json({ error: "Mission trop longue (3 000 caractères maximum)." });
  const instruction = [
    "Tu es NOVA Agent, un assistant qui prépare des missions sûres et réalisables.",
    "Ne prétends jamais avoir exécuté une action. Tu ne disposes ici d'aucun outil externe.",
    "Découpe la demande en 3 à 7 étapes concrètes, ordonnées et courtes.",
    "Signale les étapes qui nécessitent une connexion, un paiement, un partage de données ou une action irréversible.",
    "Ne demande jamais de mot de passe, de clé API ou de secret.",
    `Réponds uniquement en JSON valide au format : {"title":"…","summary":"…","steps":[{"title":"…","detail":"…","needsApproval":false}]}` ,
    "Mission de l'utilisateur : " + task
  ].join("\n");
  try {
    const result = await callNova(instruction, "nova-agent-" + String(req.user.uid).slice(0, 40));
    let plan;
    try {
      const raw = result.response.replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
      plan = JSON.parse(raw);
    } catch {
      return res.status(502).json({ error: "Le modèle n'a pas renvoyé un plan structuré. Réessaie avec une mission plus précise." });
    }
    if (!plan || typeof plan.title !== "string" || typeof plan.summary !== "string" || !Array.isArray(plan.steps) || plan.steps.length < 1 || plan.steps.length > 7) {
      return res.status(502).json({ error: "Le plan reçu n'est pas valide." });
    }
    const steps = plan.steps.map(step => ({
      title: String(step.title || "").slice(0, 120),
      detail: String(step.detail || "").slice(0, 500),
      needsApproval: Boolean(step.needsApproval)
    }));
    if (steps.some(step => !step.title || !step.detail)) return res.status(502).json({ error: "Une étape du plan est incomplète." });
    res.set("Cache-Control", "no-store").json({
      title: plan.title.slice(0, 120),
      summary: plan.summary.slice(0, 600),
      steps,
      execution: "manual_approval_required",
      notice: "Plan préparé uniquement : aucune action externe n'a été exécutée."
    });
  } catch (error) {
    console.error("NOVA Agent planning error:", error.message);
    res.status(error.status || 502).json({ error: error.message || "Impossible de préparer cette mission." });
  }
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

app.use("/api/plugins", require("./plugins-router")({ requireFirebaseUser, db, admin, isFirebaseReady: () => firebaseReady }));

app.use(express.static(path.join(ROOT, "public"), { extensions: ["html"] }));
app.get("*", (_req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));

app.listen(PORT, () => console.log("NOVA AI listening on port " + PORT));
