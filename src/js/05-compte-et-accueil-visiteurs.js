/* ---------- Choisir sa course (premier lancement ou changement de course) ---------- */
/* ---------- Sauvegarde cloud chiffrée (sans compte) ----------
   Un « code de récupération » (130 bits, généré ici, jamais envoyé) donne : une adresse (id), une preuve d'écriture (wk) et une clé AES-GCM.
   Le serveur ne stocke qu'un blob chiffré : il ne peut ni lire tes séances ni t'identifier. Perdre le code = perdre la sauvegarde cloud
   (les données restent sur l'appareil). La clé intervals.icu n'est JAMAIS sauvegardée. */
var B32='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function newCode(){
  var b=new Uint8Array(17),i,bits='',out='';crypto.getRandomValues(b);
  for(i=0;i<b.length;i++)bits+=('00000000'+b[i].toString(2)).slice(-8);
  for(i=0;i+5<=130;i+=5)out+=B32[parseInt(bits.slice(i,i+5),2)];
  return out;
}
function normCode(c){return String(c||'').toUpperCase().replace(/O/g,'0').replace(/[IL]/g,'1').replace(/[^0-9A-Z]/g,'').replace(/U/g,'V');}
function fmtCode(c){return c.replace(/(.{5})/g,'$1-').replace(/-$/,'');}
function validCode(c){return c.length===26&&c.split('').every(function(x){return B32.indexOf(x)>=0;});}
function hexOf(buf){return Array.prototype.map.call(new Uint8Array(buf),function(x){return ('0'+x.toString(16)).slice(-2);}).join('');}
function sha(t){return crypto.subtle.digest('SHA-256',new TextEncoder().encode(t));}
function b64(buf){var s='',a=new Uint8Array(buf),i;for(i=0;i<a.length;i++)s+=String.fromCharCode(a[i]);return btoa(s);}
function unb64(s){var b=atob(s),a=new Uint8Array(b.length),i;for(i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return a;}
function cloudKeys(code){
  return Promise.all([sha('id:'+code),sha('w:'+code),sha('enc:'+code)]).then(function(r){
    return crypto.subtle.importKey('raw',r[2],{name:'AES-GCM'},false,['encrypt','decrypt']).then(function(k){return {id:hexOf(r[0]),wk:hexOf(r[1]),key:k};});
  });
}
function cloudBase(){return (state.ui&&state.ui.pubApi)||PUB_API;}
// acc : envoi vers le compte Google, qui garde aussi la connexion Garmin (clé chiffrée par le serveur). Jamais dans la sauvegarde par code.
function cloudPayload(acc){
  var u=state.ui||{},sv=state.sv||{};
  var p={app:'triient',v:1,done:state.done,links:state.links,race:state.race||(SETUP?null:CFG),prof:u.prof||{},lv:u.lvl||{},st:u.steps||[],ms:u.missed||{},away:u.away||[],rc:u.race||{}};
  if(acc){if(sv.key){p.gk=sv.key;if(sv.url&&sv.url!==PUB_API)p.gu=sv.url;}else if(u.gkOff)p.gkx=1;}
  return p;
}
function cloudEncrypt(keys,obj){
  var iv=crypto.getRandomValues(new Uint8Array(12));
  return crypto.subtle.encrypt({name:'AES-GCM',iv:iv},keys.key,new TextEncoder().encode(JSON.stringify(obj))).then(function(ct){
    var all=new Uint8Array(12+ct.byteLength);all.set(iv,0);all.set(new Uint8Array(ct),12);return b64(all);
  });
}
function cloudDecrypt(keys,blob){
  var a=unb64(blob);
  return crypto.subtle.decrypt({name:'AES-GCM',iv:a.slice(0,12)},keys.key,a.slice(12)).then(function(pt){return JSON.parse(new TextDecoder().decode(pt));});
}
function cloudCall(keys,method,body){
  var o={method:method,headers:{'Content-Type':'application/json','X-Sync-Write':keys.wk}};if(body)o.body=JSON.stringify(body);
  return fetch(cloudBase()+'/pub/sync/'+keys.id,o).then(function(r){return r.json().then(function(j){j.status=r.status;return j;});});
}
var cloudTimer=null,cloudBusy=false,cloudDraftCode=null;
function cloudCfg(){return state.ui&&state.ui.cloud;}
function save0(){try{localStorage.setItem(KEY,JSON.stringify(state));}catch(e){}}
function cloudSchedule(){
  if(DEV)return;
  if(acct()){acctSchedule();return;}
  if(!cloudCfg()||cloudCfg().paused)return;
  clearTimeout(cloudTimer);cloudTimer=setTimeout(function(){cloudPush(false);},20000);
}
// envoi : seulement si les données ont changé depuis la dernière sauvegarde
function cloudPush(loud){
  if(DEV)return Promise.resolve();
  var c=cloudCfg();if(!c||cloudBusy)return Promise.resolve();
  var payload=cloudPayload(),sig=JSON.stringify(payload);
  if(!loud&&sig===c.sig)return Promise.resolve();
  cloudBusy=true;
  return cloudKeys(c.code).then(function(keys){
    return cloudEncrypt(keys,payload).then(function(blob){return cloudCall(keys,'PUT',{blob:blob,base:c.v||0});});
  }).then(function(j){
    if(j.status===409){c.conflict=true;c.paused=true;save0();if(loud)toast('Une version plus récente existe dans le cloud');return;}
    if(!j.ok)throw new Error(j.error||('Erreur '+j.status));
    c.v=j.v;c.t=j.updated||Date.now();c.sig=sig;c.err='';c.conflict=false;save0();
    if(loud)toast('Sauvegarde cloud effectuée');
  }).catch(function(e){c.err=(e&&e.message)==='Failed to fetch'?'Hors ligne':String((e&&e.message)||e);save0();if(loud)toast('Sauvegarde cloud impossible : '+c.err);})
  .then(function(){cloudBusy=false;});
}
function cloudApply(p){
  state.done=p.done||{};state.links=p.links||{};
  state.ui.prof=p.prof||{};state.ui.lvl=p.lv||{};state.ui.steps=p.st||[];state.ui.missed=p.ms||{};state.ui.away=p.away||[];state.ui.race=p.rc||{};
  if(p.race&&p.race.date&&p.race.start)state.race=p.race;
  if(p.gk&&p.gk!==(state.sv&&state.sv.key)){state.sv={url:p.gu||PUB_API,key:p.gk};delete state.ui.gkOff;}   // connexion Garmin gardée dans le compte
}
// récupération (nouvel appareil ou restauration) : télécharge, déchiffre et remplace les données locales
function cloudRestore(codeRaw,silent){
  var code=normCode(codeRaw);
  if(!validCode(code)){toast('Code invalide : 26 caractères attendus');return;}
  toast('Récupération…');
  cloudKeys(code).then(function(keys){
    return fetch(cloudBase()+'/pub/sync/'+keys.id).then(function(r){return r.json().then(function(j){j.status=r.status;return j;});}).then(function(j){
      if(j.status===404){toast('Aucune sauvegarde pour ce code');return;}
      if(!j.ok||!j.blob)throw new Error(j.error||'Erreur');
      return cloudDecrypt(keys,j.blob).then(function(p){
        if(!silent&&!confirm('Remplacer les données de cet appareil par la sauvegarde cloud ?'))return;
        cloudApply(p);
        state.ui.cloud={code:code,v:j.v,t:j.updated,sig:JSON.stringify(cloudPayload()),err:'',paused:false};
        track('cloud_restore','');
        save0();location.reload();
      });
    });
  }).catch(function(e){toast((e&&e.name==='OperationError')?'Code incorrect':('Échec : '+((e&&e.message)||e)));});
}
function cloudEnable(){
  var code=cloudDraftCode;if(!code)return;
  cloudKeys(code).then(function(keys){
    return cloudEncrypt(keys,cloudPayload()).then(function(blob){return cloudCall(keys,'PUT',{blob:blob,base:0});});
  }).then(function(j){
    if(!j.ok)throw new Error(j.error||('Erreur '+j.status));
    state.ui.cloud={code:code,v:j.v,t:j.updated,sig:JSON.stringify(cloudPayload()),err:'',paused:false};save0();cloudDraftCode=null;
    track('cloud_enabled','');toast('Sauvegarde cloud activée');openSheet();
  }).catch(function(e){toast('Activation impossible : '+(((e&&e.message)==='Failed to fetch')?'serveur injoignable':((e&&e.message)||e)));});
}
// « Sauvegarder maintenant » (après un conflit : on repart de la version du cloud pour l'écraser sciemment)
function cloudForce(){
  var c=cloudCfg();if(!c)return;
  cloudKeys(c.code).then(function(keys){
    return fetch(cloudBase()+'/pub/sync/'+keys.id+'?meta=1').then(function(r){return r.json();}).then(function(m){if(m&&m.ok)c.v=m.v;return cloudPush(true);});
  }).then(function(){openSheet();});
}
// au démarrage : une version plus récente dans le cloud (autre appareil) ?
function cloudBoot(){
  var c=cloudCfg();if(!c)return;
  cloudKeys(c.code).then(function(keys){return fetch(cloudBase()+'/pub/sync/'+keys.id+'?meta=1').then(function(r){return r.json();});}).then(function(m){
    if(!m||!m.ok)return;
    if(m.v>(c.v||0)){
      c.conflict=true;c.paused=true;save0();
      if(JSON.stringify(cloudPayload())===c.sig)cloudRestore(c.code,true);   // rien de modifié ici : on charge simplement la version plus récente
      else toast('Une version plus récente existe dans le cloud (Réglages → Sauvegarde cloud)');
    }else if(JSON.stringify(cloudPayload())!==c.sig)cloudSchedule();
  }).catch(function(){});
}
function cloudFoldHtml(){
  var c=cloudCfg(),h='';
  if(!c){
    var code=cloudDraftCode||(cloudDraftCode=newCode());
    h+='<p>Retrouve ton plan et tes séances sur un autre téléphone. Tes données sont <b>chiffrées sur ton appareil</b> avant l’envoi : personne, pas même nous, ne peut les lire. Aucun compte, aucun e-mail.</p>'+
      '<p><b>Ton code de récupération</b> (note-le ou copie-le : il est la seule façon de récupérer ta sauvegarde) :</p><div class="rsum" style="font-size:18px;letter-spacing:.04em;text-align:center;font-variant-numeric:tabular-nums;word-break:break-all"><b>'+fmtCode(code)+'</b></div>'+
      '<div class="btns" style="margin-top:10px"><button class="btn" data-act="cloudcopy">Copier le code</button><button class="btn pri" data-act="cloudon">C’est noté, activer</button></div>';
  }else{
    h+='<p>Sauvegarde cloud <b>activée</b>'+(c.t?' · dernière : '+ago(c.t):'')+'. Elle se met à jour automatiquement après chaque changement.</p>'+
      (c.conflict?'<p style="color:#ffd60a">Une version plus récente existe dans le cloud (autre appareil ?). Restaure-la, ou écrase-la avec cet appareil.</p>':'')+(c.err?'<p class="small muted">'+esc(c.err)+'</p>':'')+
      '<div class="btns"><button class="btn pri" data-act="cloudsave">Sauvegarder maintenant</button><button class="btn" data-act="cloudrestore">Restaurer depuis le cloud</button></div>'+
      '<details class="fold" style="margin:10px 0 0" data-fold="cloudcode"><summary><span>Voir mon code de récupération</span></summary><div class="fbody"><div class="rsum" style="font-size:17px;text-align:center;word-break:break-all"><b>'+fmtCode(c.code)+'</b></div><button class="btn" data-act="cloudcopy" style="margin-top:8px">Copier le code</button></div></details>'+
      '<button class="btn dng" data-act="cloudoff" style="margin-top:10px">Désactiver et supprimer la sauvegarde cloud</button>';
  }
  h+='<div class="eyebrow" style="margin:16px 0 6px">Sur un nouvel appareil</div><label class="inp wide"><span>Code de récupération</span><input id="cloud-code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-X"></label><button class="btn" data-act="cloudget">Récupérer ma sauvegarde</button>';
  return h;
}
/* ---------- Compte (connexion Google) ----------
   Après « Continuer avec Google », le serveur vérifie l'identité et renvoie une session (90 jours). Le plan, les séances cochées et les
   réglages sont enregistrés dans le compte (lisibles par le service, contrairement à la sauvegarde par code). La clé intervals.icu y est aussi,
   chiffrée par le serveur : se connecter sur un autre appareil (ou une autre adresse de l'app) suffit pour retrouver Garmin. */
/* Connexion obligatoire : tant qu'il n'est pas connecté, l'utilisateur ne voit qu'un écran « Crée ton compte ».
   Garde-fous : jamais en ouverture de fichier (file://, la connexion Google y est impossible) ; si le serveur n'a pas de connexion Google configurée,
   l'app reste ouverte ; un utilisateur déjà connecté n'est jamais bloqué, même hors ligne (la session est locale). */
var LOGIN_REQUIRED=true,gateShown=false,gateTracked=false;
/* Marques de montre : intervals.icu se relie à chacune (activités → séances cochées toutes seules). L'envoi des séances du plan sur la
   montre ne marche qu'avec Garmin. La marque choisie (création du plan ou assistant) : state.ui.race.watch, enregistrée dans le compte.
   [code, nom, app du téléphone qui synchronise la montre] */
var WATCHES=[['garmin','Garmin','Garmin Connect'],['coros','Coros','COROS'],['suunto','Suunto','Suunto'],['polar','Polar','Polar Flow'],['wahoo','Wahoo','Wahoo'],['apple','Apple Watch','HealthFit'],['autre','Autre montre',''],['none','Pas de montre','']];
function watchOf(){var w=(state.ui.race||{}).watch;return WATCHES.filter(function(x){return x[0]===w;})[0]||null;}
function watchSet(k){var rc=state.ui.race=state.ui.race||{};if(rc.watch===k)return;rc.watch=k;save();track('watch_pick',k);}
// marque connue et reliable (pas « autre » ni « pas de montre »)
function watchBrand(){var w=watchOf();return w&&w[0]!=='autre'&&w[0]!=='none'?w:null;}
// envoi des séances sur la montre : Garmin, ou marque inconnue (les comptes reliés avant ce choix étaient tous Garmin)
// libellé du bouton : « Connecter ma Coros », ou « Connecter ma montre » si la marque n'est pas connue
function watchCta(){var w=watchBrand();return w?'Connecter ma '+esc(w[1]):'Connecter ma montre';}
function watchPush(){var w=watchOf();return !w||w[0]==='garmin';}
function watchChips(act,cur,list){return '<div class="wgrid">'+list.map(function(x){return '<button class="wchip" data-act="'+act+'" data-v="'+x[0]+'" aria-pressed="'+(cur===x[0])+'">'+esc(x[1])+'</button>';}).join('')+'</div>';}
/* ---------- Assistant de connexion de la montre (via intervals.icu) ----------
   Garmin, Coros, Suunto, Polar, Wahoo n'ouvrent pas leurs données aux petites applications : intervals.icu (gratuit) fait le lien
   (Apple Watch : l'app HealthFit envoie les séances à intervals.icu). Étape 0 : la marque (si elle n'est pas déjà connue), puis 3 étapes :
   compte intervals.icu, montre reliée à intervals.icu, clé API vérifiée tout de suite (nom du compte, nombre d'activités). */
var wz={step:1,key:'',busy:false,err:'',res:null};
function openWiz(step){step=step||1;if(step===1&&!watchOf())step=0;wz={step:step,key:'',busy:false,err:'',res:null};trackOnce('wiz_start','u');renderWiz();}   // « u » : une fois par appareil (avant : à chaque ouverture)
// étapes de l'assistant atteintes (une fois par appareil) : 0 marque, 1 compte intervals.icu, 2 montre reliée, 3 clé ; ok / vide = issue
function wzTrack(p){var tk=state.ui.tk||(state.ui.tk={}),k='wz:'+p;if(tk[k])return;tk[k]=1;save0();track('wiz_step',p+':'+((watchOf()||['inconnue'])[0]));}
function renderWiz(){
  wzTrack(wz.res?(wz.res.count>0?'ok':'vide'):String(wz.step));
  var s=wz.step,h='',w=watchBrand()||['autre','ta montre',''],k=w[0],B=w[1],app=w[2],
    dots='<div class="wzs">'+[1,2,3].map(function(i){return '<i class="'+(wz.res?'d':i<s?'d':i===s?'c':'')+'"'+(wz.res?'':' role="button" tabindex="0" data-act="wzgo" data-v="'+i+'" aria-label="Étape '+i+'"'+(i===s?' aria-current="step"':''))+'></i>';}).join('')+'</div>';
  var other='<button class="lnk" data-act="wzbrand" style="margin:0 0 4px;color:var(--t3)">Ce n’est pas ma montre</button>';
  if(wz.res){
    var r=wz.res;
    if(r.count>0){
      var l=r.last,lt=l?actDate(l)+' · '+(l.n||l.t):'';
      h=dots+'<div class="wzok"><div class="tick">'+ic('check',34)+'</div><h3>'+(k==='autre'?'Ta montre est connectée':esc(B)+' est connectée')+'</h3><p class="muted" style="margin:0">'+(r.name?esc(r.name)+' · ':'')+'<b style="color:var(--t1)">'+r.count+' activités</b> trouvées'+(lt?'<br>Dernière : '+esc(lt):'')+'</p></div>'+
        '<div class="wzbox"><b>Et maintenant ?</b>Tes séances se cocheront toutes seules dès que tu les fais.'+(watchPush()?' Pour recevoir les séances du plan sur ta montre, ouvre une séance et touche « Envoyer vers Garmin ».':'')+'</div><button class="btn pri" data-act="wzdone">Terminer</button>';
    }else{
      var why=k==='garmin'?'<li><span>Dans intervals.icu, ouvre <b>Settings</b> puis la section <b>Garmin</b> : la connexion doit être active.</span></li><li><span>Vérifie que ta montre est synchronisée avec l’app <b>Garmin Connect</b> sur ton téléphone.</span></li>':
        k==='apple'?'<li><span>Dans <b>HealthFit</b>, vérifie que l’envoi vers <b>intervals.icu</b> est actif, puis ouvre l’app une fois pour qu’elle envoie tes séances.</span></li>':
        k==='autre'?'<li><span>Dans intervals.icu, ouvre <b>Settings</b> : la marque de ta montre doit y être connectée.</span></li>':
        '<li><span>Dans intervals.icu, ouvre <b>Settings</b> puis la section <b>'+esc(B)+'</b> : la connexion doit être active.</span></li><li><span>Vérifie que ta montre est synchronisée avec l’app <b>'+esc(app)+'</b> sur ton téléphone.</span></li>';
      h=dots+'<div class="wzok"><div class="tick" style="background:rgba(255,214,10,.14);color:#ffd60a">'+ic('info',34)+'</div><h3>Clé valide, mais aucune activité</h3><p class="muted" style="margin:0">'+(r.name?esc(r.name)+' · ':'')+'intervals.icu ne contient encore aucune activité.</p></div>'+
        '<ol class="wzl">'+why+'<li><span>La première récupération peut prendre quelques minutes, parfois davantage pour un long historique. Touche ensuite « Réessayer ».</span></li></ol>'+
        '<button class="btn pri" data-act="wzverify">Réessayer</button><button class="btn" data-act="wzdone">Terminer quand même</button>';
    }
    showSheet('Connecter ma montre',r.count>0?'Terminé':'Presque terminé',h);return;
  }
  if(s===0){
    h='<p style="margin:0 0 14px;font-size:15px;line-height:1.45"><b>Quelle est ta montre ?</b><br><span class="muted">Ses activités cocheront tes séances toutes seules.</span></p>'+
      watchChips('wzwatch',(watchOf()||[])[0],WATCHES.filter(function(x){return x[0]!=='none';}))+
      '<p class="small muted" style="margin:14px 0 0;line-height:1.5">Pas de montre ? Coche tes séances en touchant leur rond : tout le reste marche pareil.</p>';
    showSheet('Connecter ma montre','Ta montre',h);return;
  }
  if(s===1){
    var why1=k==='apple'?'L’Apple Watch ne partage pas ses séances avec les autres applications. intervals.icu est un service gratuit qui fait le lien, avec l’app <b>HealthFit</b> sur ton iPhone.':
      k==='autre'?'Les marques de montres n’ouvrent pas leurs données aux petites applications. intervals.icu est un service gratuit, relié à la plupart d’entre elles (Garmin, Coros, Suunto, Polar, Wahoo…), qui fait le lien.':
      esc(B)+' n’ouvre pas ses données aux petites applications. intervals.icu est un service gratuit, déjà relié à '+esc(B)+', qui fait le lien.';
    h=dots+'<div class="wzbox"><b>Pourquoi intervals.icu ?</b>'+why1+' Tu le configures une seule fois, ensuite tout est automatique.</div>'+
      '<p style="margin:0 0 12px;font-size:15px;line-height:1.45">Crée ton compte sur intervals.icu (gratuit), puis reviens ici.</p>'+
      '<a class="btn pri" href="https://intervals.icu" target="_blank" rel="noopener">Ouvrir intervals.icu</a><button class="btn" data-act="wznext">J’ai mon compte, suivant</button>'+other;
  }else if(s===2){
    var li=k==='garmin'?
      '<li><span>Dans intervals.icu, ouvre <b>Settings</b>, section <b>Garmin</b>, puis touche <b>Connect</b>. Connecte-toi à Garmin Connect et autorise l’accès.</span></li>'+
      '<li><span>Active le téléchargement des activités. Pour recevoir aussi les séances du plan sur ta montre, active <b>Upload planned workouts</b>.</span></li>'+
      '<li><span>Ta montre doit être synchronisée avec l’app <b>Garmin Connect</b>, comme d’habitude.</span></li>':
      k==='apple'?
      '<li><span>Installe l’app <b>HealthFit</b> sur ton iPhone (App Store).</span></li>'+
      '<li><span>Dans HealthFit, ouvre les réglages et active l’envoi automatique vers <b>intervals.icu</b> (connecte-toi à ton compte).</span></li>'+
      '<li><span>Tes séances Apple Watch partent ensuite toutes seules vers intervals.icu.</span></li>':
      k==='autre'?
      '<li><span>Dans intervals.icu, ouvre <b>Settings</b> : la liste des montres et applis à relier s’y trouve. Connecte la tienne.</span></li>'+
      '<li><span>Ta montre n’y est pas ? Coche tes séances à la main : tout le reste marche pareil.</span></li>':
      '<li><span>Dans intervals.icu, ouvre <b>Settings</b>, section <b>'+esc(B)+'</b>, puis touche <b>Connect</b>. Connecte-toi à ton compte '+esc(B)+' et autorise l’accès.</span></li>'+
      '<li><span>Ta montre doit être synchronisée avec l’app <b>'+esc(app)+'</b> sur ton téléphone, comme d’habitude.</span></li>'+
      '<li><span>L’envoi des séances du plan sur la montre ne marche pour l’instant qu’avec Garmin : avec '+esc(B)+', tes séances se cochent toutes seules.</span></li>';
    h=dots+'<p style="margin:0 0 12px;font-size:15px;line-height:1.45"><b>'+(k==='apple'?'Relie ton Apple Watch à intervals.icu':'Relie ta montre à intervals.icu')+'</b></p><ol class="wzl">'+li+'</ol>'+
      (k==='apple'?'<button class="btn pri" data-act="wznext">C’est fait, suivant</button>':'<a class="btn pri" href="https://intervals.icu/settings" target="_blank" rel="noopener">Ouvrir les réglages d’intervals.icu</a><button class="btn" data-act="wznext">C’est fait, suivant</button>')+'<button class="lnk" data-act="wzback" style="margin:0 0 4px">Retour</button>';
  }else{
    h=dots+'<p style="margin:0 0 12px;font-size:15px;line-height:1.45"><b>Copie ta clé API</b></p>'+
      '<ol class="wzl"><li><span>Dans intervals.icu, ouvre <b>Settings</b> puis <b>Developer Settings</b>.</span></li><li><span>Touche <b>Generate API Key</b> (ou copie ta clé existante).</span></li><li><span>Colle-la ci-dessous : elle est vérifiée tout de suite.</span></li></ol>'+
      '<input id="wz-key" class="wzkey" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Colle ta clé API ici" value="'+esc(wz.key)+'"'+(wz.busy?' disabled':'')+'>'+
      (wz.err?'<p class="wzerr">'+esc(wz.err)+'</p>':'')+
      '<div class="btns"><button class="btn" data-act="wzpaste"'+(wz.busy?' disabled':'')+'>Coller</button><button class="btn pri" data-act="wzverify"'+(wz.busy?' disabled':'')+'>'+(wz.busy?'Vérification…':'Vérifier et connecter')+'</button></div>'+
      '<p class="small muted" style="margin:6px 0 10px;line-height:1.5">Ta clé est enregistrée sur ton appareil et, chiffrée, dans ton compte : tu n’auras pas à la recoller sur un autre appareil. Elle sert uniquement à lire tes activités'+(watchPush()?' et à envoyer tes séances':'')+'.</p><button class="lnk" data-act="wzback" style="margin:0">Retour</button>';
  }
  showSheet('Connecter ma montre','Étape '+s+' sur 3','<div class="wzwrap'+(wz.dir?' wz-'+wz.dir:'')+'">'+h+'</div>');wz.dir='';
}
/* Étapes 1 à 3 : on passe de l'une à l'autre en glissant le doigt (gauche : suivante, droite : précédente) ou en touchant les traits du haut.
   Pas pendant la vérification de la clé, ni sur l'écran du résultat ; le champ de la clé garde son geste normal (sélection du texte). */
function wzGo(n){
  if(wz.res||wz.busy||wz.step<1)return;
  n=Math.max(1,Math.min(3,n));if(n===wz.step)return;
  var f=document.getElementById('wz-key');if(f&&f.value)wz.key=f.value;
  wz.dir=n>wz.step?'next':'prev';wz.step=n;renderWiz();
}
var wzT=null;
document.addEventListener('touchstart',function(e){
  var t=e.target,w=t&&t.closest&&t.closest('.wzwrap');
  wzT=w&&e.touches.length===1&&!t.closest('input,textarea')?{x:e.touches[0].clientX,y:e.touches[0].clientY}:null;
},{passive:true});
document.addEventListener('touchend',function(e){
  if(!wzT)return;
  var c=e.changedTouches[0],dx=c.clientX-wzT.x,dy=c.clientY-wzT.y;wzT=null;
  if(Math.abs(dx)>=50&&Math.abs(dx)>Math.abs(dy)*1.5)wzGo(wz.step+(dx<0?1:-1));
},{passive:true});
function wzVerify(){
  // iPhone : le champ peut être rempli sans événement « input » (remplissage automatique, gestionnaire de mots de passe, dictée) : on relit le champ.
  // On ferme aussi le clavier, pour que le résultat ou le message d'erreur s'affiche bien à l'écran.
  var fld=document.getElementById('wz-key');if(fld&&fld.value)wz.key=fld.value;
  try{if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();}catch(e){}
  var key=(wz.key||'').trim().replace(/[\s​-‍﻿]+/g,''),base=cloudBase(),H={'X-Icu-Key':key};
  wz.err='';wz.key=key;
  if(!/^[A-Za-z0-9_-]{10,80}$/.test(key)){wz.err='Cette clé ne ressemble pas à une clé API intervals.icu. Copie-la en entier, sans espace.';renderWiz();return;}
  wz.busy=true;renderWiz();
  fetch(base+'/api/status',{headers:H}).then(function(r){return r.json().then(function(j){j.status=r.status;return j;});}).then(function(j){
    if(j.status===401||j.connected===false)throw new Error(/refuse/.test(j.error||'')||j.status===401?'intervals.icu refuse cette clé. Vérifie que tu l’as copiée en entier.':(j.error||'Connexion refusée'));
    return fetch(base+'/api/activities?since='+isoDate(addDays(today(),-400)),{headers:H}).then(function(r){return r.json();}).then(function(a){
      var acts=a.activities||[];
      delete state.ui.gkOff;
      state.sv=Object.assign(state.sv||{},{url:base,key:key,acts:acts,meta:a.meta||null,hrz:(a.meta&&a.meta.hrz)||(state.sv&&state.sv.hrz),conn:true,t:Date.now(),err:'',werr:''});
      save();
      if(acts.length&&!state.ui.gtracked){state.ui.gtracked=1;save();track('garmin_connected','wiz');}   // réussite de l'assistant
      jlog('watch',((watchBrand()||[0,'Montre'])[1])+' · '+acts.length+' activité'+(acts.length>1?'s':''));
      wz.res={ok:true,name:j.athlete||'',count:acts.length,last:acts[0]||null};
    });
  }).catch(function(e){
    var m=(e&&e.message)||'';wz.err=(m==='Failed to fetch'||m==='Load failed')?'Serveur injoignable. Vérifie ta connexion et réessaie.':m||'Échec de la connexion';track('wiz_error','');
  }).then(function(){wz.busy=false;renderWiz();});
}
function wzPaste(){
  try{
    navigator.clipboard.readText().then(function(t){wz.key=String(t||'').trim();renderWiz();if(wz.key.length>=20)wzVerify();},wzPasteHere);
  }catch(e){wzPasteHere();}
}
// lecture du presse-papiers refusée (fréquent sur iPhone) : on place le curseur dans le champ pour un appui long → « Coller »
function wzPasteHere(){
  var f=document.getElementById('wz-key');if(f)try{f.focus();}catch(e){}
  toast('Appuie longuement dans le champ, puis « Coller »');
}
function svFoldHtml(){
  var sv=state.sv,linked=!!(sv.url&&sv.key),h='';
  var wb=watchBrand();
  if(!linked)h+='<p>Relie ta montre pour que tes séances se cochent toutes seules à partir de tes activités : Garmin, Coros, Suunto, Polar, Wahoo ou Apple Watch. Avec Garmin, tu peux aussi envoyer les séances du plan sur ta montre. L’assistant te guide en 3 étapes (via intervals.icu, gratuit).</p><button class="btn pri" data-act="garminwiz">'+(wb?'Connecter ma '+esc(wb[1]):'Connecter ma montre')+'</button>';
  else h+='<p>'+(wb?esc(wb[1]):'Ta montre')+' est <b>connectée</b>'+(sv.t?' · dernière synchro : '+ago(sv.t):'')+'. '+(sv.acts?sv.acts.length+' activités.':'')+'</p>'+(sv.err||sv.werr?'<p class="small muted">'+esc(sv.err||sv.werr)+'</p>':'')+
    '<div class="btns"><button class="btn pri" data-act="svresync">Synchroniser</button><button class="btn" data-act="garminwiz3">Changer de clé</button></div><button class="btn dng" data-act="garminoff" style="margin-top:10px">Déconnecter Garmin</button>';
  return h+mfold('svmanual','Saisie manuelle (avancé)',svSettings());
}
var pubCfg=null,acctTimer=null,acctBusy=false,gsiLoading=false;
/* Parcours d'inscription : écran d'entrée → « Créer mon plan » (state.ui.guest) → choix de la course → « Ton plan est prêt » : connexion Google
   obligatoire (state.ui.pendingRace garde le plan rempli) → le plan est créé et enregistré dans le compte. Sans compte, on ne voit jamais le plan. */
function loginOn(){return !DEV&&LOGIN_REQUIRED&&!acct()&&!/^file:/.test(location.protocol)&&!(pubCfg&&!pubCfg.err&&!pubCfg.googleClientId);}
function loginStepNeeded(){return !!state.ui.pendingRace&&loginOn();}
function renderLoginStep(){
  var vw=document.getElementById('view'),cfg=pubCfg,c=state.ui.pendingRace,rd=parseISO(c.date),F=FORMATS[c.format]||{};
  try{document.body.classList.add('setup');}catch(e){}
  vw.className='';gateShown=true;
  if(/[?&]ab=/.test(location.search||''))abVar();   // arrivée depuis Instagram avec son plan : la version du test A/B suit
  var btn=!cfg?'<div class="g-gbox w"><span class="g-wait">Connexion au serveur…</span></div>':cfg.err?'<p class="small muted" style="margin:0 0 8px">Impossible de joindre le serveur. Vérifie ta connexion.</p><button class="btn" data-act="gateretry">Réessayer</button>':'<div class="g-gbox"><div id="g-btn" style="display:flex;justify-content:center;width:100%"></div></div>';
  var row=function(k,v){return '<div><span>'+k+'</span><b>'+esc(v)+'</b></div>';},app=inAppName(),hand=!!app&&!state.ui.stayIn;
  // dans Instagram : l'adresse porte le plan, pour que « Ouvrir dans le navigateur externe » l'emporte aussi
  if(hand){trackDay('inapp_view',app.toLowerCase()+':connexion');try{history.replaceState(null,'',planHandoffLink()+location.hash);}catch(e){}}
  // bouton de compte posé sur la suite floutée de la semaine 1 (dans Instagram : simple rappel, le passage vers Safari est au-dessus)
  var lock=hand?'<div class="lgs-lockm">'+ic('lock',20)+'<b>La suite de ta semaine et tes '+c.weeks+' semaines</b><span>s’affichent dès que ton compte est créé, dans '+(isIOS()?'Safari':'Chrome')+'.</span></div>':
    '<div class="g-cta lgs-cta"><div class="g-ctal">'+ic('lock',18)+' Débloque tes '+c.weeks+' semaines</div>'+btn+'<p class="g-fine">Gratuit · sans mot de passe · sans pub<br>Ton plan te suit sur tous tes appareils</p></div>';
  var wk=lgsWeek(c,lock);
  vw.innerHTML='<div class="gate" style="padding-top:calc(var(--sat) + 40px)"><div class="g-body" style="margin-top:0">'+
    (hand?'':inAppHtml('connexion'))+'<div class="g-slogan" style="margin:0">'+(state.ui.planLink?'Ton plan t’a suivi':'Dernière étape')+'</div><h1 class="g-t" style="margin-top:10px">Ton plan<br>est prêt</h1>'+
    (hand?handoffHtml(app,c):'')+
    (wk||'<div class="lgs-sum">'+row('Course',c.name)+row('Date',rd?fmtLong(rd):'')+row('Format',F.n||'')+row('Durée',c.weeks+' semaines')+row('Séances',(c.sessions||8)+' par semaine')+'</div>')+
    (hand||wk?'':'<div class="g-cta"><div class="g-ctal">Crée ton compte pour voir tes '+c.weeks+' semaines</div>'+btn+'<p class="g-fine">Gratuit · sans mot de passe · sans pub<br>Ton plan te suit sur tous tes appareils</p></div>')+
    '<button class="lnk" data-act="editpending" style="margin:0 0 6px;color:var(--t2)">Modifier ma course</button>'+
    '<button class="lnk" data-act="legal" style="margin:0;color:var(--t3)">Mentions légales et confidentialité</button></div></div>';
  if(!hand&&cfg&&!cfg.err&&cfg.googleClientId)setTimeout(acctRenderBtn,60);
}
/* Dans le navigateur d'Instagram (ou d'une autre appli) : Google y bloque souvent la connexion, et l'app ne peut pas s'y installer.
   On fait donc passer la personne dans Safari / Chrome AVEC son plan (lien ?plan=…, voir planUnpack) : elle n'a rien à refaire.
   « Continuer dans Instagram » garde l'ancien écran (bouton Google), pour qui y tient. */
function planHandoffLink(){
  var p=state.ui.pendingRace,pk=p&&!acct()?planPack(p):'',x=state.ui.ab,q=[];
  if(VISIT)q.push('visiteur');
  if(pk)q.push('plan='+pk);
  if(x&&x.k===AB.k&&!acct())q.push('ab='+x.v+'h');   // test A/B : la personne garde sa version dans Safari / Chrome, sans être recomptée
  var sr=acct()?'':srcOf();if(sr&&sr!=='direct')q.push('utm_source='+encodeURIComponent(sr));   // la source suit : sinon, rouvert dans Safari, la visite compterait en « direct »
  return appLink()+(q.length?'?'+q.join('&'):'');
}
function handoffHtml(app,c){
  var ios=isIOS(),br=ios?'Safari':'Chrome',meta=app==='Instagram'||app==='Facebook'||app==='Messenger',nm=app==='app'?'Cette appli':app;
  var how=ios?(meta?'Touche <b>•••</b> en haut à droite, puis <b>«&nbsp;Ouvrir dans le navigateur externe&nbsp;»</b>':'Touche <b>•••</b> ou le bouton de partage, puis <b>«&nbsp;Ouvrir dans Safari&nbsp;»</b>')
             :'touche <b>⋮</b> en haut à droite, puis <b>«&nbsp;Ouvrir dans Chrome&nbsp;»</b>';
  return '<div class="g-cta g-hand"><div class="g-ctal">Ouvre ton plan dans '+br+'</div>'+
    '<p class="g-hand-p">'+esc(nm)+' ne permet ni de créer ton compte ni d’installer l’app. <b>Ton plan te suit</b> : tu n’as rien à refaire.</p>'+
    '<ol class="inst-st">'+(ios?'<li>'+how+'</li>':'<li>Touche <b>Ouvrir dans Chrome</b></li>')+'<li>Crée ton compte avec Google : tes '+c.weeks+' semaines s’affichent</li></ol>'+
    '<div class="g-hand-b">'+(ios?'':'<button class="btn pri" data-act="inappopen">Ouvrir dans Chrome</button>')+'<button class="btn'+(ios?' pri':'')+'" data-act="inappcopy">Copier le lien de mon plan</button></div>'+
    '<p class="g-fine">'+(ios?'Ou colle ce lien dans Safari : ton plan s’ouvre directement.':'Sinon, '+how+'.')+'</p></div>'+
    '<button class="lnk" data-act="stayin" style="margin:0 0 16px;color:var(--t3)">Continuer dans '+esc(nm)+'</button>';
}
/* Aperçu de la première semaine du plan, calculé au chargement à partir de la course en attente (voir loadRaceCfg) :
   la personne voit ce qu'elle obtient au moment où on lui demande de créer son compte. Toutes les séances de la semaine 1 ;
   un toucher déroule le détail (objectif, déroulé, conseils), comme dans l'app. Toutes fermées : le bouton de compte reste proche. */
function lgsWeek(c,lock){   // lock : bouton de compte, posé sur la suite floutée
  var w=PLAN&&PLAN[0];if(!w||!RCFG.pending||CFG.id!==c.id)return '';
  var all=[];w.days.forEach(function(d){d.sessions.forEach(function(s){if(s.sp!=='rest'&&s.sp!=='race')all.push([d,s]);});});
  if(!all.length)return '';
  // 1re séance : visible et dépliable ; les suivantes : floutées, sans détail (rien à lire dans la page)
  var first=all.slice(0,1).map(function(x){var d=x[0],s=x[1];
    return '<details class="lgs-d sp-'+s.sp+'"><summary class="ld-dr"><span class="ld-di">'+ic(s.sp,18)+'</span><span class="ld-dt"><small>'+esc(d.name+' '+fmtDay(d.date))+'</small><b>'+esc(s.title)+'</b><small>'+esc(fm(s.min)+(s.sum?' · '+s.sum:''))+'</small></span><span class="lgs-chev">'+ic('down',18)+'</span></summary>'+
      '<div class="s-det lgs-det">'+(s.goal?'<div class="goal"><b>Objectif</b>'+esc(s.goal)+'</div>':'')+detailBody(s)+'</div></details>';}).join('');
  var rest=all.slice(1).map(function(x){var d=x[0],s=x[1];
    return '<div class="ld-dr sp-'+s.sp+'"><span class="ld-di">'+ic(s.sp,18)+'</span><span class="ld-dt"><small>'+esc(d.name+' '+fmtDay(d.date))+'</small><b>'+esc(s.sp==='swim'?'Natation':s.sp==='bike'?'Vélo':s.sp==='run'?'Course':s.sp==='brick'?'Enchaînement':'Renforcement')+' · ••••••••</b><small>'+esc(fm(s.min))+' · ••••••</small></span></div>';}).join('');
  var rd=parseISO(c.date);
  return '<p class="lgs-line">'+esc(c.name)+(rd?' · '+esc(fmtLong(rd)):'')+'</p>'+
    '<div class="ld-demo lgs-wk" aria-label="Ta première semaine"><div class="ld-dh"><b>Ta semaine 1</b><span>'+all.length+' séance'+(all.length>1?'s':'')+'</span><em>'+esc(fm(w.min))+'</em></div><p class="lgs-hint">Touche ta première séance pour voir son détail</p>'+first+
    (lock?'<div class="lgs-lock"><div class="lgs-blur" aria-hidden="true">'+rest+'<p class="lgs-more">Puis '+(c.weeks-1)+' semaines jusqu’au jour J</p></div><div class="lgs-gate">'+lock+'</div></div>':rest+'<p class="lgs-more">Puis '+(c.weeks-1)+' semaines jusqu’au jour J</p>')+'</div>';
}
function gateNeeded(){
  if(DEV||!LOGIN_REQUIRED||acct()||(state.ui.guest&&SETUP)||/^file:/.test(location.protocol))return false;
  return !(pubCfg&&!pubCfg.err&&!pubCfg.googleClientId);
}
function renderGate(){
  var vw=document.getElementById('view'),cfg=pubCfg,ready=cfg&&!cfg.err&&cfg.googleClientId,body;
  try{document.body.classList.add('setup','gating');}catch(e){}
  vw.className='';gateShown=true;
  var vB=abVar()==='B';   // test A/B (voir abVar) : B = compte Google dès l'arrivée, avant la course
  if(!gateTracked){gateTracked=true;trackOnce('gate_view',srcOf());}   // dès l'affichage, même si le serveur n'a pas encore répondu (avant le 27/11 : après sa réponse)
  body=!cfg?'<div class="g-gbox w"><span class="g-wait">Connexion au serveur…</span></div>':cfg.err?'<p class="small muted" style="margin:0 0 8px">Connexion impossible pour l’instant.</p><button class="btn" data-act="gateretry">Réessayer</button>':'<div class="g-gbox"><div id="g-btn" data-theme="'+(vB?'outline':'filled_black')+'" style="display:flex;justify-content:center;width:100%"></div></div>';
  // première question : la course (A), ou le compte (B). Version B dans Instagram : la connexion Google n'y marche pas, on passe d'abord dans Safari / Chrome
  var app=inAppName(),ios=isIOS(),cta=!vB?'<div class="ld-cta" id="g-cta"><input class="tinp ld-qi" id="ld-q" type="search" enterkeyhint="go" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Ta course : nom ou ville (ex. Nice, Embrun)" aria-label="Ta course" value="'+esc((raceDraft&&raceDraft.name)||'')+'">'+
        '<div id="ld-res">'+(raceDraft?raceResultsHtml(raceDraft,true):'')+'</div><button class="btn pri ld-go" data-act="gateguest">Créer mon plan</button>'+
        '<p class="ld-fine">Gratuit · sans pub</p></div>':
    app?'<div class="ld-cta" id="g-cta"><p class="ld-cl">Crée ton compte dans '+(ios?'Safari':'Chrome')+', puis choisis ta course : ton plan est prêt en 1 minute.</p>'+
        (ios?'<button class="btn pri ld-go" data-act="inappcopy">Copier le lien pour Safari</button>':'<button class="btn pri ld-go" data-act="inappopen">Ouvrir dans Chrome</button>')+
        '<p class="ld-fine">La connexion Google ne marche pas dans '+esc(app==='app'?'cette appli':app)+'.<br>Gratuit · sans mot de passe · sans pub</p></div>':
    '<div class="ld-cta" id="g-cta"><p class="ld-cl">Crée ton compte, puis choisis ta course : ton plan est prêt en 1 minute.</p>'+body+
        '<p class="ld-fine">Gratuit · sans mot de passe · sans pub<br>Déjà un compte ? Le même bouton te reconnecte.</p></div>';
  /* Page d'accueil (passe « unslop ») : chrome sobre sur le noir de la marque. Le vert ne vit que dans le bouton principal, « TRI »
     et la séance faite, que la vague du logo (la ligne d'eau) marque aussi. La police condensée italique de la charte est réservée au
     logo et au titre. Téléphone : une colonne sous la photo. Ordinateur : texte à gauche, photo et semaine type à droite. */
  var wave=function(c){return '<svg class="'+c+'" viewBox="0 0 120 12" aria-hidden="true"><path d="M2 8c9-6 17-6 26 0s17 6 26 0 17-6 26 0 17 6 26 0 11-4 12-4"/></svg>';};
  var feat=function(icn,t,s){return '<li><span class="ld-fi">'+ic(icn,18)+'</span><div><b>'+t+'</b><p>'+s+'</p></div></li>';};
  // Aperçu d'une semaine type : montre le produit (séances détaillées, cochées par Garmin, envoyées sur la montre)
  var demo=function(sp,icn,day,t,d,st){return '<div class="ld-dr sp-'+sp+'"><span class="ld-di">'+ic(icn,18)+'</span><span class="ld-dt"><small>'+day+'</small><b>'+t+'</b><small>'+d+'</small></span>'+st+'</div>';};
  var photo='Départ d’un triathlon : des dizaines de nageurs s’élancent dans l’eau';
  vw.innerHTML='<div class="gate land" style="--hero:url('+HERO_IMG+')">'+inAppHtml('visiteur')+'<div class="ld-band" role="img" aria-label="'+photo+'"></div><div class="ld-in">'+
    '<div class="ld-main"><div class="ld-copy">'+
      '<div class="ld-brand" role="img" aria-label="Triient"><span class="ld-word"><i>TRI</i>IENT</span>'+wave('ld-wave')+'</div>'+
      '<h1 class="ld-t">Ta prépa, <span class="ld-nw">séance par séance</span></h1>'+
      // page volontairement simple : un message, un seul bouton ; la connexion des comptes existants est en bas de page
      '<p class="ld-s">Ton plan de triathlon sur mesure, du&nbsp;sprint à&nbsp;l’Ironman</p>'+
      // première question dès l'accueil : les suggestions s'affichent ici (le clavier reste ouvert) ; toucher une course ou « Créer mon plan » ouvre le formulaire déjà rempli
      cta+
    '</div><div class="ld-show"><div class="ld-photo" role="img" aria-label="'+photo+'"></div>'+
      '<div class="ld-demo" aria-label="Exemple de semaine"><div class="ld-dh"><b>Semaine 6</b><span>Développement</span><em>Exemple</em></div>'+
        demo('swim','swim','Mardi','Natation · Technique','45 min · 2,1 km','<span class="ld-st ok">'+wave('ld-ok')+'Fait</span>')+
        demo('bike','bike','Mercredi','Vélo · Blocs allure course','1h30 · 3 × 12 min','<span class="ld-st">'+ic('watch',16)+'Sur ta montre</span>')+
        demo('run','run','Samedi','Course · Sortie longue','1h05 · facile','<span class="ld-st">À venir</span>')+
      '</div>'+
    '</div></div>'+
    '<ul class="ld-feat">'+feat('race','Toutes les distances','Du sprint à l’Ironman')+
      feat('watch','Sur ta montre Garmin','Tes séances arrivent sur ta montre')+
      feat('week','Au rythme de ta vie','Vacances, blessures, semaines chargées : le plan s’adapte')+'</ul>'+
    (vB?'<div class="ld-end"><button class="btn pri ld-go" data-act="abtop">Créer mon compte</button></div>':   // B : un seul bouton Google, en haut
      '<div class="ld-end"><button class="btn pri ld-go" data-act="gateguest">Créer mon plan</button></div>'+
      '<div class="ld-acc" id="g-login"><div class="ld-or">Déjà un compte ?</div>'+body+'</div>')+
    '<button class="lnk ld-legal" data-act="legal">Mentions légales et confidentialité</button>'+
  '</div></div>';
  if(ready)setTimeout(acctRenderBtn,60);
}
function acct(){return state.ui&&state.ui.acct;}
function loadPubCfg(){
  var after=function(){if((gateShown||gateNeeded()||SETUP)&&!typing())render(true);else if(rnOffer()&&tab==='dash')safeRender();rnBoot();};
  try{fetch(cloudBase()+'/pub/config').then(function(r){return r.json();}).then(function(j){pubCfg=j||{};after();}).catch(function(){pubCfg={err:true};after();});}catch(e){pubCfg={err:true};}
}
function acctCall(method,path,body){
  var a=acct(),o={method:method,headers:{'Content-Type':'application/json','X-Session':a?a.token:''}};if(body)o.body=JSON.stringify(body);
  return fetch(cloudBase()+path,o).then(function(r){return r.json().then(function(j){
    j.status=r.status;
    if(r.status===401&&a){delete state.ui.acct;save0();toast('Session expirée : reconnecte-toi');if(gateNeeded()&&!typing())render(false);}
    return j;
  });});
}
function acctSchedule(){
  if(DEV)return;
  var a=acct();if(!a||a.paused)return;
  clearTimeout(acctTimer);acctTimer=setTimeout(function(){acctPush(false);},15000);
}
/* Visite : dernière visite et progression (au plus toutes les 20 min, ou dès qu'une valeur change).
   Si les statistiques d'usage sont activées, on ajoute pour le suivi propriétaire : appareil et navigateur (« iPhone · Safari »),
   app installée, Garmin connecté, nombre de séances envoyées vers la montre et d'activités Garmin reçues. Jamais l'adresse IP ni le navigateur exact. */
function devInfo(){
  var ua=navigator.userAgent||'',pf=navigator.platform||'',tp=navigator.maxTouchPoints||0,inst=false;
  try{inst=navigator.standalone===true||!!(window.matchMedia&&matchMedia('(display-mode: standalone)').matches);}catch(e){}
  var os=/iPad/.test(ua)||(pf==='MacIntel'&&tp>1)?'iPad':/iPhone|iPod/.test(ua)?'iPhone':/Android/.test(ua)?'Android':/Windows/.test(ua)?'Windows':/Macintosh|Mac OS X/.test(ua)?'Mac':/CrOS/.test(ua)?'Chromebook':/Linux/.test(ua)?'Linux':'Autre';
  var br=/FBAN|FBAV|FB_IAB|Instagram|Snapchat|TikTok|LinkedInApp/.test(ua)?'appli tierce':/SamsungBrowser/.test(ua)?'Samsung Internet':/EdgA?\/|EdgiOS/.test(ua)?'Edge':/OPR\/|OPiOS/.test(ua)?'Opera':/CriOS|Chrome\//.test(ua)?'Chrome':/FxiOS|Firefox\//.test(ua)?'Firefox':/Safari\//.test(ua)?'Safari':'navigateur';
  return {dev:os+' · '+(inst?'app installée':br),inst:inst?1:0};
}
/* Résumé du plan pour le suivi propriétaire (progression détaillée) : par semaine [séances prévues, faites, minutes prévues, faites],
   par sport sur les séances passées (jusqu'à aujourd'hui), date de la dernière séance faite, séances cochées par Garmin ou à la main.
   Aucun réglage, aucune activité Garmin : seulement ce qui est prévu et ce qui est fait. */
function planSum(){
  var wk=[],sp={},ld='',gl=0,mn=0,td=isoDate(today()),st=status();
  PLAN.forEach(function(w){
    var r=[0,0,0,0];
    w.days.forEach(function(day){var dd=isoDate(day.date);day.sessions.forEach(function(s){
      if(s.sp==='rest')return;
      var ok=isDone(s),dm=ok?Math.round(doneMin(s)):0,x=null;
      r[0]++;r[2]+=s.min;if(ok){r[1]++;r[3]+=dm;if(LK.s2a[s.id])gl++;else mn++;if(dd>ld)ld=dd;}
      if(dd<=td&&s.sp!=='race'){x=sp[s.sp]||(sp[s.sp]=[0,0,0,0]);x[0]++;x[2]+=s.min;if(ok){x[1]++;x[3]+=dm;}}
    });});
    wk.push(r);
  });
  // détail des séances des 12 dernières semaines : [id, sport, titre, minutes, date, état (2 Garmin, 1 à la main, 0 pas faite, -1 à venir), activité Garmin [min, km]]
  var ss=[],cw=st.s==='before'?0:st.w,on=statsOn();
  if(cw)PLAN.slice(Math.max(0,cw-12),cw).forEach(function(w){w.days.forEach(function(day){var dd=isoDate(day.date);day.sessions.forEach(function(s){
    if(s.sp==='rest'||s.sp==='race')return;
    var a=LK.s2a[s.id],ok=isDone(s),e=a?2:ok?1:dd<=td?0:-1,row=[s.id,s.sp,String(s.title).slice(0,70),Math.round(s.min),dd,e];
    if(a&&on)row.push([Math.round((a.d||0)/60),Math.round((a.m||0)/100)/10]);   // durée et distance de l'activité associée, avec les statistiques d'usage
    ss.push(row);
  });});});
  return {v:1,cw:cw,wk:wk,sp:sp,ld:ld,gl:gl,mn:mn,ss:ss.slice(-150)};
}
/* Journal des actions (Suivi propriétaire → fiche du client → Historique) : séance cochée, activité Garmin associée, réglages, absences…
   Gardé sur l'appareil puis envoyé avec la visite suivante, seulement si les statistiques d'usage sont activées. Jamais de texte libre :
   des titres de séance et de réglage générés par l'app. jlog(k, d) : k = type d'action, d = détail court. */
function jlog(k,d){
  if(DEV||!acct()||!statsOn())return;
  var q=state.ui.jq||(state.ui.jq=[]);q.push([Date.now(),k,String(d||'').slice(0,100)]);if(q.length>60)q.splice(0,q.length-60);
  save0();acctPingSoon();
}
function sessLbl(s){return s?s.title+' · S'+s.w+' '+DAYS[s.d].slice(0,3).toLowerCase()+'.':'';}
var pingTimer=null,pingSig='',pingT=0;
function acctPingSoon(){if(!DEV&&acct()&&!pingTimer)pingTimer=setTimeout(function(){pingTimer=null;acctPing();},5000);}
function acctPing(){
  var a=acct();if(!a)return;
  var t=SETUP?null:stats().t,b=t?{done:t.d,total:t.n,p:planSum()}:{};
  if(statsOn()){var di=devInfo(),sv=state.sv||{};b.dev=di.dev;b.inst=di.inst;b.g=sv.url&&sv.key?1:0;b.sent=Object.keys(state.ui.sent||{}).length;b.acts=(sv.acts||[]).length;}
  var jq=statsOn()?(state.ui.jq||[]).slice(0,30):[];if(jq.length)b.j=jq;   // journal en attente
  var sig=JSON.stringify(b);
  if(sig===pingSig&&Date.now()-pingT<12e5)return;
  pingSig=sig;pingT=Date.now();
  acctCall('POST','/pub/account/ping',b).then(function(j){
    var x=acct();
    if(!j||!j.ok)pingSig='';
    if(j&&j.ok&&jq.length){var q=state.ui.jq||[];q.splice(0,Math.min(jq.length,q.length));save0();if(q.length)acctPingSoon();}   // journal reçu : retiré de la file
    if(j&&j.ok&&j.admin&&!state.ui.own){state.ui.own=1;save0();}   // appareil du propriétaire : exclu des compteurs anonymes, même déconnecté
    if(x&&j&&j.ok&&!!x.admin!==!!j.admin){x.admin=!!j.admin;save0();safeRender();}
  }).catch(function(){pingSig='';});
}
function acctPush(loud){
  if(DEV)return Promise.resolve();
  var a=acct();if(!a||acctBusy)return Promise.resolve();
  var payload=cloudPayload(true),sig=JSON.stringify(payload);
  if(!loud&&sig===a.sig)return Promise.resolve();
  acctBusy=true;
  return acctCall('PUT','/pub/account/data',{data:payload,base:a.v||0}).then(function(j){
    if(j.status===409){a.conflict=true;a.paused=true;save0();if(loud)toast('Une version plus récente existe dans ton compte');return;}
    if(!j.ok)throw new Error(j.error||('Erreur '+j.status));
    a.v=j.v;a.t=j.updated||Date.now();a.sig=sig;a.err='';a.conflict=false;save0();
    if(loud)toast('Compte à jour');
  }).catch(function(e){var x=acct();if(!x)return;x.err=(e&&e.message)==='Failed to fetch'?'Hors ligne':String((e&&e.message)||e);save0();if(loud)toast('Synchronisation impossible : '+x.err);})
  .then(function(){acctBusy=false;});
}
function acctLogin(credential){
  return fetch(cloudBase()+'/pub/auth/google',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential:credential})})
    .then(function(r){return r.json().then(function(j){j.status=r.status;return j;});})
    .then(function(j){
      if(!j.ok)throw new Error(j.error||'Connexion refusée');
      state.ui.acct={token:j.token,email:j.user.email,name:j.user.name,v:0,t:0,sig:'',paused:false};save0();
      track('login',j.user.isNew?'nouveau':'');
      if(j.user.isNew){track('signup',srcOf());abTrack('compte');}   // compte créé à l'instant
      return acctAfterLogin();
    }).catch(function(e){toast('Connexion impossible : '+(((e&&e.message)==='Failed to fetch')?'serveur injoignable':((e&&e.message)||e)));});
}
function acctAfterLogin(){
  return acctCall('GET','/pub/account/data').then(function(j){
    var a=acct();if(!a)return;
    if(!j.ok)throw new Error(j.error||'Erreur');
    a.v=j.v;
    var pend=state.ui.pendingRace;   // plan rempli avant la connexion
    if(j.data&&j.data.done){
      var nm=(j.data.race&&j.data.race.name)||'ton plan';
      if(pend?confirm('Un plan existe déjà dans ton compte (« '+nm+' »).\n\nOK : reprendre ce plan.\nAnnuler : le remplacer par ton nouveau plan « '+pend.name+' ».'):(SETUP||confirm('Un plan existe déjà dans ton compte (« '+nm+' »).\n\nOK : le charger sur cet appareil (remplace les données d’ici).\nAnnuler : garder cet appareil et remplacer le plan du compte.'))){
        delete state.ui.pendingRace;cloudApply(j.data);a.sig=JSON.stringify(cloudPayload(true));a.t=j.updated||Date.now();save0();location.reload();return;
      }
    }
    if(pend){state.race=pend;delete state.ui.pendingRace;delete state.ui.guest;save0();return acctPush(true).then(function(){location.reload();});}
    save0();
    if(SETUP){toast('Bienvenue ! Choisis ta course');gateShown=false;trackOnce('setup_view');if(!typing())renderSetup();return;}
    return acctPush(true).then(function(){
      if(gateShown)render(false);
      else if(document.getElementById('sheetbg').classList.contains('on'))openSheet();
      else{render(true);toast('C’est enregistré : ton plan est dans ton compte');}
    });
  }).catch(function(e){toast('Connexion impossible : '+((e&&e.message)||e));});
}
// au démarrage : version plus récente dans le compte (autre appareil) ?
function acctBoot(){
  var a=acct();if(!a)return;
  acctCall('GET','/pub/account/data?meta=1').then(function(m){
    var x=acct();if(!x||!m||!m.ok)return;
    if(m.v>(x.v||0)){
      x.conflict=true;x.paused=true;save0();
      if(JSON.stringify(cloudPayload(true))===x.sig)acctCall('GET','/pub/account/data').then(function(j){if(j.ok&&j.data){cloudApply(j.data);x.v=j.v;x.t=j.updated;x.conflict=false;x.paused=false;x.sig=JSON.stringify(cloudPayload(true));save0();location.reload();}});
      else{
        toast('Une version plus récente existe dans ton compte (Réglages → Compte)');
        acctAdoptKey();
      }
    }else if(JSON.stringify(cloudPayload(true))!==x.sig)acctSchedule();
  }).catch(function(){});
}
/* Désaccord avec le compte (modifications ici, ou appareil resté longtemps sans servir : le format envoyé a pu changer entre-temps) :
   on ne remplace pas le plan, mais on reprend quand même la clé Garmin du compte. Elle vient de l'appareil le plus récent ; l'ancienne
   clé a pu être remplacée sur intervals.icu (« Generate API Key ») et ne plus marcher ici. */
/* ---------- Rappel la veille de la course (notification) ----------
   Seulement dans l'app installée (obligatoire sur iPhone), connecté, et avec l'accord de la personne (demandé au toucher d'un bouton).
   L'appareil s'abonne (Web Push, clé publique VAPID donnée par /pub/config) et l'abonnement est enregistré dans son compte ;
   le serveur envoie la notification la veille de la course, en fin de journée. state.ui.rn : 'on' (activé) | 'off' (refusé ou coupé). */
function rnKey(){return (pubCfg&&pubCfg.vapid)||'';}
function rnSupported(){try{return !DEV&&!!acct()&&isStandalone()&&('serviceWorker' in navigator)&&('PushManager' in window)&&('Notification' in window);}catch(e){return false;}}
function rnOn(){return state.ui.rn==='on'&&rnSupported()&&Notification.permission==='granted';}
// Carte de l'Accueil : proposée une fois, tant que la course est à 2 jours ou plus
function rnOffer(){return !state.ui.rn&&rnSupported()&&!!rnKey()&&Notification.permission!=='denied'&&diffDays(RACE_DATE,today())>=2;}
function rnEve(){return fmtDay(addDays(RACE_DATE,-1));}
function rnCard(){
  if(!rnOffer())return '';
  return '<section class="card inst"><div class="inst-h">'+ic('bell',20)+'<b>Un rappel la veille de ta course</b></div><p>Reçois une notification le '+esc(rnEve())+' en fin de journée, pour préparer ton sac et arriver serein le jour J.</p>'+
    '<div class="btns"><button class="btn pri" data-act="rnon">Activer</button><button class="btn" data-act="rnno">Non merci</button></div></section>';
}
// Ligne des Réglages (Ma course)
function rnSettingsHtml(){
  if(!rnSupported()||!rnKey())return '';
  var on=rnOn(),den=Notification.permission==='denied';
  return '<div class="row" style="margin:14px 0 0"><div style="flex:1"><b style="font-size:14.5px">Rappel la veille de la course</b><div class="small muted">'+(den?'Notifications bloquées : autorise-les pour Triient dans les réglages du téléphone':'Notification le '+esc(rnEve())+' en fin de journée')+'</div></div>'+
    (den?'':'<button class="chip'+(on?' hl':'')+'" style="border:0;min-height:36px;padding:0 16px" data-act="rntog" aria-pressed="'+on+'">'+(on?'Activé':'Désactivé')+'</button>')+'</div>';
}
function rnB64(s){var p=s.replace(/-/g,'+').replace(/_/g,'/');while(p.length%4)p+='=';var b=atob(p),a=new Uint8Array(b.length);for(var i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return a;}
function rnSubscribe(){
  var k=rnKey();if(!k)return Promise.reject(new Error('indisponible'));
  return navigator.serviceWorker.ready.then(function(reg){
    return reg.pushManager.getSubscription().then(function(s){return s||reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:rnB64(k)});});
  }).then(function(s){return acctCall('POST','/pub/account/push',{sub:s.toJSON()});}).then(function(j){if(!j||!j.ok)throw new Error((j&&j.error)||'refus');state.ui.rnT=Date.now();save0();});
}
function rnRefresh(){render(true);if(sheetKey==='settings')openSheet();}
// À appeler directement depuis le toucher (sinon l'iPhone refuse de demander l'autorisation)
function rnEnable(){
  if(!rnSupported())return;
  var ask;try{ask=Notification.requestPermission();}catch(e){ask=null;}
  Promise.resolve(ask).then(function(p){
    p=p||Notification.permission;
    if(p!=='granted'){state.ui.rn='off';save0();rnRefresh();toast('Notifications refusées : tu peux les autoriser dans les réglages du téléphone');return;}
    return rnSubscribe().then(function(){state.ui.rn='on';save0();rnRefresh();jlog('notif','Rappel la veille de la course');toast('C’est noté : rappel le '+rnEve()+' en fin de journée');});
  }).catch(function(){toast('Activation impossible pour l’instant, réessaie plus tard');});
}
function rnDisable(){
  state.ui.rn='off';save0();rnRefresh();toast('Rappel désactivé');
  try{navigator.serviceWorker.ready.then(function(reg){return reg.pushManager.getSubscription();}).then(function(s){
    if(!s)return;var ep=s.endpoint;return s.unsubscribe().then(function(){return acctCall('DELETE','/pub/account/push',{endpoint:ep});});
  }).catch(function(){});}catch(e){}
}
// Au démarrage : abonnement renvoyé chaque semaine (il peut changer, ou appartenir à un nouveau compte sur ce téléphone)
function rnBoot(){
  if(!rnOn()||!rnKey()||Date.now()-(state.ui.rnT||0)<7*864e5)return;
  rnSubscribe().catch(function(){});
}
function acctAdoptKey(){
  return acctCall('GET','/pub/account/data').then(function(j){
    var k=j&&j.ok&&j.data&&j.data.gk,sv=state.sv||{};
    if(!k||k===sv.key)return;
    state.sv={url:j.data.gu||PUB_API,key:k};delete state.ui.gkOff;save0();
    if(typeof syncActs==='function')syncActs(true,false);
  }).catch(function(){});
}
function acctForce(){
  var a=acct();if(!a)return;
  acctCall('GET','/pub/account/data?meta=1').then(function(m){if(m&&m.ok)a.v=m.v;return acctPush(true);}).then(function(){openSheet();});
}
function acctLogout(){
  delete state.ui.acct;save0();try{if(window.google&&google.accounts&&google.accounts.id)google.accounts.id.disableAutoSelect();}catch(e){}
  toast('Déconnecté : tes données restent sur cet appareil');openSheet();
}
function acctExport(){
  acctCall('GET','/pub/account/export').then(function(j){
    if(!j.ok)throw new Error(j.error||'Erreur');
    var txt=JSON.stringify(j.export,null,2);
    try{var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'application/json'}));a.download='mes-donnees-triient.json';document.body.appendChild(a);a.click();setTimeout(function(){a.remove();},500);toast('Export téléchargé');}
    catch(e){try{navigator.clipboard.writeText(txt);toast('Export copié dans le presse-papiers');}catch(x){toast('Export impossible');}}
  }).catch(function(e){toast('Export impossible : '+((e&&e.message)||e));});
}
function acctDelete(){
  if(!acct()||!confirm('Supprimer définitivement ton compte et toutes les données enregistrées sur nos serveurs ? Tes données restent sur cet appareil.'))return;
  acctCall('DELETE','/pub/account').then(function(j){
    if(!j.ok&&j.status!==401&&j.status!==404)throw new Error(j.error||'Erreur');
    delete state.ui.acct;save0();track('account_deleted','');toast('Compte supprimé');openSheet();
  }).catch(function(e){toast('Suppression impossible : '+((e&&e.message)||e));});
}
function loadGsi(cb){
  if(window.google&&window.google.accounts&&window.google.accounts.id)return cb();
  if(gsiLoading)return setTimeout(function(){loadGsi(cb);},300);
  gsiLoading=true;
  var s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;
  s.onload=function(){gsiLoading=false;cb();};s.onerror=function(){gsiLoading=false;cb(new Error('gsi'));};
  document.head.appendChild(s);
}
function acctRenderBtn(){
  var el=document.getElementById('g-btn');
  if(!el||!pubCfg||!pubCfg.googleClientId||acct())return;
  loadGsi(function(err){
    if(err||!window.google){el.innerHTML='<p class="small muted">Connexion Google indisponible (bloqueur de contenu ?).</p>';return;}
    google.accounts.id.initialize({client_id:pubCfg.googleClientId,callback:function(r){acctLogin(r.credential);},auto_select:false});
    google.accounts.id.renderButton(el,{theme:el.getAttribute('data-theme')||'outline',size:'large',text:'continue_with',shape:'pill',width:Math.min(340,el.clientWidth||300),locale:'fr',logo_alignment:'left'});
  });
}
function accountFoldHtml(){
  var a=acct();
  if(!a){
    if(!pubCfg||!pubCfg.googleClientId)return '';
    setTimeout(acctRenderBtn,60);
    return '<p>Connecte-toi pour retrouver ton plan sur tous tes appareils. Nous enregistrons ton e-mail, ton nom et ton plan (séances cochées, réglages) dans ton compte. Tu peux tout exporter ou supprimer à tout moment.</p><div id="g-btn" style="display:flex;justify-content:center;min-height:44px"></div>';
  }
  return '<p><b>'+esc(a.name||a.email)+'</b><br><span class="small muted">'+esc(a.email)+'</span></p><p>Ton plan est enregistré dans ton compte'+(a.t?' · dernière synchro : '+ago(a.t):'')+'. Il se met à jour automatiquement.</p>'+
    (a.conflict?'<p style="color:#ffd60a">Une version plus récente existe dans ton compte (autre appareil ?). Charge-la en te reconnectant, ou écrase-la avec cet appareil.</p>':'')+(a.err?'<p class="small muted">'+esc(a.err)+'</p>':'')+
    '<div class="btns"><button class="btn pri" data-act="acctsave">Synchroniser maintenant</button><button class="btn" data-act="acctexport">Exporter mes données</button></div>'+
    '<button class="btn" data-act="acctout" style="margin-top:10px">Se déconnecter</button><button class="btn dng" data-act="acctdel" style="margin-top:10px">Supprimer mon compte</button>';
}
function accountSetupHtml(){
  if(!pubCfg||!pubCfg.googleClientId||acct())return acct()?'<p class="small muted" style="margin:14px 2px 0">Connecté en tant que '+esc(acct().email)+' : ton plan sera enregistré dans ton compte.</p>':'';
  setTimeout(acctRenderBtn,60);
  return '<div class="rsec" style="margin-top:22px"><div class="eyebrow">Déjà un compte ?</div><div id="g-btn" style="display:flex;justify-content:center;min-height:44px"></div></div>';
}
/* Mentions légales : renseigne ici ton nom d'éditeur et un contact (facultatifs) pour qu'ils s'affichent dans l'app. */
var LEGAL={editor:'',contact:''};
function legalHtml(){
  var p=function(t){return '<p style="font-size:14px;line-height:1.55">'+t+'</p>';};
  return '<h4>Éditeur</h4>'+p('Application gratuite, éditée à titre personnel et sans but commercial.'+(LEGAL.editor?' Éditeur : '+esc(LEGAL.editor)+'.':'')+(LEGAL.contact?' Contact : '+esc(LEGAL.contact)+'.':''))+
    p('Hébergement de l’application : Vercel Inc. Serveur relais (recherche de courses, synchronisation Garmin facultative) : Cloudflare, Inc.')+
    '<h4>Confidentialité</h4>'+p('Il n’y a ni publicité ni suivi publicitaire. Pour créer ton plan, tu crées un compte en te connectant avec Google. Ton plan, tes séances cochées et tes réglages sont enregistrés sur ton appareil et dans ton compte, pour que tu les retrouves partout. Pour suivre le service, le propriétaire de l’app peut voir ton nom, ton e-mail, ta course, ta progression (séances prévues et faites, semaine par semaine et par sport, et, sur les 12 dernières semaines, chaque séance de ton plan avec son état : faite à la main, cochée par ta montre ou pas faite) et ta date de dernière visite (et la marque de ta montre, si tu l’indiques). Si les statistiques d’usage sont activées, il voit aussi ta ville approximative, déduite de ta connexion, sans garder ton adresse IP, la durée et la distance de l’activité associée à une séance cochée par ta montre (pas ton parcours ni tes données de santé), et un journal de tes actions dans l’app (séance cochée, réglage modifié, absence ajoutée…), gardé un an au plus. Si tu actives le rappel la veille de ta course, l’adresse de notification de ton téléphone est enregistrée dans ton compte, seulement pour l’envoyer.')+
    p('Seule la recherche de courses envoie le texte que tu tapes (3 caractères ou plus) à notre serveur relais, qui interroge le calendrier World Triathlon. Rien n’est enregistré à ton nom ; les réponses sont simplement mises en cache quelques heures. Si tu actives la synchronisation Garmin, tes activités passent par intervals.icu et ce serveur relais, sans y être conservées.')+p('Nous comptons de façon <b>anonyme</b> quelques événements (ouverture de l’app, création d’un plan avec son format, course choisie, recherche sans résultat) pour améliorer le service : ce sont de simples compteurs par jour, sans identifiant, sans cookie et sans adresse IP enregistrée (elle sert seulement, sur le moment, à bloquer les envois abusifs). Tu peux les désactiver dans Réglages → À propos, et ils respectent l’option « Ne pas me suivre » de ton navigateur.')+p('Si tu actives la <b>sauvegarde cloud</b>, une copie de ton plan et de tes séances cochées est envoyée <b>chiffrée</b> (la clé reste dans ton code de récupération, que nous ne connaissons pas) : nous ne pouvons pas la lire. Tu peux la supprimer à tout moment dans Réglages. Ta clé intervals.icu n’y figure jamais.')+p('À la création du compte (connexion avec <b>Google</b>), nous enregistrons ton identifiant Google, ton e-mail, ton nom et les dates de connexion, ainsi que ton plan (course choisie, séances cochées, notes, réglages) pour le retrouver sur tous tes appareils. Si tu connectes Garmin, ta clé intervals.icu y est aussi enregistrée, chiffrée ; « Déconnecter Garmin » l’efface. Si les statistiques d’usage sont activées (Réglages → À propos), ton compte enregistre aussi ton type d’appareil et de navigateur (par exemple « iPhone · Safari »), si l’app est installée, si Garmin est connecté, le nombre de séances envoyées vers ta montre et d’activités Garmin reçues, et la date de tes visites (gardée un an). Elles servent uniquement à améliorer l’app ; les désactiver arrête cet enregistrement. Ces données ne sont ni vendues ni partagées. Tu peux les exporter ou supprimer ton compte à tout moment dans Réglages → Compte.')+
    '<h4>Avertissement</h4>'+p('Les plans proposés sont <b>indicatifs</b> et générés automatiquement : ils ne remplacent ni l’avis d’un médecin, ni celui d’un entraîneur. Consulte un professionnel de santé avant de reprendre ou d’intensifier une pratique sportive, et arrête-toi en cas de douleur ou de malaise. Tu t’entraînes sous ta seule responsabilité.')+
    '<h4>Données des courses</h4>'+p('Les noms, lieux, formats, distances et dates du catalogue sont donnés à titre indicatif, d’après des sources publiques (dont le calendrier de la Fédération Française de Triathlon et World Triathlon). Ils peuvent être incomplets ou changer : vérifie toujours auprès de l’organisateur avant de t’inscrire.')+
    '<h4>Marques et crédits</h4>'+p('IRONMAN et IRONMAN 70.3 sont des marques de leurs propriétaires ; Garmin, intervals.icu et World Triathlon sont cités pour identifier des services. Cette application est indépendante : elle n’est ni affiliée à ces organisations, ni approuvée par elles. Photo d’accueil : départ natation d’un Ironman, U.S. Navy (Chief Journalist Deborah Carson), domaine public.');
}
function openLegal(){showSheet('Mentions légales','Confidentialité, avertissement, crédits',legalHtml());sheetRoute('legal');}
