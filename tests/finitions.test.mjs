// Finitions : textes des semaines adaptés au plan réel, frise des semaines glissable, capteur de foulée en watts, assistant montre étape par étape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../strava-worker/worker.js';
import { loadApp, raceConfig, sessions } from './harness.mjs';

const race = raceConfig({ format: 'half', weeks: 25 });
const texts = (IM) => [].concat(IM.PHASES.map((p) => p.tip + ' ' + p.d), IM.BLOCKS.map((b) => b.g), IM.PLAN.map((w) => w.theme)).join(' | ');

test('textes des semaines : sans natation, plus de nage ; sans vélo, plus de vélo ni d’aéro ; jamais de phrase vide', () => {
  const sw = loadApp({ race: { ...race, sc: { swim: 0, bike: 3, run: 3, brick: 1, str: 1 } } }).IM;
  assert.doesNotMatch(texts(sw), /nag|natation|eau libre|combinaison|chenal/i);
  assert.match(texts(sw), /position aéro/, 'le vélo reste');
  const bk = loadApp({ race: { ...race, sc: { swim: 2, bike: 0, run: 3, brick: 0, str: 1 } } }).IM;
  assert.doesNotMatch(texts(bk), /vélo|aéro|bricks?\b|enchaînement/i);
  assert.match(texts(bk), /technique de nage/, 'la natation reste');
  for (const IM of [sw, bk]) {
    IM.PHASES.forEach((p) => assert.ok(p.tip.length > 20 && /^[A-ZÉ]/.test(p.tip), 'conseil de phase lisible : ' + p.tip));
    IM.PLAN.forEach((w) => assert.ok(w.theme && w.theme.length > 5));
  }
  const base = loadApp({ race }).IM;
  assert.equal(texts(loadApp({ race: { ...race, sc: { swim: 2, bike: 2, run: 2, brick: 1, str: 1 } } }).IM), texts(base), 'aucun sport à 0 : textes d’origine');
});

test('textes des semaines : sans prolongateurs déclarés, la position basse', () => {
  const t = texts(loadApp({ race, state: { ui: { prof: { gear: { v: 2 } } } } }).IM);
  assert.doesNotMatch(t.replace(/aérobie/g, ''), /aéro/);
  assert.match(t, /Position basse : première grosse semaine/);
  assert.match(texts(loadApp({ race, state: { ui: { prof: { gear: { v: 2, aero: true } } } } }).IM), /Position aéro/);
});

test('frise des semaines : étiquette pour le glissé, barres collées (pas de trou entre deux semaines)', () => {
  const { view } = loadApp({ race, hash: '#plan', today: '2027-03-01' });
  assert.match(view(), /<div class="tl-lab" id="tl-lab" aria-live="polite"><\/div><div class="tl-bars">/);
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.tl-bars\{display:flex;align-items:flex-end;gap:0/);
  assert.match(css, /\.lnk::before\{content:'';position:absolute;inset:-7px -6px\}/, 'liens texte : zone touchable agrandie');
});

test('capteur de foulée + puissance critique : cibles de course en watts, montre en watts ; sans elle, rien ne change', () => {
  const w = loadApp({ race, state: { ui: { prof: { gear: { v: 2, footpod: true, rcp: 260 } } } } }).IM;
  assert.match(w.tx('{r:z2}'), /≈ 195–221 W/);
  const s = sessions(w).find((x) => x.sp === 'run' && /\{r:tempo\}/.test(x.lines.join(' ')));
  assert.match(w.wkText(s.wk), /- 8m 234-252w/);
  assert.doesNotMatch(w.wkText(s.wk), /Pace/);
  const n = loadApp({ race, state: { ui: { prof: { gear: { v: 2, footpod: true } } } } }).IM;
  assert.doesNotMatch(n.tx('{r:z2}'), / W\b/);
  assert.equal(n.wkText(s.wk), loadApp({ race }).IM.wkText(s.wk), 'sans puissance critique : même séance envoyée');
});

test('assistant montre : chaque étape comptée une fois par appareil, avec la marque', async () => {
  const ev = [];
  const fetch = async (url, o = {}) => { if (String(url).includes('/pub/ev')) ev.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const { IM } = loadApp({ race, site: true, fetch, state: { ui: { noStats: false, acct: { token: 't', email: 'a@b.c' }, race: { watch: 'coros' } } } });
  IM.openWiz(1); IM.openWiz(2); IM.openWiz(3); IM.openWiz(1);
  const st = ev.filter((e) => e.e === 'wiz_step').map((e) => e.p);
  assert.deepEqual(st, ['1:coros', '2:coros', '3:coros'], 'une fois par étape');
});

test('suivi : entonnoir de l’assistant étape par étape', () => {
  const { IM } = loadApp({ race });
  const E = { totals: {}, daily: {}, acc: {}, top: { wiz_start: [['u', 10]], garmin_connected: [['wiz', 2]], wiz_step: [['1:garmin', 7], ['1:coros', 2], ['2:garmin', 5], ['3:garmin', 3], ['ok:garmin', 2], ['vide:coros', 1]] } };
  const h = IM.admAnalytics({ users: [] }, E, 30, Date.parse('2027-01-15T12:00:00Z')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(h, /Étape par étape Étape 1 · compte intervals.icu 9 56 % continuent · plus grosse perte Étape 2 · montre reliée 5 60 % continuent Étape 3 · clé collée 3 67 % continuent Connectée, activités reçues 2/);
  assert.match(h, /Clé valide, mais aucune activité 1/);
});

test('serveur : le compteur d’étapes de l’assistant est accepté', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../strava-worker/schema.sql', import.meta.url), 'utf8'));
  const d1 = { prepare(sql) { const st = db.prepare(sql); let args = []; const o = { bind: (...a) => { args = a; return o; }, first: async () => st.get(...args) ?? null, all: async () => ({ results: st.all(...args) }), run: async () => { st.run(...args); return { success: true }; } }; return o; } };
  const r = await worker.fetch(new Request('https://w.dev/pub/ev', { method: 'POST', body: JSON.stringify({ e: 'wiz_step', p: '2:garmin' }) }), { DB: d1 });
  assert.equal(r.status, 200);
  assert.equal(db.prepare("SELECT prop FROM ev WHERE name = 'wiz_step'").get().prop, '2:garmin');
});
