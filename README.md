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
