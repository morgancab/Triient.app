/* =====================================================================
   6. PWA : manifeste généré + service worker (si servi en https)
   ===================================================================== */

if(DEV){
  /* profil de test : pas de cache hors ligne, pour voir les modifications du code tout de suite */
  try{
    if(navigator.serviceWorker)navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.unregister();});});
    if(window.caches)caches.keys().then(function(ks){ks.forEach(function(k){caches.delete(k);});});
  }catch(e){}
  var db=document.createElement('div');
  db.id='devbar';
  db.textContent='PROFIL TEST · '+DEV;
  db.setAttribute('style','position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:99999;padding:2px 10px;border-radius:0 0 8px 8px;background:#ff9f0a;color:#000;font:700 10px/1.5 system-ui,sans-serif;letter-spacing:.06em;pointer-events:none');
  document.body.appendChild(db);
}else if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol)){
  window.addEventListener('load',function(){navigator.serviceWorker.register('sw.js').catch(function(){});});
}

window.IM={fm:fm,fh:fh,hms:hms,PHASES:PHASES,BLOCKS:BLOCKS,KINDS:KINDS,T_TAPER:T_TAPER,stepOps:stepOps,VIEWS:VIEWS,missedList:missedList,missAdvice:missAdvice,missDo:missDo,missUndo:missUndo,missAll:missAll,isMissed:isMissed,openWiz:openWiz,wzVerify:wzVerify,acctBoot:acctBoot,planSum:planSum,acctPing:acctPing,rnCard:rnCard,rnSettingsHtml:rnSettingsHtml,rnEnable:rnEnable,admPushHtml:admPushHtml,admPlanZoom:admPlanZoom,admToNudge:admToNudge,admAdh:admAdh,cloudPayload:cloudPayload,cloudApply:cloudApply,devInfo:devInfo,admAnalytics:admAnalytics,admDetail:admDetail,gatePreview:function(c){pubCfg=c;renderGate();},inAppName:inAppName,srcOf:srcOf,lgsWeek:lgsWeek,inAppHtml:inAppHtml,instHtml:instHtml,instDue:instDue,instWay:instWay,instLater:instLater,admMapPts:admMapPts,admMapHtml:admMapHtml,AB:AB,abVar:abVar,admFilter:admFilter,admSessHtml:admSessHtml,admLogHtml:admLogHtml,jlog:jlog,admOverview:admOverview,admMeter:admMeter,admUser:admUser,vAdmin:vAdmin,admSet:function(d,e,o){adminD=d;adminEv=e;adminT=Date.now();o=o||{};if(o.tab)admTab=o.tab;if(o.fl)admFl=o.fl;if(o.q!=null)admQ=o.q;if(o.sort)admSort=o.sort;},abProb:abProb,abNeed:abNeed,admAb:admAb,admPerHtml:admPerHtml,admPer:function(d,f,t){if(d!==undefined)admDays=d;if(f!==undefined)admFrom=f;if(t!==undefined)admTo=t;return {days:admDays,from:admFrom,to:admTo,span:admSpan(),lbl:admPerLbl()};},draft:function(d){if(d!==undefined)raceDraft=d;return raceDraft;},watchOf:watchOf,watchPush:watchPush,renderWiz:renderWiz,wzState:function(){return wz;},planPack:planPack,planUnpack:planUnpack,planHandoffLink:planHandoffLink,openInstallStep:openInstallStep,firstRun:firstRun,openWelcome:openWelcome,gearize:gearize,GEAR:GEAR,openGear:openGear,loginPreview:function(c,r){pubCfg=c;state.ui.pendingRace=r;renderLoginStep();},gateNeeded:gateNeeded,acctLogin:acctLogin,catSearch:catSearch,wtResults:wtResults,wtFormat:wtFormat,pickRace:pickRace,NSESS:NSESS,planSpan:planSpan,newRaceDraft:newRaceDraft,raceFormHtml:raceFormHtml,saveRace:saveRace,applyAway:applyAway,VOL:VOL,VOL0:VOL0,volPlan:volPlan,scDefault:scDefault,scTotal:scTotal,vtMove:vtMove,vtScOut:vtScOut,vtScSet:vtScSet,openWd:openWd,wdSet:wdSet,wdReset:wdReset,wdTplList:wdTplList,wdApply:wdApply,wdTpl:wdTpl,wdTips:wdTips,wdDraft:function(){return wdDraft;},wdFrom:function(v){wdDraft.from=v;},vtSc:vtSc,vtCanDec:vtCanDec,vtCanInc:vtCanInc,vtDraft:function(){return vtDraft;},spMin:spMin,spRange:spRange,adjVol:adjVol,openVt:openVt,vtSlide:vtSlide,vtApply:vtApply,awayDesc:awayDesc,awayTo:awayTo,injBack:injBack,injCard:injCard,newAwayDraft:newAwayDraft,adaptFields:adaptFields,estKm:estKm,detailBody:detailBody,wkBlocks:wkBlocks,pushSession:pushSession,pushPreview:pushPreview,clearPreview:clearPreview,wkText:wkText,evOf:evOf,ALLS:ALLS,tx:tx,autoProf:autoProf,estRace:estRace,estAll:estAll,raceParams:raceParams,PLAN:PLAN,stats:stats,status:status,computeLinks:computeLinks,links:function(){return LK;},state:state,actSport:actSport};
applyAway();
try{
  if(RCFG.migrate&&!state.ui.seen){state.ui.seen=1;save();}
  if(!state.ui.seen){state.ui.seen=1;save();track('install');}
  if(state.ui.planLink===1){state.ui.planLink=2;save0();track('plan_link','recu');}   // plan arrivé d'Instagram par le lien
  srcOf();   // source retenue dès la première visite (le site d'où l'on vient n'est connu qu'à l'arrivée)
  var td=isoDate(today());if(state.ui.lastOpen!==td){state.ui.lastOpen=td;save();track('open');}
  loadPubCfg();
  if(SETUP&&!gateNeeded())trackOnce('setup_view');else if(!SETUP){loadAdminStats();if(acct())acctBoot();else cloudBoot();}
}catch(e){}
try{document.title=(RCFG.fresh||gateNeeded())&&!RCFG.pending?'Triient · Ton plan de triathlon sur mesure':'Triient · '+RNAME;}catch(e){}   // visiteur : pas le nom de la course par défaut (c'est le titre vu dans Google et les partages)
var r0=parseRoute();   // à lire avant le premier rendu, qui réécrit l'adresse
render(false);
if(!SETUP){
  if(r0.p.s&&!gateNeeded()){routing=true;try{openSheetByKey(r0.p.s);}finally{routing=false;}syncUrl(false);}
  if(state.ui.flash){var fl=state.ui.flash;delete state.ui.flash;save0();setTimeout(function(){toast(fl);},300);}   // message laissé avant un rechargement
  if(state.ui.welcomed===undefined){
    if(state.sv.url||Object.keys(state.done).length)state.ui.welcomed=true;
    else setTimeout(firstRun,350);
  }
  (function(){
    syncActs(true);
    setInterval(function(){syncActs(false);},120000);
  })();
}
})();
