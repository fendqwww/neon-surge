// HAZARD 7007 — офлайн-кэш пульта и записей
const CACHE = 'hazard7007-v12';
const FILES = [
  './', './index.html', './css/style.css', './js/app.js', './js/engine.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
  './sounds/meta.json', './sounds/wail.wav', './sounds/yelp.wav', './sounds/yelp2.wav', './sounds/pulsar.wav', './sounds/hilo.wav',
  './sounds/horn.wav', './sounds/horn2.wav', './sounds/horn3.wav', './sounds/wolf.wav', './sounds/tone.wav',
  './sounds/rec/meta.json', './sounds/rec/wail.wav', './sounds/rec/yelp.wav', './sounds/rec/yelp2.wav', './sounds/rec/pulsar.wav',
  './sounds/rec/horn.wav', './sounds/rec/horn2.wav', './sounds/rec/horn3.wav', './sounds/rec/tone.wav',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// сеть в приоритете (чтобы обновления доезжали), кэш — если интернета нет
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 3000);
      const res = await fetch(req, { signal: ctl.signal });
      clearTimeout(timer);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) ||
        (req.mode === 'navigate' ? await cache.match('./index.html') : Response.error());
    }
  })());
});
