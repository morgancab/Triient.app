// Parcours complet d'un nouveau visiteur (version A du test A/B, voir ab-test.test.mjs), comme sur le vrai site (https) : page d'accueil → course → « Créer mon plan »
// → « Ton plan est prêt » → connexion Google → compte créé, plan enregistré dans le compte → l'app.
// Le serveur et Google sont simulés ; on vérifie aussi les compteurs envoyés à chaque étape (ce que le Suivi affiche).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const INSTA = IPHONE + ' Instagram 350.0.0.0';
const KEY = 'triient:v1', TODAY = '2026-12-12';
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

// Faux serveur : configuration, recherche de courses, compteurs, connexion Google, compte
function server() {
  const ev = [], calls = [];
  const fetch = async (url, o = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0], m = (o.method || 'GET').toUpperCase();
    calls.push(m + ' ' + path);
    let body = { ok: true };
    if (path === '/pub/config') body = { googleClientId: 'client.apps.googleusercontent.com', vapid: '' };
    else if (path === '/pub/races') body = { ok: true, events: [] };
    else if (path === '/pub/ev') { const b = JSON.parse(o.body); ev.push(b.e + (b.p ? ':' + b.p : '')); }
    else if (path === '/pub/auth/google') body = { ok: true, token: 'session-test', user: { email: 'camille@exemple.fr', name: 'Camille Martin', isNew: true } };
    else if (path === '/pub/account/data' && m === 'GET') body = { ok: true, v: 0, data: null };
    else if (path === '/pub/account/data' && m === 'PUT') { calls.saved = JSON.parse(o.body); body = { ok: true, v: 1, updated: Date.now() }; }
    return { ok: true, status: 200, json: async () => body };
  };
  return { fetch, ev, calls };
}
// Ouvre l'app avec ce qui est enregistré sur l'appareil (comme après un rechargement de la page)
const reopen = (prev, srv, ua) => { const st = JSON.parse(prev.store.get(KEY)); return loadApp({ race: st.race, today: TODAY, ua, site: true, fetch: srv.fetch, state: st }); };

test('nouveau visiteur sur iPhone (Safari) : de la page d’accueil au compte créé', async () => {
  const srv = server();
  // 1. Page d'accueil
  const a = loadApp({ race: undefined, today: TODAY, ua: IPHONE, site: true, fetch: srv.fetch, search: '&ab=A', state: { ui: { welcomed: false, noStats: false } } });
  await tick();
  assert.match(a.view(), /id="ld-q"/, 'champ « Ta course » sur la page d’accueil');
  assert.match(text(a.view()), /Créer mon plan/);
  // 2. La course tapée puis touchée dans les suggestions (comme le clic sur une suggestion de l'accueil)
  a.IM.state.ui.guest = Date.now();
  a.IM.draft(a.IM.newRaceDraft());
  const found = a.IM.catSearch('Sables');
  assert.ok(found.length, 'le catalogue trouve la course');
  a.IM.pickRace(found[0]);
  assert.match(a.view(), /class="rquick"/, 'format et date remplis tout seuls');
  assert.match(text(a.view()), /Créer mon plan/);
  // 3. « Créer mon plan » : le plan est mis de côté, la page se recharge sur « Ton plan est prêt »
  a.IM.saveRace();
  const pend = JSON.parse(a.store.get(KEY)).ui.pendingRace;
  assert.ok(pend && pend.date && pend.start, 'plan en attente enregistré sur l’appareil');
  const b = reopen(a, srv, IPHONE);
  await tick();
  const lv = b.view();
  assert.match(text(lv), /Ton plan est prêt/);
  assert.match(lv, /id="g-btn"/, 'bouton Google présent');
  assert.match(lv, /class="lgs-lock"/, 'la suite de la semaine est floutée sous le bouton');
  // 4. Connexion Google réussie : compte créé, plan envoyé dans le compte
  await b.IM.acctLogin('jeton-google');
  await tick();
  const st = JSON.parse(b.store.get(KEY));
  assert.equal(st.ui.acct.email, 'camille@exemple.fr');
  assert.equal(st.ui.pendingRace, undefined);
  assert.equal(st.race.name, pend.name, 'le plan devient le plan du compte');
  assert.ok(srv.calls.includes('POST /pub/auth/google'));
  assert.equal(srv.calls.saved.data.race.name, pend.name, 'le plan est enregistré dans le compte (serveur)');
  // 5. Retour dans l'app, connecté, avec son plan
  const c = reopen(b, srv, IPHONE);
  await tick();
  assert.match(text(c.view()), /Bonjour Camille/);
  // compteurs du Suivi, dans l'ordre du parcours
  for (const e of ['gate_view', 'race_pick', 'plan_created', 'login_step', 'login:nouveau', 'signup']) assert.ok(srv.ev.some((x) => x === e || x.startsWith(e + ':')), 'compteur « ' + e + ' » envoyé (reçus : ' + srv.ev.join(', ') + ')');
});

test('nouveau visiteur depuis Instagram : le plan passe dans Safari, puis compte créé', async () => {
  const srv = server();
  // dans Instagram : « Ton plan est prêt » propose Safari, sans bouton Google
  const ig = loadApp({ race: undefined, today: TODAY, ua: INSTA, site: true, fetch: srv.fetch, search: '&ab=A', state: { ui: { welcomed: false, noStats: false } } });
  await tick();
  ig.IM.state.ui.guest = Date.now();
  ig.IM.draft(ig.IM.newRaceDraft());
  ig.IM.pickRace(ig.IM.catSearch('Sables')[0]);
  ig.IM.saveRace();
  const ig2 = reopen(ig, srv, INSTA);
  await tick();
  assert.match(text(ig2.view()), /Ouvre ton plan dans Safari/);
  assert.doesNotMatch(ig2.view(), /id="g-btn"/);
  const link = ig2.IM.planHandoffLink();
  assert.match(link, /\?plan=/);
  // le lien collé dans Safari (appareil vierge) : directement « Ton plan est prêt », bouton Google, puis compte
  const sf = loadApp({ race: undefined, today: TODAY, ua: IPHONE, site: true, fetch: srv.fetch, search: '&' + link.split('?')[1], state: { ui: { welcomed: false, noStats: false } } });
  await tick();
  assert.match(text(sf.view()), /Ton plan t’a suivi/);
  assert.match(sf.view(), /id="g-btn"/);
  await sf.IM.acctLogin('jeton-google');
  await tick();
  const st = JSON.parse(sf.store.get(KEY));
  assert.ok(st.ui.acct && st.race && st.race.name.includes('Sables'), 'compte créé avec le plan venu d’Instagram');
});

test('connexion refusée par le serveur : on reste sur « Ton plan est prêt », le plan est gardé', async () => {
  const srv = server();
  const bad = async (url, o) => (String(url).includes('/pub/auth/google') ? { ok: false, status: 401, json: async () => ({ ok: false, error: 'jeton invalide' }) } : srv.fetch(url, o));
  const a = loadApp({ race: undefined, today: TODAY, ua: IPHONE, site: true, fetch: bad, search: '&ab=A', state: { ui: { welcomed: false, noStats: false } } });
  await tick();
  a.IM.state.ui.guest = Date.now();
  a.IM.draft(a.IM.newRaceDraft());
  a.IM.pickRace(a.IM.catSearch('Sables')[0]);
  a.IM.saveRace();
  const b = loadApp({ race: undefined, today: TODAY, ua: IPHONE, site: true, fetch: bad, state: JSON.parse(a.store.get(KEY)) });
  await tick();
  await b.IM.acctLogin('jeton-refuse');
  await tick();
  const st = JSON.parse(b.store.get(KEY));
  assert.equal(st.ui.acct, undefined);
  assert.ok(st.ui.pendingRace, 'le plan rempli n’est pas perdu');
  assert.match(text(b.view()), /Ton plan est prêt/);
});
