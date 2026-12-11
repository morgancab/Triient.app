// Service worker de l'app Triient.
// Page (navigation) : le réseau d'abord, pour avoir la dernière version dès qu'on est en ligne ; la copie en cache si le réseau
// ne répond pas en 3 s, ou hors connexion. Une seule copie de la page, rangée sans les paramètres de l'adresse (?visiteur, ?plan=…,
// ?utm…) : avant, une adresse avec paramètres recevait toujours la vieille copie de « / », sans jamais la remplacer.
// Autres fichiers (photo, polices, catalogue) : « stale-while-revalidate » : servis tout de suite depuis le cache, mis à jour en arrière-plan.
var CACHE = 'triient-v8';   // à changer à chaque version importante : les anciens caches sont supprimés à l'activation
var CORE = ['./', './index.html', './races.js', './hero.jpg', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png', './favicon-32.png',
  './fonts/barlow-400.woff2', './fonts/barlow-500.woff2', './fonts/barlow-600.woff2', './fonts/barlow-700.woff2', './fonts/barlow-condensed-800-italic.woff2'];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE)
      .then(function (c) { return c.addAll(CORE); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

// Notification la veille de la course, envoyée par le serveur : {title, body, tag, url}
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Triient', { body: d.body || '', icon: './icon-192.png', tag: d.tag || 'triient', data: { url: d.url || './' } }));
});
// Toucher la notification ouvre l'app (ou la remet au premier plan)
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = new URL((e.notification.data && e.notification.data.url) || './', self.location.href).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
    for (var i = 0; i < cs.length; i++) if ('focus' in cs[i]) return cs[i].focus();
    return self.clients.openWindow(url);
  }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    var key = new Request(url.origin + url.pathname);
    e.respondWith(
      caches.open(CACHE).then(function (cache) {
        var cached = function () { return cache.match(key).then(function (r) { return r || cache.match('./index.html'); }); };
        var network = fetch(req).then(function (res) {
          if (res && res.ok) cache.put(key, res.clone());
          return res;
        });
        var slow = new Promise(function (ok) { setTimeout(ok, 3000); }).then(cached).then(function (r) { return r || network; });
        return Promise.race([network.catch(cached), slow]);
      })
    );
    return;
  }
  e.respondWith(
    caches.open(CACHE).then(function (cache) {
      return cache.match(req).then(function (cached) {
        var network = fetch(req).then(function (res) {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        }).catch(function () { return cached || cache.match('./index.html'); });
        return cached || network;
      });
    })
  );
});
