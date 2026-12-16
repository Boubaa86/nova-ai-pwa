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


## Espace personnel NOVA — quota 500 Mo

Le frontend et les routes authentifiées de l'espace personnel sont ajoutés :
- consultation du quota et de la liste des fichiers ;
- dépôt de fichiers (25 Mo maximum par fichier) ;
- téléchargement et suppression ;
- séparation stricte par UID Firebase, avec les fichiers stockés sous un préfixe propre à chaque compte ;
- quota serveur de 500 Mio par compte, calculé sur les objets existants avant chaque dépôt.

### Activation nécessaire du stockage R2

Le stockage de fichiers n'est pas encore activé sur le compte Cloudflare. L'API Cloudflare a répondu : « Please enable R2 through the Cloudflare Dashboard » (HTTP 403). Tant que R2 n'est pas activé et que le bucket `nova-ai-personal-files` n'est pas créé, l'interface affichera le stockage comme indisponible et aucun fichier ne sera envoyé.

Après activation :
1. Créer le bucket privé `nova-ai-personal-files` (juridiction EU si disponible).
2. Ajouter au Worker `nova-ai-inference` un binding R2 nommé `NOVA_FILES` vers ce bucket.
3. Déployer le code source `cloudflare/worker.js` sur ce Worker, en conservant le secret `NOVA_WORKER_SECRET` et le binding AI existants.
4. Vérifier `/health` : `personalStorageConfigured` doit être `true`.

Ne pas activer de domaine public R2 : les fichiers doivent passer par les routes NOVA authentifiées.


## Connexion et création de compte

L'interface de connexion propose :
- Google via Firebase Authentication (redirection conservée).
- E-mail + mot de passe via Firebase Authentication.
- Création de compte par e-mail.
- Réinitialisation du mot de passe par e-mail.

Dans Firebase Console > Authentication > Sign-in method, le fournisseur **Email/Password** doit être activé pour que l'inscription et la connexion e-mail fonctionnent. Google doit rester activé également.

## Historique sans discussions vides

Une discussion n'est créée qu'au moment où le premier message utilisateur est ajouté. Le bouton « Nouvelle discussion » prépare simplement un écran vide : il ne crée ni entrée d'historique locale ni document Firestore. La synchronisation cloud ne sauvegarde que les conversations contenant au moins un message.


## Espace cloud personnel — Google Drive

L'espace personnel utilise le compte Google de chaque utilisateur et crée un dossier privé **NOVA AI** dans son Drive. L'application demande le scope OAuth `drive.file`, limité aux fichiers et dossiers créés ou ouverts par NOVA. La limite applicative est de 500 Mo par utilisateur et 25 Mo par fichier. Les octets sont transférés directement entre le navigateur et Google Drive ; aucun bucket R2 ni secret Drive n'est stocké sur Render.

**Configuration nécessaire avant utilisation :**
1. Dans Google Cloud Console, sélectionner le projet OAuth associé à Firebase et activer **Google Drive API**.
2. Conserver le fournisseur Google activé dans Firebase Authentication et les domaines NOVA autorisés.
3. Vérifier l'écran de consentement OAuth et que le scope `https://www.googleapis.com/auth/drive.file` est autorisé.
4. Activer aussi le fournisseur **Email/Password** dans Firebase Authentication pour la connexion e-mail.

Après une connexion Google, l'application reçoit un jeton d'accès Drive temporaire. À son expiration ou après rechargement, l'utilisateur doit reconnecter Google Drive. Les fichiers restent dans son compte Drive. La limite de 500 Mo est contrôlée par l'interface NOVA ; elle ne remplace pas le quota global Google Drive et doit être considérée comme une limite applicative.
