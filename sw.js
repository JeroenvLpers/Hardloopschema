// Zorgt dat de app offline werkt.
// Werkwijze: eerst de nieuwste versie van internet proberen (zodat je updates
// meteen ziet) en als dat niet lukt (geen bereik) de bewaarde versie tonen.
// Lettertypes worden één keer opgehaald en daarna altijd uit de opslag gebruikt.
const CACHE = 'hardloopschema-v64';
const FONTS = 'hardloopschema-fonts';
const META = 'hardloopschema-meta'; // tekst van de herinneringen, door de app neergezet (blijft bij updates staan)
const BESTANDEN = [
  './', 'index.html', 'style.css', 'modular.css', 'app.js', 'schema.json', 'manifest.json',
  'iconen.js', 'kunst.js', 'grafieken.js', 'fit.js', 'garmin.js', 'horloge.js', 'wrapped.js', 'herinnering.js', 'aanpassen.js', 'voortgang.js', 'extra.js', 'hartslag.js', 'krachtdata.js', 'kracht.js', 'stappen.js', 'dashboard.js', 'privacy.html', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'badge-96.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BESTANDEN)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const namen = await caches.keys();
  const oud = namen.filter((n) => n !== CACHE && n !== FONTS && n !== META);
  await Promise.all(oud.map((n) => caches.delete(n)));
  await self.clients.claim();
  // Kwam je van een oudere versie? Dan open schermen meteen verversen.
  if (oud.length) {
    const vensters = await self.clients.matchAll({ type: 'window' });
    vensters.forEach((v) => v.navigate(v.url).catch(() => {}));
  }
})()));

/*
 * Herinnering: de Worker stuurt op een trainingsdag een melding zonder tekst. Wij zoeken hier de training
 * van vandaag op in wat de app eerder in META heeft gezet ({ 'JJJJ-MM-DD': 'tekst' }) en tonen die.
 * Een melding tonen is verplicht bij elke push (anders blokkeert de telefoon dit), ook als er geen tekst is.
 */
const vandaagNL = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
// De app en deze service worker gebruiken exact hetzelfde adres in META (gebaseerd op de scope, dus altijd gelijk)
const PLAN_SLEUTEL = () => self.registration.scope + 'herinnering-schema';
const datumTekst = (iso) => new Intl.DateTimeFormat('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(iso + 'T00:00:00Z'));

// Stappenmelding: de Worker stuurt een lege push en zet de tekst klaar. Die halen we hier op met het adres en
// wachtwoord die de app in META heeft gezet. Is er geen tekst, dan was het een gewone trainingsherinnering.
async function stappenMelding() {
  try {
    const antwoord = await (await caches.open(META)).match(self.registration.scope + 'stappen-worker');
    const w = antwoord ? await antwoord.json() : null;
    if (!w) { await pushLog('geen stappen-worker'); return false; }
    // De Worker zet de tekst in KV en stuurt meteen de push. KV is op andere locaties soms nog een halve minuut
    // oud, dus een lege uitkomst direct na de push betekent niet dat er geen tekst is: even opnieuw proberen.
    let m = null;
    let reden = '';
    for (let poging = 0; poging < 2 && !(m && m.titel); poging++) {
      if (poging) await new Promise((klaar) => setTimeout(klaar, 2000));
      try {
        const r = await metLimiet(fetch(`${w.url}/stappen/melding`, { headers: { Authorization: `Bearer ${w.token}` }, cache: 'no-store' }), 5000);
        m = r.ok ? await r.json() : null;
        reden = r.ok ? 'leeg' : `status ${r.status}`;
      } catch (fout) { reden = 'geen verbinding'; }
    }
    if (!m || !m.titel) { await pushLog('geen stappentekst', reden);
      // Tussen 21:55 en 23:30 is dit vrijwel zeker de avondmelding: liever een neutrale stappenmelding dan een
      // trainingstekst die er niet bij hoort.
      const nu = new Date(); const uur = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(nu).replace(':', '')); // bijv. 2205
      if (uur >= 2155 && uur <= 2330) {
        await self.registration.showNotification('Je stappen van vandaag', { body: 'Open de app om te zien hoeveel stappen je zette.', icon: 'icon-192.png', badge: 'badge-96.png', tag: 'stappen', silent: true, data: { url: './#stappen' } });
        return true;
      }
      return false;
    }

    await pushLog('stappenmelding');
    await self.registration.showNotification(m.titel, { body: m.tekst || '', icon: 'icon-192.png', badge: 'badge-96.png', tag: 'stappen', silent: true, data: { url: './#stappen' } });
    return true;
  } catch (fout) { return false; }
}

// Rustalarm van de krachttraining: de Worker stuurt een lege push op het einde van de rust. De app heeft dat moment
// vooraf in META gezet ('rust-plan'); komt de push rond dat moment, dan was het het rustalarm. We tonen altijd een
// melding (ook bij een open app) die blijft staan, trilt en bij herhaling
// opnieuw afgaat. Het geluid is dat van het meldingskanaal (zie Android-instellingen van de app).
// Logboekje van de laatste pushberichten (voor het blokje 'Laatste meldingen' in de app): wanneer kwam er wat binnen
async function pushLog(soort, extra = '') {
  try {
    const meta = await caches.open(META);
    const sl = self.registration.scope + 'push-log';
    const a = await meta.match(sl);
    const lijst = a ? await a.json() : [];
    lijst.unshift({ t: Date.now(), soort, extra });
    await meta.put(sl, new Response(JSON.stringify(lijst.slice(0, 12))));
  } catch (fout) { /* logboek is niet belangrijk */ }
}

async function rustMelding() {
  try {
    const meta = await caches.open(META);
    const sleutel = self.registration.scope + 'rust-plan';
    const antwoord = await meta.match(sleutel);
    const plan = antwoord ? await antwoord.json() : null;
    if (!plan || !plan.eind) { await pushLog('geen rustplan'); return false; }
    const nu = Date.now();
    if (nu < plan.eind - 20000 || nu > plan.eind + 180000) { await pushLog('buiten rustvenster', `${Math.round((nu - plan.eind) / 1000)} s na eind`); return false; }
    await pushLog('rustalarm', `${Math.round((nu - plan.eind) / 1000)} s na eind`);
    // Het plan blijft staan tot het verlopen is: komt er een tweede push voor hetzelfde alarm, dan is dat nog steeds het rustalarm
    // (anders zou de gewone, stille trainingsmelding verschijnen)
    await self.registration.showNotification('Rust voorbij', {
      body: 'Tijd voor je volgende set.', icon: 'icon-192.png', badge: 'badge-96.png', tag: 'rust', renotify: true,
      requireInteraction: true, vibrate: [400, 150, 400, 150, 400, 150, 400], data: { url: './#kracht' },
    });
    return true;
  } catch (fout) { return false; }
}

self.addEventListener('push', (e) => e.waitUntil((async () => {
  if (await rustMelding()) return;
  if (await stappenMelding()) return;
  await pushLog('trainingsmelding');
  let titel = 'Training vandaag';
  let tekst = 'Open de app om je schema te bekijken.';
  try {
    const antwoord = await (await caches.open(META)).match(PLAN_SLEUTEL());
    const plan = antwoord ? await antwoord.json() : null;
    if (plan) {
      const vandaag = vandaagNL();
      const volgende = Object.keys(plan).filter((d) => d > vandaag).sort()[0];
      if (plan[vandaag]) {
        tekst = plan[vandaag];
      } else if (volgende) { // vandaag niets open (geen trainingsdag, of al afgevinkt)
        titel = 'Vandaag geen training open';
        tekst = `Volgende: ${datumTekst(volgende)} · ${plan[volgende]}`;
      } else {
        titel = 'Vandaag geen training open';
        tekst = 'Er staat niets meer open in je schema.';
      }
    }
  } catch (fout) { /* generieke tekst */ }
  // 'icon' is de grote afbeelding; 'badge' is het kleine icoon in de statusbalk. Dat moet wit op transparant zijn,
  // anders maakt Android er een vierkantje van.
  await self.registration.showNotification(titel, {
    body: tekst, icon: 'icon-192.png', badge: 'badge-96.png', tag: 'training', silent: true, data: { url: './#home' }, // stil: alleen het rustalarm laat de ringtone horen
  });
})()));

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const vensters = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (vensters.length) return vensters[0].focus();
    return self.clients.openWindow((e.notification.data && e.notification.data.url) || './');
  })());
});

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
      // Storing of te druk bij de server: de bewaarde versie is beter dan een foutpagina
      if (antwoord.status >= 500 || antwoord.status === 429) return (await cache.match(e.request, { ignoreSearch: true })) || antwoord;
      return antwoord;
    } catch (fout) {
      const bewaard = await cache.match(e.request, { ignoreSearch: true });
      if (bewaard) return bewaard;
      if (e.request.mode === 'navigate') return cache.match('index.html');
      throw fout;
    }
  }));
});
