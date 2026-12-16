const express = require("express");

const CATALOG = [
  { id: "image_creator", name: "Création d’images", description: "Génère des images à partir de tes descriptions.", category: "Création", available: true, badge: "Disponible", action: "Utilise le bouton ✧ près de la zone de message." },
  { id: "personal_cloud", name: "Espace personnel", description: "Accède à tes fichiers privés dans ton Google Drive.", category: "Fichiers", available: true, badge: "Disponible", action: "Ouvre « Mon espace personnel » dans le menu." },
  { id: "web_search", name: "Recherche Web", description: "Recherche des informations récentes sur Internet et cite les sources.", category: "Recherche", available: false, badge: "Bientôt", action: "Le fournisseur de recherche doit encore être connecté." },
  { id: "file_analysis", name: "Analyse de fichiers", description: "Résume et analyse les PDF, documents et tableaux.", category: "Fichiers", available: false, badge: "Bientôt", action: "Le moteur d’analyse de fichiers doit encore être construit." },
  { id: "code_interpreter", name: "Analyse de données & code", description: "Exécute des calculs et analyse des données dans un environnement isolé.", category: "Développement", available: false, badge: "Bientôt", action: "Un environnement d’exécution isolé doit encore être configuré." },
  { id: "weather", name: "Météo", description: "Consulte les conditions et prévisions météo.", category: "Informations", available: false, badge: "Bientôt", action: "Le fournisseur météo doit encore être connecté." }
];

module.exports = function createPluginsRouter({ requireFirebaseUser, db, admin, isFirebaseReady }) {
  const router = express.Router();

  router.get("/", requireFirebaseUser, async (req, res) => {
    try {
      const ref = db().collection("nova_user_plugins").doc(req.user.uid);
      const snapshot = await ref.get();
      const saved = snapshot.exists && Array.isArray(snapshot.data().enabled) ? snapshot.data().enabled : ["image_creator", "personal_cloud"];
      res.set("Cache-Control", "no-store").json({
        plugins: CATALOG.map(plugin => ({ ...plugin, enabled: saved.includes(plugin.id) && plugin.available }))
      });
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
        transaction.set(ref, {
          uid: req.user.uid,
          enabled: [...enabled],
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
      });
      res.set("Cache-Control", "no-store").json({ id: plugin.id, enabled: req.body.enabled });
    } catch (error) {
      console.error("Plugin settings error:", error.message);
      res.status(503).json({ error: "Impossible d’enregistrer ce réglage." });
    }
  });

  return router;
};
