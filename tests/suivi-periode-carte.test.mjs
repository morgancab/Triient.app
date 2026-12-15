// Suivi : période au choix (1 jour, ou de telle date à telle date) et carte des clients (ville approximative de leur connexion).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../strava-worker/worker.js';
import { loadApp, raceConfig } from './harness.mjs';

const SECRET = 'secret-de-test', ADMIN = 'moi@triient.app', DAY = 864e5;
const enc = new TextEncoder();
const b64u = (b) => Buffer.from(b).toString('base64url');
const schema = (n) => readFileSync(new URL('../strava-worker/' + n, import.meta.url), 'utf8');
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
function d1(db) {
  return { prepare(sql) { const st = db.prepare(sql); let args = []; const o = { bind: (...a) => { args = a; return o; }, first: async () => st.get(...args) ?? null, all: async () => ({ results: st.all(...args) }), run: async () => { st.run(...args); return { success: true }; } }; return o; } };
}
async function session(sub) {
  const body = b64u(enc.encode(JSON.stringify({ sub, exp: Date.now() + 1e7 })));
  const k = await crypto.subtle.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return body + '.' + b64u(await crypto.subtle.sign('HMAC', k, enc.encode(body)));
}
function setup() {
  const db = new DatabaseSync(':memory:');
  for (const f of ['schema.sql', 'schema3.sql', 'schema4.sql', 'schema5.sql', 'schema6.sql', 'schema7.sql', 'schema8.sql', 'schema9.sql']) db.exec(schema(f));
  const now = Date.now();
  db.prepare('INSERT INTO users (id, email, name, created, last_login, v) VALUES (?, ?, ?, ?, ?, 0)').run('admin', ADMIN, 'Moi', now, now);
  db.prepare('INSERT INTO users (id, email, name, created, last_login, v) VALUES (?, ?, ?, ?, ?, 0)').run('u1', 'a@b.c', 'Camille', now, now);
  return { db, env: { DB: d1(db), SESSION_SECRET: SECRET, ADMIN_EMAILS: ADMIN } };
}
const api = async (env, method, path, sub, body, cf) => {
  const req = new Request('https://w.dev' + path, { method, headers: { 'Content-Type': 'application/json', 'X-Session': await session(sub) }, body: body ? JSON.stringify(body) : undefined });
  if (cf) Object.defineProperty(req, 'cf', { value: cf });
  return worker.fetch(req, env);
};

test('statistiques : 1 jour, ou de telle date à telle date (bornes comprises)', async () => {
  const { db, env } = setup();
  const now = Date.now(), add = (d, n) => db.prepare('INSERT INTO ev (day, name, prop, n) VALUES (?, ?, ?, ?)').run(d, 'gate_view', '', n);
  add(ymd(now), 5); add(ymd(now - DAY), 3); add('2026-11-30', 7); add('2026-12-01', 2); add('2026-12-02', 11);
  const one = await (await api(env, 'GET', '/pub/admin/stats?days=1', 'admin')).json();
  assert.equal(one.days, 1);
  assert.equal(one.totals.gate_view, 5);
  const span = await (await api(env, 'GET', '/pub/admin/stats?from=2026-12-01&to=2026-12-02', 'admin')).json();
  assert.deepEqual([span.days, span.since, span.until, span.totals.gate_view], [2, '2026-12-01', '2026-12-02', 13]);
  const rev = await (await api(env, 'GET', '/pub/admin/stats?from=2026-12-02&to=2026-11-30', 'admin')).json();   // dates inversées : remises dans l'ordre
  assert.deepEqual([rev.since, rev.until, rev.totals.gate_view], ['2026-11-30', '2026-12-02', 20]);
});

test('ville approximative : enregistrée à la visite si les statistiques sont activées, jamais l’adresse IP', async () => {
  const { db, env } = setup();
  const cf = { city: 'Nantes', region: 'Pays de la Loire', country: 'FR', latitude: '47.21725', longitude: '-1.55336', clientTcpRtt: 12 };
  await api(env, 'POST', '/pub/account/ping', 'u1', { done: 1, total: 10 }, cf);   // statistiques désactivées : pas de « dev »
  assert.equal(db.prepare("SELECT loc FROM users WHERE id = 'u1'").get().loc, null);
  await api(env, 'POST', '/pub/account/ping', 'u1', { done: 1, total: 10, dev: 'iPhone · Safari', inst: 0 }, cf);
  const loc = JSON.parse(db.prepare("SELECT loc FROM users WHERE id = 'u1'").get().loc);
  assert.deepEqual([loc.city, loc.region, loc.cc, loc.lat, loc.lon], ['Nantes', 'Pays de la Loire', 'FR', 47.2, -1.6]);
  assert.deepEqual(Object.keys(loc).sort(), ['cc', 'city', 'lat', 'lon', 'region', 't']);
  const ov = await (await api(env, 'GET', '/pub/admin/overview', 'admin')).json();
  assert.equal(ov.users.find((u) => u.id === 'u1').loc.city, 'Nantes');
});

test('carte : une pastille par ville, couleur selon l’activité, propriétaire exclu', () => {
  const { IM } = loadApp({ race: raceConfig({}) });
  const now = Date.parse('2026-12-15T12:00:00Z'), at = (city, lat, lon) => ({ city, cc: 'FR', lat, lon });
  const users = [
    { id: 'a', name: 'Camille', seen: now - DAY, loc: at('Nantes', 47.2, -1.6), race: 'Triathlon de Nantes', done: 10, total: 100 },
    { id: 'b', name: 'Lucas', seen: now - 40 * DAY, loc: at('Nantes', 47.2, -1.6) },
    { id: 'c', name: 'Inès', seen: now - 10 * DAY, loc: at('Lyon', 45.8, 4.8) },
    { id: 'd', name: 'Sans ville', seen: now },
    { id: 'm', name: 'Moi', owner: true, seen: now, loc: at('Paris', 48.9, 2.4) },
  ];
  const pts = IM.admMapPts(users, now);
  assert.deepEqual(JSON.parse(JSON.stringify(pts.map((p) => [p.city, p.users.length, p.lvl]))), [['Nantes', 2, 0], ['Lyon', 1, 1]]);
  assert.ok(pts[0].r > pts[1].r, 'plus de clients, plus grosse pastille');
  assert.match(pts[0].html, /data-act="admuser" data-id="a"/);
  assert.match(pts[0].html, /10 \/ 100 séances · 10 %/);
  assert.match(IM.admMapHtml({ users }), /id="adm-map"/);
  assert.match(IM.admMapHtml({ users: [users[3]] }), /Aucune position pour l’instant/);
});

test('période : libellés, nombre de jours, et nouveaux comptes comptés seulement dans la période', () => {
  const { IM } = loadApp({ race: raceConfig({}) });
  let p = IM.admPer(1);
  assert.equal(p.lbl, 'Aujourd’hui');
  p = IM.admPer(0, '2026-12-01', '2026-12-10');
  assert.equal(p.lbl, 'du 1er déc. au 10 déc. 2026');
  assert.equal(p.span.days, 10);
  assert.match(IM.admPerHtml(), /id="adm-from" value="2026-12-01"/);
  const end = Date.parse('2026-12-10T12:00:00Z');
  const D = { users: [{ id: 'in', created: Date.parse('2026-12-05T10:00:00Z') }, { id: 'after', created: Date.parse('2026-12-12T10:00:00Z') }, { id: 'before', created: Date.parse('2026-11-20T10:00:00Z') }] };
  const E = { totals: { gate_view: 4 }, daily: {}, top: {}, acc: {} };
  const h = IM.admAnalytics(D, E, 10, Date.parse('2026-12-15T12:00:00Z'), end, p.lbl).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(h, /Compte créé 1/);
  assert.match(h, /Entonnoir d’inscription du 1/);
});
