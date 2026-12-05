// Zorgt dat de app offline werkt.
// Werkwijze: eerst de nieuwste versie van internet proberen (zodat je updates
// meteen ziet) en als dat niet lukt (geen bereik) de bewaarde versie tonen.
// Lettertypes worden één keer opgehaald en daarna altijd uit de opslag gebruikt.
const CACHE = 'hardloopschema-v5';
const FONTS = 'hardloopschema-fonts';
const BESTANDEN = [
  './', 'index.html', 'style.css', 'app.js', 'schema.json', 'manifest.json',
  'iconen.js', 'kunst.js', 'grafieken.js', 'fit.js', 'garmin.js', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BESTANDEN)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const namen = await caches.keys();
  const oud = namen.filter((n) => n !== CACHE && n !== FONTS);
  await Promise.all(oud.map((n) => caches.delete(n)));
  await self.clients.claim();
  // Kwam je van een oudere versie? Dan open schermen meteen verversen.
  if (oud.length) {
    const vensters = await self.clients.matchAll({ type: 'window' });
    vensters.forEach((v) => v.navigate(v.url).catch(() => {}));
  }
})()));

// Netwerk proberen, met een tijdslimiet zodat een slechte verbinding niet blijft hangen
function metLimiet(belofte, ms) {
  return Promise.race([belofte, new Promise((_, nee) => setTimeout(() => nee(new Error('te traag')), ms))]);
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  // Google Fonts: eerst uit de opslag
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTS).then(async (cache) => {
      const bewaard = await cache.match(e.request);
      if (bewaard) return bewaard;
      const antwoord = await fetch(e.request);
      if (antwoord.ok || antwoord.type === 'opaque') cache.put(e.request, antwoord.clone());
      return antwoord;
    }));
    return;
  }

  if (url.origin !== location.origin) return;

  e.respondWith(caches.open(CACHE).then(async (cache) => {
    try {
      const antwoord = await metLimiet(fetch(e.request), 4000);
      if (antwoord.ok) cache.put(e.request, antwoord.clone());
      return antwoord;
    } catch (fout) {
      const bewaard = await cache.match(e.request, { ignoreSearch: true });
      if (bewaard) return bewaard;
      if (e.request.mode === 'navigate') return cache.match('index.html');
      throw fout;
    }
  }));
});
