const express = require("express");

const CATALOG = [
  { id: "image_creator", name: "Création d’images", description: "Génère des images à partir de tes descriptions.", category: "Création", available: true, badge: "Disponible", action: "Utilise le bouton ✧ près de la zone de message." },
  { id: "personal_cloud", name: "Espace personnel", description: "Accède à tes fichiers privés dans ton Google Drive.", category: "Fichiers", available: true, badge: "Disponible", action: "Ouvre « Mon espace personnel » dans le menu." },
  { id: "web_search", name: "Recherche Web", description: "Recherche des informations récentes sur Internet et cite les sources.", category: "Recherche", available: false, badge: "Bientôt", action: "Le fournisseur de recherche doit encore être connecté." },
  { id: "file_analysis", name: "Analyse de fichiers", description: "Résume et analyse les PDF, documents et tableaux.", category: "Fichiers", available: false, badge: "Bientôt", action: "Le moteur d’analyse de fichiers doit encore être construit." },
  { id: "code_interpreter", name: "Analyse de données & code", description: "Exécute des calculs et analyse des données dans un environnement isolé.", category: "Développement", available: false, badge: "Bientôt", action: "Un environnement d’exécution isolé doit encore être configuré." },
  { id: "weather", name: "Météo", description: "Consulte les conditions et prévisions météo.", category: "Informations", available: false, badge: "Bientôt", action: "Le fournisseur météo doit encore être connecté." },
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
