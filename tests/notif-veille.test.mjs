// Notification la veille de la course : abonnement, envoi du soir (chiffré, signé), une seule fois, et activation dans l'app installée
// pour tous ; seul le bouton de test du Suivi est réservé aux admins. Base D1 simulée par SQLite (node:sqlite) avec les vrais fichiers schema*.sql.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../strava-worker/worker.js';
import { loadApp, raceConfig } from './harness.mjs';

const SECRET = 'secret-de-test', OWNER = 'moi@triient.app', DAY = 864e5;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = (b) => Buffer.from(b).toString('base64url'), unb64u = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const schema = (n) => readFileSync(new URL('../strava-worker/' + n, import.meta.url), 'utf8');
const paris = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
const S = crypto.subtle;

function d1(db) {
  return {
    prepare(sql) {
      const st = db.prepare(sql);
      let args = [];
      const o = { bind: (...a) => { args = a; return o; }, first: async () => st.get(...args) ?? null, all: async () => ({ results: st.all(...args) }), run: async () => { st.run(...args); return { success: true }; } };
      return o;
    },
  };
}
async function session(sub) {
  const body = b64u(enc.encode(JSON.stringify({ sub, exp: Date.now() + 1e7 })));
  const k = await S.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return body + '.' + b64u(await S.sign('HMAC', k, enc.encode(body)));
}
// Un appareil abonné : ses clés (comme celles d'un navigateur) et son adresse de notification
async function device(endpoint) {
  const kp = await S.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await S.exportKey('raw', kp.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
  return { endpoint, kp, pub, auth, sub: { endpoint, keys: { p256dh: b64u(pub), auth: b64u(auth) } } };
}
// Déchiffrement côté appareil (RFC 8291, aes128gcm)
async function decrypt(dev, body) {
  const b = new Uint8Array(body), salt = b.slice(0, 16), idlen = b[20], asPub = b.slice(21, 21 + idlen), ct = b.slice(21 + idlen);
  assert.equal(new DataView(b.buffer, b.byteOffset).getUint32(16), 4096);
  const hk = async (s, ikm, info, n) => new Uint8Array(await S.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await S.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const shared = new Uint8Array(await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, dev.kp.privateKey, 256));
  const ikm = await hk(dev.auth, shared, new Uint8Array([...enc.encode('WebPush: info\0'), ...dev.pub, ...asPub]), 32);
  const key = await S.importKey('raw', await hk(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const pt = new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: await hk(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12) }, key, ct));
  assert.equal(pt[pt.length - 1], 2);   // dernier enregistrement
  return JSON.parse(dec.decode(pt.slice(0, -1)));
}
async function setup() {
  const db = new DatabaseSync(':memory:');
  for (const f of ['schema3.sql', 'schema4.sql', 'schema5.sql', 'schema6.sql', 'schema7.sql', 'schema8.sql']) db.exec(schema(f));
  const now = Date.now(), add = (id, email, name, race) => db.prepare('INSERT INTO users (id, email, name, created, last_login, v, data) VALUES (?, ?, ?, ?, ?, 0, ?)').run(id, email, name, now, now, JSON.stringify({ race }));
  add('demain', 'a@exemple.fr', 'CAMILLE Martin', { name: 'Triathlon de Laval', date: paris(now + DAY) });
  add('generique', 'g@exemple.fr', 'Lou', { name: 'Sprint 2027', date: paris(now + DAY) });
  add('apres', 'b@exemple.fr', 'Inès', { name: 'Triathlon de Paris', date: paris(now + 2 * DAY) });
  add('sansabo', 'c@exemple.fr', 'Hugo', { name: 'Triathlon de Vichy', date: paris(now + DAY) });
  add('moi', OWNER, 'Morgan', { name: 'Ironman des Sables d’Olonne', date: '2027-06-27' });
  const vk = await S.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const kv = new Map();
  const env = { DB: d1(db), SESSION_SECRET: SECRET, ADMIN_EMAILS: OWNER, VAPID_PUBLIC: b64u(await S.exportKey('raw', vk.publicKey)), VAPID_PRIVATE: (await S.exportKey('jwk', vk.privateKey)).d,
    KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } } };
  return { db, env, kv, vk };
}
const api = async (env, method, path, sub, body) => worker.fetch(new Request('https://w.dev' + path, { method, headers: { 'Content-Type': 'application/json', 'X-Session': await session(sub) }, body: body ? JSON.stringify(body) : undefined }), env);
// Service de notification simulé : 201, ou 410 pour un abonnement expiré
function fakePush(gone = []) {
  const out = [], real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    out.push({ url: String(url), headers: init.headers, body: init.body });
    return new Response(null, { status: gone.includes(String(url)) ? 410 : 201 });
  };
  return { out, restore: () => { globalThis.fetch = real; } };
}
async function cron(env) { const p = []; await worker.scheduled({ cron: '0 17 * * *' }, env, { waitUntil: (x) => p.push(x) }); await Promise.all(p); }

test('abonnement : enregistré dans le compte, clés vérifiées, désabonnement', async () => {
  const { db, env } = await setup(), dv = await device('https://push.example/a');
  assert.equal((await api(env, 'POST', '/pub/account/push', 'demain', { sub: dv.sub })).status, 200);
  assert.equal((await api(env, 'POST', '/pub/account/push', 'demain', { sub: { ...dv.sub, keys: { p256dh: 'x', auth: 'y' } } })).status, 400);
  assert.equal((await api(env, 'POST', '/pub/account/push', 'demain', { sub: { ...dv.sub, endpoint: 'http://non-securise' } })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?').get('demain').n, 1);
  assert.equal((await api(env, 'DELETE', '/pub/account/push', 'demain', { endpoint: dv.endpoint })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subs').get().n, 0);
  const cfg = await (await worker.fetch(new Request('https://w.dev/pub/config'), env)).json();
  assert.equal(cfg.vapid, env.VAPID_PUBLIC);
});

test('le soir : notification chiffrée et signée aux courses du lendemain, une seule fois ; abonnement expiré supprimé', async () => {
  const { db, env, kv, vk } = await setup();
  const d1a = await device('https://push.example/demain-1'), d1b = await device('https://push.example/demain-2'), dg = await device('https://push.example/gen'), d2 = await device('https://push.example/apres');
  for (const [u, d] of [['demain', d1a], ['demain', d1b], ['generique', dg], ['apres', d2]]) await api(env, 'POST', '/pub/account/push', u, { sub: d.sub });
  const p = fakePush(['https://push.example/demain-2']);
  try {
    await cron(env);
    assert.deepEqual(p.out.map((x) => x.url).sort(), ['https://push.example/demain-1', 'https://push.example/demain-2', 'https://push.example/gen']);
    const m = p.out.find((x) => x.url.endsWith('demain-1'));
    assert.equal(m.headers['Content-Encoding'], 'aes128gcm');
    assert.ok(Number(m.headers.TTL) > 0);
    const msg = await decrypt(d1a, m.body);
    assert.equal(msg.title, 'Demain : Triathlon de Laval');
    assert.match(msg.body, /^C’est le grand jour, Camille !/);
    assert.equal((await decrypt(dg, p.out.find((x) => x.url.endsWith('gen')).body)).title, 'Demain, c’est ta course !');
    // signature VAPID : vérifiable avec la clé publique, pour l'origine du service de notification
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(m.headers.Authorization);
    assert.equal(k, env.VAPID_PUBLIC);
    const [h, pl, sig] = jwt.split('.');
    assert.ok(await S.verify({ name: 'ECDSA', hash: 'SHA-256' }, vk.publicKey, unb64u(sig), enc.encode(h + '.' + pl)));
    assert.equal(JSON.parse(Buffer.from(pl, 'base64url')).aud, 'https://push.example');
    // abonnement expiré (410) supprimé ; envoi noté ; dernier passage visible dans le Suivi
    assert.deepEqual(db.prepare("SELECT endpoint FROM push_subs WHERE user_id = 'demain'").all().map((r) => r.endpoint), ['https://push.example/demain-1']);
    assert.deepEqual(db.prepare('SELECT user_id FROM push_log ORDER BY user_id').all().map((r) => r.user_id), ['demain', 'generique']);
    const last = JSON.parse(kv.get('push:last'));
    assert.deepEqual([last.sent, last.people, last.gone, last.err], [2, 2, 1, '']);
    // deuxième passage le même soir : rien
    p.out.length = 0;
    await cron(env);
    assert.equal(p.out.length, 0);
  } finally { p.restore(); }
});

test('Suivi : notification de test au propriétaire, tout de suite, sans rien noter ; refusée aux autres', async () => {
  const { db, env } = await setup(), me = await device('https://push.example/moi');
  const p = fakePush();
  try {
    const none = await (await api(env, 'POST', '/pub/admin/push/test', 'moi')).json();
    assert.match(none.err, /aucun appareil abonné/);
    await api(env, 'POST', '/pub/account/push', 'moi', { sub: me.sub });
    const r = await (await api(env, 'POST', '/pub/admin/push/test', 'moi')).json();
    assert.equal(r.sent, 1);
    assert.equal((await decrypt(me, p.out[0].body)).title, 'Demain : Ironman des Sables d’Olonne');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_log').get().n, 0);
    assert.equal((await api(env, 'POST', '/pub/admin/push/test', 'demain')).status, 403);
  } finally { p.restore(); }
});

// App : rappel proposé à tous dans l'app installée ; l'accord est demandé au toucher
function phone({ admin = false, installed = true, perm = 'default', rn, posts = [] } = {}) {
  const fetch = async (url, o) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    if (path === '/pub/account/push') posts.push(JSON.parse(o.body));
    return { status: 200, json: async () => (path === '/pub/config' ? { googleClientId: '', vapid: b64u(new Uint8Array(65).fill(4)) } : { ok: true }) };
  };
  const Notification = { permission: perm, requestPermission: async () => { Notification.permission = 'granted'; return 'granted'; } };
  const reg = { pushManager: { getSubscription: async () => null, subscribe: async (o) => ({ toJSON: () => ({ endpoint: 'https://push.example/x', keys: { p256dh: 'p', auth: 'a' }, n: o.applicationServerKey.length }) }) } };
  return loadApp({
    race: raceConfig({ date: '2027-06-27', weeks: 25 }), today: '2027-01-15', fetch,
    state: { ui: { acct: { token: 't', email: 'a@exemple.fr', name: 'Camille', admin }, ...(rn ? { rn } : {}) } },
    nav: { standalone: installed, serviceWorker: { ready: Promise.resolve(reg) } }, globals: { Notification, PushManager: function () {}, atob },
  });
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('app installée, compte ordinaire : carte « rappel la veille », activation, réglage', async () => {
  const posts = [], app = phone({ posts });
  await tick(); await tick();
  assert.match(app.IM.rnCard(), /Un rappel la veille de ta course/);
  assert.match(app.IM.rnCard(), /le 26 juin en fin de journée/);
  app.IM.rnEnable();
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].sub.endpoint, 'https://push.example/x');
  assert.equal(posts[0].sub.n, 65);   // clé publique VAPID décodée (65 octets)
  assert.equal(app.IM.state.ui.rn, 'on');
  assert.equal(app.IM.rnCard(), '');
  assert.match(app.IM.rnSettingsHtml(), /aria-pressed="true">Activé/);
  const no = phone({ rn: 'off' });
  await tick(); await tick();
  assert.equal(no.IM.rnCard(), '');
  assert.match(no.IM.rnSettingsHtml(), /aria-pressed="false">Désactivé/);
  const den = phone({ perm: 'denied' });
  await tick(); await tick();
  assert.equal(den.IM.rnCard(), '');
  assert.match(den.IM.rnSettingsHtml(), /Notifications bloquées/);
});

test('pas installée (navigateur, Instagram…) : ni carte ni réglage, et rien n’est demandé', async () => {
  for (const o of [{ installed: false }, { installed: false, admin: true }]) {
    const posts = [], app = phone({ ...o, posts });
    await tick(); await tick();
    assert.equal(app.IM.rnCard(), '');
    assert.equal(app.IM.rnSettingsHtml(), '');
    app.IM.rnEnable();
    for (let i = 0; i < 6; i++) await tick();
    assert.equal(posts.length, 0);
    assert.equal(app.IM.state.ui.rn, undefined);
  }
});
