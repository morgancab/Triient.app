// Fiche du client dans le Suivi : ses séances (état, activité de la montre associée) et le journal de ses actions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../strava-worker/worker.js';
import { loadApp, raceConfig } from './harness.mjs';

const race = raceConfig({ format: 'half', weeks: 16, date: '2027-06-27' });   // plan du 8 mars au 27 juin 2027
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const J = (x) => JSON.parse(JSON.stringify(x));

test('l’app envoie le détail des séances : cochée à la main, par la montre (avec durée et distance), pas faite, à venir', () => {
  const act = { id: 'a1', t: 'Run', s: '2027-03-17T07:00:00', d: 3120, m: 10200, n: 'Course' };
  const { IM } = loadApp({ race, today: '2027-03-18', state: { done: { '1.1.swim': true }, sv: { acts: [act] }, ui: { noStats: false } } });
  const ss = J(IM.planSum().ss);
  const by = (id) => ss.find((x) => x[0] === id);
  assert.ok(ss.length >= 10 && ss.every((x) => /^\d+\.\d\.\w+$/.test(x[0])));
  assert.deepEqual(by('1.1.swim').slice(5), [1], 'à la main');
  const g = ss.find((x) => x[5] === 2);
  assert.ok(g, 'une séance cochée par la montre');
  assert.deepEqual(g[6], [52, 10.2], 'durée et distance de l’activité');
  assert.ok(ss.some((x) => x[5] === 0), 'des séances passées pas faites');
  assert.ok(ss.some((x) => x[5] === -1), 'les séances à venir de la semaine');
  // statistiques d'usage désactivées : pas de durée ni de distance d'activité
  const off = loadApp({ race, today: '2027-03-18', state: { sv: { acts: [act] }, ui: { noStats: true } } }).IM;
  assert.ok(J(off.planSum().ss).every((x) => x.length === 6));
});

test('journal : gardé sur l’appareil, envoyé avec la visite, retiré une fois reçu ; rien sans statistiques d’usage', async () => {
  const sent = [];
  const fetch = async (url, o = {}) => { if (String(url).includes('/pub/account/ping')) sent.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const acct = { token: 't', email: 'a@b.c' };
  const a = loadApp({ race, today: '2027-03-18', site: true, fetch, state: { ui: { noStats: false, acct } } });
  a.IM.jlog('check', 'Natation · S2 mar.'); a.IM.jlog('gear', 'Capteur de puissance');
  assert.equal(a.IM.state.ui.jq.length, 2);
  await a.IM.acctPing(); await new Promise((r) => setTimeout(r, 0));
  const b = sent.at(-1);
  assert.deepEqual(b.j.map((x) => x[1]), ['check', 'gear']);
  assert.ok(Array.isArray(b.p.ss));
  assert.equal(a.IM.state.ui.jq.length, 0, 'retiré de la file une fois reçu');
  const n = loadApp({ race, site: true, fetch, state: { ui: { noStats: true, acct } } });
  n.IM.jlog('check', 'x');
  assert.equal((n.IM.state.ui.jq || []).length, 0);
});

// Serveur
const SECRET = 'secret-de-test', ADMIN = 'moi@triient.app', enc = new TextEncoder();
const b64u = (b) => Buffer.from(b).toString('base64url');
async function session(sub) {
  const body = b64u(enc.encode(JSON.stringify({ sub, exp: Date.now() + 1e7 })));
  const k = await crypto.subtle.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return body + '.' + b64u(await crypto.subtle.sign('HMAC', k, enc.encode(body)));
}
function setup() {
  const db = new DatabaseSync(':memory:');
  for (const f of ['schema.sql', 'schema3.sql', 'schema4.sql', 'schema5.sql', 'schema6.sql', 'schema7.sql', 'schema8.sql', 'schema9.sql', 'schema10.sql']) db.exec(readFileSync(new URL('../strava-worker/' + f, import.meta.url), 'utf8'));
  const now = Date.now();
  for (const [id, email] of [['admin', ADMIN], ['u1', 'a@b.c']]) db.prepare('INSERT INTO users (id, email, name, created, last_login, v) VALUES (?, ?, ?, ?, ?, 0)').run(id, email, id, now, now);
  const d1 = { prepare(sql) { const st = db.prepare(sql); let args = []; const o = { bind: (...a) => { args = a; return o; }, first: async () => st.get(...args) ?? null, all: async () => ({ results: st.all(...args) }), run: async () => { st.run(...args); return { success: true }; } }; return o; } };
  return { db, env: { DB: d1, SESSION_SECRET: SECRET, ADMIN_EMAILS: ADMIN } };
}
const api = async (env, method, path, sub, body) => worker.fetch(new Request('https://w.dev' + path, { method, headers: { 'Content-Type': 'application/json', 'X-Session': await session(sub) }, body: body ? JSON.stringify(body) : undefined }), env);

test('serveur : détail des séances nettoyé, journal enregistré (types connus, sans balises), visible dans la fiche', async () => {
  const { db, env } = setup();
  const now = Date.now();
  const p = { cw: 2, wk: [[5, 3, 300, 200], [5, 1, 300, 60]], ss: [['2.1.swim', 'swim', 'Natation · Technique', 45, '2027-03-16', 2, [44, 1.8]], ['2.2.bike', 'bike', '<b>Vélo</b>', 60, '2027-03-17', 0], ['x', 'bike', 'pirate', 1, '', 1], ['2.3.run', 'ski', 'Ski', 30, '', 1]] };
  const j = [[now - 1000, 'check', 'Natation · S2 mar.'], [now, 'gear', '<script>Capteur</script>'], [now, 'pirate', 'x'], [now - 90 * 86400000, 'check', 'trop vieux']];
  assert.equal((await api(env, 'POST', '/pub/account/ping', 'u1', { done: 4, total: 10, p, j })).status, 200);
  const ps = JSON.parse(db.prepare("SELECT plan_sum FROM users WHERE id = 'u1'").get().plan_sum);
  assert.deepEqual(ps.ss, [['2.1.swim', 'swim', 'Natation · Technique', 45, '2027-03-16', 2, [44, 1.8]], ['2.2.bike', 'bike', 'bVélo/b', 60, '2027-03-17', 0]]);
  const fiche = await (await api(env, 'GET', '/pub/admin/user?id=u1', 'admin')).json();
  assert.deepEqual(fiche.log.map((x) => [x.k, x.d]), [['gear', 'scriptCapteur/script'], ['check', 'Natation · S2 mar.']]);
  assert.equal(fiche.ps.ss.length, 2);
  // export de ses données : le journal y est ; suppression du compte : le journal part
  const ex = await (await api(env, 'GET', '/pub/account/export', 'u1')).json();
  assert.equal(ex.export.journal.length, 2);
  await api(env, 'DELETE', '/pub/account', 'u1');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ulog WHERE user_id = 'u1'").get().n, 0);
});

test('serveur : 500 lignes de journal au plus par compte', async () => {
  const { db, env } = setup();
  const now = Date.now();
  for (let i = 0; i < 520; i++) db.prepare("INSERT INTO ulog (user_id, t, k, d) VALUES ('u1', ?, 'check', ?)").run(now - (600 - i) * 60000, 'v' + i);
  await api(env, 'POST', '/pub/account/ping', 'u1', { j: [[now, 'install', 'App installée']] });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ulog WHERE user_id = 'u1'").get().n, 500);
  assert.equal(db.prepare("SELECT d FROM ulog WHERE user_id = 'u1' ORDER BY t DESC LIMIT 1").get().d, 'App installée');
});

test('fiche : séances par semaine avec leur état et filtres ; historique jour par jour avec filtres', () => {
  const { IM } = loadApp({ race, today: '2027-03-18' });
  const ps = { ss: [['1.1.swim', 'swim', 'Natation · Technique', 45, '2027-03-09', 1], ['1.2.bike', 'bike', 'Vélo · Endurance', 60, '2027-03-10', 0], ['2.1.swim', 'swim', 'Natation · Allure', 50, '2027-03-16', 2, [48, 2.1]], ['2.4.run', 'run', 'Course · Footing', 40, '2027-03-19', -1]] };
  let t = text(IM.admSessHtml(ps));
  assert.match(t, /2 faites 1 par la montre 1 à la main 1 pas faites/);
  assert.match(t, /Semaine 2 du 15 mars 1 \/ 1 faite Natation · Allure mar\. 16 mars · 50 min Montre · 48 min · 2,1 km Course · Footing ven\. 19 mars · 40 min À venir Semaine 1 du 8 mars 1 \/ 2 faite/);
  assert.match(t, /Vélo · Endurance mer\. 10 mars · 1h00 Pas faite|Vélo · Endurance mer\. 10 mars · 60 min Pas faite/);
  assert.match(text(IM.admSessHtml({})), /Pas encore reçu/);
  const day = (d, h) => Date.parse(d + 'T' + h + ':00');
  const j = { log: [{ t: day('2027-03-18', '08:12'), k: 'check', d: 'Natation · S2 mar.' }, { t: day('2027-03-17', '19:40'), k: 'week', d: 'Repos le lundi' }],
    visits: [{ t: day('2027-03-18', '08:10'), kind: 'visit', device: 'iPhone · Safari' }, { t: day('2027-03-10', '12:00'), kind: 'login' }] };
  t = text(IM.admLogHtml(j));
  assert.match(t, /Tout 4 Séances 1 Réglages 1 Visites 2/);
  assert.match(t, /Aujourd’hui 08:12 Séance cochée Natation · S2 mar\. 08:10 Visite iPhone · Safari Hier 19:40 Semaine type changée Repos le lundi .*Connexion Google/);
  assert.match(text(IM.admLogHtml({ log: [], visits: [] })), /Le journal de ses actions démarre/);
});
