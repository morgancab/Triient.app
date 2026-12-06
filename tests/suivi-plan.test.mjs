// Suivi propriétaire : résumé du plan envoyé par l'app (planSum), enregistré par le serveur, zoom dans la fiche et liste « À relancer ».
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../strava-worker/worker.js';
import { loadApp, raceConfig, addDays } from './harness.mjs';

const enc = new TextEncoder();
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const SECRET = 'secret-de-test';
async function session(sub) {
  const body = b64u(enc.encode(JSON.stringify({ sub, exp: Date.now() + 1e7 })));
  const k = await crypto.subtle.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return body + '.' + b64u(await crypto.subtle.sign('HMAC', k, enc.encode(body)));
}

test('l’app résume son plan : semaines, sports (séances passées), dernière séance, cochées à la main', () => {
  const race = raceConfig({ format: 'half', weeks: 12, date: '2027-03-28' });
  const today = addDays(race.start, 3 * 7 + 2);   // mercredi de la semaine 4
  const probe = loadApp({ race, today });
  const w1 = probe.IM.PLAN[0].days.flatMap((d) => d.sessions).filter((s) => s.sp !== 'rest');
  const done = Object.fromEntries(w1.slice(0, 3).map((s) => [s.id, true]));
  const { IM } = loadApp({ race, today, state: { done } });
  const p = IM.planSum();
  assert.equal(p.wk.length, 12);
  assert.equal(p.cw, 4);
  assert.equal(p.wk[0][0], w1.length);
  assert.equal(p.wk[0][1], 3);
  assert.equal(p.wk[1][1], 0);
  assert.equal(p.mn, 3);
  assert.equal(p.gl, 0);
  assert.equal(p.ld, addDays(race.start, Math.max(...w1.slice(0, 3).map((s) => s.d))));
  // par sport : seulement les séances jusqu'à aujourd'hui
  const past = IM.PLAN.flatMap((w) => w.days.filter((d, i) => addDays(race.start, (w.n - 1) * 7 + i) <= today).flatMap((d) => d.sessions)).filter((s) => s.sp !== 'rest' && s.sp !== 'race');
  assert.equal(Object.values(p.sp).reduce((n, x) => n + x[0], 0), past.length);
  assert.equal(Object.values(p.sp).reduce((n, x) => n + x[1], 0), 3);
});

test('le serveur enregistre le résumé nettoyé : nombres seulement', async () => {
  const saved = [];
  const row = { id: 'u1', email: 'a@b.c', name: 'A', created: 1, last_login: 1, last_seen: Date.now(), visits: 1 };
  const DB = { prepare: (sql) => ({ bind: (...a) => ({ first: async () => ({ ...row }), all: async () => ({ results: [] }), run: async () => { if (/SET plan_sum/.test(sql)) saved.push(a[0]); } }) }) };
  const p = { v: 1, cw: 2, wk: [[5, 4, 300, 280], ['<script>', 1, 2, 3]], sp: { swim: [2, 2, 90, 85], hack: [1, 1, 1, 1] }, ld: 'pas une date', gl: 3, mn: 1, note: 'texte libre' };
  const r = await worker.fetch(new Request('https://w.dev/pub/account/ping', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Session': await session('u1') }, body: JSON.stringify({ done: 4, total: 10, p }) }), { DB, SESSION_SECRET: SECRET });
  assert.equal(r.status, 200);
  assert.equal(saved.length, 1);
  assert.deepEqual(JSON.parse(saved[0]), { v: 1, cw: 2, wk: [[5, 4, 300, 280], [0, 1, 2, 3]], sp: { swim: [2, 2, 90, 85] }, ld: '', gl: 3, mn: 1 });
});

test('fiche : zoom sur le plan, ou « pas encore reçu »', () => {
  const { IM } = loadApp({ race: raceConfig({}) });
  assert.match(IM.admPlanZoom(null, { start: '2026-11-02' }), /Pas encore reçu/);
  const ps = { cw: 6, wk: [[6, 6, 300, 310], [6, 5, 320, 300], [6, 3, 340, 200], [5, 4, 280, 250], [6, 0, 360, 0], [6, 1, 380, 40], [6, 0, 400, 0]], sp: { swim: [10, 6, 500, 400], run: [12, 9, 600, 500] }, ld: '2026-12-08', gl: 18, mn: 1 };
  const h = IM.admPlanZoom(ps, { start: '2026-11-02' }, Date.parse('2026-12-10T12:00:00')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(h, /Semaine en cours 6 sur 7/);
  assert.match(h, /Séances passées faites 15 \/ 22 · 68 %/);
  assert.match(h, /4 dernières semaines 12 \/ 23 · 52 %/);   // semaines 2 à 5
  assert.match(h, /il y a 2 j/);
  assert.match(h, /Cochées par Garmin \/ à la main 18 \/ 1/);
  assert.match(h, /Natation 6 \/ 10/);
});

test('« À relancer » : plan commencé, absent ou sans séance récente ; ni le propriétaire, ni les plans pas commencés', () => {
  const { IM } = loadApp({ race: raceConfig({}) });
  const now = Date.parse('2026-12-10T12:00:00'), DAY = 864e5;
  const base = { race: 'Course', raceDate: '2027-06-01', raceStart: '2026-11-02', done: 0 };
  const users = [
    { ...base, id: 'absent', name: 'Absent', seen: now - 20 * DAY },
    { ...base, id: 'actif', name: 'Actif', seen: now - DAY, done: 12, ps: { cw: 6, wk: [[5, 5, 1, 1], [5, 5, 1, 1], [5, 5, 1, 1], [5, 4, 1, 1], [5, 3, 1, 1], [5, 1, 1, 1]] } },
    { ...base, id: 'decroche', name: 'Décroche', seen: now - DAY, done: 8, ps: { cw: 6, wk: [[5, 5, 1, 1], [5, 3, 1, 1], [5, 0, 1, 1], [5, 0, 1, 1], [5, 0, 1, 1], [5, 0, 1, 1]] } },
    { ...base, id: 'moi', name: 'Moi', seen: now - 30 * DAY, owner: true },
    { ...base, id: 'futur', name: 'Futur', seen: now - 30 * DAY, raceStart: '2027-01-04' },
  ];
  const l = IM.admToNudge(users, now);
  assert.deepEqual(l.map((x) => x.u.id), ['absent', 'decroche']);
  assert.match(l[0].why.join(' · '), /absent depuis 20 j · aucune séance faite depuis le début/);
  assert.match(l[1].why.join(' · '), /aucune séance sur ses 2 dernières semaines/);
});
