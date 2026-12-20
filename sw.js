// Offline nur die Oberfläche bereitstellen. Marktdaten laufen immer über
// den geprüften Abruf in app.js, niemals durch den Service-Worker-Cache.
const PREFIX = 'etf-signal-dashboard-shell-';
const CACHE = PREFIX + '24';
const scope = self.registration.scope;
const index = new URL('index.html', scope).href;
const shell = new Set([
    'index.html', 'app.js?v=24', 'assets/tracker.css?v=24', 'assets/inter.woff2',
    'assets/vanilla-tilt.min.js', 'lib/snapshot.js', 'lib/feed.js', 'lib/score.js',
    'lib/freshness.js', 'lib/cards.js', 'manifest_app.json', 'icon.svg'
].map(path => new URL(path, scope).href));

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        await cache.addAll([...shell].map(url => new Request(url, { cache: 'reload' })));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        const ours = keys.filter(k => (k.startsWith(PREFIX) && k !== CACHE) || /^etf-signal-cache-v[1-6]$/.test(k));
        await Promise.all(ours.map(k => caches.delete(k)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
    const url = new URL(request.url);
    const page = request.mode === 'navigate' &&
        (url.pathname === new URL(scope).pathname || url.pathname === new URL(index).pathname);
    if (!page && !shell.has(request.url)) return;
    event.respondWith((async () => {
        const cache = await caches.open(CACHE);
        const saved = await cache.match(page ? index : request.url);
        if (!saved) return fetch(request);
        // Online immer die veröffentlichte Version bevorzugen. Weder ein
        // hängendes Netz noch ein Pages-Ausfall dürfen den Start verhindern.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        try {
            const response = await fetch(request, { cache: 'no-cache', signal: controller.signal });
            return response.ok ? response : saved;
        } catch {
            return saved;
        } finally {
            clearTimeout(timer);
        }
    })());
});

// Ein externer Push ohne aktuelle Prüfung darf kein Kaufsignal behaupten.
// Die konkrete Auswertung übernimmt die App anhand der bestätigten Werte.
self.addEventListener('push', event => {
    event.waitUntil(self.registration.showNotification('FTSE All-World', {
        body: 'Öffne den Tracker, um den aktuellen Datenstand und das Signal zu prüfen.',
        icon: './icon.svg', tag: 'etf-update'
    }));
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: 'window' });
        const tracker = windows.find(client => client.url.startsWith(scope));
        if (tracker) return tracker.focus();
        return self.clients.openWindow(index);
    })());
});
