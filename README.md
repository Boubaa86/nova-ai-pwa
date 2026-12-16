# NOVA AI — Progressive Web App + Android

NOVA AI est une application Web mobile et un projet Android compilable automatiquement par GitHub Actions.

## Déploiement Web sur Render

- Build command : `npm install`
- Start command : `npm start`
- `NOVA_API_URL` : URL de base de l'API du modèle NOVA, sans `/chat` à la fin.
- `NOVA_API_KEY` : secret utilisé par l'API du modèle dans l'en-tête `X-NOVA-Key`.
- `FIREBASE_SERVICE_ACCOUNT_JSON` : JSON complet du compte de service Firebase Admin. À conserver uniquement dans les variables secrètes Render, jamais dans GitHub.

Dans Firebase, active Google Authentication et Firestore. Ajoute le domaine Render dans Authentication → Settings → Authorized domains. Le serveur stocke uniquement les empreintes SHA-256 des clés API dans la collection `nova_api_keys`.

## Clés API NOVA

Après connexion Google, ouvre **Obtenir une clé API**. Chaque compte peut avoir une seule clé active. La clé complète n'est affichée qu'une fois ; seul son hash est conservé. La clé peut être révoquée depuis le même panneau.

Exemple :
```bash
curl https://TON-HOTE-NOVA/v1/chat \
  -H "Authorization: Bearer nova_TA_CLE" \
  -H "Content-Type: application/json" \
  -d '{"message":"Bonjour NOVA"}'
```

Limite actuelle : 20 requêtes par jour et par clé. C'est une première protection de base, pas encore une plateforme commerciale avec facturation, quotas personnalisables et surveillance anti-abus.

## APK Android automatique

1. Déploie d'abord le serveur Web sur Render et vérifie que son URL HTTPS fonctionne.
2. Ouvre l'onglet **Actions** du dépôt.
3. Choisis **Build NOVA AI APK** puis **Run workflow**.
4. Saisis l'URL publique Render de NOVA AI.
5. Quand la compilation est terminée, télécharge l'artefact `NOVA-AI-Android-APK`.

L'APK est une coquille Android qui charge le site NOVA hébergé : une connexion Internet est nécessaire. La connexion Google doit être testée dans Android WebView ; si Google bloque la connexion intégrée, une adaptation OAuth native sera nécessaire.

## Sécurité

Ne publie jamais de clé privée, mot de passe, clé de compte de service ou secret de modèle. Les clés API NOVA affichées aux utilisateurs ne sont pas la clé secrète du modèle.


## Fonctionnalités et état réel (mise à jour du 16 décembre 2026)

- Authentification Google via Firebase : intégration présente ; un test de connexion réel dans chaque navigateur/appareil reste nécessaire.
- Chat NOVA : route authentifiée `/api/chat` conservée ; dépend du Worker et du modèle configurés.
- Historique : sauvegarde locale + synchronisation Firestore par compte, jusqu'à 50 conversations côté serveur.
- Gestion de l'historique : recherche, renommage et suppression.
- Clés API : création, consultation et révocation, empreinte SHA-256 conservée côté serveur.
- Création d'images : route serveur présente, mais génération de bout en bout non validée ; l'API de santé la déclare indisponible jusqu'à validation du Worker.
- Recherche Web, voix, analyse de fichiers, projets, assistants personnalisés et automatisations : non déclarés opérationnels tant que leurs intégrations réelles ne sont pas construites et testées.

### API de santé

`GET /api/health` indique la configuration du modèle, de Firebase et les capacités non encore validées. Une valeur de configuration ne garantit pas à elle seule la disponibilité d'un fournisseur distant.

### Sauvegarde avant évolution

La branche `backup/pre-ultimate-upgrade-2026-12-16` conserve le code de production tel qu'il était avant les changements de cette évolution. Les nouveaux changements sont isolés dans `ultimate-phase-1-5` et ne sont pas publiés sur le site tant qu'ils ne sont pas validés.
