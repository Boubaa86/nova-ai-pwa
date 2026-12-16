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


// NOVA Toolbox — six outils locaux supplémentaires (données conservées sur cet appareil).
function initNOVAExtraTools() {
  const dialog = document.getElementById("labsDialog");
  if (!dialog || document.getElementById("novaExtraTools")) return;
  const panel = document.createElement("section");
  panel.id = "novaExtraTools";
  panel.style.cssText = "margin:24px auto 8px;max-width:900px;padding:20px;border:1px solid rgba(95,210,255,.22);border-radius:18px;background:rgba(12,20,34,.72);color:inherit";
  panel.innerHTML = `
    <div style="font-size:11px;letter-spacing:2px;color:#67dfff;font-weight:700">NOVA TOOLBOX · 6 NOUVEAUX OUTILS</div>
    <h2 style="margin:6px 0 4px">Ta boîte à outils</h2>
    <p style="opacity:.75;margin:0 0 16px">Des outils pratiques, simples et sauvegardés localement sur cet appareil.</p>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px">
      <article class="nova-extra-card"><h3>✓ Liste de tâches</h3><input id="nxTask" maxlength="120" placeholder="Ajouter une tâche…" style="width:100%"><button id="nxTaskAdd" type="button">Ajouter</button><div id="nxTaskList"></div></article>
      <article class="nova-extra-card"><h3>✎ Bloc-notes</h3><textarea id="nxNotes" rows="5" maxlength="12000" placeholder="Tes idées, cours ou notes…" style="width:100%"></textarea><button id="nxNotesSave" type="button">Enregistrer</button><button id="nxNotesExport" type="button">Exporter .txt</button><small id="nxNotesStatus" aria-live="polite"></small></article>
      <article class="nova-extra-card"><h3>◷ Minuteur de concentration</h3><div id="nxTimer" style="font-size:34px;font-weight:700;text-align:center;padding:12px">25:00</div><div style="display:flex;gap:6px;flex-wrap:wrap"><button id="nxTimerStart" type="button">Démarrer</button><button id="nxTimerPause" type="button">Pause</button><button id="nxTimerReset" type="button">Réinitialiser</button></div><small id="nxTimerStatus" aria-live="polite">Session de 25 minutes</small></article>
      <article class="nova-extra-card"><h3>▤ Cartes mémoire</h3><input id="nxCardQ" maxlength="300" placeholder="Question / terme" style="width:100%"><textarea id="nxCardA" rows="2" maxlength="600" placeholder="Réponse / définition" style="width:100%"></textarea><button id="nxCardAdd" type="button">Créer la carte</button><button id="nxCardShow" type="button">Réviser une carte</button><div id="nxCardView" aria-live="polite"></div><small id="nxCardStatus"></small></article>
      <article class="nova-extra-card"><h3>¶ Atelier de texte</h3><textarea id="nxText" rows="4" placeholder="Colle ou écris ton texte…" style="width:100%"></textarea><div id="nxTextStats" style="font-size:12px;opacity:.8">0 mot · 0 caractère</div><div style="display:flex;gap:6px;flex-wrap:wrap"><button id="nxUpper" type="button">MAJUSCULES</button><button id="nxLower" type="button">minuscules</button><button id="nxTrim" type="button">Nettoyer espaces</button><button id="nxCopy" type="button">Copier</button></div></article>
      <article class="nova-extra-card"><h3>✧ Bibliothèque de prompts</h3><p style="font-size:12px;opacity:.75">Insère un modèle dans la zone de discussion.</p><div id="nxPrompts" style="display:grid;gap:7px"></div></article>
    </div>
    <small style="display:block;margin-top:14px;opacity:.6">Confidentialité : ces notes, tâches et cartes restent dans le stockage local du navigateur. Elles ne sont pas synchronisées dans le cloud.</small>
  `;
  const style = document.createElement("style");
  style.textContent = ".nova-extra-card{padding:13px;border:1px solid rgba(120,190,230,.18);border-radius:13px;background:rgba(255,255,255,.035);min-width:0}.nova-extra-card h3{font-size:15px;margin:0 0 10px}.nova-extra-card input,.nova-extra-card textarea{box-sizing:border-box;margin:4px 0 8px;padding:10px;border-radius:9px;border:1px solid rgba(130,190,220,.25);background:#0b1220;color:inherit;font:inherit}.nova-extra-card button{border:1px solid rgba(100,210,255,.3);border-radius:9px;padding:8px 10px;margin:3px;background:rgba(45,150,200,.12);color:inherit;cursor:pointer}.nova-extra-card button:hover{background:rgba(45,150,200,.25)}.nx-task-row{display:flex;align-items:center;gap:7px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.07);font-size:13px}.nx-task-row span{flex:1;overflow-wrap:anywhere}.nx-task-row.done span{text-decoration:line-through;opacity:.55}";
  panel.prepend(style);
  dialog.append(panel);

  const get = id => panel.querySelector("#"+id);
  const read = () => { try { return JSON.parse(localStorage.getItem("nova_extra_tools") || "{}"); } catch { return {}; } };
  const save = data => localStorage.setItem("nova_extra_tools", JSON.stringify(data));
  let data = read();
  const tasks = Array.isArray(data.tasks) ? data.tasks : [];
  function renderTasks() {
    const list=get("nxTaskList"); list.replaceChildren();
    tasks.forEach((task,index)=>{const row=document.createElement("div");row.className="nx-task-row"+(task.done?" done":"");const check=document.createElement("input");check.type="checkbox";check.checked=!!task.done;check.setAttribute("aria-label","Tâche terminée");check.onchange=()=>{task.done=check.checked;save({...read(),tasks});renderTasks();};const label=document.createElement("span");label.textContent=task.text;const del=document.createElement("button");del.textContent="×";del.title="Supprimer";del.onclick=()=>{tasks.splice(index,1);save({...read(),tasks});renderTasks();};row.append(check,label,del);list.append(row);});
  }
  get("nxTaskAdd").onclick=()=>{const value=get("nxTask").value.trim();if(!value)return;if(tasks.length>=100){get("nxTask").setCustomValidity("Maximum 100 tâches");get("nxTask").reportValidity();return;}tasks.push({text:value,done:false});get("nxTask").value="";save({...read(),tasks});renderTasks();};
  renderTasks();

  get("nxNotes").value=data.notes||"";
  get("nxNotesSave").onclick=()=>{save({...read(),notes:get("nxNotes").value});get("nxNotesStatus").textContent="Notes enregistrées sur cet appareil.";};
  get("nxNotesExport").onclick=()=>{const blob=new Blob([get("nxNotes").value],{type:"text/plain;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="mes-notes-nova.txt";a.click();URL.revokeObjectURL(url);};

  let seconds=1500,timer=null;
  const paintTimer=()=>{get("nxTimer").textContent=String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");};
  get("nxTimerStart").onclick=()=>{if(timer!==null)return;get("nxTimerStatus").textContent="Concentration en cours…";timer=setInterval(()=>{seconds=Math.max(0,seconds-1);paintTimer();if(seconds===0){clearInterval(timer);timer=null;get("nxTimerStatus").textContent="Bravo ! Session terminée.";if("Notification"in window&&Notification.permission==="granted")new Notification("NOVA · Pause",{body:"Ta session de concentration est terminée."});else alert("Bravo ! Ta session est terminée.");}},1000);};
  get("nxTimerPause").onclick=()=>{if(timer!==null)clearInterval(timer);timer=null;get("nxTimerStatus").textContent="Minuteur en pause.";};
  get("nxTimerReset").onclick=()=>{if(timer!==null)clearInterval(timer);timer=null;seconds=1500;paintTimer();get("nxTimerStatus").textContent="Session de 25 minutes";};

  const cards=Array.isArray(data.cards)?data.cards:[];
  let cardIndex=-1,showAnswer=false;
  get("nxCardAdd").onclick=()=>{const q=get("nxCardQ").value.trim(),a=get("nxCardA").value.trim();if(!q||!a){get("nxCardStatus").textContent="Ajoute une question et sa réponse.";return;}cards.push({q,a});save({...read(),cards});get("nxCardQ").value="";get("nxCardA").value="";get("nxCardStatus").textContent=cards.length+" carte(s) enregistrée(s).";};
  get("nxCardShow").onclick=()=>{if(!cards.length){get("nxCardView").textContent="Crée d'abord une carte.";return;}cardIndex=(cardIndex+1)%cards.length;showAnswer=false;renderCard();};
  function renderCard(){const card=cards[cardIndex];get("nxCardView").replaceChildren();const p=document.createElement("p");p.textContent=showAnswer?card.a:card.q;const b=document.createElement("button");b.textContent=showAnswer?"Voir la question":"Afficher la réponse";b.onclick=()=>{showAnswer=!showAnswer;renderCard();};get("nxCardView").append(p,b);get("nxCardStatus").textContent="Carte "+(cardIndex+1)+" / "+cards.length;}

  const textArea=get("nxText"),stats=get("nxTextStats");
  textArea.addEventListener("input",()=>{const value=textArea.value;const words=value.trim()?value.trim().split(/\s+/).length:0;stats.textContent=words+" mot(s) · "+value.length+" caractère(s)";});
  get("nxUpper").onclick=()=>{textArea.value=textArea.value.toLocaleUpperCase("fr");textArea.dispatchEvent(new Event("input"));};
  get("nxLower").onclick=()=>{textArea.value=textArea.value.toLocaleLowerCase("fr");textArea.dispatchEvent(new Event("input"));};
  get("nxTrim").onclick=()=>{textArea.value=textArea.value.replace(/[ \t]+/g," ").replace(/ *\n */g,"\n").trim();textArea.dispatchEvent(new Event("input"));};
  get("nxCopy").onclick=async()=>{try{await navigator.clipboard.writeText(textArea.value);get("nxTextStats").textContent="Texte copié !";}catch{get("nxText").select();get("nxTextStats").textContent="Sélectionne le texte puis copie-le."; }};

  const prompts=[
    ["Expliquer simplement","Explique ce sujet étape par étape avec des mots simples et un exemple : [sujet]"],
    ["Créer un quiz","Crée un quiz de 10 questions sur [sujet], puis corrige mes réponses une par une."],
    ["Corriger un texte","Corrige l'orthographe et la grammaire de ce texte sans changer mon style : [texte]"],
    ["Idées créatives","Propose 10 idées originales et réalisables pour ce projet : [projet]"],
    ["Aide au code","Aide-moi à comprendre et corriger ce code. Explique chaque changement : [code]"]
  ];
  for(const [label,prompt] of prompts){const b=document.createElement("button");b.type="button";b.textContent=label;b.onclick=()=>{const input=document.getElementById("prompt");if(input){input.value=prompt;input.focus();document.getElementById("labsDialog").close();}};get("nxPrompts").append(b);}
}
document.addEventListener("DOMContentLoaded", initNOVAExtraTools);
