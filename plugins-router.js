const express = require("express");

const CATALOG = [
  { id: "image_creator", name: "Création d’images", description: "Génère des images à partir de tes descriptions.", category: "Création", available: true, badge: "Disponible", action: "Utilise le bouton ✧ près de la zone de message." },
  { id: "personal_cloud", name: "Espace personnel", description: "Accède à tes fichiers privés dans ton Google Drive.", category: "Fichiers", available: true, badge: "Disponible", action: "Ouvre « Mon espace personnel » dans le menu." },
  { id: "web_search", name: "Recherche encyclopédique", description: "Recherche des articles de référence sur Wikipédia et affiche les liens des sources.", category: "Recherche", available: true, badge: "Disponible", action: "Active ce plugin puis lance une recherche ci-dessous." },
  { id: "file_analysis", name: "Analyse de fichiers", description: "Résume et analyse les PDF, documents et tableaux.", category: "Fichiers", available: false, badge: "Bientôt", action: "Le moteur d’analyse de fichiers doit encore être construit." },
  { id: "code_interpreter", name: "Analyse de données & code", description: "Exécute des calculs et analyse des données dans un environnement isolé.", category: "Développement", available: false, badge: "Bientôt", action: "Un environnement d’exécution isolé doit encore être configuré." },
  { id: "weather", name: "Météo", description: "Consulte la température actuelle et les conditions météo d’une ville.", category: "Informations", available: true, badge: "Disponible", action: "Active ce plugin puis cherche une ville ci-dessous." },
  { id: "nova_agent", name: "NOVA Agent", description: "Planifie une mission en plusieurs étapes et utilise des outils autorisés pour la réaliser.", category: "Agents", available: false, badge: "En préparation", action: "Le moteur d’agent et les autorisations d’actions doivent être construits." },
  { id: "voice_advanced", name: "Mode vocal avancé", description: "Discute oralement avec NOVA avec transcription et réponses vocales.", category: "Audio", available: false, badge: "En préparation", action: "La capture audio, la transcription et la synthèse vocale doivent être connectées." },
  { id: "video_vision", name: "Analyse vidéo", description: "Envoie une vidéo pour obtenir un résumé et une analyse de ses scènes.", category: "Multimédia", available: false, badge: "En préparation", action: "L’import vidéo et le moteur d’analyse multimodale doivent être construits." },
  { id: "deep_research", name: "Recherche approfondie", description: "Compare plusieurs sources et prépare un rapport avec références.", category: "Recherche", available: false, badge: "En préparation", action: "La recherche multi-étapes et la vérification des sources doivent être connectées." },
  { id: "nova_studio", name: "NOVA Studio", description: "Travaille avec NOVA dans un espace partagé pour rédiger, coder et modifier des documents.", category: "Création", available: false, badge: "En préparation", action: "L’éditeur de documents et de code doit être développé." },
  { id: "assistant_builder", name: "Créateur d’assistants", description: "Crée des assistants personnalisés avec instructions et outils autorisés.", category: "Personnalisation", available: false, badge: "En préparation", action: "Le constructeur, le stockage et l’exécution des assistants personnalisés doivent être développés." },
  { id: "smart_memory", name: "Mémoire intelligente", description: "Gère les informations utiles que NOVA peut retenir, avec contrôle et suppression par l’utilisateur.", category: "Personnalisation", available: false, badge: "En préparation", action: "La mémoire persistante et ses contrôles de confidentialité doivent être développés." },
  { id: "scheduled_tasks", name: "Tâches programmées", description: "Programme des rappels et des recherches récurrentes.", category: "Productivité", available: false, badge: "En préparation", action: "Le planificateur et le système de notifications doivent être configurés." },
  { id: "data_analysis", name: "Analyse de données", description: "Analyse des fichiers CSV et Excel, effectue des calculs et crée des graphiques.", category: "Données", available: false, badge: "En préparation", action: "L’import sécurisé et l’environnement d’analyse doivent être construits." },
  { id: "learning_mode", name: "Mode apprentissage", description: "Propose des explications progressives, des exercices et des indices adaptés au niveau.", category: "Éducation", available: false, badge: "En préparation", action: "Le parcours pédagogique interactif doit être développé." }
];

module.exports = function createPluginsRouter({ requireFirebaseUser, db, admin }) {
  const router = express.Router();

  async function requirePlugin(req, res, pluginId) {
    try {
      const snapshot = await db().collection("nova_user_plugins").doc(req.user.uid).get();
      const enabled = snapshot.exists && Array.isArray(snapshot.data().enabled)
        ? snapshot.data().enabled : ["image_creator", "personal_cloud"];
      if (!enabled.includes(pluginId)) {
        res.status(403).json({ error: "Active d’abord ce plugin dans le catalogue NOVA." });
        return false;
      }
      return true;
    } catch (error) {
      console.error("Plugin permission check error:", error.message);
      res.status(503).json({ error: "Impossible de vérifier les autorisations du plugin." });
      return false;
    }
  }

  router.get("/search", requireFirebaseUser, async (req, res) => {
    const query = String(req.query.q || "").trim().slice(0, 120);
    if (!query) return res.status(400).json({ error: "Entre un sujet à rechercher." });
    if (!(await requirePlugin(req, res, "web_search"))) return;
    try {
      const url = new URL("https://fr.wikipedia.org/w/api.php");
      url.search = new URLSearchParams({ action:"query", list:"search", srsearch:query, srlimit:"5", format:"json", origin:"*" }).toString();
      const upstream = await fetch(url, { headers: { "User-Agent": "NOVA-AI/1.0 (encyclopedia search)" }, signal: AbortSignal.timeout(12000) });
      if (!upstream.ok) throw new Error("Le service encyclopédique ne répond pas.");
      const data = await upstream.json();
      const results = (data.query?.search || []).map(item => ({
        title: String(item.title || ""),
        snippet: String(item.snippet || "").replace(/<[^>]*>/g, "").replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, "&"),
        url: "https://fr.wikipedia.org/?curid=" + encodeURIComponent(item.pageid)
      }));
      res.set("Cache-Control", "no-store").json({ query, results, source: "Wikipédia (fr)" });
    } catch (error) {
      console.error("NOVA encyclopedia search:", error.message);
      res.status(503).json({ error: "Recherche indisponible pour le moment." });
    }
  });

  router.get("/weather", requireFirebaseUser, async (req, res) => {
    const city = String(req.query.city || "").trim().slice(0, 100);
    if (!city) return res.status(400).json({ error: "Entre le nom d’une ville." });
    if (!(await requirePlugin(req, res, "weather"))) return;
    try {
      const geoUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
      geoUrl.search = new URLSearchParams({ name:city, count:"1", language:"fr", format:"json" }).toString();
      const geoResponse = await fetch(geoUrl, { signal: AbortSignal.timeout(10000) });
      if (!geoResponse.ok) throw new Error("Géolocalisation indisponible.");
      const geo = await geoResponse.json();
      const place = geo.results?.[0];
      if (!place) return res.status(404).json({ error: "Ville introuvable. Vérifie l’orthographe." });
      const forecastUrl = new URL("https://api.open-meteo.com/v1/forecast");
      forecastUrl.search = new URLSearchParams({ latitude:String(place.latitude), longitude:String(place.longitude), current:"temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m", timezone:"auto" }).toString();
      const forecastResponse = await fetch(forecastUrl, { signal: AbortSignal.timeout(10000) });
      if (!forecastResponse.ok) throw new Error("Prévisions indisponibles.");
      const forecast = await forecastResponse.json();
      const current = forecast.current || {};
      const descriptions = {0:"Ciel dégagé",1:"Principalement dégagé",2:"Partiellement nuageux",3:"Couvert",45:"Brouillard",48:"Brouillard givrant",51:"Bruine légère",53:"Bruine modérée",55:"Bruine dense",61:"Pluie faible",63:"Pluie modérée",65:"Forte pluie",71:"Neige faible",73:"Neige modérée",75:"Forte neige",80:"Averses faibles",81:"Averses modérées",82:"Fortes averses",95:"Orage"};
      res.set("Cache-Control", "no-store").json({
        city: place.name, region: place.admin1 || place.country || "", temperature: current.temperature_2m,
        feelsLike: current.apparent_temperature, humidity: current.relative_humidity_2m,
        wind: current.wind_speed_10m, description: descriptions[current.weather_code] || "Conditions variables",
        time: current.time, source: "Open-Meteo"
      });
    } catch (error) {
      console.error("NOVA weather plugin:", error.message);
      res.status(503).json({ error: "Météo indisponible pour le moment." });
    }
  });

  router.get("/", requireFirebaseUser, async (req, res) => {
    try {
      const ref = db().collection("nova_user_plugins").doc(req.user.uid);
      const snapshot = await ref.get();
      const saved = snapshot.exists && Array.isArray(snapshot.data().enabled) ? snapshot.data().enabled : ["image_creator", "personal_cloud"];
      res.set("Cache-Control", "no-store").json({ plugins: CATALOG.map(plugin => ({ ...plugin, enabled: saved.includes(plugin.id) && plugin.available })) });
    } catch (error) {
      console.error("Plugin catalog error:", error.message);
      res.status(503).json({ error: "Impossible de charger le catalogue de plugins." });
    }
  });
  router.put("/:id", requireFirebaseUser, async (req, res) => {
    const plugin = CATALOG.find(item => item.id === req.params.id);
    if (!plugin) return res.status(404).json({ error: "Plugin inconnu." });
    if (!plugin.available) return res.status(409).json({ error: "Ce plugin n’est pas encore disponible." });
    if (typeof req.body.enabled !== "boolean") return res.status(400).json({ error: "Le paramètre enabled doit être vrai ou faux." });
    try {
      const ref = db().collection("nova_user_plugins").doc(req.user.uid);
      await db().runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        const saved = snapshot.exists && Array.isArray(snapshot.data().enabled) ? snapshot.data().enabled : ["image_creator", "personal_cloud"];
        const enabled = new Set(saved);
        if (req.body.enabled) enabled.add(plugin.id); else enabled.delete(plugin.id);
        transaction.set(ref, { uid: req.user.uid, enabled: [...enabled], updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      });
      res.set("Cache-Control", "no-store").json({ id: plugin.id, enabled: req.body.enabled });
    } catch (error) {
      console.error("Plugin settings error:", error.message);
      res.status(503).json({ error: "Impossible d’enregistrer ce réglage." });
    }
  });
  return router;
};
