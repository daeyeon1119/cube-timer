const scope = self.registration.scope;
const cachePrefix = `cube-timer-shell:${scope}:`;
const cacheName = `${cachePrefix}v21`;
const assets = [
  './', './index.html', './styles.css?v=19', './app.mjs?v=21', './model.mjs?v=4', './chart.mjs?v=7',
  './training.mjs?v=2', './wca.mjs?v=1',
  './scramble-worker.js?v=6', './vendor/lib/cube.js', './vendor/lib/solve.js',
  './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable.png',
  './apple-touch-icon.png', './inspection-ready.wav', './inspection-8.wav', './inspection-12.wav',
];

self.addEventListener('install', (event) => {
  const requests = assets.map((path) => new Request(new URL(path, scope), { cache: 'reload' }));
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(requests)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key.startsWith(cachePrefix) && key !== cacheName)
        .map((key) => caches.delete(key)),
    )),
    self.clients.claim(),
  ]));
});

const appAssets = new Set(assets.map((path) => new URL(path, scope).href));
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !appAssets.has(request.url)) return;
  event.respondWith(loadAsset(request));
});

async function loadAsset(request) {
  const response = await fetch(request, { cache: 'no-cache' }).catch(() => null);
  const cache = await caches.open(cacheName).catch(() => null);
  if (response) {
    if (cache && response.ok && !response.redirected) {
      await cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  }
  return (await cache?.match(request)) || Response.error();
}
