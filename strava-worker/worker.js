// Worker Cloudflare : relais « Garmin → intervals.icu → app » pour l'app Triient.
//
//  Garmin Connect ──(synchro native)──▶ intervals.icu ◀──(clé API)── ce Worker ──▶ l'app (iPhone)
//
// L'app interroge /api/activities (toutes les 2 min tant qu'elle est ouverte). Si les données en cache ont plus de
// 4 minutes, le Worker relit intervals.icu (1 seul appel) ; sinon il répond depuis le cache KV.
// Si intervals.icu est indisponible ou refuse l'accès, le dernier cache reste servi et l'erreur est signalée à l'app.
//
// Routes (toutes protégées par l'en-tête Authorization: Bearer APP_KEY) :
//   GET  /api/activities?since=YYYY-MM-DD   activités compactes + état
//   POST /api/sync                          force une relecture d'intervals.icu
//   GET  /api/status                        état de la connexion
//   GET  /api/activity?id=i123              détail d'une activité : séries/tours, courbes (FC, vitesse, altitude), découpage par km
//   GET|POST|PUT|DELETE /api/events[/<id>]       calendrier d'intervals.icu : séances planifiées (envoyées ensuite vers Garmin par intervals.icu)
//   GET  /api/event-file?id=..&ext=fit      export d'une séance planifiée (fichier de séance Garmin .fit / .zwo), en base64
//   PUT  /api/sport-settings/<id>           modifie un réglage de sport d'intervals.icu (seuil d'allure…)
//   GET  /api/sport-settings                réglages par sport d'intervals.icu (seuils, zones) : lecture seule
//   GET  /api/debug                         diagnostic : champs bruts de la 1re activité (sans données personnelles longues)
//
// Secrets  : INTERVALS_API_KEY (intervals.icu → Réglages → Developer Settings), APP_KEY (clé choisie, saisie dans l'app)
// Variables: ALLOWED_ORIGIN, SINCE, INTERVALS_ATHLETE_ID (optionnel, « 0 » = le propriétaire de la clé)
// Stockage : namespace KV lié sous le nom « KV » (clés : acts, meta, synced, error, det2:<id> = détail en cache 60 j)

const BASE = 'https://intervals.icu/api/v1';
const STALE_MS = 4 * 60 * 1000;

export default {
  async fetch(req, env) {
    return addCors(req, env, await route(req, env));
  },
  // Tâche planifiée (wrangler.toml, [triggers] crons) : chaque soir, notification aux personnes dont la course a lieu le lendemain
  async scheduled(ev, env, ctx) {
    ctx.waitUntil(pushEveRun(env));
  },
};

async function route(req, env) {
  {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return cors(env, new Response(null, { status: 204 }));
    try {
      if (url.pathname.startsWith('/api/')) {
        if (url.pathname === '/api/admin/stats' && req.method === 'GET') return authorized(req, env) ? adminStats(url, env) : json({ error: 'unauthorized' }, 401);
        const cr = credentials(req, env);
        if (!cr) return cors(env, json({ error: 'unauthorized' }, 401));
        env = cr;
        if (url.pathname === '/api/activities' && req.method === 'GET') return cors(env, await apiActivities(url, env));
        if (url.pathname === '/api/status' && req.method === 'GET') return cors(env, await apiStatus(env));
        if (url.pathname === '/api/sync' && req.method === 'POST') return cors(env, await apiSync(env));
        if (url.pathname.startsWith('/api/events')) return apiEvents(req, url, env);
        if (url.pathname === '/api/event-file' && req.method === 'GET') return apiEventFile(url, env);
        if (url.pathname.startsWith('/api/sport-settings/') && req.method === 'PUT') return apiSportSettingsPut(req, url, env);
        if (url.pathname === '/api/sport-settings' && req.method === 'GET') return json((await intervalsReq(env, 'GET', `/athlete/${encodeURIComponent(env.INTERVALS_ATHLETE_ID || '0')}/sport-settings`)).data);
        if (url.pathname === '/api/activity' && req.method === 'GET') return cors(env, await apiActivity(url, env));
        if (url.pathname === '/api/debug' && req.method === 'GET') return cors(env, await apiDebug(env));
        return cors(env, json({ error: 'not_found' }, 404));
      }
      if (url.pathname === '/pub/races' && req.method === 'GET') return pubRaces(url, env);
      if (url.pathname === '/pub/ev' && req.method === 'POST') return pubEvent(req, env);
      if (url.pathname.startsWith('/pub/sync/')) return pubSync(req, url, env);
      if (url.pathname === '/pub/config' && req.method === 'GET') return json({ googleClientId: env.GOOGLE_CLIENT_ID && env.SESSION_SECRET && env.DB ? env.GOOGLE_CLIENT_ID : '', vapid: env.VAPID_PUBLIC && env.VAPID_PRIVATE ? env.VAPID_PUBLIC : '' });   // pas annoncée tant que le secret de session ou la base manquent : l'app ne se verrouille pas par erreur
      if (url.pathname === '/pub/auth/google' && req.method === 'POST') return authGoogle(req, env);
      if (url.pathname.startsWith('/pub/account')) return accountRoutes(req, url, env);
      if (url.pathname === '/pub/admin/overview' && req.method === 'GET') return adminOverview(req, env);
      if (url.pathname === '/pub/admin/user' && req.method === 'GET') return adminUser(req, url, env);
      if (url.pathname === '/pub/admin/stats' && req.method === 'GET') { const a = await adminMe(req, env); return a.res || adminStats(url, env); }   // compteurs anonymes, pour le compte Google du propriétaire
      if (url.pathname === '/pub/admin/push/test' && req.method === 'POST') { const a = await adminMe(req, env); return a.res || json(await pushEveRun(env, Date.now(), a.sub)); }   // « M'envoyer une notification de test »
      return new Response('Triient worker : OK', { status: 200 });
    } catch (e) {
      return json({ error: String((e && e.message) || e) }, 500);
    }
  }
}

/* ---------- Recherche de courses (publique, sans compte) : épreuves de la fédération internationale (World Triathlon) ----------
   Route : GET /pub/races?q=<texte>&from=<AAAA-MM-JJ>   Secret : WT_API_KEY (clé gratuite : https://apps-api.triathlon.org/register)
   La clé reste ici : le navigateur ne la voit jamais. Réponses mises en cache 6 h (1 h si aucun résultat) : même recherche = pas de nouvel appel.
   On utilise /events?name= (liste filtrée par date) : l'endpoint /search/events ne renvoie aucune épreuve à venir.
   Sans clé, ou si l'API est indisponible, on répond {ok:false} et l'app retombe sur son catalogue intégré. */
async function pubRaces(url, env) {
  const q = (url.searchParams.get('q') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const fromRaw = url.searchParams.get('from') || '';
  const from = /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? fromRaw : ymd(new Date());
  if (q.length < 3) return json({ ok: true, events: [] });
  if (!env.WT_API_KEY) return json({ ok: false, reason: 'no-key', events: [] });
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const ck = new Request('https://cache.local/pub-races2?q=' + encodeURIComponent(q.toLowerCase()) + '&from=' + from);
  if (cache) {
    const hit = await cache.match(ck);
    if (hit) return hit;
  }
  let r;
  try {
    r = await fetch('https://api.triathlon.org/v1/events?' + new URLSearchParams({ name: q, start_date: from, per_page: '10', order: 'asc' }), {
      headers: { apikey: env.WT_API_KEY, Accept: 'application/json', 'User-Agent': 'triathlon-plan-app' },
    });
  } catch (e) {
    return json({ ok: false, reason: 'unreachable', events: [] });
  }
  if (!r.ok) return json({ ok: false, reason: 'upstream-' + r.status, events: [] });
  let j;
  try {
    j = await r.json();
  } catch (e) {
    return json({ ok: false, reason: 'bad-json', events: [] });
  }
  const events = (Array.isArray(j.data) ? j.data : [])
    .map((e) => ({
      id: e.event_id,
      title: e.event_title || e.title || '',
      venue: e.event_venue || '',
      country: e.event_country || '',
      cc: e.event_country_isoa2 || '',
      date: String(e.event_date || '').slice(0, 10),
      end: String(e.event_finish_date || '').slice(0, 10),
      specs: (e.event_specifications || []).map((s) => s.cat_name).filter(Boolean),
    }))
    .filter((e) => e.title && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.date >= from)
    .slice(0, 10);
  const res = new Response(JSON.stringify({ ok: true, events }), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=' + (events.length ? 21600 : 3600) } });
  if (cache) await cache.put(ck, res.clone());
  return res;
}

/* ---------- Comptes : connexion Google ----------
   Le navigateur obtient un jeton d'identité (JWT RS256) auprès de Google ; ici on vérifie sa signature avec les clés publiques de Google,
   l'émetteur, l'audience (GOOGLE_CLIENT_ID) et l'expiration, puis on crée / met à jour l'utilisateur et on délivre un jeton de session signé
   (HMAC-SHA256 avec le secret SESSION_SECRET, valable 90 jours). Données conservées : identifiant Google (sub), e-mail, nom, dates de connexion,
   et le plan de l'utilisateur (JSON). Routes (en-tête X-Session) : GET /pub/account · GET|PUT /pub/account/data · GET /pub/account/export · DELETE /pub/account
   Clé Garmin : l'app envoie sa clé intervals.icu (gk) avec le plan ; elle est stockée chiffrée (gks, AES-GCM, clé dérivée de SESSION_SECRET)
   et rendue en clair au seul propriétaire du compte. Un plan envoyé sans clé garde la clé déjà stockée, sauf « gkx » (Garmin déconnecté). */
async function gkCrypto(env) {
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode('garmin-key:' + env.SESSION_SECRET)), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function gkSeal(env, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await gkCrypto(env), enc.encode(plain)));
  const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
  return b64u(all);
}
async function gkOpen(env, sealed) {
  try { const a = unb64u(sealed); return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: a.slice(0, 12) }, await gkCrypto(env), a.slice(12))); } catch (e) { return ''; }
}
const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
const SESSION_DAYS = 90;
async function googleKeys() {
  const ck = new Request('https://cache.local/google-jwks');
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) { const hit = await cache.match(ck); if (hit) return hit.json(); }
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!r.ok) throw new Error('clés Google indisponibles');
  const text = await r.text();
  if (cache) await cache.put(ck, new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } }));
  return JSON.parse(text);
}
async function verifyGoogle(env, credential) {
  const parts = String(credential || '').split('.');
  if (parts.length !== 3) throw new Error('jeton invalide');
  const header = JSON.parse(dec.decode(unb64u(parts[0]))), p = JSON.parse(dec.decode(unb64u(parts[1])));
  if (header.alg !== 'RS256') throw new Error('algorithme refusé');
  const jwk = ((await googleKeys()).keys || []).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('clé inconnue');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64u(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('signature invalide');
  if (p.iss !== 'accounts.google.com' && p.iss !== 'https://accounts.google.com') throw new Error('émetteur invalide');
  if (!env.GOOGLE_CLIENT_ID || p.aud !== env.GOOGLE_CLIENT_ID) throw new Error('audience invalide');
  if (!p.exp || p.exp * 1000 < Date.now()) throw new Error('jeton expiré');
  if (!p.sub || !p.email || p.email_verified === false) throw new Error('e-mail non vérifié');
  return { sub: String(p.sub), email: String(p.email).slice(0, 200), name: String(p.name || '').slice(0, 100) };
}
async function hmacKey(env) {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET manquant');
  return crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function makeSession(env, sub) {
  const body = b64u(enc.encode(JSON.stringify({ sub, exp: Date.now() + SESSION_DAYS * 86400000 })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(body));
  return body + '.' + b64u(sig);
}
async function readSession(req, env) {
  const t = (req.headers.get('X-Session') || '').split('.');
  if (t.length !== 2 || !env.SESSION_SECRET) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(env), unb64u(t[1]), enc.encode(t[0]));
    if (!ok) return null;
    const p = JSON.parse(dec.decode(unb64u(t[0])));
    return p && p.sub && p.exp > Date.now() ? p.sub : null;
  } catch (e) { return null; }
}
async function authGoogle(req, env) {
  if (!env.DB || !env.GOOGLE_CLIENT_ID || !env.SESSION_SECRET) return json({ ok: false, error: 'connexion non configurée' }, 501);
  let b = null;
  try { b = await req.json(); } catch (e) { return json({ ok: false, error: 'corps invalide' }, 400); }
  let u;
  try { u = await verifyGoogle(env, b && b.credential); } catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 401); }
  const now = Date.now();
  await env.DB.prepare('INSERT INTO users (id, email, name, created, last_login, v) VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT(id) DO UPDATE SET email = excluded.email, name = excluded.name, last_login = excluded.last_login').bind(u.sub, u.email, u.name, now, now).run();
  try { await env.DB.prepare("INSERT INTO visits (user_id, t, kind) VALUES (?, ?, 'login')").bind(u.sub, now).run(); } catch (e) { /* table absente : schema5.sql pas encore appliqué */ }
  let isNew = false;   // compte créé par cette connexion : l'app le compte comme inscription (événement « signup », avec la source)
  try { const row = await env.DB.prepare('SELECT created FROM users WHERE id = ?').bind(u.sub).first(); isNew = !!row && row.created === now; } catch (e) { /* sans gravité */ }
  return json({ ok: true, token: await makeSession(env, u.sub), user: { email: u.email, name: u.name, isNew } });
}
async function accountRoutes(req, url, env) {
  if (!env.DB) return json({ ok: false, error: 'indisponible' }, 501);
  const sub = await readSession(req, env);
  if (!sub) return json({ ok: false, error: 'non connecté' }, 401);
  const path = url.pathname.slice('/pub/account'.length);
  if (path === '' && req.method === 'GET') {
    const u = await env.DB.prepare('SELECT email, name, created, last_login, v, data_updated FROM users WHERE id = ?').bind(sub).first();
    return u ? json({ ok: true, user: { email: u.email, name: u.name, created: u.created }, v: u.v, updated: u.data_updated || 0 }) : json({ ok: false, error: 'compte introuvable' }, 404);
  }
  if (path === '' && req.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(sub).run();
    try { await env.DB.prepare('DELETE FROM visits WHERE user_id = ?').bind(sub).run(); } catch (e) { /* table absente */ }
    try { await env.DB.prepare('DELETE FROM devices WHERE user_id = ?').bind(sub).run(); } catch (e) { /* table absente */ }
    try { await env.DB.prepare('DELETE FROM ulog WHERE user_id = ?').bind(sub).run(); } catch (e) { /* table absente */ }
    try { await env.DB.prepare('DELETE FROM push_subs WHERE user_id = ?').bind(sub).run(); await env.DB.prepare('DELETE FROM push_log WHERE user_id = ?').bind(sub).run(); } catch (e) { /* tables absentes */ }
    return json({ ok: true });
  }
  // Notification la veille de la course : abonnement de cet appareil (POST {sub: PushSubscription.toJSON()}) ou désabonnement (DELETE {endpoint})
  if (path === '/push' && (req.method === 'POST' || req.method === 'DELETE')) {
    let b = null;
    try { b = await req.json(); } catch (e) { return json({ ok: false, error: 'corps invalide' }, 400); }
    const s = (b && b.sub) || {}, ep = String((req.method === 'POST' ? s.endpoint : b && b.endpoint) || '');
    if (!/^https:\/\/\S{10,800}$/.test(ep)) return json({ ok: false, error: 'abonnement invalide' }, 400);
    if (req.method === 'DELETE') { await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(ep, sub).run(); return json({ ok: true }); }
    const k = s.keys || {}, p = String(k.p256dh || ''), au = String(k.auth || '');
    if (!/^[A-Za-z0-9_-]{80,100}$/.test(p) || !/^[A-Za-z0-9_-]{16,30}$/.test(au)) return json({ ok: false, error: 'clés invalides' }, 400);
    await env.DB.prepare('INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth')
      .bind(ep, sub, p, au, Date.now()).run();
    return json({ ok: true });
  }
  if (path === '/export' && req.method === 'GET') {
    const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(sub).first();
    if (!u) return json({ ok: false, error: 'compte introuvable' }, 404);
    let visits = [], devices = [];
    try { devices = ((await env.DB.prepare('SELECT device, installed, garmin, sent, acts, first, last FROM devices WHERE user_id = ? ORDER BY last DESC').bind(sub).all()).results || []).map((x) => ({ device: x.device, app_installed: x.installed == null ? null : !!x.installed, garmin_connected: x.garmin == null ? null : !!x.garmin, sessions_sent_to_watch: x.sent, garmin_activities: x.acts, first_seen: new Date(x.first).toISOString(), last_seen: new Date(x.last).toISOString() })); } catch (e) { devices = []; }
    try { visits = ((await env.DB.prepare('SELECT t, kind, device, installed FROM visits WHERE user_id = ? ORDER BY t DESC').bind(sub).all()).results || []).map((x) => ({ date: new Date(x.t).toISOString(), type: x.kind === 'login' ? 'connexion' : 'visite', device: x.device, installed: x.installed })); } catch (e) { visits = []; }
    let journal = [];   // journal des actions (schema10.sql)
    try { journal = ((await env.DB.prepare('SELECT t, k, d FROM ulog WHERE user_id = ? ORDER BY t DESC').bind(sub).all()).results || []).map((x) => ({ date: new Date(x.t).toISOString(), action: x.k, detail: x.d })); } catch (e) { /* table absente */ }
    let data = null;
    try { data = u.data ? JSON.parse(u.data) : null; } catch (e) { data = null; }
    if (data && data.gks) { delete data.gks; data.garmin_key = 'enregistrée, chiffrée'; }
    return json({ ok: true, export: { journal, email: u.email, name: u.name, created: new Date(u.created).toISOString(), last_login: new Date(u.last_login).toISOString(), last_seen: u.last_seen ? new Date(u.last_seen).toISOString() : null, sessions_done: u.prog_done, sessions_total: u.prog_total, device: u.device || null, app_installed: u.installed == null ? null : !!u.installed, garmin_connected: u.garmin == null ? null : !!u.garmin, sessions_sent_to_watch: u.sent, garmin_activities: u.acts, visits_count: u.visits, devices, visits, plan_data: data } });
  }
  // Visite : dernière visite + progression (séances faites / prévues, calculées sur l'appareil car les coches Garmin n'existent que là).
  // Si l'utilisateur n'a pas désactivé les statistiques, l'app ajoute : appareil (« iPhone · Safari »), app installée, Garmin connecté,
  // séances envoyées vers la montre, activités Garmin reçues. Une visite est comptée quand l'app est ouverte après 30 min d'absence.
  if (path === '/ping' && req.method === 'POST') {
    let b = null;
    try { b = await req.json(); } catch (e) { b = null; }
    b = b && typeof b === 'object' ? b : {};
    const count = (x) => (Number.isInteger(x) && x >= 0 && x <= 5000 ? x : null);
    const flag = (x) => (x === 0 || x === 1 ? x : null);
    const now = Date.now(), dev = typeof b.dev === 'string' && b.dev.trim() ? b.dev.trim().slice(0, 40) : null, inst = flag(b.inst);
    const prev = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(sub).first();
    try {
      await env.DB.prepare('UPDATE users SET last_seen = ?, prog_done = COALESCE(?, prog_done), prog_total = COALESCE(?, prog_total), device = COALESCE(?, device), installed = CASE WHEN ? = 1 THEN 1 ELSE COALESCE(installed, ?) END, garmin = COALESCE(?, garmin), sent = COALESCE(?, sent), acts = COALESCE(?, acts) WHERE id = ?')
        .bind(now, count(b.done), count(b.total), dev, inst, inst, flag(b.g), count(b.sent), count(b.acts), sub).run();
      // Une ligne par appareil (schema6.sql) : la fiche additionne les appareils, pour que l'ordinateur n'écrase pas les valeurs de l'iPhone.
      if (dev) {
        try {
          await env.DB.prepare('INSERT INTO devices (user_id, device, installed, garmin, sent, acts, first, last) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, device) DO UPDATE SET installed = COALESCE(excluded.installed, installed), garmin = COALESCE(excluded.garmin, garmin), sent = COALESCE(excluded.sent, sent), acts = COALESCE(excluded.acts, acts), last = excluded.last')
            .bind(sub, dev, inst, flag(b.g), count(b.sent), count(b.acts), now, now).run();
          await env.DB.prepare('UPDATE users SET installed = (SELECT MAX(installed) FROM devices WHERE user_id = ?1), garmin = (SELECT MAX(garmin) FROM devices WHERE user_id = ?1), sent = (SELECT MAX(sent) FROM devices WHERE user_id = ?1), acts = (SELECT MAX(acts) FROM devices WHERE user_id = ?1) WHERE id = ?1').bind(sub).run();
        } catch (e) { /* table devices absente (schema6.sql pas encore appliqué) : valeurs du dernier appareil */ }
      }
      // ville approximative (schema9.sql), pour la carte du Suivi : seulement si les statistiques d'usage sont activées (« dev » envoyé)
      const loc = dev ? cfLoc(req) : null;
      if (loc) { try { await env.DB.prepare('UPDATE users SET loc = ? WHERE id = ?').bind(JSON.stringify(loc), sub).run(); } catch (e) { /* schema9.sql pas encore appliqué */ } }
      // résumé du plan semaine par semaine (schema7.sql) : ignoré tant que la colonne n'existe pas
      const ps = cleanPlanSum(b.p);
      if (ps) { try { await env.DB.prepare('UPDATE users SET plan_sum = ? WHERE id = ?').bind(JSON.stringify(ps), sub).run(); } catch (e) { /* schema7.sql pas encore appliqué */ } }
      // journal des actions (schema10.sql) : types connus, détail court sans balise, dates plausibles ; 500 lignes et un an au plus par compte
      if (Array.isArray(b.j) && b.j.length) {
        try {
          for (const x of b.j.slice(0, 30)) {
            if (!Array.isArray(x) || !ULOG_KINDS.has(x[1])) continue;
            const t = Number(x[0]);
            if (!(t > now - 60 * 86400000 && t < now + 86400000)) continue;
            await env.DB.prepare('INSERT INTO ulog (user_id, t, k, d) VALUES (?, ?, ?, ?)').bind(sub, Math.round(t), x[1], String(x[2] || '').replace(/[<>]/g, '').slice(0, 120)).run();
          }
          await env.DB.prepare('DELETE FROM ulog WHERE user_id = ? AND (t < ? OR t < (SELECT t FROM ulog WHERE user_id = ? ORDER BY t DESC LIMIT 1 OFFSET 499))').bind(sub, now - 365 * 86400000, sub).run();
        } catch (e) { /* schema10.sql pas encore appliqué */ }
      }
      // première visite suivie (visits encore vide) : comptée même si l'ancienne version de l'app venait de passer
      if (dev && prev && (prev.visits == null || !prev.last_seen || now - prev.last_seen > 30 * 60000)) {
        await env.DB.prepare("INSERT INTO visits (user_id, t, kind, device, installed) VALUES (?, ?, 'visit', ?, ?)").bind(sub, now, dev, inst).run();
        await env.DB.prepare('UPDATE users SET visits = COALESCE(visits, 0) + 1 WHERE id = ?').bind(sub).run();
        await env.DB.prepare('DELETE FROM visits WHERE user_id = ? AND t < ?').bind(sub, now - 365 * 86400000).run();
      }
    } catch (e) {   // colonnes absentes (schema5.sql pas encore appliqué) : on garde le suivi d'origine
      await env.DB.prepare('UPDATE users SET last_seen = ?, prog_done = COALESCE(?, prog_done), prog_total = COALESCE(?, prog_total) WHERE id = ?').bind(now, count(b.done), count(b.total), sub).run();
    }
    const u = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(sub).first();
    return u ? json({ ok: true, admin: isAdmin(env, u.email) }) : json({ ok: false, error: 'compte introuvable' }, 404);
  }
  if (path === '/data') {
    const u = await env.DB.prepare('SELECT data, v, data_updated FROM users WHERE id = ?').bind(sub).first();
    if (!u) return json({ ok: false, error: 'compte introuvable' }, 404);
    if (req.method === 'GET') {
      if (url.searchParams.get('meta') === '1') return json({ ok: true, v: u.v, updated: u.data_updated || 0 });
      let data = null;
      try { data = u.data ? JSON.parse(u.data) : null; } catch (e) { data = null; }
      if (data && data.gks) { data.gk = await gkOpen(env, data.gks); delete data.gks; }
      return json({ ok: true, v: u.v, updated: u.data_updated || 0, data });
    }
    if (req.method === 'PUT') {
      let b = null;
      try { b = await req.json(); } catch (e) { return json({ ok: false, error: 'corps invalide' }, 400); }
      if (b && b.data && typeof b.data === 'object') {
        const d = b.data, gk = typeof d.gk === 'string' ? d.gk.trim().slice(0, 200) : '';
        let prev = null;
        try { prev = u.data ? JSON.parse(u.data) : null; } catch (e) { prev = null; }
        delete d.gks;
        if (gk) d.gks = await gkSeal(env, gk);
        else if (!d.gkx && prev && prev.gks) d.gks = prev.gks;
        delete d.gk; delete d.gkx;
      }
      const text = JSON.stringify((b && b.data) || null);
      if (!b || !b.data || typeof b.data !== 'object' || text.length > SYNC_MAX) return json({ ok: false, error: 'données invalides ou trop grosses' }, 413);
      if (Number(b.base) !== u.v) return json({ ok: false, error: 'conflit', v: u.v, updated: u.data_updated || 0 }, 409);
      const now = Date.now();
      await env.DB.prepare('UPDATE users SET data = ?, v = v + 1, data_updated = ? WHERE id = ?').bind(text, now, sub).run();
      return json({ ok: true, v: u.v + 1, updated: now });
    }
  }
  return json({ error: 'not_found' }, 404);
}

/* ---------- Suivi propriétaire ----------
   Route : GET /pub/admin/overview (session Google d'un e-mail listé dans le secret ADMIN_EMAILS, séparés par des virgules).
   Seules la course et la progression sont lues dans le plan, jamais les réglages. Les comptes propriétaires sont listés mais exclus des totaux.
   GET /pub/admin/user?id=<identifiant> : fiche d'un utilisateur (appareils, visites, Garmin, envois vers la montre, usage du plan). */
async function adminMe(req, env) {
  if (!env.DB) return { res: json({ ok: false, error: 'indisponible' }, 501) };
  const sub = await readSession(req, env);
  if (!sub) return { res: json({ ok: false, error: 'non connecté' }, 401) };
  const me = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(sub).first();
  if (!me || !isAdmin(env, me.email)) return { res: json({ ok: false, error: 'accès réservé' }, 403) };
  return { sub };
}
async function adminUser(req, url, env) {
  const a = await adminMe(req, env);
  if (a.res) return a.res;
  const id = String(url.searchParams.get('id') || '').slice(0, 64);
  const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!u) return json({ ok: false, error: 'utilisateur introuvable' }, 404);
  let d = null;
  try { d = u.data ? JSON.parse(u.data) : null; } catch (e) { d = null; }
  const n = (o) => (o && typeof o === 'object' ? Object.keys(o).length : 0), r = (d && d.race) || null;
  let visits = [], devices = [];
  try {
    visits = (await env.DB.prepare('SELECT t, kind, device, installed FROM visits WHERE user_id = ? ORDER BY t DESC LIMIT 100').bind(id).all()).results || [];
    devices = (await env.DB.prepare("SELECT device, MAX(installed) AS installed, COUNT(*) AS n, MAX(t) AS last FROM visits WHERE user_id = ? AND kind = 'visit' GROUP BY device ORDER BY last DESC").bind(id).all()).results || [];
    try {
      const per = (await env.DB.prepare('SELECT device, installed, garmin, sent, acts, last FROM devices WHERE user_id = ? ORDER BY last DESC').bind(id).all()).results || [];
      const nv = {}; devices.forEach((x) => { nv[x.device] = x.n; });
      if (per.length) devices = per.map((x) => ({ device: x.device, installed: x.installed, garmin: x.garmin, sent: x.sent, acts: x.acts, last: x.last, n: nv[x.device] || 0 }));
    } catch (e) { /* table devices absente */ }
  } catch (e) { /* table absente */ }
  return json({
    ok: true,
    user: { id, email: u.email, name: u.name, created: u.created, lastLogin: u.last_login, seen: u.last_seen || u.last_login, done: u.prog_done, total: u.prog_total,
      device: u.device || null, installed: u.installed, garmin: u.garmin, garminKey: !!(d && d.gks), sent: u.sent, acts: u.acts, visits: u.visits, owner: isAdmin(env, u.email), dataUpdated: u.data_updated || null },
    race: r ? { name: r.name, city: r.city, date: r.date, start: r.start, format: r.format, weeks: r.weeks, level: r.level, sessions: r.sessions,
      swimM: Number(r.swimM) || 0, bikeM: Number(r.bikeM) || 0, runM: Number(r.runM) || 0, bikeUp: Number(r.bikeUp) || 0, runUp: Number(r.runUp) || 0,
      // volumes par sport réglés par l'athlète (minutes par semaine : début de prépa, pic)
      vt: r.vt && typeof r.vt === 'object' ? Object.fromEntries(['swim', 'bike', 'run'].filter((k) => Array.isArray(r.vt[k])).map((k) => [k, [Number(r.vt[k][0]) || 0, Number(r.vt[k][1]) || 0]])) : null,
      // séances par semaine réglées sport par sport
      sc: r.sc && typeof r.sc === 'object' ? Object.fromEntries(['swim', 'bike', 'run', 'brick', 'str'].map((k) => [k, Math.max(0, Math.min(5, Number(r.sc[k]) || 0))])) : null } : null,
    watch: d && d.rc && typeof d.rc.watch === 'string' && /^[a-z]{3,8}$/.test(d.rc.watch) ? d.rc.watch : null,   // marque de montre déclarée
    plan: d ? { checked: n(d.done), linked: n(d.links), levelTest: n(d.lv) > 0, races: Array.isArray(d.st) ? d.st.length : 0, away: Array.isArray(d.away) ? d.away.length : 0, injuries: Array.isArray(d.away) ? d.away.filter((x) => x && x.type === 'injury').length : 0, paused: Array.isArray(d.away) && d.away.some((x) => x && x.type === 'injury' && x.open), missed: n(d.ms) } : null,
    // Courses intermédiaires, champs utiles seulement
    steps: (Array.isArray(d && d.st) ? d.st : []).slice(0, 50).map((x) => ({ name: String(x.name || '').slice(0, 120), city: String(x.city || '').slice(0, 80), kind: x.kind, format: x.format, distM: Number(x.distM) || 0, date: x.date, prio: x.prio, added: x.added })),
    visits, devices,
    log: await (async () => { try { return (await env.DB.prepare('SELECT t, k, d FROM ulog WHERE user_id = ? ORDER BY t DESC LIMIT 300').bind(id).all()).results || []; } catch (e) { return []; } })(),   // journal des actions (schema10.sql)
    ps: parsePlanSum(u.plan_sum),   // résumé du plan semaine par semaine (null tant que son app ne l'a pas envoyé)
  });
}
/* Résumé du plan envoyé par l'app à chaque visite : des nombres (séances prévues / faites, minutes) et, pour les 12 dernières semaines, le titre
   de chaque séance tel que l'app le génère (jamais de texte saisi par la personne), son état et la durée / distance de l'activité Garmin associée.
   { cw: semaine en cours (0 = pas commencé), wk: [[prévues, faites, min prévues, min faites], …] (60 semaines max),
     sp: { sport: [mêmes 4 nombres, séances passées seulement] }, ld: dernière séance faite (AAAA-MM-JJ), gl / mn: cochées par Garmin / à la main } */
const ULOG_KINDS = new Set(['check', 'uncheck', 'link', 'plan', 'race', 'adjust', 'week', 'gear', 'away', 'injury', 'step', 'notif', 'watch', 'install']);
function cleanPlanSum(p) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.wk) || !p.wk.length || p.wk.length > 60) return null;
  const int = (x, max) => (Number.isInteger(x) && x >= 0 && x <= max ? x : 0);
  const four = (a) => (Array.isArray(a) ? [int(a[0], 500), int(a[1], 500), int(a[2], 100000), int(a[3], 100000)] : [0, 0, 0, 0]);
  const sp = {};
  if (p.sp && typeof p.sp === 'object') for (const k of ['swim', 'bike', 'run', 'brick', 'str']) if (p.sp[k]) sp[k] = four(p.sp[k]);
  // détail des séances des 12 dernières semaines : [id, sport, titre, minutes, date, état (-1 à 2), activité Garmin [min, km] facultative]
  const SPS = ['swim', 'bike', 'run', 'brick', 'str'];
  const ss = (Array.isArray(p.ss) ? p.ss : []).slice(-150).map((x) => {
    if (!Array.isArray(x) || typeof x[0] !== 'string' || !/^(\d{1,2}\.\d\.[a-z]{3,5}|st\.[\w-]{1,30})$/.test(x[0]) || !SPS.includes(x[1])) return null;
    const e = Number.isInteger(x[5]) && x[5] >= -1 && x[5] <= 2 ? x[5] : 0, a = Array.isArray(x[6]) ? [int(x[6][0], 1500), Math.max(0, Math.min(400, Number(x[6][1]) || 0))] : null;
    const r = [x[0], x[1], String(x[2] || '').replace(/[<>]/g, '').slice(0, 70), int(x[3], 1000), /^\d{4}-\d{2}-\d{2}$/.test(x[4] || '') ? x[4] : '', e];
    if (a) r.push(a);
    return r;
  }).filter(Boolean);
  return { v: 1, cw: int(p.cw, 60), wk: p.wk.map(four), sp, ld: /^\d{4}-\d{2}-\d{2}$/.test(p.ld || '') ? p.ld : '', gl: int(p.gl, 5000), mn: int(p.mn, 5000), ...(ss.length ? { ss } : {}) };
}
/* Ville approximative de la connexion, donnée par Cloudflare (request.cf) : jamais l'adresse IP. Coordonnées de la ville, arrondies à 0,1°. */
function cfLoc(req) {
  const cf = req.cf || {}, lat = Number(cf.latitude), lon = Number(cf.longitude);
  if (!isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) return null;
  const s = (x, n) => String(x || '').replace(/[<>"]/g, '').slice(0, n);
  return { city: s(cf.city, 60), region: s(cf.region, 60), cc: s(cf.country, 2).toUpperCase(), lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10, t: Date.now() };
}
function parseLoc(t) { try { const o = t ? JSON.parse(t) : null; return o && isFinite(o.lat) && isFinite(o.lon) ? o : null; } catch (e) { return null; } }
function parsePlanSum(t) { try { return t ? JSON.parse(t) : null; } catch (e) { return null; } }
function isAdmin(env, email) {
  return String(env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).includes(String(email || '').toLowerCase());
}
async function adminOverview(req, env) {
  const a = await adminMe(req, env);
  if (a.res) return a.res;
  const base = "id, email, name, created, COALESCE(last_seen, last_login) AS seen, prog_done, prog_total, json_extract(data, '$.race.name') AS race, json_extract(data, '$.race.date') AS race_date, json_extract(data, '$.race.format') AS race_format, json_extract(data, '$.race.weeks') AS race_weeks, json_extract(data, '$.race.start') AS race_start, json_extract(data, '$.race.swimM') AS race_swim, json_extract(data, '$.race.bikeM') AS race_bike, json_extract(data, '$.race.runM') AS race_run";
  let rows;
  try { rows = (await env.DB.prepare('SELECT ' + base + ', device, installed, garmin, sent, visits, plan_sum, loc FROM users ORDER BY seen DESC LIMIT 1000').all()).results || []; }
  catch (e9) { try { rows = (await env.DB.prepare('SELECT ' + base + ', device, installed, garmin, sent, visits, plan_sum FROM users ORDER BY seen DESC LIMIT 1000').all()).results || []; }   // schema9.sql pas encore appliqué
  catch (e0) { try { rows = (await env.DB.prepare('SELECT ' + base + ', device, installed, garmin, sent, visits FROM users ORDER BY seen DESC LIMIT 1000').all()).results || []; }   // schema7.sql pas encore appliqué
  catch (e) { rows = (await env.DB.prepare('SELECT ' + base + ' FROM users ORDER BY seen DESC LIMIT 1000').all()).results || []; } } }   // schema5.sql pas encore appliqué
  const now = Date.now(), ago = (d) => now - d * 86400000, others = rows.filter((r) => !isAdmin(env, r.email));
  const count = (f) => others.filter(f).length;
  const push = {}, eve = {};   // appareils abonnés à la notification de veille, et notifications déjà envoyées, par utilisateur
  try {
    ((await env.DB.prepare('SELECT user_id, COUNT(*) AS n FROM push_subs GROUP BY user_id').all()).results || []).forEach((x) => { push[x.user_id] = x.n; });
    ((await env.DB.prepare('SELECT user_id, kind, at FROM push_log').all()).results || []).forEach((x) => { (eve[x.user_id] = eve[x.user_id] || []).push({ k: x.kind, at: x.at }); });
  } catch (e) { /* schema8.sql pas encore appliqué */ }
  let pushLast = null;
  try { pushLast = env.KV ? JSON.parse((await env.KV.get('push:last')) || 'null') : null; } catch (e) { pushLast = null; }
  return json({
    ok: true,
    pushCfg: { ready: !!(env.VAPID_PUBLIC && env.VAPID_PRIVATE), last: pushLast },
    totals: { users: others.length, withPlan: count((r) => r.race), new7: count((r) => r.created >= ago(7)), new30: count((r) => r.created >= ago(30)), active7: count((r) => r.seen >= ago(7)), active30: count((r) => r.seen >= ago(30)),
      installed: count((r) => r.installed), garmin: count((r) => r.garmin), sent: others.reduce((s, r) => s + (r.sent || 0), 0) },
    users: rows.map((r) => ({ id: r.id, email: r.email, name: r.name, created: r.created, seen: r.seen, done: r.prog_done, total: r.prog_total, race: r.race, raceDate: r.race_date, raceStart: r.race_start, format: r.race_format, weeks: r.race_weeks, swimM: Number(r.race_swim) || 0, bikeM: Number(r.race_bike) || 0, runM: Number(r.race_run) || 0, owner: isAdmin(env, r.email),
      device: r.device || null, installed: r.installed, garmin: r.garmin, sent: r.sent, visits: r.visits, ps: parsePlanSum(r.plan_sum), loc: parseLoc(r.loc), push: push[r.id] || 0, eve: eve[r.id] || [] })),
  });
}

/* ---------- Notification la veille de la course ----------
   La personne l'active dans l'app installée (obligatoire sur iPhone) : son appareil s'abonne (Web Push) et l'abonnement est enregistré
   dans push_subs. Chaque soir (wrangler.toml, crons), on cherche les courses du lendemain (heure de Paris) et on envoie une notification
   à chaque appareil abonné ; push_log évite tout second envoi pour la même course. Abonnement expiré (404 / 410) : supprimé.
   Clés VAPID : VAPID_PUBLIC (variable) et VAPID_PRIVATE (secret), créées par scripts/vapid-keys.mjs. Dernier passage dans KV « push:last ».
   Chiffrement du message : RFC 8291 (aes128gcm) ; signature VAPID : RFC 8292 (JWT ES256). */
const PUSH_TTL = 10 * 3600;   // un téléphone éteint le soir la reçoit encore le lendemain matin, avant le départ
const parisDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });   // AAAA-MM-JJ
const firstName = (name) => { const w = String(name || '').trim().split(/\s+/)[0] || ''; const x = w === w.toUpperCase() ? w.toLowerCase() : w; return x ? x.charAt(0).toUpperCase() + x.slice(1) : ''; };
// Course au nom générique de l'app (« Sprint 2027 », « Demi-distance (70.3) 2027 ») : pas de nom à afficher
const genericRace = (n) => /^(Sprint|Olympique|Demi-distance \(70\.3\)|Distance complète \(140\.6\)|Autre distance) \d{4}$/.test(String(n || '').trim());
function pushText(u) {
  const p = firstName(u.name), nm = String(u.race || '').trim();
  return { title: genericRace(nm) || !nm ? 'Demain, c’est ta course !' : 'Demain : ' + nm, body: 'C’est le grand jour' + (p ? ', ' + p : '') + ' ! Prépare ton sac ce soir, mange bien et couche-toi tôt. Bonne course !', tag: 'race-eve', url: './' };
}
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
async function pushEncrypt(p256dh, authSecret, text) {
  const ua = unb64u(p256dh), auth = unb64u(authSecret);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), ua, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, cek, cat(enc.encode(text), new Uint8Array([2]))));
  const head = new Uint8Array(21); head.set(salt); new DataView(head.buffer).setUint32(16, 4096); head[20] = 65;
  return cat(head, asPub, ct);
}
async function vapidAuth(env, endpoint, now) {
  const pub = unb64u(env.VAPID_PUBLIC);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o) => b64u(enc.encode(JSON.stringify(o)));
  const body = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: env.APP_URL || 'https://triient.vercel.app' });
  return 'vapid t=' + body + '.' + b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body))) + ', k=' + env.VAPID_PUBLIC;
}
// Envoie à un appareil ; renvoie le code HTTP du service de notification (201 = accepté)
async function pushSend(env, s, payload, now) {
  const r = await fetch(s.endpoint, { method: 'POST', headers: { Authorization: await vapidAuth(env, s.endpoint, now), TTL: String(PUSH_TTL), Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' },
    body: await pushEncrypt(s.p256dh, s.auth, JSON.stringify(payload)) });
  if (r.status === 404 || r.status === 410) await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(s.endpoint).run();
  return r.status;
}
// Passage du soir. onlyUser : bouton de test du Suivi (le propriétaire reçoit tout de suite la notification de sa course, sans rien noter).
async function pushEveRun(env, now = Date.now(), onlyUser) {
  const res = { at: now, sent: 0, people: 0, gone: 0, err: '', test: !!onlyUser };
  try {
    if (!env.DB) throw new Error('base indisponible');
    if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE) throw new Error('clés VAPID manquantes (scripts/vapid-keys.mjs)');
    const tomorrow = parisDay(now + 86400000);
    const users = onlyUser
      ? (await env.DB.prepare("SELECT id, name, json_extract(data, '$.race.name') AS race, json_extract(data, '$.race.date') AS date FROM users WHERE id = ?").bind(onlyUser).all()).results || []
      : (await env.DB.prepare("SELECT u.id, u.name, json_extract(u.data, '$.race.name') AS race, json_extract(u.data, '$.race.date') AS date FROM users u WHERE json_extract(u.data, '$.race.date') = ? AND EXISTS (SELECT 1 FROM push_subs p WHERE p.user_id = u.id) AND NOT EXISTS (SELECT 1 FROM push_log l WHERE l.user_id = u.id AND l.kind = ?)").bind(tomorrow, 'eve:' + tomorrow).all()).results || [];
    for (const u of users) {
      const subs = (await env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?').bind(u.id).all()).results || [];
      if (onlyUser && !subs.length) throw new Error('aucun appareil abonné : active le rappel dans l’app installée (Réglages → Ma course)');
      let ok = 0;
      for (const s of subs) {
        try { const st = await pushSend(env, s, pushText(u), now); if (st >= 200 && st < 300) ok++; else if (st === 404 || st === 410) res.gone++; else res.err = 'service de notification : ' + st; }
        catch (e) { res.err = String((e && e.message) || e); }
      }
      res.sent += ok;
      if (ok) { res.people++; if (!onlyUser) await env.DB.prepare('INSERT OR IGNORE INTO push_log (user_id, kind, at) VALUES (?, ?, ?)').bind(u.id, 'eve:' + tomorrow, now).run(); }
    }
  } catch (e) { res.err = String((e && e.message) || e); }
  try { if (env.KV && !onlyUser) await env.KV.put('push:last', JSON.stringify(res)); } catch (e) { /* sans gravité */ }
  return res;
}

/* ---------- Sauvegarde cloud chiffrée, sans compte ----------
   L'utilisateur possède un « code de récupération » (généré dans l'app, jamais envoyé). L'app en déduit :
     id  = SHA-256("id:"+code)  : adresse de la sauvegarde ;  wk = SHA-256("w:"+code) : preuve d'écriture ;  clé AES-GCM = SHA-256("enc:"+code).
   Le serveur ne reçoit que id, wk et un blob CHIFFRÉ : il ne peut pas lire les données (ni savoir qui est l'utilisateur).
   Il garde sha256(wk) comme vérificateur : lecture = connaître l'id, écriture / suppression = connaître wk.
   Versionnage optimiste : PUT {blob, base} refusé (409) si base != version actuelle, pour ne jamais écraser une autre version sans le savoir.
   Routes : GET /pub/sync/<id>[?meta=1]   PUT /pub/sync/<id> (X-Sync-Write)   DELETE /pub/sync/<id> (X-Sync-Write) */
const SYNC_MAX = 300000;
async function sha256hex(t) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function pubSync(req, url, env) {
  if (!env.DB) return json({ ok: false, error: 'indisponible' }, 501);
  const id = url.pathname.slice('/pub/sync/'.length);
  if (!/^[0-9a-f]{64}$/.test(id)) return json({ ok: false, error: 'id invalide' }, 400);
  const row = await env.DB.prepare('SELECT verifier, blob, v, updated FROM sync WHERE id = ?').bind(id).first();
  if (req.method === 'GET') {
    if (!row) return json({ ok: false, error: 'introuvable' }, 404);
    return json(url.searchParams.get('meta') === '1' ? { ok: true, v: row.v, updated: row.updated } : { ok: true, v: row.v, updated: row.updated, blob: row.blob });
  }
  const wk = (req.headers.get('X-Sync-Write') || '').trim();
  if (!/^[0-9a-f]{64}$/.test(wk)) return json({ ok: false, error: 'preuve d’écriture manquante' }, 401);
  const ver = await sha256hex(wk);
  if (row && row.verifier !== ver) return json({ ok: false, error: 'refusé' }, 403);
  if (req.method === 'DELETE') {
    if (row) await env.DB.prepare('DELETE FROM sync WHERE id = ?').bind(id).run();
    return json({ ok: true });
  }
  if (req.method !== 'PUT') return json({ error: 'not_found' }, 404);
  let b = null;
  try { b = await req.json(); } catch (e) { return json({ ok: false, error: 'corps invalide' }, 400); }
  const blob = String((b && b.blob) || '');
  if (!/^[A-Za-z0-9+/=]{16,}$/.test(blob) || blob.length > SYNC_MAX) return json({ ok: false, error: 'blob invalide ou trop gros' }, 413);
  const now = Date.now();
  if (!row) {
    await env.DB.prepare('INSERT INTO sync (id, verifier, blob, v, updated) VALUES (?, ?, ?, 1, ?)').bind(id, ver, blob, now).run();
    return json({ ok: true, v: 1, updated: now });
  }
  if (Number(b.base) !== row.v) return json({ ok: false, error: 'conflit', v: row.v, updated: row.updated }, 409);
  await env.DB.prepare('UPDATE sync SET blob = ?, v = v + 1, updated = ? WHERE id = ?').bind(blob, now, id).run();
  return json({ ok: true, v: row.v + 1, updated: now });
}

/* ---------- Statistiques d'usage anonymes ----------
   Compteurs agrégés par jour dans D1 (table ev : jour, nom d'événement, propriété, total). Aucun identifiant, aucune adresse IP, aucun cookie :
   on ne peut pas retrouver une personne. Événements acceptés : liste blanche ci-dessous ; propriétés tronquées. Lecture : GET /api/admin/stats (clé propriétaire). */
const EVENTS = new Set(['wiz_start', 'wiz_error', 'gate_view', 'guest_start', 'login_step', 'login', 'account_deleted', 'cloud_enabled', 'cloud_restore', 'open', 'install', 'setup_view', 'plan_created', 'plan_changed', 'race_pick', 'search_miss', 'garmin_connected', 'vol_adjust',
  'inapp_view', 'inapp_action', 'install_card_view', 'install_click', 'install_accepted', 'install_dismissed', 'install_later', 'appinstalled', 'signup', 'plan_link', 'watch_pick', 'ab', 'week_order', 'wiz_step']);
/* Garde-fous du compteur (n'importe qui peut l'appeler) : petit corps seulement, origines du site seulement (quand le navigateur l'indique),
   et au plus EV_PER_MIN événements par minute et par adresse IP (limiteur Cloudflare EV_LIMIT, voir wrangler.toml).
   L'adresse IP ne sert qu'à ce comptage, tenu en mémoire par Cloudflare : elle n'est jamais enregistrée. Au-delà, l'événement est ignoré (429). */
const EV_MAX_BYTES = 600;
async function pubEvent(req, env) {
  if (!env.DB) return json({ ok: false }, 200);
  const origin = req.headers.get('Origin');
  if (origin && origin !== 'null') {
    const allowed = String(env.ALLOWED_ORIGIN || '*').split(',').map((s) => s.trim());
    if (!allowed.includes('*') && !allowed.includes(origin)) return json({ ok: false }, 403);
  }
  if (env.EV_LIMIT) {
    const ip = req.headers.get('CF-Connecting-IP') || 'inconnue';
    try { const { success } = await env.EV_LIMIT.limit({ key: 'ev:' + ip }); if (!success) return json({ ok: false, error: 'trop de requêtes' }, 429); } catch (e) { /* limiteur indisponible : on laisse passer */ }
  }
  let b = null, raw = '';
  try { raw = await req.text(); } catch (e) { return json({ ok: false }, 400); }
  if (raw.length > EV_MAX_BYTES) return json({ ok: false }, 413);
  try { b = JSON.parse(raw); } catch (e) { return json({ ok: false }, 400); }
  const name = String((b && b.e) || '');
  if (!EVENTS.has(name)) return json({ ok: false }, 400);
  const prop = String((b && b.p) || '').toLowerCase().replace(/[^a-z0-9àâäçéèêëîïôöùûüÿœ'’ .:|_+/-]/g, '').trim().slice(0, 60);
  await env.DB.prepare('INSERT INTO ev (day, name, prop, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, name, prop) DO UPDATE SET n = n + 1').bind(ymd(new Date()), name, prop).run();
  return json({ ok: true });
}
async function adminStats(url, env) {
  if (!env.DB) return json({ error: 'base de statistiques non configurée' }, 501);
  // période : « days » jours UTC jusqu'à aujourd'hui compris (les mêmes que les graphiques de l'app), ou de « from » à « to » compris (au plus 366 jours)
  const isoOk = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || '');
  let since, until, days;
  if (isoOk(url.searchParams.get('from')) && isoOk(url.searchParams.get('to'))) {
    since = url.searchParams.get('from'); until = url.searchParams.get('to');
    if (until < since) [since, until] = [until, since];
    days = Math.round((Date.parse(until) - Date.parse(since)) / 86400000) + 1;
    if (days > 366) { since = ymd(new Date(Date.parse(until) - 365 * 86400000)); days = 366; }
  } else {
    days = Math.max(1, Math.min(365, Number(url.searchParams.get('days')) || 30));
    since = ymd(new Date(Date.now() - (days - 1) * 86400000)); until = ymd(new Date());
  }
  const rows = (await env.DB.prepare('SELECT day, name, prop, n FROM ev WHERE day >= ? AND day <= ? ORDER BY day').bind(since, until).all()).results || [];
  const tot = {}, daily = {}, top = {};
  for (const r of rows) {
    tot[r.name] = (tot[r.name] || 0) + r.n;
    (daily[r.day] = daily[r.day] || {})[r.name] = ((daily[r.day] || {})[r.name] || 0) + r.n;
    if (r.prop) { (top[r.name] = top[r.name] || {})[r.prop] = (top[r.name][r.prop] || 0) + r.n; }
  }
  const ranked = {};
  for (const k of Object.keys(top)) ranked[k] = Object.entries(top[k]).sort((a, b) => b[1] - a[1]).slice(0, 15);
  // Comptes actifs par jour (UTC) : personnes distinctes ayant ouvert l'app ou s'étant connectées, sans les comptes propriétaires.
  // Contrairement aux compteurs anonymes (un par appareil), une personne sur iPhone et ordinateur ne compte qu'une fois.
  const acc = {};
  try {
    const own = String(env.ADMIN_EMAILS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    const q = "SELECT date(v.t / 1000, 'unixepoch') AS day, COUNT(DISTINCT v.user_id) AS n FROM visits v JOIN users u ON u.id = v.user_id WHERE v.t >= ? AND v.t < ?" + (own.length ? ' AND lower(u.email) NOT IN (' + own.map(() => '?').join(',') + ')' : '') + ' GROUP BY day';
    for (const r of (await env.DB.prepare(q).bind(Date.parse(since + 'T00:00:00Z'), Date.parse(until + 'T00:00:00Z') + 86400000, ...own).all()).results || []) acc[r.day] = r.n;
  } catch (e) { /* table visits absente */ }
  // Tests A/B (compteurs « ab » : test:version:étape) : depuis le début de chaque test, quelle que soit la période demandée
  const ab = { n: {}, first: {} };
  for (const r of (await env.DB.prepare("SELECT prop, SUM(n) AS n, MIN(day) AS d FROM ev WHERE name = 'ab' GROUP BY prop").all()).results || []) {
    ab.n[r.prop] = r.n;
    const k = r.prop.split(':')[0];
    if (!ab.first[k] || r.d < ab.first[k]) ab.first[k] = r.d;
  }
  return json({ ok: true, days, since, until, totals: tot, daily, top: ranked, acc, ab });
}

/* ---------- utilitaires ---------- */
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
// Les routes appellent cors(env, …) par habitude : l'en-tête est réellement posé par addCors (selon l'origine de la requête).
function cors(env, res) {
  return res;
}
// ALLOWED_ORIGIN : une ou plusieurs origines séparées par des virgules (« null » = page ouverte en file://, « * » = toutes).
function addCors(req, env, res) {
  const allowed = String(env.ALLOWED_ORIGIN || '*').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get('Origin');
  const value = allowed.includes('*') ? '*' : allowed.includes(origin) ? origin : allowed[0];
  const h = new Headers(res.headers);
  h.set('Access-Control-Allow-Origin', value);
  h.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Icu-Key, X-Sync-Write, X-Session');
  h.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  h.set('Vary', 'Origin');
  return new Response(res.body, { status: res.status, headers: h });
}
function safeEq(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (!b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
/* ---------- Deux façons de s'authentifier ----------
   1) Mode propriétaire : « Authorization: Bearer APP_KEY » → on utilise la clé intervals.icu enregistrée dans les secrets du Worker
      et le cache KV (fonctionnement historique, inchangé).
   2) Mode public : « X-Icu-Key: <clé API intervals.icu de l'utilisateur> » → relais SANS ÉTAT : la clé n'est pas enregistrée ici
      (seulement, chiffrée, dans le compte de l'utilisateur : voir « Comptes »),
      aucune activité n'est stockée sur le serveur (ni KV ni base) ; tout est relu chez intervals.icu à chaque appel.
   Dans les deux cas on renvoie un « env » dérivé : le reste du code ne change pas. */
const NOKV = { get: async () => null, put: async () => {}, delete: async () => {} };
function credentials(req, env) {
  if (authorized(req, env)) return env;
  const k = (req.headers.get('X-Icu-Key') || '').trim();
  if (!/^[A-Za-z0-9_-]{10,80}$/.test(k)) return null;
  const since = new Date(Date.now() - 400 * 86400000);
  return { ...env, INTERVALS_API_KEY: k, INTERVALS_ATHLETE_ID: '0', SINCE: ymd(since), KV: NOKV, STATELESS: true, APP_KEY: '' };
}
async function keyHash(k) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k));
  return [...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}
function authorized(req, env) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') || '');
  return !!m && safeEq(m[1], env.APP_KEY);
}
function ymd(d) {
  return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
}

/* ---------- intervals.icu ---------- */
// requête quelconque (POST/PUT/DELETE) vers intervals.icu
async function intervalsReq(env, method, path, body) {
  if (!env.INTERVALS_API_KEY) throw new Error('INTERVALS_API_KEY manquante');
  const r = await fetch(BASE + path, {
    method,
    headers: { Authorization: 'Basic ' + btoa('API_KEY:' + env.INTERVALS_API_KEY), Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'triient-app/1.0' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text.slice(0, 300) }; }
  return { status: r.status, data };
}
// Calendrier d'intervals.icu : GET (liste), POST (créer une ou plusieurs séances), DELETE /api/events/<id>
async function apiEvents(req, url, env) {
  const id = encodeURIComponent(env.INTERVALS_ATHLETE_ID || '0');
  const rest = url.pathname.slice('/api/events'.length).replace(/^\//, '').replace(/[^\w-]/g, '');
  let r;
  if (req.method === 'GET') {
    const o = (url.searchParams.get('oldest') || '').slice(0, 10), n = (url.searchParams.get('newest') || '').slice(0, 10);
    r = await intervalsReq(env, 'GET', `/athlete/${id}/events?oldest=${o}&newest=${n}`);
  } else if (req.method === 'POST') {
    const body = await req.json();
    r = await intervalsReq(env, 'POST', `/athlete/${id}/events${Array.isArray(body) ? '/bulk?upsert=uid' : ''}`, body);
  } else if (req.method === 'PUT' && rest) {
    r = await intervalsReq(env, 'PUT', `/athlete/${id}/events/${rest}`, await req.json());
  } else if (req.method === 'DELETE' && rest) {
    r = await intervalsReq(env, 'DELETE', `/athlete/${id}/events/${rest}`);
  } else return json({ error: 'not_found' }, 404);
  return json(r.data === null ? { ok: r.status < 300 } : r.data, r.status);
}
async function fetchIntervals(env, path) {
  const id = encodeURIComponent(env.INTERVALS_ATHLETE_ID || '0');
  return intervalsGet(env, `/athlete/${id}${path}`);
}
async function intervalsGet(env, path) {
  if (!env.INTERVALS_API_KEY) throw new Error('INTERVALS_API_KEY manquante');
  const r = await fetch(BASE + path, {
    headers: {
      Authorization: 'Basic ' + btoa('API_KEY:' + env.INTERVALS_API_KEY),
      Accept: 'application/json',
      'User-Agent': 'triient-app/1.0',
    },
  });
  if (r.status === 401 || r.status === 403) throw new Error('intervals.icu refuse la clé (' + r.status + ')');
  if (r.status === 429) throw new Error('intervals.icu : trop de requêtes, réessaie plus tard');
  if (!r.ok) throw new Error('intervals.icu : erreur ' + r.status);
  return r.json();
}
async function loadActivities(env) {
  const since = env.SINCE || '2026-12-01';
  const newest = ymd(new Date(Date.now() + 2 * 86400000));
  return fetchIntervals(env, `/activities?oldest=${since}&newest=${newest}`);
}

// intervals.icu n'expose pas les activités importées de Strava (« _note » / source STRAVA) : on les écarte.
function usable(a) {
  if (!a || a._note) return false;
  if (String(a.source || '').toUpperCase() === 'STRAVA') return false;
  return !!(a.moving_time || a.elapsed_time) && !!a.start_date_local;
}
const r1 = (x) => (x ? Math.round(x * 10) / 10 : 0);
function compact(a) {
  const o = {
    id: String(a.id),
    n: String(a.name || '').slice(0, 60),
    t: a.type || '',                                   // Ride, Run, Swim, WeightTraining, VirtualRide…
    s: a.start_date_local || '',                       // heure locale de l'athlète
    d: Math.round(a.moving_time || a.elapsed_time || 0), // secondes
    e: Math.round(a.elapsed_time || a.moving_time || 0),
    m: Math.round(a.distance || 0),                    // mètres
    h: a.average_heartrate ? Math.round(a.average_heartrate) : 0,
    w: Math.round(a.icu_average_watts || a.average_watts || 0),
    z: Math.round(a.total_elevation_gain || 0),
    x: Math.round(a.max_heartrate || 0),               // FC max
    c: r1(a.average_cadence),                          // cadence moyenne (course : pieds/min ÷ 2 ; nage : mouvements/min)
    k: Math.round(a.calories || 0),
    l: Math.round(a.icu_training_load || 0),           // charge d'entraînement
    cl: r1(a.icu_ctl),                                 // fitness (CTL) après l'activité
    al: r1(a.icu_atl),                                 // fatigue (ATL) après l'activité
  };
  if (Array.isArray(a.icu_hr_zone_times) && a.icu_hr_zone_times.some(Boolean)) o.zt = a.icu_hr_zone_times.map((v) => Math.round(v || 0)); // secondes par zone de FC
  if (a.device_name) o.dv = String(a.device_name).slice(0, 30);
  return o;
}

async function compute(env) {
  const raw = await loadActivities(env);
  if (!Array.isArray(raw)) throw new Error('réponse inattendue d’intervals.icu');
  const good = raw.filter(usable);
  const acts = good.map(compact).sort((x, y) => y.s.localeCompare(x.s));
  const withZ = good.filter((a) => Array.isArray(a.icu_hr_zones)).sort((x, y) => String(y.start_date_local).localeCompare(String(x.start_date_local)))[0];
  const meta = withZ ? { hrz: withZ.icu_hr_zones, lthr: withZ.lthr || 0, maxhr: withZ.athlete_max_hr || 0 } : null;
  return { acts, meta, skipped: raw.length - acts.length };
}
async function sync(env) {
  try {
    const { acts, meta, skipped } = await compute(env);
    if (meta) await env.KV.put('meta', JSON.stringify(meta));
    await env.KV.put('acts', JSON.stringify(acts));
    await env.KV.put('synced', String(Date.now()));
    await env.KV.delete('error');
    return { ok: true, count: acts.length, skipped };
  } catch (e) {
    await env.KV.put('error', String((e && e.message) || e));
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/* ---------- API pour l'app ---------- */
async function state(env) {
  const [acts, synced, error, meta] = await Promise.all([env.KV.get('acts', 'json'), env.KV.get('synced'), env.KV.get('error'), env.KV.get('meta', 'json')]);
  return { acts: acts || [], synced: Number(synced) || 0, error: error || '', meta: meta || null };
}
async function apiActivities(url, env) {
  if (env.STATELESS) {
    try {
      const { acts, meta } = await compute(env);
      const since = (url.searchParams.get('since') || '').slice(0, 10);
      return json({ connected: true, updated: Date.now(), error: '', meta, activities: since ? acts.filter((a) => (a.s || '').slice(0, 10) >= since) : acts });
    } catch (e) {
      const m = String((e && e.message) || e);
      return json({ connected: false, updated: 0, error: m, meta: null, activities: [] }, /refuse la clé/.test(m) ? 401 : 200);
    }
  }
  let st = await state(env);
  if (Date.now() - st.synced > STALE_MS) {
    await sync(env);
    st = await state(env);
  }
  const since = (url.searchParams.get('since') || '').slice(0, 10);
  const acts = since ? st.acts.filter((a) => (a.s || '').slice(0, 10) >= since) : st.acts;
  // « connected » : au moins une synchro réussie ; « error » : dernier problème rencontré (le cache reste servi)
  return json({ connected: st.synced > 0, updated: st.synced, error: st.error, meta: st.meta, activities: acts });
}
async function apiStatus(env) {
  if (env.STATELESS) {
    try {
      const a = await intervalsGet(env, '/athlete/0');
      return json({ configured: true, connected: true, updated: Date.now(), error: '', cached: 0, athlete: String((a && (a.name || a.firstname)) || '').slice(0, 40) });
    } catch (e) {
      return json({ configured: true, connected: false, error: String((e && e.message) || e) }, /refuse la clé/.test(String(e && e.message)) ? 401 : 200);
    }
  }
  const st = await state(env);
  return json({ configured: !!env.INTERVALS_API_KEY, connected: st.synced > 0, updated: st.synced, error: st.error, cached: st.acts.length });
}
async function apiSync(env) {
  if (env.STATELESS) {
    try {
      const { acts } = await compute(env);
      return json({ ok: true, count: acts.length });
    } catch (e) {
      const m = String((e && e.message) || e);
      return json({ ok: false, error: m }, /refuse la clé/.test(m) ? 401 : 502);
    }
  }
  const r = await sync(env);
  return json(r, r.ok ? 200 : 502);
}
async function apiDebug(env) {
  const raw = await loadActivities(env);
  const list = Array.isArray(raw) ? raw : [];
  const first = list.find(usable) || list[0] || null;
  const sources = {};
  list.forEach((a) => { const s = String(a.source || 'inconnue'); sources[s] = (sources[s] || 0) + 1; });
  return json({
    total: list.length,
    utilisables: list.filter(usable).length,
    sources,
    champs_premiere_activite: first ? Object.keys(first).sort() : [],
    exemple_compact: first && usable(first) ? compact(first) : null,
  });
}

/* ---------- détail d'une activité : séries/tours, courbes réduites, découpage par km ---------- */
const NPTS = 120;
function resample(time, data, step, n) {
  const sum = new Array(n).fill(0), cnt = new Array(n).fill(0);
  for (let i = 0; i < time.length; i++) {
    const v = data[i];
    if (v == null || !Number.isFinite(v)) continue;
    const b = Math.min(n - 1, Math.floor(time[i] / step));
    sum[b] += v;
    cnt[b]++;
  }
  return sum.map((s, i) => (cnt[i] ? Math.round((s / cnt[i]) * 100) / 100 : null));
}
// temps cumulé EN MOUVEMENT (les arrêts, feux rouges, pauses ne comptent pas)
function movingTime(time, dist) {
  const M = [0];
  for (let i = 1; i < time.length; i++) {
    const dt = time[i] - time[i - 1];
    const dd = dist[i] != null && dist[i - 1] != null ? dist[i] - dist[i - 1] : 0;
    M.push(M[i - 1] + (dt > 0 && dd / dt >= 0.5 ? dt : 0));
  }
  return M;
}
function splits(time, dist, hr, unit) {
  const out = [];
  let k = 1, prevT = 0, prevI = 0;
  for (let i = 1; i < time.length; i++) {
    while (dist[i] != null && dist[i - 1] != null && dist[i] >= k * unit && dist[i - 1] < k * unit) {
      const f = (k * unit - dist[i - 1]) / ((dist[i] - dist[i - 1]) || 1);
      const t = time[i - 1] + f * (time[i] - time[i - 1]);
      out.push(mkSplit(hr, prevI, i, t - prevT, unit));
      prevT = t; prevI = i; k++;
    }
  }
  const last = dist[dist.length - 1] || 0, rest = last - (k - 1) * unit;
  if (rest > unit * 0.2) out.push(mkSplit(hr, prevI, time.length - 1, time[time.length - 1] - prevT, Math.round(rest)));
  return out;
}
function mkSplit(hr, a, b, sec, dist) {
  let s = 0, c = 0;
  for (let i = a; i <= b; i++) if (hr && hr[i]) { s += hr[i]; c++; }
  return { t: Math.round(sec), d: Math.round(dist), h: c ? Math.round(s / c) : 0 };
}
function buildDetail(d, streams) {
  const iv = (d.icu_intervals || [])
    .map((x) => ({
      k: x.type === 'RECOVERY' ? 'R' : 'W',
      t: Math.round(x.moving_time || 0),
      d: Math.round(x.distance || 0),
      h: Math.round(x.average_heartrate || 0),
      v: Math.round((x.average_speed || 0) * 100) / 100,
      c: r1(x.average_cadence),
      u: Math.round(x.total_elevation_gain || 0),
    }))
    .filter((x) => x.t >= 3);
  const out = { id: d.id, type: d.type, iv, s: null, sp: null };
  const by = {};
  (streams || []).forEach((s) => { if (s && s.type && Array.isArray(s.data)) by[s.type] = s.data; });
  const time = by.time;
  if (time && time.length > 10) {
    const T = time[time.length - 1], n = Math.min(NPTS, Math.max(2, Math.ceil(T / 5))), step = Math.max(1, Math.ceil(T / n)), nb = Math.min(n, Math.floor(T / step) + 1);
    out.s = { step, h: by.heartrate ? resample(time, by.heartrate, step, nb) : null, v: by.velocity_smooth ? resample(time, by.velocity_smooth, step, nb) : null, a: by.altitude ? resample(time, by.altitude, step, nb) : null };
    const t = String(d.type || '');
    const unit = /Run/.test(t) ? 1000 : /Ride/.test(t) ? 5000 : 0;
    if (unit && by.distance) out.sp = { u: unit, l: splits(movingTime(time, by.distance), by.distance, by.heartrate, unit) };
  }
  return out;
}
async function apiActivity(url, env) {
  const id = (url.searchParams.get('id') || '').replace(/[^\w-]/g, '');
  if (!id) return json({ error: 'id manquant' }, 400);
  let ck = null;
  if (env.STATELESS && typeof caches !== 'undefined') {
    ck = new Request('https://cache.local/det/' + (await keyHash(env.INTERVALS_API_KEY)) + '/' + id);
    const hit = await caches.default.match(ck);
    if (hit) return hit;
  }
  const cached = await env.KV.get('det2:' + id, 'json');
  if (cached) return json(cached);
  const [d, st] = await Promise.all([
    intervalsGet(env, '/activity/' + id + '?intervals=true'),
    intervalsGet(env, '/activity/' + id + '/streams.json?types=time,heartrate,velocity_smooth,altitude,distance').catch(() => null),
  ]);
  const out = buildDetail(d, st);
  await env.KV.put('det2:' + id, JSON.stringify(out), { expirationTtl: 60 * 86400 });
  if (ck) {
    const res = new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=86400' } });
    await caches.default.put(ck, res.clone());
    return res;
  }
  return json(out);
}

// Export d'une séance planifiée tel que le génère intervals.icu (lecture seule) : base64 dans un JSON
async function apiEventFile(url, env) {
  const id = (url.searchParams.get('id') || '').replace(/[^\w-]/g, '');
  const ext = (url.searchParams.get('ext') || 'fit').replace(/[^a-z]/g, '');
  if (!id) return json({ error: 'id manquant' }, 400);
  if (!env.INTERVALS_API_KEY) return json({ error: 'INTERVALS_API_KEY manquante' }, 500);
  const a = encodeURIComponent(env.INTERVALS_ATHLETE_ID || '0');
  const r = await fetch(`${BASE}/athlete/${a}/events/${id}/download.${ext}`, { headers: { Authorization: 'Basic ' + btoa('API_KEY:' + env.INTERVALS_API_KEY), 'User-Agent': 'triient-app/1.0' } });
  const buf = new Uint8Array(await r.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
  return json({ status: r.status, type: r.headers.get('Content-Type'), size: buf.length, base64: r.ok ? btoa(bin) : null, text: r.ok ? null : new TextDecoder().decode(buf).slice(0, 300) }, r.ok ? 200 : r.status);
}

// Réglages par sport : seuil d'allure, zones… (intervals.icu n'exporte les cibles d'allure vers Garmin que si le seuil d'allure est renseigné)
async function apiSportSettingsPut(req, url, env) {
  const sid = url.pathname.slice('/api/sport-settings/'.length).replace(/[^\d]/g, '');
  if (!sid) return json({ error: 'id manquant' }, 400);
  const body = await req.json();
  const a = encodeURIComponent(env.INTERVALS_ATHLETE_ID || '0');
  const r = await intervalsReq(env, 'PUT', `/athlete/${a}/sport-settings/${sid}`, body);
  return json(r.data === null ? { ok: r.status < 300 } : r.data, r.status);
}
