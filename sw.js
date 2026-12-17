/*
 * sw.js — Sieve service worker.
 *  - static shell: cache first
 *  - data/feed.json: network first, cached copy offline
 *  - navigation: network first, cached shell offline
 * Bump VERSION whenever shell files change so old caches are dropped.
 */
const VERSION = 'sieve-v2';
const SHELL = [
  './',
  './index.html',
  './css/style.css',
  './js/core.js',
  './js/player.js',
  './js/app.js',
  './js/pwa.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon-180.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  // Feed and any other data/* file: network first, fall back to the cached copy.
  if (url.pathname.indexOf('/data/') !== -1) {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match(req).then((hit) => hit || new Response('{"items":[]}', {
        headers: { 'Content-Type': 'application/json' },
      })))
    );
    return;
  }

  // Navigations: network first so a fresh deploy is picked up; offline falls back to the shell.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./')))
    );
    return;
  }

  // Static assets: cache first, then network (and remember what we fetched).
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
      return res;
    }))
  );
});
