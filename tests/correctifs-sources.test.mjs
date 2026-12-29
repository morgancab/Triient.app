// Titre de la page pour un visiteur, sources (ig = instagram, la source suit le passage vers Safari), garde-fous du compteur de statistiques.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../strava-worker/worker.js';
import { loadApp, raceConfig } from './harness.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('titre : générique pour un visiteur (Google, partages), nom de la course une fois le plan choisi', () => {
  assert.equal(loadApp({ race: undefined, state: { ui: { welcomed: false } } }).doc.title, 'Triient · Ton plan de triathlon sur mesure');
  assert.equal(loadApp({ race: undefined, site: true, ua: IPHONE, state: { ui: { welcomed: false } } }).doc.title, 'Triient · Ton plan de triathlon sur mesure', 'visiteur sur le vrai site');
  assert.equal(loadApp({ race: raceConfig({}) }).doc.title, 'Triient · Course de test');
  assert.match(readFileSync(new URL('../src/page.html', import.meta.url), 'utf8'), /<title>Triient · Ton plan de triathlon sur mesure<\/title>/, 'titre sans JavaScript');
});

test('source : « ig » (liens Instagram) devient « instagram » ; un ancien « ig » enregistré aussi', () => {
  const ev = [];
  const fetch = async (url, o = {}) => { if (String(url).includes('/pub/ev')) ev.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const a = loadApp({ race: undefined, ua: IPHONE, site: true, fetch, search: '&utm_source=ig&ab=A', state: { ui: { welcomed: false, noStats: false } } });
  assert.equal(a.IM.srcOf(), 'instagram');
  assert.ok(ev.some((e) => e.e === 'gate_view' && e.p === 'instagram'));
  const b = loadApp({ race: undefined, state: { ui: { src: 'ig' } } });
  assert.equal(b.IM.srcOf(), 'instagram');
});

test('suivi : les anciens compteurs « ig » et « instagram » ne font qu’une ligne', () => {
  const { IM } = loadApp({ race: raceConfig({}) });
  const E = { totals: { gate_view: 30 }, daily: {}, acc: {}, top: { gate_view: [['ig', 12], ['instagram', 8], ['direct', 10]], signup: [['ig', 1], ['instagram', 2]] } };
  const h = text(IM.admAnalytics({ users: [] }, E, 30, Date.parse('2027-01-15T12:00:00Z')));
  assert.match(h, /Par source Source Visites Créer Plan prêt Comptes Taux instagram 20 0 0 3 15 % direct 10/);
  assert.doesNotMatch(h, / ig \d/);
});

// Serveur : garde-fous du compteur /pub/ev
function env(limitOk = true) {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../strava-worker/schema.sql', import.meta.url), 'utf8'));
  const d1 = { prepare(sql) { const st = db.prepare(sql); let args = []; const o = { bind: (...a) => { args = a; return o; }, first: async () => st.get(...args) ?? null, all: async () => ({ results: st.all(...args) }), run: async () => { st.run(...args); return { success: true }; } }; return o; } };
  const keys = [];
  return { db, keys, env: { DB: d1, ALLOWED_ORIGIN: 'https://triient.vercel.app,null', EV_LIMIT: { limit: async ({ key }) => { keys.push(key); return { success: limitOk }; } } } };
}
const post = (e, body, origin = 'https://triient.vercel.app', ip = '203.0.113.7') => worker.fetch(new Request('https://w.dev/pub/ev', { method: 'POST', headers: { Origin: origin, 'CF-Connecting-IP': ip }, body }), e);
const count = (db) => (db.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM ev").get().n);

test('serveur : compteur accepté depuis le site, limité par adresse IP, jamais enregistrée', async () => {
  const { db, keys, env: e } = env(true);
  const r = await post(e, JSON.stringify({ e: 'gate_view', p: 'instagram' }));
  assert.equal(r.status, 200);
  assert.equal(count(db), 1);
  assert.deepEqual(keys, ['ev:203.0.113.7'], 'le limiteur reçoit l’adresse IP…');
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM ev').all()), /203\.0\.113\.7/, '… qui n’est jamais stockée');
});

test('serveur : trop de requêtes (429), autre site (403), corps trop gros (413) : rien n’est compté', async () => {
  const lim = env(false);
  assert.equal((await post(lim.env, JSON.stringify({ e: 'gate_view' }))).status, 429);
  assert.equal(count(lim.db), 0);
  const o = env(true);
  assert.equal((await post(o.env, JSON.stringify({ e: 'gate_view' }), 'https://spam.example')).status, 403);
  assert.equal((await post(o.env, JSON.stringify({ e: 'gate_view', p: 'x'.repeat(800) }))).status, 413);
  assert.equal(count(o.db), 0);
  // page ouverte en fichier local (origine « null ») ou sans origine (appel du serveur) : acceptée
  assert.equal((await post(o.env, JSON.stringify({ e: 'open' }), 'null')).status, 200);
  // sans limiteur configuré (ancien déploiement) : le compteur fonctionne quand même
  const n = env(true); delete n.env.EV_LIMIT;
  assert.equal((await post(n.env, JSON.stringify({ e: 'open' }))).status, 200);
});
