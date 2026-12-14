const express = require("express");
const helmet = require("helmet");
const admin = require("firebase-admin");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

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

async function requireFirebaseUser(req, res, next) {
  if (!firebaseReady) {
    return res.status(503).json({ error: "Authentification serveur non configurée. Ajoute FIREBASE_SERVICE_ACCOUNT_JSON dans les variables d'environnement." });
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

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    app: "NOVA AI",
    modelConfigured: Boolean(process.env.NOVA_API_URL && process.env.NOVA_API_KEY),
    authenticationConfigured: firebaseReady
  });
});

app.post("/api/chat", requireFirebaseUser, async (req, res) => {
  const message = typeof req.body.message === "string" ? req.body.message.trim() : "";
  if (!message) return res.status(400).json({ error: "Écris un message avant d'envoyer." });
  if (message.length > 8000) return res.status(413).json({ error: "Message trop long (8 000 caractères maximum)." });
  if (!process.env.NOVA_API_URL || !process.env.NOVA_API_KEY) {
    return res.status(503).json({ error: "Le modèle NOVA n'est pas encore relié. Configure NOVA_API_URL et NOVA_API_KEY sur l'hébergement." });
  }
  try {
    const base = process.env.NOVA_API_URL.replace(/\/$/, "");
    const upstream = await fetch(base + "/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-NOVA-Key": process.env.NOVA_API_KEY
      },
      body: JSON.stringify({
        message,
        conversation_id: "nova-web-" + String(req.user.uid).slice(0, 40)
      }),
      signal: AbortSignal.timeout(60000)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return res.status(502).json({ error: data.detail || data.error || "Le serveur NOVA a répondu avec une erreur." });
    }
    const answer = data.response || data.reply || data.message || data.assistant;
    if (typeof answer !== "string") {
      return res.status(502).json({ error: "Réponse NOVA inattendue. Vérifie le format de l'API." });
    }
    res.json({ response: answer, model: data.model || "NOVA MODEL" });
  } catch (error) {
    console.error("NOVA upstream error:", error.message);
    res.status(502).json({ error: "Impossible de joindre le modèle NOVA. Vérifie que son serveur est démarré." });
  }
});

app.use(express.static(path.join(ROOT, "public"), { extensions: ["html"] }));
app.get("*", (_req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));

app.listen(PORT, () => console.log("NOVA AI listening on port " + PORT));