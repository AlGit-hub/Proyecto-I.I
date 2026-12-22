/* Lumi 2.0 Pro Max · Service Worker Offline-First
   Cachea el app shell, estilos, módulos ES (incluido js/vosk-worklet.js) y Vosk.
   El modelo .tar.gz de Vosk NO se guarda aquí: Vosk ya lo persiste en IndexedDB. */

const VERSION = 'lumi-v2.2';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.svg',
  './css/tokens.css',
  './css/layout.css',
  './css/components.css',
  './js/config.js',
  './js/hardware.js',
  './js/parser.js',
  './js/metrics.js',
  './js/vosk-worklet.js',
  './js/voice-vosk.js',
  './js/voice-web.js',
  './js/ui.js',
  './js/app.js',
  './lib/vosk.js',
  './fonts/bricolage-grotesque-latin.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then(cache => Promise.all(APP_SHELL.map(url => cache.add(url).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (/\/(modelo-vosk)\//.test(url.pathname)) return; // Modelo gestionado por Vosk

  const isNavigation =
    req.mode === 'navigate' ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/');

  if (isNavigation) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then(c => c.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(cached => {
      if (cached) return cached;
      return fetch(req).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(req, copy));
        }
        return res;
      });
    })
  );
});
