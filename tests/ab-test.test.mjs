// Test A/B « c1 » : A = parcours actuel (la course d'abord, le compte à la fin), B = compte Google dès la page d'accueil.
// Tirage au sort gardé sur l'appareil, compteurs par version, passage Instagram → Safari, calcul bayésien et bloc du suivi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../strava-worker/worker.js';
import { loadApp } from './harness.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const INSTA = IPHONE + ' Instagram 350.0.0.0';
const KEY = 'triient:v1', TODAY = '2026-12-17';
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const rnd = (x) => ({ Math: Object.assign(Object.create(Math), { random: () => x }) });   // tirage au sort imposé

function server() {
  const ev = [];
  const fetch = async (url, o = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0], m = (o.method || 'GET').toUpperCase();
    let body = { ok: true };
    if (path === '/pub/config') body = { googleClientId: 'client.apps.googleusercontent.com', vapid: '' };
    else if (path === '/pub/ev') { const b = JSON.parse(o.body); ev.push(b.e + (b.p ? ':' + b.p : '')); }
    else if (path === '/pub/auth/google') body = { ok: true, token: 'session-test', user: { email: 'lea@exemple.fr', name: 'Léa Martin', isNew: true } };
    else if (path === '/pub/account/data' && m === 'GET') body = { ok: true, v: 0, data: null };
    else if (path === '/pub/account/data' && m === 'PUT') body = { ok: true, v: 1, updated: Date.now() };
    return { ok: true, status: 200, json: async () => body };
  };
  return { fetch, ev };
}
const visit = (srv, o = {}) => loadApp({ race: undefined, today: TODAY, ua: IPHONE, site: true, fetch: srv.fetch, state: { ui: { welcomed: false, noStats: false } }, ...o });
const abEv = (srv) => srv.ev.filter((e) => e.startsWith('ab:'));

test('tirage au sort : B = bouton Google dès l’accueil, A = la course d’abord ; la version reste la même', async () => {
  const srv = server();
  const b = visit(srv, { globals: rnd(0.9) });
  await tick();
  assert.equal(b.IM.state.ui.ab.v, 'B');
  const h = b.view();
  assert.doesNotMatch(h, /id="ld-q"/, 'pas de champ « Ta course » en B');
  assert.match(h, /id="g-cta".*id="g-btn" data-theme="outline"/s, 'bouton Google en haut de page');
  assert.equal((h.match(/id="g-btn"/g) || []).length, 1, 'un seul bouton Google');
  assert.match(text(h), /Crée ton compte, puis choisis ta course/);
  assert.match(h, /data-act="abtop"/);
  // rechargement : même version, pas recompté
  const b2 = loadApp({ race: undefined, today: TODAY, ua: IPHONE, site: true, fetch: srv.fetch, state: JSON.parse(b.store.get(KEY)), globals: rnd(0.1) });
  await tick();
  assert.equal(b2.IM.state.ui.ab.v, 'B');
  assert.deepEqual(abEv(srv), ['ab:c1:b:vue']);

  const srvA = server();
  const a = visit(srvA, { globals: rnd(0.1) });
  await tick();
  assert.equal(a.IM.state.ui.ab.v, 'A');
  assert.match(a.view(), /id="ld-q"/);
  assert.match(a.view(), /Déjà un compte/);
  assert.deepEqual(abEv(srvA), ['ab:c1:a:vue']);
});

test('hors test : visiteur déjà venu avant le lancement, ou personne connectée', async () => {
  const srv = server();
  const old = visit(srv, { globals: rnd(0.9), state: { ui: { welcomed: false, noStats: false, tk: { gate_view: 1 } } } });
  await tick();
  assert.equal(old.IM.state.ui.ab, undefined);
  assert.match(old.view(), /id="ld-q"/, 'parcours habituel');
  assert.deepEqual(abEv(srv), []);
});

test('version B : connexion, compte créé, puis la course et le plan, chaque étape comptée pour B', async () => {
  const srv = server();
  const b = visit(srv, { globals: rnd(0.9) });
  await tick();
  await b.IM.acctLogin('jeton-google');
  await tick();
  const st = JSON.parse(b.store.get(KEY));
  assert.equal(st.ui.acct.email, 'lea@exemple.fr');
  assert.match(text(b.view()), /Ta course/, 'après la connexion : le formulaire de course');
  b.IM.draft(b.IM.newRaceDraft());
  b.IM.pickRace(b.IM.catSearch('Sables')[0]);
  b.IM.saveRace();
  const st2 = JSON.parse(b.store.get(KEY));
  assert.ok(st2.race && st2.race.name.includes('Sables'), 'plan enregistré directement (déjà connecté)');
  assert.equal(st2.ui.pendingRace, undefined);
  assert.deepEqual(abEv(srv), ['ab:c1:b:vue', 'ab:c1:b:compte', 'ab:c1:b:plan']);
  assert.ok(srv.ev.some((e) => e.startsWith('signup')));
});

test('version A : le parcours habituel, compte et plan comptés pour A', async () => {
  const srv = server();
  const a = visit(srv, { globals: rnd(0.2) });
  await tick();
  a.IM.state.ui.guest = Date.now();
  a.IM.draft(a.IM.newRaceDraft());
  a.IM.pickRace(a.IM.catSearch('Sables')[0]);
  a.IM.saveRace();
  const a2 = loadApp({ race: undefined, today: TODAY, ua: IPHONE, site: true, fetch: srv.fetch, state: JSON.parse(a.store.get(KEY)) });
  await tick();
  assert.match(text(a2.view()), /Ton plan est prêt/);
  await a2.IM.acctLogin('jeton-google');
  await tick();
  assert.deepEqual(abEv(srv), ['ab:c1:a:vue', 'ab:c1:a:plan', 'ab:c1:a:compte']);
});

test('version B dans Instagram : passer dans Safari d’abord ; Safari garde la version sans recompter', async () => {
  const srv = server();
  const ig = visit(srv, { ua: INSTA, globals: rnd(0.9) });
  await tick();
  const h = ig.view();
  assert.doesNotMatch(h, /id="g-btn"/, 'Google ne marche pas dans Instagram');
  assert.match(text(h), /Crée ton compte dans Safari/);
  assert.match(h, /data-act="inappcopy"/);
  const link = ig.IM.planHandoffLink();
  assert.match(link, /\?ab=Bh&utm_source=instagram$/, 'la version et la source suivent dans Safari');
  const sf = visit(srv, { search: '&' + link.split('?')[1], globals: rnd(0.1) });
  await tick();
  assert.equal(sf.IM.state.ui.ab.v, 'B');
  assert.match(sf.view(), /id="g-btn" data-theme="outline"/);
  await sf.IM.acctLogin('jeton-google');
  await tick();
  assert.deepEqual(abEv(srv), ['ab:c1:b:vue', 'ab:c1:b:compte'], 'une seule vue pour la même personne');
});

test('version A dans Instagram : le lien du plan emporte aussi la version', async () => {
  const srv = server();
  const ig = visit(srv, { ua: INSTA, globals: rnd(0.1) });
  await tick();
  ig.IM.state.ui.guest = Date.now();
  ig.IM.draft(ig.IM.newRaceDraft());
  ig.IM.pickRace(ig.IM.catSearch('Sables')[0]);
  ig.IM.saveRace();
  const ig2 = loadApp({ race: undefined, today: TODAY, ua: INSTA, site: true, fetch: srv.fetch, state: JSON.parse(ig.store.get(KEY)) });
  await tick();
  const link = ig2.IM.planHandoffLink();
  assert.match(link, /\?plan=[\w-]+&ab=Ah&utm_source=instagram$/);
  const sf = visit(srv, { search: '&' + link.split('?')[1], globals: rnd(0.9) });
  await tick();
  assert.equal(sf.IM.state.ui.ab.v, 'A');
  assert.match(text(sf.view()), /Ton plan t’a suivi/);
  await sf.IM.acctLogin('jeton-google');
  await tick();
  assert.deepEqual(abEv(srv), ['ab:c1:a:vue', 'ab:c1:a:plan', 'ab:c1:a:compte']);
});

test('?ab=B force la version (pour la voir), même pour un ancien visiteur', async () => {
  const srv = server();
  const v = visit(srv, { search: '&ab=B', globals: rnd(0.1), state: { ui: { welcomed: false, noStats: false, tk: { gate_view: 1 } } } });
  await tick();
  assert.equal(v.IM.state.ui.ab.v, 'B');
  assert.doesNotMatch(v.view(), /id="ld-q"/);
});

// Contrôle indépendant de la formule exacte : tirages Beta(a, b) = a-ième plus petit de a + b - 1 uniformes (générateur fixe)
function mc(cA, nA, cB, nB, n = 8000) {
  let s = 1;
  const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const beta = (a, b) => { const u = Array.from({ length: a + b - 1 }, r).sort((x, y) => x - y); return u[a - 1]; };
  let w = 0;
  for (let i = 0; i < n; i++) if (beta(1 + cB, 1 + nB - cB) > beta(1 + cA, 1 + nA - cA)) w++;
  return w / n;
}
test('probabilité que B fasse mieux : formule exacte, symétrique, conforme à une simulation', () => {
  const { IM } = loadApp({});
  assert.ok(Math.abs(IM.abProb(3, 50, 3, 50) - 0.5) < 1e-9, 'mêmes chiffres : 50 %');
  assert.ok(Math.abs(IM.abProb(0, 0, 0, 0) - 0.5) < 1e-9, 'aucune donnée : 50 %');
  for (const [cA, nA, cB, nB] of [[3, 100, 9, 100], [1, 40, 0, 35], [5, 60, 4, 30], [12, 300, 20, 310]]) {
    const p = IM.abProb(cA, nA, cB, nB);
    assert.ok(Math.abs(p + IM.abProb(cB, nB, cA, nA) - 1) < 1e-6, 'P(B>A) + P(A>B) = 1');
    assert.ok(Math.abs(p - mc(cA, nA, cB, nB)) < 0.02, `${cA}/${nA} contre ${cB}/${nB} : ${p} ≠ simulation ${mc(cA, nA, cB, nB)}`);
  }
  assert.ok(IM.abProb(3, 100, 9, 100) > 0.95);
  assert.equal(IM.abNeed(0.03), IM.abNeed(0), 'taux inconnu : 3 %');
  assert.ok(IM.abNeed(0.03) > 600 && IM.abNeed(0.03) < 900);
});

test('bloc du suivi : chiffres par version, probabilité, verdict ; message d’attente sans données', () => {
  const { IM } = loadApp({});
  const empty = IM.admAb({ n: {}, first: {} });
  assert.equal(empty.sub, 'en attente');
  assert.match(text(empty.html), /Aucun visiteur dans le test/);
  const few = IM.admAb({ n: { 'c1:a:vue': 8, 'c1:a:compte': 1, 'c1:b:vue': 7, 'c1:b:compte': 0 }, first: { c1: '2026-12-17' } });
  assert.match(text(few.html), /Trop tôt pour conclure/);
  const r = IM.admAb({ n: { 'c1:a:vue': 100, 'c1:a:compte': 3, 'c1:a:plan': 12, 'c1:b:vue': 100, 'c1:b:compte': 10, 'c1:b:plan': 6 }, first: { c1: '2026-12-17' } });
  const t = text(r.html);
  assert.match(t, /A course d’abord 100 3 3 % 12/);
  assert.match(t, /B compte d’abord 100 10 10 % 6/);
  assert.match(t, /9\d % Probabilité que B amène plus de comptes que A/);
  assert.match(t, /B \(compte dès l’arrivée\) fait très probablement mieux/);
  assert.match(t, /Depuis le 17 déc\./);
  assert.match(r.sub, /^200 visiteurs · B meilleur : 9\d % de chances$/);
});

// Serveur : compteur « ab » accepté, et totaux depuis le début du test, quelle que soit la période demandée
const SECRET = 'secret-de-test', ADMIN = 'moi@triient.app', enc = new TextEncoder();
const b64u = (b) => Buffer.from(b).toString('base64url');
async function session(sub) {
  const body = b64u(enc.encode(JSON.stringify({ sub, exp: Date.now() + 1e7 })));
  const k = await crypto.subtle.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return body + '.' + b64u(await crypto.subtle.sign('HMAC', k, enc.encode(body)));
}
test('serveur : compteurs « ab » enregistrés, totaux du test renvoyés au suivi', async () => {
  const db = new DatabaseSync(':memory:');
  for (const f of ['schema.sql', 'schema3.sql', 'schema4.sql', 'schema5.sql', 'schema6.sql', 'schema7.sql', 'schema8.sql', 'schema9.sql']) db.exec(readFileSync(new URL('../strava-worker/' + f, import.meta.url), 'utf8'));
  db.prepare('INSERT INTO users (id, email, name, created, last_login, v) VALUES (?, ?, ?, ?, ?, 0)').run('admin', ADMIN, 'Moi', Date.now(), Date.now());
  const env = { DB: { prepare(sql) { const st = db.prepare(sql); let args = []; const o = { bind: (...a) => { args = a; return o; }, first: async () => st.get(...args) ?? null, all: async () => ({ results: st.all(...args) }), run: async () => { st.run(...args); return { success: true }; } }; return o; } }, SESSION_SECRET: SECRET, ADMIN_EMAILS: ADMIN };
  for (const p of ['c1:b:vue', 'c1:b:vue', 'c1:a:vue', 'c1:b:compte']) {
    const r = await worker.fetch(new Request('https://w.dev/pub/ev', { method: 'POST', body: JSON.stringify({ e: 'ab', p }) }), env);
    assert.equal((await r.json()).ok, true);
  }
  db.prepare("INSERT INTO ev (day, name, prop, n) VALUES ('2026-01-05', 'ab', 'c1:a:vue', 4)").run();   // jour hors de la période demandée
  const s = await (await worker.fetch(new Request('https://w.dev/pub/admin/stats?days=1', { headers: { 'X-Session': await session('admin') } }), env)).json();
  assert.deepEqual(s.ab.n, { 'c1:a:vue': 5, 'c1:b:compte': 1, 'c1:b:vue': 2 });
  assert.equal(s.ab.first.c1, '2026-01-05');
});
