// NOVA Lab — neuf modules MVP côté navigateur.
const $lab = id => document.getElementById(id);
const readPrefs = () => { try { return JSON.parse(localStorage.getItem("nova_labs_settings") || "{}"); } catch { return {}; } };
const writePrefs = value => localStorage.setItem("nova_labs_settings", JSON.stringify(value));
let videoUrl = null;
let csvSummary = "";
function showLabMessage(id, message) { const el=$lab(id); if(el) el.textContent=message; }
function makeButton(label,action){const b=document.createElement("button");b.type="button";b.className="api-generate-button";b.textContent=label;b.addEventListener("click",action);return b;}

function initVoice(){
 const SR=window.SpeechRecognition||window.webkitSpeechRecognition,start=$lab("labVoiceStart"),status=$lab("labVoiceStatus");
 if(!start)return;
 if(!SR){start.disabled=true;status.textContent="Reconnaissance vocale indisponible ici. Essaie Chrome."; }
 else start.addEventListener("click",()=>{const rec=new SR();rec.lang="fr-FR";rec.interimResults=true;status.textContent="Écoute en cours…";
  rec.onresult=e=>{let t="";for(let i=0;i<e.results.length;i++)t+=e.results[i][0].transcript+" ";$lab("prompt").value=t.trim();};
  rec.onerror=e=>status.textContent="Micro : "+e.error;rec.onend=()=>status.textContent="Transcription terminée. Tu peux modifier puis envoyer.";
  try{rec.start();}catch{status.textContent="Impossible de démarrer le micro.";}
 });
 const output=$lab("labVoiceOutput");output.checked=Boolean(readPrefs().voiceOutput);output.addEventListener("change",()=>{const p=readPrefs();p.voiceOutput=output.checked;writePrefs(p);});
}
function initVideo(){
 const input=$lab("labVideoFile"),preview=$lab("labVideoPreview"),info=$lab("labVideoInfo"),frame=$lab("labVideoFrame");
 if(!input)return;
 input.addEventListener("change",()=>{const file=input.files&&input.files[0];if(!file)return;if(!file.type.startsWith("video/")){info.textContent="Choisis un fichier vidéo.";return;}
  if(videoUrl)URL.revokeObjectURL(videoUrl);videoUrl=URL.createObjectURL(file);preview.src=videoUrl;preview.hidden=false;frame.hidden=true;
  info.textContent=file.name+" · "+(file.size/1048576).toFixed(1)+" Mo · lecture de la durée…";
  preview.onloadedmetadata=()=>{info.textContent=file.name+" · "+(file.size/1048576).toFixed(1)+" Mo · "+preview.videoWidth+"×"+preview.videoHeight+" · "+preview.duration.toFixed(1)+" secondes.";preview.currentTime=Math.min(preview.duration/2,2);};
  preview.onseeked=()=>{try{const c=document.createElement("canvas");c.width=preview.videoWidth;c.height=preview.videoHeight;c.getContext("2d").drawImage(preview,0,0);frame.src=c.toDataURL("image/jpeg",.82);frame.hidden=false;}catch{info.textContent+=" Capture non disponible pour ce format.";}};
 });
 $lab("labVideoSend").addEventListener("click",()=>{if(!preview.src)return;window.novaSendMessage&&window.novaSendMessage("Aide-moi à analyser cette vidéo. Informations techniques : "+info.textContent+". Propose une grille d'analyse et les éléments à vérifier. Attention : cette version n'a pas transmis les images de la vidéo au modèle.");$lab("labsDialog").close();});
}
function initResearch(){
 $lab("labResearchButton").addEventListener("click",async()=>{const topic=$lab("labResearchTopic").value.trim();if(!topic)return;const b=$lab("labResearchButton");b.disabled=true;showLabMessage("labResearchResult","Préparation du plan de recherche…");
  try{const token=await window.novaGetAuthToken();if(!token)throw new Error("Connecte-toi à NOVA.");const r=await fetch((window.NOVA_API_BASE_URL||"").replace(/\/$/,"")+"/api/agent/plan",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({task:"Prépare un dossier de recherche sur : "+topic+". Donne des axes, questions à vérifier, mots-clés et types de sources fiables. Ne prétends pas avoir consulté le Web."})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Recherche indisponible.");const box=$lab("labResearchResult");box.replaceChildren();const h=document.createElement("h3");h.textContent=d.title;const p=document.createElement("p");p.textContent=d.summary;const ol=document.createElement("ol");for(const x of d.steps){const li=document.createElement("li");li.textContent=x.title+" — "+x.detail;ol.append(li);}box.append(h,p,ol);const n=document.createElement("small");n.textContent="Plan uniquement : aucune recherche Web en direct n'a été effectuée.";box.append(n);
  }catch(e){showLabMessage("labResearchResult",e.message);}finally{b.disabled=false;}
 });
}
function initStudio(){
 $lab("labStudioCreate").addEventListener("click",async()=>{const prompt=$lab("labStudioPrompt").value.trim();if(!prompt)return;const b=$lab("labStudioCreate");b.disabled=true;showLabMessage("labStudioStatus","Création de l'image…");
  try{const token=await window.novaGetAuthToken();if(!token)throw new Error("Connecte-toi à NOVA.");const r=await fetch((window.NOVA_API_BASE_URL||"").replace(/\/$/,"")+"/api/generate",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({prompt})});if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error(d.error||"Générateur indisponible.");}const blob=await r.blob(),url=URL.createObjectURL(blob),img=$lab("labStudioImage");if(img.dataset.url)URL.revokeObjectURL(img.dataset.url);img.src=url;img.dataset.url=url;img.hidden=false;const link=$lab("labStudioDownload");link.href=url;link.download="nova-studio.png";link.hidden=false;showLabMessage("labStudioStatus","Image créée. Tu peux l'enregistrer.");
  }catch(e){showLabMessage("labStudioStatus",e.message);}finally{b.disabled=false;}
 });
}
function initAssistants(){
 const name=$lab("labAssistantName"),instructions=$lab("labAssistantInstructions"),list=$lab("labAssistantList");
 const render=()=>{const p=readPrefs(),items=p.assistants||[];list.replaceChildren();for(const item of items){const row=document.createElement("div");row.className="lab-row";const label=document.createElement("span");label.textContent=item.name+(p.activeAssistant===item.id?" · actif":"");const use=makeButton("Utiliser",()=>{p.activeAssistant=item.id;writePrefs(p);render();});const del=makeButton("Supprimer",()=>{p.assistants=items.filter(x=>x.id!==item.id);if(p.activeAssistant===item.id)p.activeAssistant=null;writePrefs(p);render();});row.append(label,use,del);list.append(row);}};
 $lab("labAssistantSave").addEventListener("click",()=>{const n=name.value.trim(),i=instructions.value.trim();if(!n||!i){showLabMessage("labAssistantStatus","Ajoute un nom et des instructions.");return;}const p=readPrefs();p.assistants=p.assistants||[];p.assistants.push({id:crypto.randomUUID(),name:n.slice(0,50),instructions:i.slice(0,1500)});writePrefs(p);name.value="";instructions.value="";showLabMessage("labAssistantStatus","Assistant enregistré sur cet appareil.");render();});render();
}
function initMemory(){
 const field=$lab("labMemoryText");field.value=readPrefs().memory||"";
 $lab("labMemorySave").addEventListener("click",()=>{const p=readPrefs();p.memory=field.value.trim().slice(0,3000);writePrefs(p);showLabMessage("labMemoryStatus","Mémoire locale enregistrée sur cet appareil.");});
 $lab("labMemoryClear").addEventListener("click",()=>{const p=readPrefs();p.memory="";writePrefs(p);field.value="";showLabMessage("labMemoryStatus","Mémoire locale effacée.");});
}
function initReminders(){
 const list=$lab("labReminderList");
 const render=()=>{const p=readPrefs(),items=p.reminders||[];list.replaceChildren();for(const item of items){const row=document.createElement("div");row.className="lab-row";const label=document.createElement("span");label.textContent=item.title+" · "+new Date(item.at).toLocaleString("fr-FR");const del=makeButton("Supprimer",()=>{p.reminders=items.filter(x=>x.id!==item.id);writePrefs(p);render();});row.append(label,del);list.append(row);}};
 $lab("labReminderSave").addEventListener("click",async()=>{const title=$lab("labReminderTitle").value.trim(),at=$lab("labReminderAt").value;if(!title||!at||new Date(at)<=new Date()){showLabMessage("labReminderStatus","Choisis un titre et une date future.");return;}if("Notification"in window&&Notification.permission==="default"){try{await Notification.requestPermission();}catch{}}const p=readPrefs();p.reminders=p.reminders||[];p.reminders.push({id:crypto.randomUUID(),title:title.slice(0,100),at:new Date(at).toISOString(),sent:false});writePrefs(p);showLabMessage("labReminderStatus","Rappel enregistré. Il sonnera si NOVA reste ouvert sur cet appareil.");render();});render();
 setInterval(()=>{const p=readPrefs();let changed=false;for(const x of p.reminders||[]){if(!x.sent&&Date.now()>=new Date(x.at).getTime()){x.sent=true;changed=true;if("Notification"in window&&Notification.permission==="granted")new Notification("Rappel NOVA",{body:x.title});else alert("Rappel NOVA : "+x.title);}}if(changed)writePrefs(p);},15000);
}
function parseCSV(text){const rows=[];let row=[],cell="",quoted=false;for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='"'&&quoted&&text[i+1]==='"'){cell+='"';i++;}else if(ch==='"')quoted=!quoted;else if(ch===","&&!quoted){row.push(cell);cell="";}else if((ch==="\n"||ch==="\r")&&!quoted){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(cell);if(row.some(x=>x!==""))rows.push(row);row=[];cell="";}else cell+=ch;}row.push(cell);if(row.some(x=>x!==""))rows.push(row);return rows;}
function initData(){
 $lab("labDataFile").addEventListener("change",async e=>{const file=e.target.files&&e.target.files[0];if(!file)return;if(file.size>5*1024*1024){showLabMessage("labDataResult","Fichier trop volumineux : maximum 5 Mo.");return;}try{const rows=parseCSV(await file.text());if(rows.length<2)throw new Error("Le CSV doit contenir un en-tête et au moins une ligne.");const headers=rows[0],data=rows.slice(1),lines=["Fichier : "+file.name,"Lignes : "+data.length,"Colonnes : "+headers.length];headers.forEach((h,i)=>{const vals=data.map(r=>r[i]||"").filter(Boolean),nums=vals.map(Number).filter(Number.isFinite);lines.push("• "+(h||"Colonne "+(i+1))+" : "+vals.length+" valeurs"+(nums.length?"; moyenne "+(nums.reduce((a,b)=>a+b,0)/nums.length).toFixed(2):""));});csvSummary=lines.join("\n");showLabMessage("labDataResult",csvSummary);$lab("labDataAsk").disabled=false;}catch(err){showLabMessage("labDataResult",err.message);}});
 $lab("labDataAsk").addEventListener("click",()=>{if(csvSummary){window.novaSendMessage&&window.novaSendMessage("Analyse ces statistiques de CSV et explique les tendances sans inventer de données :\n"+csvSummary);$lab("labsDialog").close();}});
}
function initLearning(){const toggle=$lab("labLearningToggle");toggle.checked=Boolean(readPrefs().learningMode);toggle.addEventListener("change",()=>{const p=readPrefs();p.learningMode=toggle.checked;writePrefs(p);showLabMessage("labLearningStatus",toggle.checked?"Mode apprentissage activé.":"Mode apprentissage désactivé.");});}

function initQuickTools(){
 const mode=$lab("labQuickMode"),input=$lab("labQuickInput"),button=$lab("labQuickRun"),status=$lab("labQuickStatus");
 if(!mode||!input||!button)return;
 const prompts={
 summarize:"Résume clairement le texte suivant. Donne les idées essentielles et conserve les informations importantes :",
 explain:"Explique ce sujet simplement, étape par étape, avec un exemple concret :",
 translate:"Traduis le texte suivant en français naturel. Garde le sens et le ton :",
 rewrite:"Réécris ce texte pour le rendre plus clair, fluide et sans fautes, sans changer son sens :",
 brainstorm:"Propose 10 idées originales et réalisables autour de ce sujet. Pour chacune, ajoute une courte explication :",
 quiz:"Crée un quiz de 10 questions progressives sur ce sujet. Attends mes réponses avant de donner la correction :",
 flashcards:"Crée des cartes de révision question/réponse sur ce contenu. Mets les notions les plus importantes en premier :",
 plan:"Transforme cet objectif en plan d'action concret, avec étapes, durée indicative et résultat attendu :",
 code:"Aide-moi à réaliser cette demande en code. Explique les choix, donne un code complet et signale les limites :",
 correct:"Corrige l'orthographe et la grammaire de ce texte. Affiche d'abord la version corrigée, puis explique brièvement les erreurs :",
 story:"Écris une histoire captivante à partir de cette idée, avec un début accrocheur, des personnages et une vraie conclusion :",
 debate:"Présente les arguments pour et contre ce sujet, puis fais une synthèse équilibrée :"
 };
 button.addEventListener("click",()=>{
  const value=input.value.trim();if(!value){status.textContent="Écris un sujet ou colle un texte.";return;}
  if(typeof window.novaSendMessage!=="function"){status.textContent="Le chat NOVA n'est pas disponible.";return;}
  status.textContent="Envoi à NOVA…";
  window.novaSendMessage(prompts[mode.value]+"\n\n"+value);
  status.textContent="Demande envoyée dans la discussion.";
  $lab("labsDialog").close();
 });
}
document.addEventListener("DOMContentLoaded",()=>{$lab("labsOpenButton")?.addEventListener("click",()=>$lab("labsDialog").showModal());$lab("labsClose")?.addEventListener("click",()=>$lab("labsDialog").close());initVoice();initVideo();initResearch();initStudio();initAssistants();initMemory();initReminders();initData();initLearning();initQuickTools();});
