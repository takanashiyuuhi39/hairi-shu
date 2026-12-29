const CACHE_NAME = 'mjai-shell-v32';
const TILE_SVGS = [
  'Back.svg', 'Chun.svg', 'Front.svg', 'Haku.svg', 'Hatsu.svg',
  'Man1.svg', 'Man2.svg', 'Man3.svg', 'Man4.svg', 'Man5-Dora.svg',
  'Man5.svg', 'Man6.svg', 'Man7.svg', 'Man8.svg', 'Man9.svg',
  'Nan.svg', 'Pei.svg',
  'Pin1.svg', 'Pin2.svg', 'Pin3.svg', 'Pin4.svg', 'Pin5-Dora.svg',
  'Pin5.svg', 'Pin6.svg', 'Pin7.svg', 'Pin8.svg', 'Pin9.svg',
  'Shaa.svg',
  'Sou1.svg', 'Sou2.svg', 'Sou3.svg', 'Sou4.svg', 'Sou5-Dora.svg',
  'Sou5.svg', 'Sou6.svg', 'Sou7.svg', 'Sou8.svg', 'Sou9.svg',
  'Ton.svg',
];
const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/static/index.css',
  '/static/index.js',
  '/static/clipboard_guard.js',
  '/static/trainer_filters.js',
  '/static/storage.js',
  '/static/icons.js',
  '/static/charts.js',
  '/static/tiles.js',
  '/static/review_parser.js',
  '/static/replay_timeline.js',
  '/static/turn_view.js',
  '/static/heqie_engine.js',
  '/static/heqie_bank.js',
  '/static/chinitsu_engine.js',
  '/static/score_engine.js',
  '/static/training_stats.js',
  '/static/sm2.js',
  '/static/heqie_view.js',
  '/static/profile_view.js',
  '/static/guide_data.js',
  '/static/guide_view.js',
  '/static/admin_view.js',
  '/static/home_view.js',
  '/static/app_shell.js',
  '/static/app_shell.css',
  '/static/fonts/display.woff2',
  '/static/fonts/maru.woff2',
  '/static/fonts/round.woff2',
  '/static/about_view.js',
  '/static/hairi_card.css',
  '/static/hairi_card.js',
  '/static/hairi_card_data.js',
  '/static/hairi_card_render.js',
  '/static/vendor/qrcode.min.js',
  '/static/photo_score_view.js',
  '/static/icon.svg',
  '/static/icon-192.png',
  '/static/icon-512.png',
  '/static/vendor/marked.min.js',
  '/static/vendor/purify.min.js',
  ...TILE_SVGS.map(name => `/static/tiles/${name}`),
  '/static/tiles_png/tiles_sprite.png?v=26',
];

function isNetworkFirstCodeAsset(pathname) {
  return pathname === '/manifest.webmanifest'
    || (pathname.startsWith('/static/') && (pathname.endsWith('.css') || pathname.endsWith('.js')));
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Never cache API responses (including SSE streams) or the upstream Mortal UI.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ui/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put('/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  // Network-First for CSS/JS/manifest so app releases never mismatch HTML and old CSS/JS.
  if (isNetworkFirstCodeAsset(url.pathname)) {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(url.pathname, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(url.pathname, { ignoreSearch: true }))
    );
    return;
  }

  // Immutable assets (tile SVGs, icons, vendor bundles) stay Cache-First for instant rendering.
  if (url.pathname.startsWith('/static/')) {
    event.respondWith(
      caches.match(request, { ignoreSearch: true }).then(cached => {
        if (cached) return cached;
        return fetch(request).then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(url.pathname, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
  }
});
