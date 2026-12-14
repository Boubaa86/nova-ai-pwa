# NOVA AI — Progressive Web App

NOVA AI est une application Web installable (PWA), pensée pour mobile. Elle utilise Firebase Authentication pour la connexion Google et un serveur Node.js pour appeler ton API NOVA sans exposer la clé secrète dans le navigateur.

## Déploiement sur Render

1. Dans Render, crée un **New Web Service** et connecte le dépôt `Boubaa86/nova-ai-pwa`.
2. Runtime : **Node**. Build command : `npm install`. Start command : `npm start`.
3. Ajoute les variables d'environnement décrites ci-dessous.
4. Déploie le service.

### Variables d'environnement Render

- `NOVA_API_URL` : URL de base de l'API NOVA (sans `/chat` à la fin).
- `NOVA_API_KEY` : clé secrète utilisée par l'API NOVA dans l'en-tête `X-NOVA-Key`. **Ne la mets jamais dans GitHub ni dans le code du navigateur.**
- `FIREBASE_SERVICE_ACCOUNT_JSON` : JSON complet du compte de service Firebase Admin, copié dans la valeur secrète de Render.

Le serveur appelle `POST {NOVA_API_URL}/chat` avec `{"message":"...","conversation_id":"..." }` et transmet la clé dans `X-NOVA-Key`. Il vérifie d'abord le jeton Firebase de l'utilisateur.

### Firebase

Dans Firebase Console :
1. Authentication → Sign-in method → active **Google**.
2. Authentication → Settings → Authorized domains → ajoute le domaine Render de ton application (ex. `mon-app.onrender.com`).
3. Project settings → Service accounts → Generate new private key. Utilise le JSON obtenu uniquement dans la variable Render `FIREBASE_SERVICE_ACCOUNT_JSON`. Ne le publie jamais.

La configuration Firebase Web dans `public/firebase-config.js` est une configuration client. Elle n'est pas la clé privée du compte de service.

## Fonctionnalités présentes

- Interface responsive sombre/cyan.
- Connexion et déconnexion Google.
- Chat avec l'API NOVA via un proxy serveur.
- Historique local sur l'appareil.
- PWA installable et cache hors ligne des fichiers de l'interface.

L'historique est stocké localement dans le navigateur, pas encore synchronisé entre appareils.
