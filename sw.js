/*
 * Carlosify — service worker.
 * Guarda a própria app (página, estilos, código e ícones) para que abra mesmo sem rede.
 * - página (index.html): tenta a rede primeiro (para receber versões novas), senão usa a cópia guardada;
 * - ficheiros com versão (?v=...) e ícones: usa a cópia guardada, senão vai à rede e guarda;
 * - api.php, proxy.php, feeds, áudio e outros sites: não mexe (vão sempre à rede).
 * Os episódios descarregados ficam noutra cache ("carlosify-episodios"), que este ficheiro nunca apaga.
 */
'use strict';
const VERSION = '2026-12-20.1';
const CACHE = 'carlosify-app-' + VERSION;
const SHELL = [
  './',
  'index.html',
  'styles.css?v=' + VERSION,
  'core.js?v=' + VERSION,
  'app.js?v=' + VERSION,
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/favicon-32.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('carlosify-app-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isPage(url, req) {
  return req.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname === new URL('./', self.registration.scope).pathname;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;               // feeds, áudio, capas, api do apensarem.net
  if (/\.php$|\/api\/|\/__descarregados\//.test(url.pathname)) return; // servidor e downloads

  if (isPage(url, req)) {
    // rede primeiro (até 4 s), senão a cópia guardada
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await Promise.race([
          fetch(req),
          new Promise((_, rej) => setTimeout(() => rej(new Error('lento')), 4000))
        ]);
        if (res && res.ok && req.mode === 'navigate') cache.put('index.html', res.clone());
        return res;
      } catch (e) {
        return (await cache.match('index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  // ficheiros estáticos: cópia guardada primeiro
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && (url.searchParams.has('v') || /\/icons\/|\.webmanifest$/.test(url.pathname))) cache.put(req, res.clone());
    return res;
  })());
});
