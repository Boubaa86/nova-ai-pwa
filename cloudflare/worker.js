const FALLBACK_MODEL = "@cf/zai-org/glm-4.7-flash";
const PERSONAL_MODEL = "@cf/mistral/mistral-7b-instruct-v0.2-lora";
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const STORAGE_QUOTA = 500 * 1024 * 1024;
const MAX_FILE_SIZE = 25 * 1024 * 1024;
const SYSTEM_PROMPT = "Tu es NOVA, un assistant IA précis, pédagogique et honnête. Tu réponds toujours en français, avec des explications adaptées à la question. Tu distingues les faits des hypothèses, tu n'inventes pas de sources et tu reconnais clairement tes limites.";
function authorized(request, env) { return Boolean(env.NOVA_WORKER_SECRET && (request.headers.get("X-NOVA-Key") || "") === env.NOVA_WORKER_SECRET); }
function storageUser(request, env) {
  const uid = request.headers.get("X-NOVA-User") || "";
  if (!authorized(request, env) || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return null;
  return uid;
}
function jsonError(message, status) { return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } }); }
async function listUserFiles(bucket, uid) {
  const prefix = uid + "/";
  let cursor;
  let used = 0;
  const files = [];
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    for (const object of page.objects) {
      used += object.size || 0;
      files.push({
        id: object.key.slice(prefix.length),
        name: object.customMetadata?.name || object.key.slice(prefix.length),
        size: object.size || 0,
        uploadedAt: object.uploaded?.toISOString?.() || null
      });
    }
    cursor = page.truncated ? page.cursor : undefined;
    if (files.length > 10000) throw new Error("Trop de fichiers pour effectuer le calcul de quota.");
  } while (cursor);
  return { files, used };
}
async function handleStorage(request, env, url) {
  const uid = storageUser(request, env);
  if (!uid) return jsonError("Accès refusé.", 401);
  if (!env.NOVA_FILES) return jsonError("Le stockage cloud n'est pas encore activé sur NOVA.", 503);
  try {
    if (request.method === "GET" && url.pathname === "/storage/list") {
      const { files, used } = await listUserFiles(env.NOVA_FILES, uid);
      files.sort((a, b) => String(b.uploadedAt || "").localeCompare(String(a.uploadedAt || "")));
      return Response.json({ files, used, quota: STORAGE_QUOTA, available: Math.max(0, STORAGE_QUOTA - used) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (request.method === "POST" && url.pathname === "/storage/upload") {
      const name = (url.searchParams.get("name") || "").trim();
      if (!name || name.length > 180 || /[\\/\u0000-\u001f]/.test(name) || name === "." || name === "..") return jsonError("Nom de fichier invalide.", 400);
      const contentType = request.headers.get("Content-Type") || "application/octet-stream";
      const data = await request.arrayBuffer();
      if (!data.byteLength) return jsonError("Le fichier est vide.", 400);
      if (data.byteLength > MAX_FILE_SIZE) return jsonError("Un fichier ne peut pas dépasser 25 Mo.", 413);
      const { used } = await listUserFiles(env.NOVA_FILES, uid);
      if (used + data.byteLength > STORAGE_QUOTA) return jsonError("Ton espace de 500 Mo est plein. Supprime des fichiers pour continuer.", 413);
      const id = crypto.randomUUID();
      await env.NOVA_FILES.put(uid + "/" + id, data, {
        httpMetadata: { contentType },
        customMetadata: { name }
      });
      return Response.json({ uploaded: true, id, name, size: data.byteLength, used: used + data.byteLength, quota: STORAGE_QUOTA });
    }
    if (request.method === "GET" && url.pathname === "/storage/download") {
      const id = url.searchParams.get("id") || "";
      if (!/^[a-f0-9-]{36}$/i.test(id)) return jsonError("Identifiant invalide.", 400);
      const object = await env.NOVA_FILES.get(uid + "/" + id);
      if (!object) return jsonError("Fichier introuvable.", 404);
      const name = object.customMetadata?.name || "fichier";
      const safeAscii = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "fichier";
      return new Response(object.body, {
        headers: {
          "Content-Type": object.httpMetadata?.contentType || "application/octet-stream",
          "Content-Disposition": "attachment; filename=\"" + safeAscii + "\"; filename*=UTF-8''" + encodeURIComponent(name),
          "Cache-Control": "private, no-store"
        }
      });
    }
    if (request.method === "DELETE" && url.pathname === "/storage/delete") {
      const id = url.searchParams.get("id") || "";
      if (!/^[a-f0-9-]{36}$/i.test(id)) return jsonError("Identifiant invalide.", 400);
      await env.NOVA_FILES.delete(uid + "/" + id);
      return Response.json({ deleted: true });
    }
    return jsonError("Route de stockage introuvable.", 404);
  } catch (error) {
    return jsonError("Erreur du stockage : " + String(error?.message || "inconnue").slice(0, 180), 503);
  }
}
export default {
 async fetch(request, env) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/storage/")) return handleStorage(request, env, url);
  const model = env.NOVA_MODEL_ID || (env.NOVA_LORA_NAME ? PERSONAL_MODEL : FALLBACK_MODEL);
  if (request.method === "GET" && url.pathname === "/health") return Response.json({status:"ok",service:"NOVA AI inference",model,imageModel:IMAGE_MODEL,imageGeneration:true,personalized:Boolean(env.NOVA_LORA_NAME),personalStorageConfigured:Boolean(env.NOVA_FILES),personalStorageQuota:STORAGE_QUOTA});
  if (request.method !== "POST" || !["/chat","/generate"].includes(url.pathname)) return Response.json({error:"Not found"},{status:404});
  if (!authorized(request,env)) return Response.json({error:"Unauthorized"},{status:401});
  let body; try { body = await request.json(); } catch { return Response.json({error:"Requête JSON invalide."},{status:400}); }
  if (url.pathname === "/generate") {
   const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
   if (!prompt) return Response.json({error:"Décris l'image à créer."},{status:400});
   if (prompt.length > 1800) return Response.json({error:"Description trop longue (1 800 caractères maximum)."},{status:413});
   try {
    const result = await env.AI.run(IMAGE_MODEL,{prompt,steps:4});
    if (!result || typeof result.image !== "string" || !result.image) return Response.json({error:"Le modèle d'image n'a rien renvoyé."},{status:502});
    const binary = atob(result.image);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    return new Response(bytes,{headers:{"Content-Type":"image/jpeg","Cache-Control":"no-store","X-NOVA-Image-Model":IMAGE_MODEL}});
   } catch(error) {
    const quota = /quota|neuron|daily limit|rate limit|limit exceeded/i.test(String(error?.message||""));
    return Response.json({error:quota?"Le quota gratuit de création d'images est atteint. Réessaie après son renouvellement.":"La création d'image est momentanément indisponible."},{status:quota?429:503});
   }
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return Response.json({error:"Écris un message avant d'envoyer."},{status:400});
  if (message.length > 8000) return Response.json({error:"Message trop long (8 000 caractères maximum)."},{status:413});
  try {
   const input = {messages:[{role:"system",content:SYSTEM_PROMPT},{role:"user",content:message}],max_completion_tokens:900,temperature:0.55,user:typeof body.conversation_id==="string"?body.conversation_id.slice(0,100):"nova-user"};
   if (env.NOVA_LORA_NAME) { input.lora=env.NOVA_LORA_NAME; input.raw=true; }
   const result = await env.AI.run(model,input);
   const answer = result?.choices?.[0]?.message?.content ?? result?.response;
   if (typeof answer!=="string" || !answer.trim()) return Response.json({error:"Le modèle n'a pas renvoyé de texte exploitable."},{status:502});
   return Response.json({response:answer,model:env.NOVA_LORA_NAME?"NOVA AI · modèle personnalisé":"NOVA AI · modèle de secours",personalized:Boolean(env.NOVA_LORA_NAME)});
  } catch(error) {
   const quota = /quota|neuron|daily limit|rate limit|limit exceeded/i.test(String(error?.message||""));
   return Response.json({error:quota?"Le quota gratuit quotidien du modèle IA est atteint. Il sera rétabli au prochain renouvellement.":"Le service IA est momentanément indisponible. Réessaie dans un instant."},{status:quota?429:503});
  }
 }
};