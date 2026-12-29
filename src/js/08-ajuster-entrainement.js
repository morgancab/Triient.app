/* ---------- Ajuster mon entraînement : séances et heures, sport par sport ----------
   Par sport : séances par semaine (CFG.sc) et fourchette d'heures (CFG.vt) du début de prépa au pic, par pas de 15 min.
   Les deux ronds règlent chaque borne ; la barre entre eux décale toute la fourchette ; un appui sur la piste y amène le rond le plus proche.
   vtDraft = {sc, vt, v0, g} : v0 = volumes de ces séances avant réglage des heures (bornes « par défaut »), g = plan par défaut complet
   (contour du graphique). Appliquer enregistre la course (sauvegardée et synchronisée) et recharge le plan ; les séances gardent leurs
   identifiants (semaine.jour.sport), les coches restent. Rien ne touche le plan affiché avant. */
var VT_UI=[['swim','Natation',30,360],['bike','Vélo',30,900],['run','Course à pied',30,480]],vtDraft=null,vtDrag=null;   // [sport, nom, min, max du curseur en minutes]
var VT_XS=[['brick','Enchaînement vélo-course','dès que le plan en prévoit'],['str','Renforcement','gainage et prévention']];
var VT_K={c1:'charge',c2:'charge',c3:'charge',rec:'décharge',taper:'affûtage'};
function vtX(sp){return VT_UI.filter(function(y){return y[0]===sp;})[0];}
// séances du brouillon, ou null si c'est la répartition par défaut du total choisi dans le formulaire de course
function vtScOut(){var d=scDefault(NSESS0),sc=vtDraft.sc;return Object.keys(SC_COLS).every(function(k){return (sc[k]||0)===d[k];})?null:Object.assign({},sc);}
function vtCur(){var o=null;VT_UI.forEach(function(x){if(vtDraft.vt[x[0]])(o=o||{})[x[0]]=vtDraft.vt[x[0]].slice();});return o;}
function vtPrep(){vtDraft.v0=volPlan(vtScOut());vtDraft.g=normVol(vtDraft.v0.map(function(v){return v.slice();}));}
function vtDef(sp){var r=spRange(vtDraft.v0,sp);return r?[Math.round(r[0]/15)*15,Math.round(r[1]/15)*15]:null;}
function vtVal(sp){return vtDraft.vt[sp]||vtDef(sp);}
function vtPlan(){return volFor(vtScOut(),vtCur());}
function vtPeak(V){var all=ALLM;return Math.max.apply(null,V.map(function(v,i){return isLoad(KINDS[i])?rowMinM(v,all):0;}));}
function vtChanged(){return JSON.stringify(vtScOut())!==JSON.stringify(CFG.sc||null)||JSON.stringify(vtCur())!==JSON.stringify(CFG.vt||null);}
function vtMod(sp){return !!vtDraft.vt[sp]||(vtDraft.sc[sp]||0)!==scDefault(NSESS0)[sp];}
// repère concret sous chaque borne : km à allure d'endurance (natation : 22 min au km)
function vtKm(sp,m){var k=sp==='swim'?60/22:tokKmh(sp==='run'?'R':'B','z2'),x=m/60*k;return k?'≈ '+(x<10?String(Math.round(x*10)/10).replace('.',','):Math.round(x))+' km':'';}
function vtP(x,m){return Math.max(0,Math.min(1,(m-x[2])/(x[3]-x[2]))).toFixed(4);}
// mini-graphique : minutes du sport semaine par semaine (barres pleines : ton réglage ; contour : par défaut, seulement si différent)
function vtChart(sp,V){
  var g=vtDraft.g,n=KINDS.length-1,mx=1,i,mod=vtMod(sp),h='',ht=function(m){return m>0?Math.max(4,Math.round(m/mx*100)):0;};
  for(i=0;i<n;i++)mx=Math.max(mx,spMin(V[i],sp),mod?spMin(g[i],sp):0);
  for(i=0;i<n;i++){
    var a=spMin(V[i],sp),b=spMin(g[i],sp),k=KINDS[i];
    h+='<i class="'+(isLoad(k)?'':'k')+'" data-sp="'+sp+'" data-t="'+esc('Semaine '+(i+1)+' · '+VT_K[k]+' · '+fh(a)+(mod&&Math.abs(a-b)>=5?' (par défaut '+fh(b)+')':''))+'">'+
      '<em class="f" style="height:'+ht(a)+'%"></em>'+(mod?'<em class="g" style="height:'+ht(b)+'%"></em>':'')+'</i>';
  }
  return h;
}
function vtRo(sp){return vtMod(sp)?'<span>Semaine par semaine</span><span class="vt-lg"><i class="f"></i>ton réglage<i class="g"></i>par défaut</span>':'<span>Ta progression semaine par semaine</span><span>touche une barre</span>';}
// Séances d'un sport : de 0 au maximum. Il reste toujours au moins une séance de natation, vélo ou course ;
// sans vélo ou sans course, plus d'enchaînement ; un sport mis à 0 perd aussi son réglage d'heures.
var VT_END=['swim','bike','run'];
function vtCanDec(k){var sc=vtDraft.sc,n=sc[k]||0;if(n<=SC_MIN[k])return false;return VT_END.indexOf(k)<0||n>1||VT_END.some(function(o){return o!==k&&(sc[o]||0)>0;});}
function vtCanInc(k){return (vtDraft.sc[k]||0)<SC_MAX[k]&&(k!=='brick'||scBrickOk(vtDraft.sc));}
function vtScSet(k,dv){
  var sc=vtDraft.sc;
  if(dv<0?!vtCanDec(k):!vtCanInc(k))return false;
  sc[k]=(sc[k]||0)+dv;
  if(!scBrickOk(sc))sc.brick=0;
  if(VT_END.indexOf(k)>=0&&!sc[k])vtDraft.vt[k]=null;
  return true;
}
function vtSc(k,dv){if(vtScSet(k,dv)){vtPrep();renderVt();}}   // bouton − / +
function vtStep(k,label,n,sub){
  return '<div class="vt-row"><span>'+label+(sub?'<small>'+sub+'</small>':'')+'</span><div class="vt-step">'+
    '<button data-act="vtsc" data-k="'+k+'" data-v="-1" aria-label="Une séance de moins"'+(vtCanDec(k)?'':' disabled')+'>−</button><b>'+n+'</b>'+
    '<button data-act="vtsc" data-k="'+k+'" data-v="1" aria-label="Une séance de plus"'+(vtCanInc(k)?'':' disabled')+'>+</button></div></div>';
}
// sport à 0 séance : la carte garde le compteur (pour en remettre) et rappelle ce que la course demande
var VT_OFF={swim:['natation','de nage'],bike:['vélo','de vélo'],run:['course à pied','de course']};
function vtOffCard(x){
  var sp=x[0],o=VT_OFF[sp],dist=fk(RACE[sp+'M'])+' km';
  return '<section class="vt-c vt-off sp-'+sp+'"><div class="vt-h"><span class="ad-ic sp-'+sp+'">'+ic(sp,20)+'</span><b>'+x[1]+'</b>'+
    (vtMod(sp)?'<button class="vt-mod" data-act="vtdef" data-v="'+sp+'"><i></i>Laisser par défaut</button>':'<span class="vt-def">Par défaut</span>')+'</div>'+
    vtStep(sp,'Séances par semaine',0)+
    '<div class="vt-w i">'+ic('info',16)+'<span>Pas de '+o[0]+' dans ton plan. Ta course compte pourtant '+dist+' '+o[1]+' : si tu peux, garde au moins une séance par semaine, surtout les dernières semaines.</span></div></section>';
}
function vtCard(x,V){
  var sp=x[0];if(!(vtDraft.sc[sp]||0))return vtOffCard(x);
  var d=vtDef(sp);if(!d)return '';
  var v=vtVal(sp),n=vtDraft.sc[sp],a=vtDraft.vt[sp]?spRange(V,sp):null,span=x[3]-x[2],st=span<=360?60:span<=600?120:180,tk='',t;
  for(t=st;t<=x[3];t+=st)if(t>x[2])tk+='<span style="--p:'+vtP(x,t)+'">'+(t/60)+'h</span>';
  var h='<section class="vt-c sp-'+sp+'"><div class="vt-h"><span class="ad-ic sp-'+sp+'">'+ic(sp,20)+'</span><b>'+x[1]+'</b>'+
    (vtMod(sp)?'<button class="vt-mod" data-act="vtdef" data-v="'+sp+'"><i></i>Laisser par défaut</button>':'<span class="vt-def">Par défaut</span>')+'</div>'+
    vtStep(sp,'Séances par semaine',n)+
    '<div class="vt-nums"><div class="vt-n"><small>Début de prépa</small><b id="vt-la-'+sp+'">'+fh(v[0])+'</b><span id="vt-ka-'+sp+'">'+vtKm(sp,v[0])+'</span></div>'+
      '<span class="vt-arw">'+ic('right',18)+'</span><div class="vt-n r"><small>Pic</small><b id="vt-lb-'+sp+'">'+fh(v[1])+'</b><span id="vt-kb-'+sp+'">'+vtKm(sp,v[1])+'</span></div></div>'+
    '<div class="dual" id="vt-d-'+sp+'" data-sp="'+sp+'" style="--a:'+vtP(x,v[0])+';--b:'+vtP(x,v[1])+';--da:'+vtP(x,d[0])+';--db:'+vtP(x,d[1])+'">'+
      '<div class="dual-d"></div><div class="dual-f"></div><div class="dual-h" title="Glisse pour décaler toute la fourchette"><i></i><i></i><i></i></div>'+
      '<input type="range" id="vt-a-'+sp+'" min="'+x[2]+'" max="'+x[3]+'" step="15" value="'+v[0]+'" aria-label="'+x[1]+' : heures en début de prépa">'+
      '<input type="range" id="vt-b-'+sp+'" min="'+x[2]+'" max="'+x[3]+'" step="15" value="'+v[1]+'" aria-label="'+x[1]+' : heures au pic"></div>'+
    '<div class="vt-tk" aria-hidden="true">'+tk+'</div>'+
    '<div class="vt-ch" id="vt-ch-'+sp+'" aria-hidden="true">'+vtChart(sp,V)+'</div><div class="vt-ro" id="vt-ro-'+sp+'">'+vtRo(sp)+'</div>';
  if(a&&a[1]<v[1]-10)h+='<div class="vt-w">'+ic('alert',16)+'<span>'+(n<SC_MAX[sp]?'Avec '+n+' séance'+(n>1?'s':'')+', ton pic plafonne à <b>'+fh(a[1])+'</b> : ajoute une séance pour aller plus haut.':'Ton pic plafonne à <b>'+fh(a[1])+'</b> : chaque séance a une durée maximale.')+'</span></div>';
  else if(a&&a[0]>v[0]+10)h+='<div class="vt-w i">'+ic('info',16)+'<span>Chaque séance a une durée minimale : ton début de prépa reste à <b>'+fh(a[0])+'</b>.</span></div>';
  return h+'</section>';
}
function vtWeek(){
  var sc=vtDraft.sc,p=function(k){return sc[k]?'<span class="vt-p sp-'+k+'">'+ic(k,15)+'<b>'+sc[k]+'</b></span>':'';};
  return '<div class="vt-wk"><span class="eyebrow">Ta semaine type</span><div class="vt-ps">'+p('swim')+p('bike')+p('run')+p('brick')+p('str')+'<span class="vt-tot">'+scTotal(sc)+' séances</span></div></div>';
}
function vtBarIn(V){
  var ch=vtChanged();
  return '<div class="vt-bt"><span><b>'+scTotal(vtDraft.sc)+' séances</b> · pic <b>'+fh(vtPeak(V))+'</b></span><small>'+(ch?'Actuellement '+NSESS+' séances · pic '+fh(vtPeak(VOL)):'C’est ton plan actuel')+'</small></div>'+
    '<button class="btn pri" data-act="vtapply"'+(ch?'':' disabled')+'>Appliquer</button>';
}
function openVt(){
  vtDraft={sc:Object.assign({},scDefault(NSESS0),CFG.sc||{}),vt:{}};
  VT_UI.forEach(function(x){var c=CFG.vt&&CFG.vt[x[0]];vtDraft.vt[x[0]]=c?c.slice():null;});
  vtPrep();renderVt();sheetRoute('vt');
}
function renderVt(){
  var sh=document.getElementById('sheet'),st=sh.scrollTop,V=vtPlan(),any=!!vtScOut()||!!vtCur();
  var b='<p class="vt-intro">Choisis tes séances et tes heures dans chaque sport. Glisse les ronds pour ton début de prépa et ton pic. Pour tout décaler d’un coup, glisse la poignée sous la barre.</p>'+
    vtWeek()+VT_UI.map(function(x){return vtCard(x,V);}).join('')+
    '<section class="vt-c sp-str"><div class="vt-h"><span class="ad-ic sp-str">'+ic('str',20)+'</span><b>Autres séances</b></div>'+VT_XS.map(function(x){return vtStep(x[0],x[1],vtDraft.sc[x[0]]||0,x[0]==='brick'&&!scBrickOk(vtDraft.sc)?'demande du vélo et de la course':x[2]);}).join('')+'</section>'+
    '<p class="vt-note">Ton plan garde sa progression, ses semaines de décharge et son affûtage. Monte progressivement : une hausse brutale du volume est la première cause de blessure. Tes coches restent ; une séance retirée perd la sienne.</p>'+
    (any?'<button class="rst" data-act="vtreset">'+ic('undo',16)+'Tout remettre par défaut</button>':'')+
    '<div class="vt-bar" id="vt-bar">'+vtBarIn(V)+'</div>';
  showSheet('Ajuster mon entraînement','Séances et heures, sport par sport',b);
  sh.scrollTop=st;
}
// pendant un glissement : chiffres, barre, graphique et total suivent ; le reste (alertes, boutons) au relâchement
function vtLive(sp,setInputs){
  var x=vtX(sp),v=vtVal(sp),V=vtPlan(),q=function(id){return document.getElementById(id);},set=function(id,t){var e=q(id);if(e)e.textContent=t;};
  set('vt-la-'+sp,fh(v[0]));set('vt-lb-'+sp,fh(v[1]));set('vt-ka-'+sp,vtKm(sp,v[0]));set('vt-kb-'+sp,vtKm(sp,v[1]));
  var dl=q('vt-d-'+sp);if(dl&&dl.style&&dl.style.setProperty){dl.style.setProperty('--a',vtP(x,v[0]));dl.style.setProperty('--b',vtP(x,v[1]));}
  if(setInputs){var ia=q('vt-a-'+sp),ib=q('vt-b-'+sp);if(ia)ia.value=v[0];if(ib)ib.value=v[1];}
  var ch=q('vt-ch-'+sp);if(ch)ch.innerHTML=vtChart(sp,V);
  var br=q('vt-bar');if(br)br.innerHTML=vtBarIn(V);
}
// rond natif (doigt, souris, clavier). Un rond peut passer de l'autre côté : la fourchette est simplement triée.
function vtSlide(t){
  var m=/^vt-([ab])-(swim|bike|run)$/.exec(t.id||'');if(!m||!vtDraft)return false;
  var sp=m[2],old=vtVal(sp),o=document.getElementById('vt-'+(m[1]==='a'?'b':'a')+'-'+sp);
  var val=+t.value,ov=o&&o.value!==''&&o.value!=null?+o.value:old[m[1]==='a'?1:0];
  vtDraft.vt[sp]=[Math.min(val,ov),Math.max(val,ov)];
  vtLive(sp,false);
  return true;
}
// barre du milieu (décale toute la fourchette) et piste (appui : le rond le plus proche y va ; glissé : il suit)
function vtAt(g,cx){var x=g.x,m=x[2]+Math.max(0,Math.min(1,(cx-g.r.left-13)/(g.r.width-26)))*(x[3]-x[2]);return Math.max(x[2],Math.min(x[3],Math.round(m/15)*15));}
function vtNear(v,m){return v[0]===v[1]?(m<v[0]?0:1):Math.abs(m-v[0])<=Math.abs(m-v[1])?0:1;}
function vtMove(g,cx){
  var x=g.x,v=g.v0.slice();
  if(g.both){var sh=Math.round((cx-g.x0)/(g.r.width-26)*(x[3]-x[2])/15)*15;sh=Math.max(x[2]-v[0],Math.min(x[3]-v[1],sh));v=[v[0]+sh,v[1]+sh];}
  else{v[g.i]=vtAt(g,cx);v=[Math.min(v[0],v[1]),Math.max(v[0],v[1])];}
  var o=vtVal(g.sp);if(o[0]===v[0]&&o[1]===v[1])return;
  vtDraft.vt[g.sp]=v;vtLive(g.sp,true);
}
document.addEventListener('pointerdown',function(e){
  var t=e.target,d=t&&t.closest&&t.closest('.dual');
  if(!d||!vtDraft||t.tagName==='INPUT'||e.button>0)return;
  var sp=d.getAttribute('data-sp');
  var g=vtDrag={sp:sp,x:vtX(sp),r:d.getBoundingClientRect(),id:e.pointerId,x0:e.clientX,y0:e.clientY,v0:vtVal(sp).slice(),both:!!t.closest('.dual-h'),go:false,i:0,el:d};
  if(!g.both){   // saisie sur la piste entre les deux ronds (hors des ronds) : toute la fourchette suit
    var px=function(m){return g.r.left+13+(g.r.width-26)*vtP(g.x,m);};
    g.both=e.clientX>px(g.v0[0])+14&&e.clientX<px(g.v0[1])-14;
  }
});
document.addEventListener('pointermove',function(e){
  var g=vtDrag;if(!g||e.pointerId!==g.id)return;
  if(!g.go){
    var dx=Math.abs(e.clientX-g.x0),dy=Math.abs(e.clientY-g.y0);
    if(dx<6&&dy<6)return;
    if(dy>dx){vtDrag=null;return;}                                 // geste vertical : on laisse défiler
    g.go=true;g.i=vtNear(g.v0,vtAt(g,g.x0));
    try{g.el.setPointerCapture(g.id);}catch(_){}
  }
  vtMove(g,e.clientX);
});
document.addEventListener('pointerup',function(e){
  var g=vtDrag;if(!g||e.pointerId!==g.id)return;vtDrag=null;
  if(!g.go){if(g.both)return;g.i=vtNear(g.v0,vtAt(g,e.clientX));vtMove(g,e.clientX);}   // simple appui sur la piste
  if(vtDraft)renderVt();
});
document.addEventListener('pointercancel',function(e){var g=vtDrag;if(!g||e.pointerId!==g.id)return;vtDrag=null;if(g.go&&vtDraft)renderVt();});
// graphique : touche ou survole une semaine pour lire sa valeur
function vtPick(e){
  var b=e.target&&e.target.closest&&e.target.closest('.vt-ch i');if(!b)return;
  var ro=document.getElementById('vt-ro-'+b.getAttribute('data-sp'));
  Array.prototype.forEach.call(b.parentNode.querySelectorAll('i.on'),function(x){x.classList.remove('on');});
  b.classList.add('on');if(ro)ro.innerHTML='<b>'+esc(b.getAttribute('data-t'))+'</b>';
}
document.addEventListener('pointerdown',vtPick);document.addEventListener('pointerover',vtPick);
function vtApply(){
  if(!vtChanged()){closeSheet();return;}
  var r=Object.assign({},state.race||CFG),sc=vtScOut(),vt=vtCur();
  if(sc)r.sc=sc;else delete r.sc;
  if(vt)r.vt=vt;else delete r.vt;
  state.race=r;state.ui.flash='Plan mis à jour';save();
  jlog('adjust',(sc?scTotal(sc)+' séances par semaine':'Séances par défaut')+(vt?' · heures réglées ('+Object.keys(vt).map(function(k){return {swim:'natation',bike:'vélo',run:'course'}[k];}).join(', ')+')':''));
  track('vol_adjust',[sc?'seances':'',vt?Object.keys(vt).join('+'):''].filter(Boolean).join('|')||'reset');
  // fenêtre fermée et retirée de l'adresse avant de recharger : le plan recalculé s'affiche, sans rouvrir le réglage
  document.getElementById('sheetbg').classList.remove('on');sheetKey=null;sheetDepth=0;syncUrl(false);
  location.reload();
}
/* ---------- Ma semaine type : quel jour, quelle séance ----------
   Un aperçu de la semaine (7 colonnes), puis une ligne par séance avec ses 7 jours : on touche le jour voulu, la séance y va.
   Les jours sans séance sont des jours de repos. Le changement vaut pour chaque semaine du plan, sauf la semaine de course.
   wdDraft = {P: {"t.sport": jour}, from: 'now' | 'next'} ; t = jour du modèle (voir buildPlan et wdPlace). Appliquer enregistre la course
   (CFG.wd = [{f, d: ordre d'origine, m: séances qui ont changé de jour}], synchronisée avec le compte) et recharge le plan ;
   les semaines déjà passées gardent leur ordre. */
var wdDraft=null;
var WD_ID=[0,1,2,3,4,5,6],WD_L=['L','M','M','J','V','S','D'];
// rôle de chaque séance du modèle, d'après buildPlan ; les doublons sont numérotés (Natation 1, Natation 2…)
var WD_ROLE=[{},{swim:'Natation',str:'Renfo',run:'Footing',bike:'Vélo facile'},{bike:'Vélo de qualité',run:'Footing',swim:'Natation'},{run:'Course de qualité',swim:'Natation',str:'Renfo',bike:'Vélo facile'},
  {swim:'Natation',bike:'Vélo d’endurance',run:'Footing'},{bike:'Vélo long',brick:'Enchaînement',},{run:'Sortie longue',swim:'Natation'}];
var WD_SP={swim:'Natation',bike:'Vélo',run:'Course',brick:'Enchaînement',str:'Renfo'};
var WD_FIRST=['6.run','5.bike','3.run','2.bike'];   // les séances clés en haut de la liste
// séances du modèle présentes dans ce plan : [{k, t, sp, l, often}], dans l'ordre d'affichage
function wdTplList(){
  var n=Math.max(1,NW-1),c={};
  Object.keys(SBY).forEach(function(id){var m=/^(\d+)\.(\d)\.(\w+)$/.exec(id);if(!m||+m[1]>=NW||m[3]==='rest')return;var k=m[2]+'.'+m[3];c[k]=(c[k]||0)+1;});
  var spo={swim:0,bike:1,run:2,brick:3,str:4},l=Object.keys(c).map(function(k){var t=+k[0],sp=k.slice(2);return {k:k,t:t,sp:sp,l:WD_ROLE[t][sp]||WD_SP[sp],often:c[k]>=n/2};});
  l.sort(function(a,b){var ia=WD_FIRST.indexOf(a.k),ib=WD_FIRST.indexOf(b.k);if(ia<0)ia=99;if(ib<0)ib=99;return ia-ib||spo[a.sp]-spo[b.sp]||a.t-b.t;});
  // l'enchaînement est la course faite juste après le vélo long : il le suit, sans ligne à lui
  if(c['5.bike'])l.forEach(function(x){if(x.k==='5.brick'){x.with='5.bike';x.hide=true;}else if(x.k==='5.bike'&&c['5.brick'])x.sub='suivi de l’enchaînement';});
  var cnt={},seen={};l.forEach(function(x){cnt[x.l]=(cnt[x.l]||0)+1;});
  l.forEach(function(x){if(cnt[x.l]>1){seen[x.l]=(seen[x.l]||0)+1;x.l=x.l+' '+seen[x.l];}});
  return l;
}
// séances par jour du modèle (pour les conseils)
function wdTpl(){var T=[[],[],[],[],[],[],[]];wdTplList().forEach(function(x){T[x.t].push(x);});return T;}
function wdCur(){var w=status().s==='during'?status().w:1,p=wdPlace(Math.min(w,NW-1));return p?{d:p.d.slice(),m:Object.assign({},p.m)}:{d:WD_ID.slice(),m:{}};}
function wdAt(P,k){return P.m[k]!=null?P.m[k]:P.d[+k[0]];}   // jour d'une séance du modèle
function wdIsId(P){return P.d.every(function(x,i){return x===i;})&&!Object.keys(wdMoves(P.m)).length;}
// placement séance par séance → réglage {d: ordre d'origine, m: séances qui ont changé de jour}
function wdFromP(P){var m={};Object.keys(P).forEach(function(k){if(P[k]!==+k[0])m[k]=P[k];});return {d:WD_ID.slice(),m:m};}
function wdPOf(S){var P={};wdTplList().forEach(function(x){P[x.k]=wdAt(S,x.k);});return P;}
function wdDays(P){var per=[[],[],[],[],[],[],[]];wdTplList().forEach(function(x){per[P[x.k]].push(x);});return per;}
function wdRest(P){return wdDays(P).map(function(l,a){return l.length?-1:a;}).filter(function(a){return a>=0;});}
function wdNames(l){var n=l.map(function(a){return DAYS[a].toLowerCase();});return n.length>1?n.slice(0,-1).join(', ')+' et '+n[n.length-1]:n[0]||'';}
// conseils : grosses séances collées l'une à l'autre (la semaine boucle : dimanche → lundi), ou empilées le même jour
function wdTips(d,m){
  var P={d:d,m:m||{}},at=function(k){return wdAt(P,k);},nx=function(a,b){var x=Math.abs(at(a)-at(b));return x===1||x===6;},t=[],T=wdTpl();
  if(at('5.bike')===at('6.run'))t.push('Ton vélo long et ta sortie longue tombent le même jour : c’est une très grosse journée.');
  else if(!nx('5.bike','6.run'))t.push('Ton vélo long et ta sortie longue ne se suivent plus : plus facile à récupérer, mais tu travailles moins la course sur jambes fatiguées.');
  if(nx('3.run','6.run')||at('3.run')===at('6.run'))t.push('Ta course de qualité et ta sortie longue se suivent : tes jambes risquent d’arriver fatiguées à l’une des deux.');
  if(nx('2.bike','5.bike')||at('2.bike')===at('5.bike'))t.push('Ton vélo de qualité et ton vélo long se suivent : garde l’un des deux facile si tu sens la fatigue.');
  var per=[[],[],[],[],[],[],[]];T.forEach(function(l){l.forEach(function(x){per[at(x.k)].push(x);});});
  per.forEach(function(l,a){
    var sp={};l.forEach(function(x){if(x.sp!=='str')sp[x.sp]=(sp[x.sp]||0)+1;});
    Object.keys(sp).forEach(function(k){if(sp[k]>1)t.push('Deux séances de '+WD_SP[k].toLowerCase()+' le '+DAYS[a].toLowerCase()+' : tu peux les faire matin et soir, ou en déplacer une.');});
    if(l.length>=3)t.push('Trois séances ou plus le '+DAYS[a].toLowerCase()+' : une journée chargée.');
  });
  if(per.every(function(l){return l.length;}))t.push('Plus aucun jour de repos dans ta semaine : garde-en au moins un pour récupérer.');
  return t;
}
function wdSummary(){
  var S=wdCur();if(wdIsId(S))return 'Choisis le jour de chaque séance';
  var P=wdPOf(S),r=wdRest(P);
  return (r.length?'Repos le '+wdNames(r):'Sans jour de repos')+(P['5.bike']!=null?' · vélo long le '+DAYS[P['5.bike']].toLowerCase():'')+(P['6.run']!=null?' · sortie longue le '+DAYS[P['6.run']].toLowerCase():'');
}
function openWd(){wdDraft={P:wdPOf(wdCur()),from:'now'};renderWd();sheetRoute('wd');}
function wdChanged(){var a=wdPOf(wdCur()),b=wdDraft.P;return Object.keys(b).some(function(k){return a[k]!==b[k];});}
function renderWd(){
  var sh=document.getElementById('sheet'),st=sh.scrollTop,L=wdTplList(),P=wdDraft.P,per=wdDays(P),run=status().s==='during'&&status().w<NW-1,S=wdFromP(P);
  var ch=wdChanged(),id=wdIsId(S),rest=wdRest(P);
  // aperçu : la semaine en 7 colonnes
  var ov='<div class="wd-ov" aria-label="Aperçu de ta semaine">'+DAYS.map(function(nm,a){var l=per[a];
    return '<div class="wd-oc'+(l.length?'':' r')+'"><b>'+nm.slice(0,3)+'</b>'+(l.length?l.map(function(x){return '<i class="sp-'+x.sp+'" title="'+esc(x.l)+'">'+ic(x.sp,14)+'</i>';}).join(''):'<i class="wd-or" title="Repos">'+ic('rest',14)+'</i>')+'</div>';}).join('')+'</div>';
  var rows=L.filter(function(x){return !x.hide;}).map(function(x){
    var a=P[x.k],moved=a!==x.t;
    return '<div class="wd-r sp-'+x.sp+'"><div class="wd-rh"><span class="wd-ri">'+ic(x.sp,16)+'</span><span class="wd-rn"><b>'+esc(x.l)+'</b>'+(x.sub||!x.often?'<small>'+esc(x.sub||'certaines semaines')+'</small>':'')+'</span>'+
      '<span class="wd-rd">'+(moved?'au lieu du '+DAYS[x.t].toLowerCase():DAYS[a].toLowerCase())+'</span></div>'+
      '<div class="wd-dy" role="radiogroup" aria-label="Jour : '+esc(x.l)+'">'+WD_L.map(function(c,i){return '<button role="radio" aria-checked="'+(i===a)+'" aria-label="'+DAYS[i]+'" data-act="wdset" data-k="'+x.k+'" data-v="'+i+'"'+(i===x.t&&!moved?'':i===x.t?' class="o"':'')+'>'+c+'</button>';}).join('')+'</div></div>';
  }).join('');
  var tips=wdTips(S.d,S.m);
  var b='<p class="vt-intro">Choisis le jour de chaque séance : touche une lettre, la séance y va. Ça vaut pour toutes les semaines de ton plan ; la semaine de course ne bouge pas.</p>'+
    ov+'<p class="wd-rest">'+(rest.length?ic('rest',15)+'Repos le '+wdNames(rest):ic('alert',15)+'Aucun jour de repos')+'</p>'+
    tips.map(function(x){return '<div class="vt-w i">'+ic('info',16)+'<span>'+x+'</span></div>';}).join('')+
    '<div class="wd-list">'+rows+'</div>'+
    (run?'<div class="rsec" style="margin-top:16px"><div class="eyebrow">À partir de</div><div class="rng" role="group" aria-label="À partir de"><button data-act="wdfrom" data-v="now" aria-pressed="'+(wdDraft.from==='now')+'">Cette semaine</button><button data-act="wdfrom" data-v="next" aria-pressed="'+(wdDraft.from==='next')+'">La semaine prochaine</button></div></div>':'')+
    '<p class="vt-note">Tes séances cochées restent cochées, sur leur nouveau jour. Les semaines passées ne changent pas.</p>'+
    (id?'':'<button class="rst" data-act="wdreset">'+ic('undo',16)+'Revenir à la semaine d’origine</button>')+
    '<div class="vt-bar"><div class="vt-bt"><span><b>'+(ch?'Nouvelle semaine type':'Ta semaine type actuelle')+'</b></span><small>'+(rest.length?'Repos le '+wdNames(rest):'Sans jour de repos')+'</small></div>'+
    '<button class="btn pri" data-act="wdapply"'+(ch?'':' disabled')+'>Appliquer</button></div>';
  showSheet('Ma semaine type','Quel jour, quelle séance',b);
  sh.scrollTop=st;
}
function wdSet(k,a){if(!wdDraft||wdDraft.P[k]==null||!(a>=0&&a<7))return;wdDraft.P[k]=a;wdTplList().forEach(function(x){if(x.with===k)wdDraft.P[x.k]=a;});renderWd();}   // l'enchaînement suit le vélo long
function wdReset(){wdDraft.P=wdPOf({d:WD_ID.slice(),m:{}});renderWd();}
function wdApply(){
  if(!wdChanged()){closeSheet();return;}
  var st=status(),f=st.s==='during'?st.w+(wdDraft.from==='next'?1:0):1;f=Math.max(1,Math.min(f,NW-1));
  var S=wdFromP(wdDraft.P),r=Object.assign({},state.race||CFG),l=(r.wd||[]).filter(function(x){return x&&x.f<f;}),e={f:f,d:S.d};
  if(Object.keys(S.m).length)e.m=S.m;
  l.push(e);
  if(l.every(function(x){return wdIsId({d:x.d,m:x.m||{}});}))delete r.wd;else r.wd=l;   // tout revient à la semaine d'origine : plus de réglage
  state.race=r;state.ui.flash='Semaine type mise à jour';save();
  jlog('week',(function(){var rs=wdRest(wdDraft.P);return (rs.length?'Repos le '+wdNames(rs):'Sans repos')+' · sortie longue le '+DAYS[wdDraft.P['6.run']!=null?wdDraft.P['6.run']:6].toLowerCase();})());
  var P=wdDraft.P;track('week_order','repos-'+wdRest(P).join('')+'|long-'+P['5.bike']+'-'+P['6.run']+'|'+Object.keys(S.m).length);
  document.getElementById('sheetbg').classList.remove('on');sheetKey=null;sheetDepth=0;syncUrl(false);
  location.reload();
}
/* ---------- Mon matériel (Plus → Mon entraînement) ----------
   Le matériel coché adapte les séances (voir gearize pour la natation, gearSess pour les consignes, tx et wkTgt pour les cibles) : consignes,
   éducatifs, cibles en watts ou au cardio, envoi à la montre. Jamais les durées ni les distances. Il est rangé dans le profil
   (state.ui.prof.gear = {v: 2, …}, sauvegardé avec le compte) et le plan est reconstruit au rechargement, comme pour « Ajuster mon entraînement ». */
var GEAR_UI=[
  ['swim','Natation',[['pull','Pull-buoy','Séries de bras : traction et gainage, jambes au repos'],['pads','Plaquettes','Force de traction, sur de courtes séries'],
    ['board','Planche','Jambes seules : battements et position du corps'],['fins','Palmes','Éducatifs plus faciles : glisse et rotation'],
    ['snorkel','Tuba frontal','Traction et alignement, sans penser à respirer'],['wetsuit','Combinaison néoprène','Conseils d’eau libre et séances en combinaison avant la course']]],
  ['bike','Vélo',[['power','Capteur de puissance','Cibles en watts, aussi sur ta montre'],['trainer','Home trainer','Consignes pour tes séances en intérieur'],
    ['aero','Prolongateurs ou vélo de chrono','Travail de la position aéro'],['cadence','Capteur de cadence','Consignes de cadence en endurance']]],
  ['run','Course à pied',[['treadmill','Tapis de course','Consignes pour le fractionné en intérieur'],['footpod','Capteur de foulée','Allure fiable, même sans GPS'],
    ['track','Accès à une piste','Blocs sur l’anneau de 400 m']]],
  ['hr','Vélo et course',[['hrm','Ceinture cardiaque','Cibles au cardio, plus fiables qu’au poignet']]]
],gearDraft=null;
var GEAR_ALL=[].concat.apply([],GEAR_UI.map(function(g){return g[2];}));
function gearSummary(){
  if(!GEAR)return 'Pull-buoy, capteur de puissance… : adapte tes séances';
  var l=GEAR_ALL.filter(function(x){return GEAR[x[0]];}).map(function(x){return x[1];});
  if(!l.length)return 'Sans matériel';
  return (l.length>2?l.slice(0,2).join(', ')+' +'+(l.length-2):l.join(', '));
}
function openGear(){gearDraft=Object.assign({},GEAR||{});renderGear();sheetRoute('gear');}
function renderGear(){
  var sh=document.getElementById('sheet'),st=sh.scrollTop,n=GEAR_ALL.filter(function(x){return gearDraft[x[0]];}).length;
  var b='<p class="vt-intro">Coche ce que tu as : tes séances s’adaptent (consignes, éducatifs, cibles en watts ou au cardio, séances envoyées à ta montre). Les durées et les distances ne changent pas.</p>'+
    GEAR_UI.map(function(g){
      return '<div class="gear-g"><div class="gear-h"><span class="ad-ic sp-'+(g[0]==='hr'?'run':g[0])+'">'+ic(g[0]==='hr'?'heart':g[0],16)+'</span><b>'+g[1]+'</b></div><div class="gear-l">'+
        g[2].map(function(x){var on=!!gearDraft[x[0]];return '<button class="gear-i" data-act="geartog" data-v="'+x[0]+'" aria-pressed="'+on+'"><span><b>'+x[1]+'</b><small>'+x[2]+'</small></span><i>'+(on?ic('check',16):'')+'</i></button>'+
          (x[0]==='footpod'&&on?'<label class="gear-f"><span><b>Ta puissance critique en course</b><small>Facultatif. Dans l’app Stryd : « Critical Power ». Tes séances de course auront des cibles en watts, aussi sur ta montre.</small></span><span class="gear-w"><input class="tinp" id="gear-rcp" type="number" inputmode="numeric" min="100" max="600" placeholder="ex. 260" value="'+esc(gearDraft.rcp||'')+'">W</span></label>':'');}).join('')+'</div></div>';
    }).join('')+
    '<button class="btn pri" data-act="gearsave" style="margin:16px 0 8px">Adapter mes séances'+(n?' · '+n+' coché'+(n>1?'s':''):'')+'</button>'+
    (GEAR?'<button class="rst" data-act="gearclear" style="margin:4px auto 12px">'+ic('undo',16)+'Revenir aux séances d’origine</button>':'')+
    '<p class="small muted" style="margin:8px 0 0">Rien de coché : les séances proposent des alternatives sans matériel, et les cibles du vélo se font à l’effort ressenti.</p>';
  showSheet('Mon matériel','Adapte tes séances à ce que tu as',b);
  sh.scrollTop=st;
}
// g : matériel retenu ({v: 2} = aucun matériel), ou null pour revenir aux séances d'origine
function gearApply(g){
  var p=state.ui.prof=state.ui.prof||{};
  if(g)p.gear=g;else delete p.gear;
  jlog('gear',g?(GEAR_ALL.filter(function(x){return g[x[0]];}).map(function(x){return x[1];}).join(', ')||'Sans matériel'):'Séances d’origine');
  state.ui.flash=g?'Séances adaptées à ton matériel':'Séances d’origine';save();
  document.getElementById('sheetbg').classList.remove('on');sheetKey=null;sheetDepth=0;syncUrl(false);
  location.reload();
}
function gearSave(){
  var g={v:2};GEAR_ALL.forEach(function(x){if(gearDraft&&gearDraft[x[0]])g[x[0]]=true;});
  var f=document.getElementById('gear-rcp'),w=f?Math.round(+f.value):Math.round(+(gearDraft&&gearDraft.rcp)||0);
  if(g.footpod&&w>=100&&w<=600)g.rcp=w;   // puissance critique de course, avec le capteur de foulée seulement
  gearApply(g);
}
