/* ---------- Suivi de l'app (propriétaire) ---------- */
var adminD=null,adminBusy=false,adminErr='',adminT=0;
function adminLoad(){
  if(adminBusy)return;
  adminBusy=true;adminErr='';
  if(tab==='admin')render(true);
  acctCall('GET','/pub/admin/stats?'+(admDays?'days='+admDays:'from='+admFrom+'&to='+admTo)).then(function(j){adminEv=j&&j.ok?j:null;if(tab==='admin')safeRender();}).catch(function(){});
  acctCall('GET','/pub/admin/overview').then(function(j){
    if(j&&j.ok){adminD=j;adminT=Date.now();}
    else adminErr=(j&&j.status===403)?'Accès réservé au propriétaire.':((j&&j.error)||'Chargement impossible.');
  }).catch(function(){adminErr='Serveur injoignable.';}).then(function(){adminBusy=false;if(tab==='admin')safeRender();});
}
function admFmt(k){return (FORMATS[k]&&FORMATS[k].n)||(k==='custom'?'Distances libres':'');}
// Distances de sa course (natation · vélo · course), vide si l'app ne les a pas transmises
function admDist(x){return x&&x.swimM>0&&x.bikeM>0&&x.runM>0?fk(x.swimM)+' · '+fk(x.bikeM)+' · '+fk(x.runM)+' km':'';}
// Pastilles d'un utilisateur : appareil, installation, Garmin, envois vers la montre (inconnu tant que son app n'a rien envoyé)
function admBadges(u){
  var b=[];
  if(u.device)b.push('<span class="chip">'+esc(u.device)+'</span>');
  if(u.installed!=null)b.push(u.installed?'<span class="chip ok">App installée</span>':'<span class="chip">Navigateur</span>');
  if(u.garmin!=null)b.push(u.garmin?'<span class="chip ok">Garmin</span>':'<span class="chip">Sans Garmin</span>');
  if(u.sent)b.push('<span class="chip">'+u.sent+' envoi'+(u.sent>1?'s':'')+' montre</span>');
  if(u.push)b.push('<span class="chip ok">Rappel veille de course</span>');
  var ad=admAdh(u.ps);if(ad&&ad.p4!=null)b.push('<span class="chip'+(ad.p4>=70?' ok':'')+'">4 dernières semaines : '+ad.p4+' %</span>');
  return b.length?'<div class="adm-b">'+b.join('')+'</div>':'';
}
// Prépa pas encore commencée : date de début et jours restants (null si déjà commencée ou inconnue)
function admPre(start){var d=parseISO(start);if(!d)return null;var n=diffDays(d,today());return n>0?{d:d,n:n}:null;}
function admPreHtml(pre){return '<div class="adm-pre">'+ic('week',18)+'<span><b>Prépa : début le '+esc(fmtLong(pre.d).replace(/^./,function(c){return c.toLowerCase();}))+'</b><small>dans '+pre.n+' jour'+(pre.n>1?'s':'')+'</small></span></div>';}
function admUser(u){
  var pre=admPre(u.raceStart),pctv=u.total?Math.round(u.done/u.total*100):0,rd=parseISO(u.raceDate);
  return '<button class="adm-u" data-act="admuser" data-id="'+esc(u.id||'')+'"><div class="row"><b class="adm-n">'+esc(u.name||u.email)+'</b>'+(u.owner?'<span class="chip">Toi</span>':'')+'<span class="sp"></span><span class="small muted">'+esc(ago(u.seen))+'</span>'+ic('right',16)+'</div>'+
    (u.name?'<div class="small muted adm-e">'+esc(u.email)+'</div>':'')+
    '<div class="adm-r">'+(u.race?'<b>'+esc(u.race)+'</b><br><span class="small muted">'+[rd?fmtDay(rd)+' '+rd.getFullYear():'',u.format==='custom'&&admDist(u)?admDist(u):admFmt(u.format),u.weeks?u.weeks+' semaines':''].filter(Boolean).map(esc).join(' · ')+'</span>':'<span class="small muted">Aucun plan créé</span>')+'</div>'+
    (u.race&&pre?admPreHtml(pre):u.race?(u.total?'<div class="pr-h" style="margin:8px 0 5px"><span>Progression</span><span>'+u.done+' / '+u.total+' séances · '+pctv+' %</span></div>'+bar(pctv):'<div class="small muted" style="margin-top:8px">Progression pas encore reçue</div>'):'')+
    admBadges(u)+'<div class="small muted" style="margin-top:8px">Inscrit le '+esc(admFull(u.created))+(u.visits?' · '+u.visits+' visite'+(u.visits>1?'s':''):'')+'</div></button>';
}
/* ---------- Zoom sur le plan d'un utilisateur ----------
   ps : résumé envoyé par son app à chaque visite (voir planSum). wk[i] = [séances prévues, faites, minutes prévues, faites] de la semaine i+1 ;
   sp = mêmes nombres par sport, sur les séances déjà passées ; cw = semaine en cours (0 : plan pas commencé). */
function admAdh(ps){
  if(!ps||!ps.wk)return null;
  var cw=ps.cw||0,n=0,d=0,n4=0,d4=0,k;
  Object.keys(ps.sp||{}).forEach(function(s){n+=ps.sp[s][0];d+=ps.sp[s][1];});
  for(k=Math.max(1,cw-4);k<cw;k++){var w=ps.wk[k-1];if(w){n4+=w[0];d4+=w[1];}}   // 4 dernières semaines terminées
  return {cw:cw,n:n,d:d,p:n?admPct(d,n):null,n4:n4,d4:d4,p4:n4?admPct(d4,n4):null};
}
function admPlanZoom(ps,r,now){
  var a=admAdh(ps);
  if(!a)return '<div class="adm-kv"><span>Pas encore reçu : il arrivera à sa prochaine ouverture de l’app (version du 3 décembre ou plus récente)</span></div>';
  now=now||Date.now();
  var kv=function(k,v){return '<div class="adm-kv"><span>'+k+'</span><b>'+v+'</b></div>';},st=r&&parseISO(r.start),nw=ps.wk.length,ld=parseISO(ps.ld);
  var mx=Math.max.apply(null,ps.wk.map(function(w){return w[2];}).concat([1]));
  var bars=ps.wk.map(function(w,i){
    var n=i+1,ds=st?addDays(st,i*7):null,cls=n>a.cw?'fut':n===a.cw?'cur':'';
    var t='Sem. '+n+(ds?' ('+fmtDay(ds)+')':'')+' : '+w[1]+' / '+w[0]+' séance'+(w[0]>1?'s':'')+' · '+fh(w[3])+' / '+fh(w[2]);
    return '<i class="'+cls+'" data-t="'+esc(t)+'" title="'+esc(t)+'"><em style="height:'+Math.max(6,Math.round(w[2]/mx*100))+'%"><b style="height:'+(w[2]?Math.min(100,Math.round(w[3]/w[2]*100)):0)+'%"></b></em></i>';
  }).join('');
  var n0=new Date(now),since=ld?diffDays(new Date(n0.getFullYear(),n0.getMonth(),n0.getDate()),ld):null;   // en jours de calendrier
  var h=kv('Semaine en cours',a.cw?a.cw+' sur '+nw:(st?'Commence le '+esc(fmtDay(st)+' '+st.getFullYear()):'Pas commencé'))+
    kv('Séances passées faites',a.n?a.d+' / '+a.n+' · '+a.p+' %':'<span class="muted">Aucune séance passée</span>')+
    kv('4 dernières semaines',a.n4?a.d4+' / '+a.n4+' · '+a.p4+' %':'<span class="muted">Pas encore de semaine terminée</span>')+
    kv('Dernière séance faite',ld?esc(fmtDay(ld)+' '+ld.getFullYear())+'<br><span class="small muted">'+(since<=0?'aujourd’hui':'il y a '+since+' j')+'</span>':'<span class="muted">Aucune</span>')+
    kv('Cochées par Garmin / à la main',(ps.gl||0)+' / '+(ps.mn||0));
  h+='<div class="adm-hw"><div class="adm-ro"><span>Minutes prévues (gris) et faites (couleur), semaine par semaine</span></div><div class="adm-hist adm-pw">'+bars+'</div><div class="adm-hl"><span>Sem. 1</span><span>Sem. '+nw+'</span></div></div>';
  var sps=['swim','bike','run','brick','str'].filter(function(k){return ps.sp&&ps.sp[k]&&ps.sp[k][0];});
  if(sps.length)h+='<div class="adm-sp">'+sps.map(function(k){var x=ps.sp[k];return prRow(esc(SPN[k]==='Brick'?'Enchaînement':SPN[k]==='Renfo'?'Renforcement':SPN[k]),x[1]+' / '+x[0]+' · '+fh(x[3])+' / '+fh(x[2]),admPct(x[1],x[0]),'var(--'+(k==='brick'?'run':k)+')');}).join('')+
    '<p class="small muted" style="margin:6px 0 0">Par sport : séances déjà passées seulement.</p></div>';
  return h;
}
/* À relancer : plan commencé, course à venir, et absent depuis 7 jours ou plus, ou aucune séance faite sur ses 2 dernières semaines terminées. */
function admToNudge(users,now){
  now=now||Date.now();var DAY=864e5,td=isoDate(new Date(now));
  return users.filter(function(u){return !u.owner&&u.race&&u.raceDate>=td&&u.raceStart&&u.raceStart<=td;}).map(function(u){
    var abs=Math.floor((now-u.seen)/DAY),ps=u.ps,cw=ps&&ps.cw||0,n2=0,d2=0,k,why=[];
    if(ps)for(k=Math.max(1,cw-2);k<cw;k++){var w=ps.wk[k-1];if(w){n2+=w[0];d2+=w[1];}}
    if(abs>=7)why.push('absent depuis '+abs+' j');
    if(n2&&!d2)why.push('aucune séance sur ses 2 dernières semaines');
    if(!why.length)return null;
    if(!u.done)why.push('aucune séance faite depuis le début');
    return {u:u,abs:abs,why:why};
  }).filter(Boolean).sort(function(a,b){return b.abs-a.abs;});
}
function admNudgeHtml(list){
  if(!list.length)return '<p class="small muted" style="margin:0">Personne à relancer : tous les plans commencés sont suivis.</p>';
  return list.map(function(x){var u=x.u;
    return '<button class="adm-u" data-act="admuser" data-id="'+esc(u.id||'')+'"><div class="row"><b class="adm-n">'+esc(u.name||u.email)+'</b><span class="sp"></span>'+ic('right',16)+'</div>'+
      '<div class="small muted adm-e">'+esc(u.email)+'</div><div class="small" style="margin-top:6px">'+esc(x.why.join(' · '))+'</div>'+
      '<div class="small muted" style="margin-top:4px">'+esc(u.race)+(u.ps&&u.ps.cw?' · semaine '+u.ps.cw+' sur '+u.ps.wk.length:'')+'</div></button>';
  }).join('')+'<p class="small muted" style="margin:8px 4px 0">Plans commencés, course à venir : absent depuis 7 jours ou plus, ou aucune séance faite sur ses 2 dernières semaines terminées.</p>';
}
/* Fiche d'un utilisateur (#admin?s=usr:ID) */
var admCache={},admCur=null;
// Date et heure : « jeu. 5 nov. · 09:54 » (année ajoutée si ce n'est pas l'année en cours) ; admFull : toujours avec l'année
function admHM(d){return ('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2);}
function admWhen(t){var d=new Date(t);return DAYS[(d.getDay()+6)%7].slice(0,3).toLowerCase()+'. '+fmtDay(d)+(d.getFullYear()!==new Date().getFullYear()?' '+d.getFullYear():'')+' · '+admHM(d);}
function admFull(t){if(!t)return '–';var d=new Date(t);return DAYS[(d.getDay()+6)%7].slice(0,3).toLowerCase()+'. '+fmtDay(d)+' '+d.getFullYear()+' à '+admHM(d);}
function openAdmUser(id){
  var u=((adminD&&adminD.users)||[]).filter(function(x){return x.id===id;})[0];
  admCur=id;
  showSheet(u?(u.name||u.email):'Utilisateur',u&&u.name?u.email:'',admCache[id]?admDetail(admCache[id]):'<div id="adm-det"><div class="skel" aria-label="Chargement"><i></i><i></i></div></div>');
  sheetRoute('usr:'+id);
  acctCall('GET','/pub/admin/user?id='+encodeURIComponent(id)).then(function(j){
    if(!j||!j.ok)throw new Error((j&&j.error)||'Erreur');
    admCache[id]=j;var el=document.getElementById('adm-det');if(admCur===id&&el)el.outerHTML=admDetail(j);
  }).catch(function(e){var el=document.getElementById('adm-det');if(admCur===id&&el&&!admCache[id])el.innerHTML='<p class="small muted">Fiche indisponible ('+esc(errTxt(e))+').</p>';});
}
function admDetail(j){
  var u=j.user,r=j.race,p=j.plan,vs=j.visits||[],kv=function(k,v){return '<div class="adm-kv"><span>'+k+'</span><b>'+v+'</b></div>';};
  var yn=function(v,a,b){return v==null?'<span class="muted">Inconnu</span>':v?a:b;},grp2=function(t,rows,def){var p=t.split(' · ');return admFoldHtml('adm-u-'+p[0].toLowerCase().replace(/[^a-z]+/g,'-'),t,'','<div class="scard">'+rows+'</div>',def);};
  var pre0=r&&admPre(r.start),h=(pre0?admPreHtml(pre0):'')+grp2('Profil',
    kv('E-mail',esc(u.email))+kv('Inscrit le',esc(admFull(u.created)))+kv('Dernière visite',esc(admFull(u.seen))+'<br><span class="small muted">'+esc(ago(u.seen))+'</span>')+kv('Connexion Google',esc(admFull(u.lastLogin)))+
    kv('Visites',u.visits==null?'<span class="muted">Inconnu</span>':u.visits)+kv('Dernier appareil',u.device?esc(u.device):'<span class="muted">Inconnu</span>')+kv('App installée',yn(u.installed,'Oui','Pas encore vue')),true);
  h+=grp2('Garmin',kv('Connexion',yn(u.garmin,'Connecté','Non connecté')+(u.garminKey?' · clé dans le compte':''))+kv('Séances envoyées vers la montre',u.sent==null?'<span class="muted">Inconnu</span>':u.sent)+kv('Activités Garmin reçues',u.acts==null?'<span class="muted">Inconnu</span>':u.acts));
  if(r){var rd=parseISO(r.date),pc=u.total?Math.round(u.done/u.total*100):0,pre=admPre(r.start),sd=parseISO(r.start);
    h+=grp2('Plan',kv('Course',esc(r.name||'Sans nom'))+kv('Date',esc(rd?fmtDay(rd)+' '+rd.getFullYear():'–'))+kv('Format',esc(admFmt(r.format)||'–'))+(admDist(r)?kv('Distances',esc(admDist(r))+(r.bikeUp||r.runUp?'<br><span class="small muted">'+esc([r.bikeUp?'vélo D+ '+r.bikeUp+' m':'',r.runUp?'course D+ '+r.runUp+' m':''].filter(Boolean).join(' · '))+'</span>':'')):'')+kv('Début de prépa',sd?esc(fmtDay(sd)+' '+sd.getFullYear())+(pre?'<br><span class="small muted">dans '+pre.n+' j</span>':''):'–')+kv('Montre déclarée',j.watch?esc((WATCHES.filter(function(x){return x[0]===j.watch;})[0]||[0,j.watch])[1]):'<span class="muted">Non indiquée</span>')+kv('Durée',esc((r.weeks||'–')+' semaines'))+(r.sessions?kv('Séances par semaine',r.sessions):'')+
      (r.sc?kv('Séances par sport',esc([['swim','natation'],['bike','vélo'],['run','course'],['brick','enchaînement'],['str','renfo']].filter(function(k){return r.sc[k[0]];}).map(function(k){return r.sc[k[0]]+' '+k[1];}).join(' · '))):'')+
      (r.vt&&Object.keys(r.vt).length?kv('Volumes réglés',VT_UI.filter(function(x){return r.vt[x[0]];}).map(function(x){var v=r.vt[x[0]];return esc(x[1])+' : '+(v[0]===v[1]?fh(v[0]):fh(v[0])+' → '+fh(v[1]));}).join('<br>')):'')+
      kv('Progression',u.total?u.done+' / '+u.total+' · '+pc+' %':'<span class="muted">Pas encore reçue</span>')+(p?kv('Séances cochées',p.checked)+kv('Associations manuelles',p.linked)+kv('Questionnaire de niveau',p.levelTest?'Rempli':'Non')+kv('Absences',p.away)+(p.injuries!=null?kv('Blessures déclarées',p.injuries+(p.paused?' · <span class="chip">en pause</span>':'')):'')+kv('Séances manquées traitées',p.missed):''),true);}
  else h+=grp2('Plan',kv('Course','<span class="muted">Aucun plan créé</span>'));
  if(r)h+=grp2('Son plan, semaine par semaine',admPlanZoom(j.ps,r),true);
  var sts=(j.steps||[]).slice().sort(function(x,y){return x.date>y.date?1:-1;});
  if(r)h+=grp2('Courses intermédiaires'+(sts.length?' · '+sts.length:''),sts.length?sts.map(function(st){
    var sd=parseISO(st.date),k=STEP_K[st.kind]?st.kind:'tri';
    return '<div class="adm-st"><span class="ad-ic sp-'+(k==='tri'?'race':k)+'">'+ic(STEP_ICO[k],18)+'</span><div><b>'+esc(st.name||'Sans nom')+'</b>'+
      '<div class="small muted">'+[sd?fmtDay(sd)+' '+sd.getFullYear():'',stepDist({kind:k,format:st.format,distM:st.distM}),st.city].filter(Boolean).map(esc).join(' · ')+'</div></div>'+
      '<span class="chip'+(st.prio==='key'?' ok':'')+'">'+esc(STEP_P[st.prio]||'Préparation')+'</span></div>';
  }).join(''):kv('Aucune course renseignée',''));
  // Visites des 30 derniers jours, jour par jour
  var now=new Date(),d0=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime()-29*864e5,days=[],i,n30=0;
  for(i=0;i<30;i++)days.push(0);
  vs.forEach(function(v){if(v.kind!=='visit'||v.t<d0)return;var k=Math.floor((v.t-d0)/864e5);if(k>=0&&k<30){days[k]++;n30++;}});
  var mx=Math.max.apply(null,days)||1;
  var dd30=days.map(function(_,k){return isoDate(new Date(d0+k*864e5+43200000));});
  h+=grp2('Visites sur 30 jours · '+n30,admHist(days,[fmtDay(new Date(d0)),'Aujourd’hui'],dd30,['visite','visites']),true);
  // Appareils : chacun avec ses propres valeurs (Garmin et envois vers la montre sont enregistrés sur chaque appareil)
  if((j.devices||[]).length)h+=grp2('Appareils · '+j.devices.length,j.devices.map(function(x){
    var t=[x.n?x.n+' visite'+(x.n>1?'s':''):'',x.garmin===1?'Garmin':x.garmin===0?'sans Garmin':'',x.sent?x.sent+' envoi'+(x.sent>1?'s':'')+' montre':'','vu '+admWhen(x.last)].filter(Boolean);
    return '<div class="adm-kv"><span>'+esc(x.device||'Inconnu')+'</span><b>'+esc(t.join(' · '))+'</b></div>';}).join(''));
  h+=grp2('Historique',vs.length?vs.slice(0,60).map(function(v){return '<div class="adm-v"><time>'+esc(admWhen(v.t))+'</time><span>'+(v.kind==='login'?'<b>Connexion Google</b>':esc(v.device||'Visite'))+'</span></div>';}).join(''):'<div class="adm-kv"><span>Aucune visite enregistrée pour l’instant</span></div>');
  h+='<p class="small muted" style="margin:12px 4px 0">Installation, Garmin et envois vers la montre réunissent tous ses appareils : oui si c’est vrai sur au moins un, et le plus grand nombre d’envois. Ces informations ne sont connues que si l’utilisateur a gardé les statistiques d’usage activées, et seulement depuis cette version de l’app.</p>';
  return '<div id="adm-det">'+h+'</div>';
}
/* ---------- Suivi de l'app : analyse (propriétaire) ----------
   Deux sources : les compteurs anonymes par jour (route /pub/admin/stats : écran d'accueil, formulaire, plans remplis, ouvertures, recherches…)
   et les comptes (vue d'ensemble : inscription, visites, progression, appareil, Garmin). Le compte du propriétaire est exclu des calculs.
   admAnalytics est pure (données en entrée, HTML en sortie) pour pouvoir être testée. */
var adminEv=null,admDays=30,admFrom='',admTo='';
function admPct(a,b){return b?Math.round(a/b*100):0;}
function admCount(list,key){var o={};list.forEach(function(x){var k=key(x);if(k)o[k]=(o[k]||0)+1;});return Object.keys(o).map(function(k){return [k,o[k]];}).sort(function(a,b){return b[1]-a[1];});}
function admRows(list,total,col){var mx=Math.max.apply(null,list.map(function(x){return x[1];}).concat([1]));return list.map(function(x){return prRow(esc(x[0]),x[1]+(total?' · '+admPct(x[1],total)+' %':''),Math.round(x[1]/mx*100),col);}).join('');}
// Histogramme jour par jour : touche, glisse le doigt ou survole pour lire la valeur d'un jour (dates : AAAA-MM-JJ, unit : [singulier, pluriel]).
// Chaque jour est une colonne pleine hauteur (<i>), la barre visible est dedans (<em>) : même un jour à 0 se touche facilement.
function admHist(vals,lbl,dates,unit){
  var mx=Math.max.apply(null,vals.concat([1])),tot=vals.reduce(function(p,c){return p+c;},0),u=function(n){return n+' '+(unit?(n>1?unit[1]:unit[0]):'');};
  return '<div class="adm-hw"><div class="adm-ro"><span>Total '+u(tot)+'</span><span>max '+Math.max.apply(null,vals.concat([0]))+'</span></div><div class="adm-hist">'+vals.map(function(c,i){var d=dates&&parseISO(dates[i]),t=(d?DAYS[(d.getDay()+6)%7].slice(0,3).toLowerCase()+'. '+fmtDay(d):'')+' : '+u(c);return '<i'+(c?'':' class="z"')+' data-t="'+esc(t)+'" title="'+esc(t)+'"><em style="height:'+(c?Math.max(8,Math.round(c/mx*100)):4)+'%"></em></i>';}).join('')+'</div><div class="adm-hl"><span>'+esc(lbl[0])+'</span><span>'+esc(lbl[1])+'</span></div></div>';
}
// le jour se déduit de la position horizontale : pas besoin de viser une barre fine
function admHistAt(h,x){
  var bars=h.querySelectorAll('i'),r=h.getBoundingClientRect();if(!bars.length||!r.width)return;
  var b=bars[Math.max(0,Math.min(bars.length-1,Math.floor((x-r.left)/r.width*bars.length)))],w=h.closest('.adm-hw'),ro=w&&w.querySelector('.adm-ro');
  if(!ro||b.classList.contains('on'))return;
  Array.prototype.forEach.call(h.querySelectorAll('i.on'),function(x){x.classList.remove('on');});
  b.classList.add('on');ro.innerHTML='<b>'+esc(b.getAttribute('data-t'))+'</b>';
}
var admScrub=null;
document.addEventListener('pointerdown',function(e){var h=e.target&&e.target.closest&&e.target.closest('.adm-hist');if(!h)return;admScrub=h;admHistAt(h,e.clientX);});
document.addEventListener('pointermove',function(e){var h=admScrub||(e.pointerType==='mouse'&&e.target&&e.target.closest&&e.target.closest('.adm-hist'));if(h)admHistAt(h,e.clientX);});
document.addEventListener('pointerup',function(){admScrub=null;});
document.addEventListener('pointercancel',function(){admScrub=null;});
// Blocs dépliants du suivi : ouverts ou fermés comme on les a laissés (la page se recharge à chaque actualisation)
var admFold={};
function admFoldHtml(id,title,sub,body,def){
  var o=admFold[id]!==undefined?admFold[id]:!!def;
  return '<details class="fold adm-f" data-fold="'+id+'"'+(o?' open':'')+'><summary><span>'+title+(sub?'<small>'+sub+'</small>':'')+'</span></summary><div class="fbody">'+body+'</div></details>';
}
document.addEventListener('toggle',function(e){var d=e.target,k=d&&d.getAttribute&&d.getAttribute('data-fold');if(k&&/^adm-/.test(k))admFold[k]=d.open;},true);
function admPlanLbl(p){var x=String(p).split('|'),f=FORMATS[x[0]];return (f?f.n:x[0])+(x[1]?' · '+x[1].replace('s',' séances'):'')+(x[2]?' · '+(['Débutant','Intermédiaire','Confirmé'][+x[2].slice(1)]||x[2]):'');}
// end : fin de la période affichée (par défaut maintenant) ; perLbl : son libellé (« 7 jours », « du 3 au 10 déc. 2026 »)
function admAnalytics(D,E,days,now,end,perLbl){
  now=now||Date.now();end=end||now;var perL=perLbl||(days===1?'1 jour':days+' jours');
  var DAY=864e5,U=(D.users||[]).filter(function(u){return !u.owner;}),n=U.length,T=(E&&E.totals)||{},t=function(k){return T[k]||0;},since=Date.parse(new Date(end-(days-1)*DAY).toISOString().slice(0,10)+'T00:00:00Z');   // début du 1er jour UTC affiché
  var tile=function(v,l,sub){return '<div class="adm-c"><b>'+v+'</b><span>'+l+'</span>'+(sub?'<small>'+sub+'</small>':'')+'</div>';},h='';
  var card=function(title,sub,body){return admFoldHtml('adm-'+title.toLowerCase().replace(/[^a-z]+/g,'-'),title,sub,body,/^Activit/.test(title));};
  var newN=U.filter(function(u){return u.created>=since&&u.created<since+days*DAY;}).length;
  // 1. Entonnoir d'inscription
  if(E){
    var steps=[['Page d’accueil vue',t('gate_view')],['« Créer mon plan » touché',t('guest_start')],['Formulaire « Ta course » ouvert',t('setup_view')],['Plan rempli',t('plan_created')],['Compte créé',newN]],top=Math.max(steps[0][1],1);
    var fun=steps.map(function(st,i){var prev=i?steps[i-1][1]:0;return prRow(st[0],st[1]+(i&&prev?' · '+admPct(st[1],prev)+' %':''),Math.round(st[1]/top*100));}).join('');
    fun+='<div class="adm-g" style="margin-top:6px">'+tile(admPct(newN,steps[0][1])+' %','Visiteur → compte')+tile(admPct(newN,t('plan_created'))+' %','Plan rempli → compte')+'</div>'+
      '<p class="small muted" style="margin:10px 0 0">Le pourcentage de chaque ligne est calculé par rapport à l’étape précédente. Les étapes viennent des compteurs anonymes, une fois par appareil (un visiteur qui recharge la page ne compte qu’une fois, mais iPhone puis ordinateur comptent deux fois) ; la dernière vient des comptes.</p>';
    // Par source (depuis le 27 novembre 2026) : d'où viennent les visiteurs, et lesquelles de ces sources amènent des comptes
    var tq0=E.top||{},srcs={};
    ['gate_view','guest_start','login_step','signup'].forEach(function(k,i){(tq0[k]||[]).forEach(function(x){var r=srcs[x[0]]||(srcs[x[0]]=[0,0,0,0]);r[i]+=x[1];});});
    var sl=Object.keys(srcs).sort(function(a,b){return srcs[b][3]-srcs[a][3]||srcs[b][0]-srcs[a][0];});
    if(sl.length){var td=function(v,b){return '<td style="padding:7px 0 7px 8px;text-align:'+(b?'left':'right')+';border-top:1px solid var(--brd)">'+v+'</td>';};
      fun+='<div class="eyebrow" style="margin:16px 0 4px">Par source</div><table style="width:100%;font-size:13.5px;border-collapse:collapse;font-variant-numeric:tabular-nums"><tr style="color:var(--t2);font-size:12px">'+td('Source',1)+td('Visites')+td('Créer')+td('Plan prêt')+td('<b>Comptes</b>')+'</tr>'+
        sl.slice(0,10).map(function(k){var r=srcs[k];return '<tr>'+td(esc(k),1)+td(r[0])+td(r[1])+td(r[2])+td('<b>'+r[3]+'</b>')+'</tr>';}).join('')+'</table>'+
        '<p class="small muted" style="margin:8px 0 0">Source retenue à la première visite : ?utm_source= dans ton lien, sinon l’appli qui l’a ouvert (Instagram…), sinon le site d’où vient la personne, sinon « direct ». Mesuré depuis le 27 novembre 2026.</p>';}
    h+=card('Entonnoir d’inscription',perL,fun);
  }
  // 2. Activité jour par jour
  if(E){
    var dd=[],opens=[],plans=[],accs=[],i;
    // jours en heure universelle, comme les compteurs du serveur (sinon, entre minuit et 1 h ou 2 h, tout glisse d'un jour)
    var utcDay=function(t){return new Date(t).toISOString().slice(0,10);};
    for(i=days-1;i>=0;i--)dd.push(utcDay(end-i*DAY));
    var people=[];
    dd.forEach(function(d){var x=(E.daily||{})[d]||{};opens.push(x.open||0);plans.push(x.plan_created||0);people.push((E.acc||{})[d]||0);accs.push(U.filter(function(u){return utcDay(u.created)===d;}).length);});
    var sum=function(a){return a.reduce(function(p,c){return p+c;},0);},lbl=[fmtDay(parseISO(dd[0])),utcDay(end)===utcDay(now)?'Aujourd’hui':fmtDay(parseISO(dd[dd.length-1]))];
    var avg=function(a){return String(Math.round(sum(a)/days*10)/10).replace('.',',');};
    h+=card('Activité',perL,'<div class="adm-g" style="margin-top:0">'+tile(avg(people),'Personnes actives par jour','en moyenne, comptes distincts')+tile(avg(opens),'Appareils actifs par jour','en moyenne')+tile(sum(accs),'Nouveaux comptes')+tile(t('install'),'Premiers lancements','navigateurs ou appareils neufs')+'</div>'+
      '<div class="eyebrow" style="margin:16px 0 0">Personnes actives</div>'+admHist(people,lbl,dd,['personne','personnes'])+
      '<div class="eyebrow" style="margin:10px 0 0">Appareils qui ouvrent l’app</div>'+admHist(opens,lbl,dd,['appareil','appareils'])+
      '<div class="eyebrow" style="margin:10px 0 0">Nouveaux comptes</div>'+admHist(accs,lbl,dd,['compte','comptes'])+
      '<details class="adm-lex"><summary>Comment lire ces chiffres</summary>'+
        '<p><b>Personnes actives</b> : comptes distincts qui ont ouvert l’app ce jour-là. Une personne sur iPhone et sur ordinateur compte une fois. Seuls les comptes qui gardent les statistiques d’usage activées sont suivis.</p>'+
        '<p><b>Appareils actifs</b> : navigateurs ou apps installées qui ont ouvert l’app ce jour-là, une fois par jour chacun, sans compte nécessaire. Une même personne peut en avoir plusieurs (sur iPhone, Safari et l’app installée comptent séparément).</p>'+
        '<p><b>Premiers lancements</b> : premières ouvertures sur un navigateur ou un appareil. Changer de navigateur ou effacer ses données compte à nouveau : ce n’est pas un nombre de personnes.</p>'+
        '<p><b>Nouveaux comptes</b> : inscriptions réelles, sans doublon. Toutes les dates sont en heure universelle (une heure de décalage avec la France en hiver).</p></details>');
  }
  // 2 bis. Installation de l'app : navigateurs d'autres applis (Instagram…), proposition d'installation, installations
  if(E){
    var tq=E.top||{},part=function(k,i,lb){var m={};(tq[k]||[]).forEach(function(x){var q=String(x[0]).split(':')[i]||'';q=lb[q]||q;if(q)m[q]=(m[q]||0)+x[1];});return Object.keys(m).map(function(q){return [q,m[q]];}).sort(function(a,b){return b[1]-a[1];});};
    var iv=t('install_card_view'),ic_=t('install_click'),ia=t('install_accepted'),inst=n?U.filter(function(u){return u.installed===1;}).length:0;
    var apps=part('inapp_view',0,{app:'Autre appli',instagram:'Instagram',facebook:'Facebook',messenger:'Messenger',whatsapp:'WhatsApp',tiktok:'TikTok',snapchat:'Snapchat',linkedin:'LinkedIn',x:'X',google:'Google',pinterest:'Pinterest',wechat:'WeChat',line:'Line'});
    var wh=part('inapp_view',1,{visiteur:'Page d’accueil visiteur',connexion:'Écran de connexion',app:'Dans l’app'});
    var ways=part('install_card_view',1,{prompt:'Bouton « Installer » (Android, ordinateur)',ios:'Guide iPhone',android:'Guide Android (menu du navigateur)'});
    var acts=part('inapp_action',0,{copy:'Lien copié',chrome:'« Ouvrir dans Chrome »',safari:'« Ouvrir dans Safari »'});
    var fz=[['Proposition vue',iv],['« Installer l’app » touché',ic_],['Installation acceptée',ia]],t0=Math.max(iv,1);
    h+=card('Installation de l’app',perL,
      '<div class="adm-g" style="margin-top:0">'+tile(n?admPct(inst,n)+' %':'–','Comptes avec l’app installée',n?inst+' sur '+n:'')+tile(t('appinstalled'),'Installations signalées','Android et ordinateur : l’iPhone ne le signale pas')+
        tile(t('inapp_view'),'Arrivées dans une autre appli','Instagram, Facebook… : ni connexion ni installation possibles')+tile(t('inapp_action'),'Lien rouvert ou copié','depuis le bandeau')+tile(t('plan_link'),'Plans arrivés dans le navigateur','créés dans Instagram, rouverts dans Safari ou Chrome avec le lien')+'</div>'+
      '<div class="eyebrow" style="margin:16px 0 8px">Proposition d’installation</div>'+
      fz.map(function(st,i){var prev=i?fz[i-1][1]:0;return prRow(st[0],st[1]+(i&&prev?' · '+admPct(st[1],prev)+' %':''),Math.round(st[1]/t0*100));}).join('')+
      admRows([['« Plus tard »',t('install_later')],['Refusée dans la fenêtre du navigateur',t('install_dismissed')]],0)+
      (ways.length?'<div class="eyebrow" style="margin:16px 0 8px">Proposition vue, selon l’appareil</div>'+admRows(ways,0):'')+
      (apps.length?'<div class="eyebrow" style="margin:16px 0 8px">Ouvert depuis l’appli</div>'+admRows(apps,0):'')+
      (wh.length?'<div class="eyebrow" style="margin:16px 0 8px">Bandeau vu sur</div>'+admRows(wh,0):'')+
      (acts.length?'<div class="eyebrow" style="margin:16px 0 8px">Réaction au bandeau</div>'+admRows(acts,0):'')+
      '<p class="small muted" style="margin:10px 0 0">Affichages comptés une fois par jour et par appareil. Sur iPhone, l’installation passe par le menu Partager : elle n’est connue que par « Comptes avec l’app installée », mis à jour à l’ouverture de l’app installée.</p>');
  }
  // 3. Engagement des comptes
  if(n){
    var withPlan=U.filter(function(u){return u.race;}).length,active=U.filter(function(u){return u.done>0;}).length,back=U.filter(function(u){return (u.visits||0)>=2;}).length;
    var el7=U.filter(function(u){return u.created<=now-7*DAY;}),r7=el7.filter(function(u){return u.seen>=u.created+7*DAY;}).length,el30=U.filter(function(u){return u.created<=now-30*DAY;}),r30=el30.filter(function(u){return u.seen>=u.created+30*DAY;}).length;
    var prog=U.filter(function(u){return u.total>0;}),avgP=prog.length?Math.round(prog.reduce(function(p,u){return p+u.done/u.total;},0)/prog.length*100):0;
    var rec=[['Aujourd’hui',0,1],['2 à 7 jours',1,7],['8 à 30 jours',7,30],['Plus de 30 jours',30,1e9]].map(function(b){return [b[0],U.filter(function(u){var a=(now-u.seen)/DAY;return a>=b[1]&&a<b[2];}).length];});
    h+=card('Engagement','sur '+n+' compte'+(n>1?'s':''),
      '<div class="adm-g" style="margin-top:0">'+tile(admPct(withPlan,n)+' %','Avec un plan')+tile(admPct(active,n)+' %','Au moins 1 séance cochée')+tile(admPct(back,n)+' %','Revenus (2 visites ou plus)')+tile(avgP+' %','Plan réalisé en moyenne')+
      tile(el7.length?admPct(r7,el7.length)+' %':'–','Encore là après 7 jours',el7.length?r7+' sur '+el7.length:'pas encore de recul')+tile(el30.length?admPct(r30,el30.length)+' %':'–','Encore là après 30 jours',el30.length?r30+' sur '+el30.length:'pas encore de recul')+'</div>'+
      '<div class="eyebrow" style="margin:16px 0 8px">Dernière visite</div>'+admRows(rec,n)+
      '<p class="small muted" style="margin:10px 0 0">« Encore là » : comptes revenus au moins 7 (ou 30) jours après leur inscription, parmi ceux inscrits depuis assez longtemps.</p>');
    // 4. Qui sont-ils
    var dev=admCount(U,function(u){return u.device?u.device.split(' · ')[0]:'';}),how=[['App installée',U.filter(function(u){return u.installed===1;}).length],['Navigateur seulement',U.filter(function(u){return u.installed===0;}).length]];
    var fm=admCount(U.filter(function(u){return u.format;}),function(u){return admFmt(u.format);}),wk=admCount(U.filter(function(u){return u.weeks;}),function(u){return u.weeks<=12?'12 semaines ou moins':u.weeks<=20?'13 à 20 semaines':u.weeks<=30?'21 à 30 semaines':'Plus de 30 semaines';});
    var mo=admCount(U.filter(function(u){var d=parseISO(u.raceDate);return d&&d.getTime()>=now-DAY;}),function(u){var d=parseISO(u.raceDate);return MONTHS_L[d.getMonth()]+' '+d.getFullYear();});
    mo.sort(function(a,b){var p=function(x){var q=x[0].split(' ');return +q[1]*12+MONTHS_L.indexOf(q[0]);};return p(a)-p(b);});
    h+=card('Qui sont-ils','',
      (fm.length?'<div class="eyebrow" style="margin:0 0 8px">Format de course</div>'+admRows(fm,withPlan):'')+
      (wk.length?'<div class="eyebrow" style="margin:16px 0 8px">Durée du plan</div>'+admRows(wk,withPlan):'')+
      (mo.length?'<div class="eyebrow" style="margin:16px 0 8px">Mois de course à venir</div>'+admRows(mo.slice(0,8),0):'')+
      (dev.length?'<div class="eyebrow" style="margin:16px 0 8px">Appareil</div>'+admRows(dev,0):'')+
      (how[0][1]+how[1][1]?'<div class="eyebrow" style="margin:16px 0 8px">Façon d’utiliser l’app</div>'+admRows(how,how[0][1]+how[1][1]):'')+
      '<div class="eyebrow" style="margin:16px 0 8px">Garmin</div>'+admRows([['Garmin connecté',U.filter(function(u){return u.garmin===1;}).length],['Ont envoyé au moins une séance sur la montre',U.filter(function(u){return u.sent>0;}).length]],n));
  }
  // 5. Ce qu'ils cherchent et choisissent
  if(E){
    var tp=(E.top||{}),lst=function(k,f){return (tp[k]||[]).slice(0,8).map(function(x){return [f?f(x[0]):x[0],x[1]];});};
    var pc=lst('plan_created',admPlanLbl),rp=lst('race_pick'),sm=lst('search_miss'),wpk=lst('watch_pick',function(p){return (WATCHES.filter(function(x){return x[0]===p;})[0]||[0,p])[1];});
    // Garmin : seuls les compteurs marqués (« u » : assistant ouvert, une fois par appareil ; « wiz » : réussite de l'assistant ; « sync » : clé déjà présente)
    // sont comparables entre eux. Les anciens compteurs sans marque mélangeaient ouvertures répétées et synchronisations : affichés à part.
    var pv=function(k,p){var r=(tp[k]||[]).filter(function(x){return x[0]===p;})[0];return r?r[1]:0;},wo=pv('wiz_start','u'),wk2=pv('garmin_connected','wiz'),gs=pv('garmin_connected','sync');
    var oldW=t('wiz_start')-wo,oldG=t('garmin_connected')-wk2-gs,gAcc=U.filter(function(u){return u.garmin===1;}).length;
    var gw='<div class="adm-g" style="margin-top:0">'+tile(wo,'Ont ouvert l’assistant','appareils')+tile(wk2,'Connectés via l’assistant','appareils')+tile(t('wiz_error'),'Échecs de connexion','tentatives, une personne peut réessayer')+tile(wo?admPct(Math.min(wk2,wo),wo)+' %':'–','Assistant réussi',wo?wk2+' sur '+wo:'pas encore de données')+'</div>'+
      '<div class="eyebrow" style="margin:16px 0 8px">Autres repères</div>'+admRows([['Comptes avec Garmin connecté (aujourd’hui)',gAcc],['Garmin retrouvé sur un nouvel appareil, sans l’assistant',gs]],0)+
      (oldW||oldG?'<p class="small muted" style="margin:10px 0 0">Anciens compteurs, avant la correction du 5 novembre : '+oldW+' ouverture'+(oldW>1?'s':'')+' de l’assistant et '+oldG+' « Garmin connecté ». Ils comptaient chaque ouverture et chaque appareil qui retrouvait sa clé (changement de domaine, deuxième appareil, propriétaire compris) : ils ne se comparent pas entre eux.</p>':'')+
      '<p class="small muted" style="margin:10px 0 0">Le chiffre fiable des personnes est « Comptes avec Garmin connecté » : il vient des comptes, sans doublon, et se met à jour à la prochaine ouverture de l’app de chacun.</p>';
    h+=card('Choix et recherches',perL,
      (pc.length?'<div class="eyebrow" style="margin:0 0 8px">Plans remplis (format · séances · niveau)</div>'+admRows(pc,0):'')+
      (rp.length?'<div class="eyebrow" style="margin:16px 0 8px">Courses choisies dans la liste</div>'+admRows(rp,0):'')+
      (wpk.length?'<div class="eyebrow" style="margin:16px 0 8px">Montres déclarées</div>'+admRows(wpk,0):'')+
      (sm.length?'<div class="eyebrow" style="margin:16px 0 8px">Recherches sans résultat</div>'+admRows(sm,0)+'<p class="small muted" style="margin:6px 0 0">À ajouter au catalogue.</p>':'')+
      '<div class="eyebrow" style="margin:16px 0 8px">Connexion de la montre</div>'+gw);
  }
  return h;
}
/* ---------- Notification la veille de la course ----------
   u.push = appareils abonnés, u.eve = notifications envoyées [{k:'eve:AAAA-MM-JJ', at}] ; adminD.pushCfg = {ready: clés VAPID en place, last: dernier passage} */
function admPushHtml(d,now){
  var pc=d&&d.pushCfg;
  if(!pc)return '<p class="small muted" style="margin:0">Pas encore disponible : déploie le serveur (npx wrangler deploy).</p>';
  now=now||Date.now();
  var kv=function(k,v){return '<div class="adm-kv" style="padding-left:0;padding-right:0"><span>'+k+'</span><b>'+v+'</b></div>';},td=isoDate(new Date(now));
  var subs=(d.users||[]).filter(function(u){return u.push;});
  var sent=[];(d.users||[]).forEach(function(u){(u.eve||[]).forEach(function(x){sent.push({u:u,at:x.at});});});
  var next=subs.filter(function(u){return u.raceDate&&u.raceDate>td;}).sort(function(a,b){return a.raceDate<b.raceDate?-1:1;});
  var l=pc.last,h=kv('Clés de notification',pc.ready?'En place':'<span class="muted">À créer (NOTIFICATIONS.md)</span>')+
    kv('Ont activé le rappel',subs.length?subs.map(function(u){return esc(u.name||u.email);}).join(', '):'<span class="muted">Personne</span>')+
    kv('Dernier passage',l?esc(admFull(l.at))+'<br><span class="small'+(l.err?'':' muted')+'">'+l.people+' personne'+(l.people>1?'s':'')+' notifiée'+(l.people>1?'s':'')+(l.err?' · erreur : '+esc(l.err):'')+'</span>':'<span class="muted">Pas encore</span>');
  if(next.length)h+='<div class="eyebrow" style="margin:16px 0 4px">Prochaines notifications</div>'+next.slice(0,8).map(function(u){var e=addDays(parseISO(u.raceDate),-1);return kv(esc(u.name||u.email)+'<br><span class="small muted">'+esc(u.race||'')+'</span>',esc(fmtDay(e)+' '+e.getFullYear()));}).join('');
  if(sent.length)h+='<div class="eyebrow" style="margin:16px 0 4px">Déjà envoyées</div>'+sent.sort(function(a,b){return b.at-a.at;}).slice(0,8).map(function(x){return kv(esc(x.u.name||x.u.email),esc(admFull(x.at)));}).join('');
  h+='<button class="btn" style="margin-top:14px;width:100%" data-act="admpushtest"'+(pc.ready?'':' disabled')+'>'+(admPushBusy?'Envoi…':'M’envoyer une notification de test')+'</button>'+
    '<p class="small muted" style="margin:10px 0 0">Chaque personne l’active dans l’app installée (carte de l’Accueil ou Réglages → Ma course). Chaque soir vers 18 h (19 h en été), notification la veille de la course, une seule fois. Le test t’envoie tout de suite celle de ta propre course, sur tes appareils abonnés.</p>';
  return h;
}
var admPushBusy=false;
function admPushTest(){
  if(admPushBusy)return;
  admPushBusy=true;render(true);
  acctCall('POST','/pub/admin/push/test').then(function(j){toast(j&&j.err?'Erreur : '+j.err:j&&j.sent?'Notification envoyée sur '+j.sent+' appareil'+(j.sent>1?'s':''):'Rien envoyé');})
    .catch(function(){toast('Serveur injoignable');}).then(function(){admPushBusy=false;adminLoad();});
}
/* ---------- Période du Suivi : 1, 7, 30 ou 90 jours jusqu'à aujourd'hui, ou de telle date à telle date (admDays = 0) ---------- */
function admPerLbl(){
  if(admDays===1)return 'Aujourd’hui';
  if(admDays)return admDays+' jours';
  var f=parseISO(admFrom),t=parseISO(admTo);
  return f&&t?(admFrom===admTo?fmtDay(f)+' '+f.getFullYear():'du '+fmtDay(f)+' au '+fmtDay(t)+' '+t.getFullYear()):'';
}
// nombre de jours et fin de la période (midi UTC du dernier jour, ou maintenant)
function admSpan(){
  if(admDays)return {days:admDays,end:Date.now()};
  var f=Date.parse(admFrom+'T12:00:00Z'),t=Date.parse(admTo+'T12:00:00Z');
  if(!(f<=t))return {days:30,end:Date.now()};
  return {days:Math.round((t-f)/864e5)+1,end:t};
}
function admPerHtml(){
  var td=isoDate(today()),h='<div class="rng" role="group" aria-label="Période" style="margin:0 0 '+(admDays?12:8)+'px">'+[[1,'1 j','Aujourd’hui'],[7,'7 j','7 jours'],[30,'30 j','30 jours'],[90,'90 j','90 jours'],[0,'Dates','Choisir les dates']].map(function(x){return '<button data-act="admdays" data-v="'+x[0]+'" aria-label="'+x[2]+'" aria-pressed="'+(admDays===x[0])+'">'+x[1]+'</button>';}).join('')+'</div>';
  if(!admDays)h+='<div class="adm-per"><label><span>Du</span><input type="date" id="adm-from" value="'+esc(admFrom)+'" max="'+td+'"></label><label><span>au</span><input type="date" id="adm-to" value="'+esc(admTo)+'" max="'+td+'"></label></div>';
  return h;
}
/* ---------- Carte des clients : ville approximative de leur dernière connexion (Cloudflare, sans adresse IP ; statistiques activées) ----------
   Une pastille par ville : couleur selon l'activité la plus récente (cette semaine, ce mois-ci, plus ancien), taille selon le nombre de clients.
   Toucher une pastille : les clients de cette ville, leur course, leur progression et leur dernière visite ; toucher un nom ouvre sa fiche.
   Fond de carte : Leaflet (cdnjs) et tuiles OpenStreetMap (gratuites, sans clé), assombries en CSS ; chargés seulement quand on ouvre la carte. */
var ADM_MAPC=['#D7FF3A','#8e8e93','#48484a'];
function admMapPts(users,now){
  now=now||Date.now();
  var g={},DAY=864e5;
  (users||[]).forEach(function(u){
    var l=u.loc;if(u.owner||!l||!isFinite(l.lat)||!isFinite(l.lon))return;
    var k=l.lat+','+l.lon,p=g[k]||(g[k]={lat:l.lat,lon:l.lon,city:l.city||'',cc:l.cc||'',users:[],seen:0});
    p.users.push(u);p.seen=Math.max(p.seen,u.seen||0);
  });
  return Object.keys(g).map(function(k){
    var p=g[k],a=(now-p.seen)/DAY;
    p.lvl=a<7?0:a<30?1:2;p.col=ADM_MAPC[p.lvl];p.r=7+Math.min(8,(p.users.length-1)*2);
    p.users.sort(function(x,y){return (y.seen||0)-(x.seen||0);});
    p.html='<div class="adm-pop"><b class="adm-pop-c">'+esc(p.city||'Ville inconnue')+(p.cc?' · '+esc(p.cc):'')+'</b>'+p.users.map(function(u){
      var ad=admAdh(u.ps),pc=u.total?Math.round((u.done||0)/u.total*100):0;
      return '<button class="adm-pop-u" data-act="admuser" data-id="'+esc(u.id||'')+'"><b>'+esc(u.name||u.email)+'</b><span>'+esc(u.race||'Aucun plan')+'</span>'+
        '<small>'+(u.total?(u.done||0)+' / '+u.total+' séances · '+pc+' %':'Progression pas encore reçue')+(ad&&ad.p4!=null?' · 4 sem. : '+ad.p4+' %':'')+'<br>vu '+esc(ago(u.seen))+'</small></button>';
    }).join('')+'</div>';
    return p;
  }).sort(function(a,b){return b.users.length-a.users.length||b.seen-a.seen;});
}
function admMapHtml(d){
  var pts=admMapPts(d.users),n=pts.reduce(function(s,p){return s+p.users.length;},0),tot=(d.users||[]).filter(function(u){return !u.owner;}).length;
  if(!pts.length)return '<p class="small muted" style="margin:0">Aucune position pour l’instant. Elle s’enregistre à la prochaine visite de chaque client (avec les statistiques d’usage activées), une fois le serveur déployé avec schema9.sql.</p>';
  var dot=function(i,t){return '<span><i style="background:'+ADM_MAPC[i]+'"></i>'+t+'</span>';};
  return '<div id="adm-map" class="adm-map" role="img" aria-label="Carte des clients"></div>'+
    '<div class="adm-mapl">'+dot(0,'Actif cette semaine')+dot(1,'Ce mois-ci')+dot(2,'Plus ancien')+'</div>'+
    '<div class="eyebrow" style="margin:14px 0 4px">Par ville</div>'+pts.slice(0,12).map(function(p){
      return '<div class="adm-kv" style="padding-left:0;padding-right:0"><span><i class="adm-dot" style="background:'+p.col+'"></i>'+esc(p.city||'Ville inconnue')+(p.cc?' · '+esc(p.cc):'')+'</span><b>'+p.users.length+' client'+(p.users.length>1?'s':'')+'</b></div>';}).join('')+
    '<p class="small muted" style="margin:10px 0 0">'+n+' client'+(n>1?'s':'')+' placé'+(n>1?'s':'')+' sur '+tot+'. Ville approximative de leur dernière connexion (donnée par Cloudflare, sans adresse IP), seulement pour ceux qui gardent les statistiques d’usage activées.</p>';
}
var admMap=null,admLeafP=null;
function admLeaf(){
  if(window.L&&window.L.map)return Promise.resolve();
  if(admLeafP)return admLeafP;
  admLeafP=new Promise(function(ok,ko){
    var c=document.createElement('link');c.rel='stylesheet';c.href='https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';document.head.appendChild(c);
    var s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';s.onload=ok;s.onerror=function(){admLeafP=null;ko();};document.head.appendChild(s);
  });
  return admLeafP;
}
function admMapInit(){
  var el=document.getElementById('adm-map');if(!el||el.getAttribute('data-ok'))return;
  el.setAttribute('data-ok','1');
  var pts=admMapPts(adminD&&adminD.users);if(!pts.length)return;
  admLeaf().then(function(){
    if(!document.body.contains(el))return;
    if(admMap){try{admMap.remove();}catch(e){}}
    var m=admMap=L.map(el,{scrollWheelZoom:false,attributionControl:true}),b=[];
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:12,attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'}).addTo(m);
    pts.slice().reverse().forEach(function(p){L.circleMarker([p.lat,p.lon],{radius:p.r,color:p.col,fillColor:p.col,fillOpacity:.75,weight:1.5}).addTo(m).bindPopup(p.html,{maxWidth:260});b.push([p.lat,p.lon]);});
    if(b.length===1)m.setView(b[0],7);else m.fitBounds(b,{padding:[28,28],maxZoom:7});
  }).catch(function(){el.innerHTML='<p class="small muted" style="padding:14px;margin:0">Carte indisponible : pas de connexion.</p>';});
}
document.addEventListener('toggle',function(e){var d=e.target;if(d&&d.getAttribute&&d.getAttribute('data-fold')==='adm-carte'&&d.open)setTimeout(admMapInit,0);},true);
/* ---------- Test A/B (voir AB et abVar) ----------
   Comparaison bayésienne du taux « visiteur → compte » : pour chaque version, loi a posteriori Beta(1 + comptes, 1 + visiteurs sans compte),
   et probabilité exacte que B fasse mieux que A (formule d'Evan Miller). Avec peu de visiteurs, elle reste proche de 50 % et bouge à mesure
   que les visiteurs arrivent : plus parlant qu'un « significatif / pas significatif » qui resterait vide des mois avec ce trafic. */
function lgam(x){   // logarithme de la fonction gamma (approximation de Lanczos)
  var c=[0.99999999999980993,676.5203681218851,-1259.1392167224028,771.32342877765313,-176.61502916214059,12.507343278686905,-0.13857109526572012,9.9843695780195716e-6,1.5056327351493116e-7];
  if(x<0.5)return Math.log(Math.PI/Math.sin(Math.PI*x))-lgam(1-x);
  x-=1;var a=c[0],t=x+7.5;for(var i=1;i<9;i++)a+=c[i]/(x+i);
  return 0.5*Math.log(2*Math.PI)+(x+0.5)*Math.log(t)-t+Math.log(a);
}
function lbeta(a,b){return lgam(a)+lgam(b)-lgam(a+b);}
function abProb(cA,nA,cB,nB){   // P(taux B > taux A)
  var aA=1+cA,bA=1+Math.max(0,nA-cA),aB=1+cB,bB=1+Math.max(0,nB-cB),s=0;
  for(var i=0;i<aB;i++)s+=Math.exp(lbeta(aA+i,bA+bB)-Math.log(bB+i)-lbeta(1+i,bB)-lbeta(aA,bA));
  return Math.min(1,Math.max(0,s));
}
// visiteurs par version pour voir nettement un taux qui double (test à 5 %, puissance 80 %), à partir du taux de A (3 % tant qu'il est inconnu)
function abNeed(p){p=p>0?Math.min(p,0.45):0.03;var q=2*p;return Math.ceil(7.85*(p*(1-p)+q*(1-q))/((q-p)*(q-p)));}
function admAb(ab){
  var N=(ab&&ab.n)||{},g=function(v,s){return N[AB.k+':'+v+':'+s]||0;};
  var d=[['a','A','course d’abord'],['b','B','compte d’abord']].map(function(x){return {k:x[1],lbl:x[2],v:g(x[0],'vue'),c:g(x[0],'compte'),p:g(x[0],'plan')};}),A=d[0],B=d[1];
  var first=parseISO((ab&&ab.first&&ab.first[AB.k])||AB.since),intro='<p class="small muted" style="margin:0 0 10px"><b>A</b> : parcours actuel, la course d’abord et le compte à la fin. <b>B</b> : compte Google dès l’arrivée, puis la course. Chaque nouveau visiteur reçoit une version au hasard et la garde. Depuis le '+esc(fmtDay(first))+', quelle que soit la période choisie plus bas.</p>';
  if(!A.v&&!B.v)return {sub:'en attente',html:intro+'<p class="small muted" style="margin:0">Aucun visiteur dans le test pour l’instant : les chiffres arrivent avec les prochains visiteurs.</p>'};
  var pr=abProb(A.c,A.v,B.c,B.v),pc=Math.round(pr*100),tot=A.v+B.v,need=abNeed(A.v?A.c/A.v:0),have=Math.min(A.v,B.v);
  var td=function(v,b){return '<td style="padding:7px 0 7px 8px;text-align:'+(b?'left':'right;white-space:nowrap')+';border-top:1px solid var(--brd)">'+v+'</td>';};
  var vd=tot<30?'Trop tôt pour conclure : moins de 30 visiteurs dans le test.':pr>=0.95?'B (compte dès l’arrivée) fait très probablement mieux.':pr<=0.05?'A (parcours actuel) fait très probablement mieux.':pr>=0.8?'Tendance en faveur de B, pas encore sûre.':pr<=0.2?'Tendance en faveur de A, pas encore sûre.':'Pas de différence nette pour l’instant.';
  var html=intro+'<table style="width:100%;font-size:13.5px;border-collapse:collapse;font-variant-numeric:tabular-nums"><tr style="color:var(--t2);font-size:12px">'+td('Version',1)+td('Visiteurs')+td('<b>Comptes</b>')+td('Taux')+td('Plans')+'</tr>'+
    d.map(function(x){return '<tr>'+td('<b>'+x.k+'</b> <span class="muted">'+esc(x.lbl)+'</span>',1)+td(x.v)+td('<b>'+x.c+'</b>')+td(admPct(x.c,x.v)+' %')+td(x.p)+'</tr>';}).join('')+'</table>'+
    '<div class="adm-g" style="margin-top:12px"><div class="adm-c"><b>'+pc+' %</b><span>Probabilité que B amène plus de comptes que A</span></div><div class="adm-c"><b>'+have+' / '+need+'</b><span>Visiteurs par version pour voir nettement un taux qui double</span></div></div>'+
    '<p style="margin:12px 0 0"><b>'+vd+'</b></p>'+
    '<p class="small muted" style="margin:8px 0 0">Comptes : créés par un visiteur du test (une fois par appareil). Plans : plans remplis. En B, un compte peut exister sans plan : regarde aussi cette colonne. Les visiteurs venus d’Instagram gardent leur version en passant dans Safari.</p>';
  return {sub:tot+' visiteur'+(tot>1?'s':'')+' · B meilleur : '+pc+' % de chances',html:html};
}
function vAdmin(){
  var h=topbar('Propriétaire','Suivi de l’app',false,'more');
  if(!acct())return h+emptyState('info','Connexion requise','Connecte-toi avec le compte propriétaire pour voir le suivi.','','');
  if(!adminBusy&&!adminErr&&(!adminD||Date.now()-adminT>3e5))setTimeout(adminLoad,0);
  if(adminErr&&!adminD)return h+emptyState('info','Suivi indisponible',esc(adminErr),'','<button class="btn" data-act="admreload">Réessayer</button>');
  if(!adminD)return h+'<section class="card"><div class="skel" aria-label="Chargement"><i></i><i></i></div></section>';
  var t=adminD.totals,c=function(v,l){return '<div class="adm-c"><b>'+v+'</b><span>'+l+'</span></div>';};
  h+='<div class="row" style="margin:0 0 12px"><span class="small muted">Ton compte est exclu des chiffres</span><span class="sp"></span><button class="chip" style="border:0;min-height:32px;padding:0 12px" data-act="admreload">'+(adminBusy?'Mise à jour…':'Actualiser')+'</button></div>';
  h+=admFoldHtml('adm-vue','Vue d’ensemble','',
    '<div class="adm-g" style="margin-top:0">'+c(t.users,'Comptes')+c(t.withPlan,'Avec un plan')+c(t.active7,'Actifs 7 jours')+c(t.active30,'Actifs 30 jours')+c(t.new7,'Nouveaux 7 jours')+c(t.new30,'Nouveaux 30 jours')+
    (t.installed!=null?c(t.installed,'App installée')+c(t.garmin,'Garmin connecté')+c(t.sent,'Séances envoyées vers la montre'):'')+'</div>'+
    (adminErr?'<p class="small muted" style="margin:12px 0 0">Dernière mise à jour impossible : '+esc(adminErr)+'</p>':''),true);
  if(AB.k&&adminEv){var ab=admAb(adminEv.ab);h+=admFoldHtml('adm-ab','Test A/B : compte dès l’arrivée',ab.sub,ab.html,true);}
  h+=admPerHtml();
  var sp=admSpan();h+=admAnalytics(adminD,adminEv,sp.days,Date.now(),sp.end,admPerLbl());
  var nloc=(adminD.users||[]).filter(function(u){return !u.owner&&u.loc;}).length;
  h+=admFoldHtml('adm-carte','Carte des clients',nloc?nloc+' placé'+(nloc>1?'s':''):'',admMapHtml(adminD),false);
  if(admFold['adm-carte'])setTimeout(admMapInit,0);
  var nudge=admToNudge(adminD.users);
  h+=admFoldHtml('adm-relance','À relancer',nudge.length?nudge.length+' compte'+(nudge.length>1?'s':''):'personne',admNudgeHtml(nudge),!!nudge.length);
  var pk=adminD.pushCfg,pn=(adminD.users||[]).filter(function(u){return u.push;}).length;
  h+=admFoldHtml('adm-push','Notification la veille de course',pk?(pk.ready?pn+' abonné'+(pn>1?'s':''):'à configurer'):'',admPushHtml(adminD),false);
  var npre=adminD.users.filter(function(u){return !u.owner&&u.race&&admPre(u.raceStart);}).length;
  h+=admFoldHtml('adm-users','Utilisateurs',adminD.users.length+' compte'+(adminD.users.length>1?'s':'')+(npre?' · '+npre+' prépa'+(npre>1?'s':'')+' à venir':''),adminD.users.map(admUser).join(''),true);
  return h;
}

