/*
 * Garmin-koppeling voor Hardloopschema (Cloudflare Worker).
 *
 * Waarom bestaat dit? Garmin laat je browser niet rechtstreeks praten met de
 * Personal API (geen CORS), en je sleutel mag niet in de app of in de (openbare)
 * repo staan. Deze Worker bewaart de sleutel als geheim, vraagt bij Garmin een
 * toegangstoken aan en geeft je app alleen de gegevens die ze nodig heeft.
 *
 * Geheimen (instellen in Cloudflare, NIET in dit bestand):
 *   GARMIN_API_KEY  je Garmin Personal API-sleutel
 *   APP_TOKEN       een lang willekeurig wachtwoord; dezelfde tekst vul je in de app in.
 *                   Zonder dit wachtwoord geeft de Worker niets terug, zodat
 *                   niemand anders je loopdata kan opvragen.
 *
 * Routes:
 *   GET /health                          werkt de Worker? (geen wachtwoord nodig)
 *   GET /activiteiten?van=JJJJ-MM-DD&tot=JJJJ-MM-DD
 *                                        hardloopactiviteiten uit die periode
 *   GET /bestand?id=ACTIVITEIT-ID        het originele bestand van één loop (zip met .fit)
 *
 * Herinneringen (optioneel, zie README, stap 5). Extra instellingen daarvoor:
 *   MELDINGEN        een KV-namespace (binding) waarin het abonnement van je telefoon staat
 *   VAPID_PUBLIC     \
 *   VAPID_PRIVATE     } sleutels waarmee de Worker zich bij de pushdienst van je telefoon bekendmaakt
 *   VAPID_SUBJECT    /  jouw contactadres als 'mailto:jij@voorbeeld.nl' (eisen Apple en Google)
 *   Een Cron Trigger die elk kwartier draait ('*' + '/15 * * * *').
 * Routes:
 *   GET    /push/nieuwe-sleutels         maakt een nieuw VAPID-sleutelpaar (eenmalig, voor de installatie)
 *   GET    /push/sleutel                 de publieke sleutel, nodig om je telefoon aan te melden
 *   PUT    /push/abonnement              bewaart je telefoon, het tijdstip en de trainingsdagen
 *   DELETE /push/abonnement              meldt je telefoon weer af
 *   POST   /push/test                    stuurt meteen een testmelding
 * De melding zelf bevat geen tekst: de app op je telefoon zet de training van vandaag erin.
 *
 * Stappen uit de Google Health API (optioneel, zie worker/README.md). Extra geheimen:
 *   GOOGLE_CLIENT_ID      het client-ID van je OAuth-client in Google Cloud
 *   GOOGLE_CLIENT_SECRET  het bijbehorende client-geheim
 * De vernieuwingssleutel van Google en je stappendoel staan in dezelfde KV-namespace (MELDINGEN).
 * Routes (allemaal met het wachtwoord, behalve de terugkeer van Google):
 *   GET    /google/verbind?terug=URL     geeft het adres waar je bij Google toestemming geeft
 *   GET    /google/callback              hier komt Google terug (zonder wachtwoord, beveiligd met 'state')
 *   GET    /google/status                is Google Health verbonden?
 *   DELETE /google                       verbreekt de koppeling en wist de sleutel
 *   GET    /stappen?van=..&tot=..        stappen per dag: { dagen: { 'JJJJ-MM-DD': aantal } }
 *   PUT    /stappen/instellingen         bewaart je dagdoel en of je een melding wilt: { doel, melding }
 *   GET    /stappen/melding              de tekst van de laatste stappenmelding (leest de service worker, eenmalig)
 * Dezelfde Cron Trigger kijkt elk kwartier of je je stappendoel van vandaag haalde en stuurt dan een pushmelding.
 */

const GARMIN = 'https://personal.connectapi.garmin.com';
const TOKEN_URL = `${GARMIN}/personalapitoken-service/personal-api/personal-api-key/token`;
const LIJST_URL = `${GARMIN}/activitylist-service/activities/search/activities`;

// Alleen deze adressen mogen de Worker vanuit een browser aanroepen.
const TOEGESTAAN = [
  'https://jeroenvlpers.github.io',
  'http://127.0.0.1:8765',
  'http://localhost:8765',
];

// Het toegangstoken is 24 uur geldig; zolang deze Worker-instantie leeft hergebruiken we het.
let tokenCache = { token: null, verloopt: 0 };

function corsHeaders(origin) {
  const h = { 'Vary': 'Origin' };
  if (TOEGESTAAN.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    h['Access-Control-Allow-Methods'] = 'GET, PUT, POST, DELETE, OPTIONS';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function antwoord(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(origin) },
  });
}

// Vergelijk twee teksten zonder dat de rekentijd verraadt hoeveel tekens kloppen.
async function gelijk(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(x, y);
}

// 'exp' (seconden) uit een JWT halen, zonder de handtekening te controleren
function verlooptOp(jwt) {
  try {
    const deel = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(deel)).exp * 1000;
  } catch (e) {
    return Date.now() + 60 * 60 * 1000; // onleesbaar: een uur aanhouden
  }
}

async function haalToken(env, vers = false) {
  if (!vers && tokenCache.token && tokenCache.verloopt - Date.now() > 5 * 60 * 1000) return tokenCache.token;
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { Accept: '*/*', Authorization: `ApiKey ${env.GARMIN_API_KEY}` },
  });
  if (!r.ok) throw new GarminFout(r.status === 401 || r.status === 403 ? 'sleutel' : 'token', r.status);
  const token = (await r.text()).trim();
  tokenCache = { token, verloopt: verlooptOp(token) };
  return token;
}

class GarminFout extends Error {
  constructor(soort, status) { super(soort); this.soort = soort; this.status = status; }
}

// Vraagt iets aan Garmin en geeft het (gelukte) antwoord terug
async function garminAanvraag(env, url, accept) {
  let token = await haalToken(env);
  let r = await fetch(url, { headers: { Accept: accept, Authorization: `Bearer ${token}` } });
  if (r.status === 401) { // token ingetrokken of verlopen: één keer een nieuw token proberen
    token = await haalToken(env, true);
    r = await fetch(url, { headers: { Accept: accept, Authorization: `Bearer ${token}` } });
  }
  if (!r.ok) throw new GarminFout(r.status === 429 ? 'druk' : 'garmin', r.status);
  return r;
}

const garminGet = async (env, url) => (await garminAanvraag(env, url, 'application/json')).json();

// Het originele activiteitsbestand (een zip met een .fit-bestand)
const BESTAND_URL = `${GARMIN}/download-service/files/activity/`;
const ZIP = 'application/zip, application/x-zip-compressed, application/octet-stream';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

// Een dag erbij, voor het geval Garmin 'tot en met' niet meetelt als de einddatum zelf
function volgendeDag(iso) {
  return new Date(Date.parse(iso + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
}

// Alleen wat de app nodig heeft. Geen locatie, geen profielgegevens.
function inkorten(a) {
  const num = (n) => (typeof n === 'number' && isFinite(n) ? n : null);
  return {
    id: String(a.activityId),
    naam: a.activityName || '',
    start: a.startTimeLocal || '',            // 'JJJJ-MM-DD uu:mm:ss', lokale tijd
    type: (a.activityType && a.activityType.typeKey) || '',
    afstand: num(a.distance),                 // meter
    duur: num(a.duration),                    // seconden (zonder pauzes)
    bewegend: num(a.movingDuration),          // seconden
    snelheid: num(a.averageSpeed),            // meter per seconde
    hr: num(a.averageHR),
    maxHr: num(a.maxHR),
    cadans: num(a.averageRunningCadenceInStepsPerMinute),
    rondes: num(a.lapCount),
    snelste1000: num(a.fastestSplit_1000),    // seconden over de snelste km
    snelste1609: num(a.fastestSplit_1609),    // seconden over de snelste mijl
    snelste5000: num(a.fastestSplit_5000),    // seconden over de snelste 5 km
    splits: Array.isArray(a.splitSummaries) ? a.splitSummaries.map((s) => ({
      soort: s.splitType || '',               // INTERVAL_ACTIVE, INTERVAL_RECOVERY, ...
      aantal: num(s.noOfSplits),
      afstand: num(s.distance),               // meter, samen
      duur: num(s.duration),                  // seconden, samen
      snelheid: num(s.averageSpeed),          // meter per seconde
    })) : [],
  };
}

async function activiteiten(env, van, tot) {
  const uit = [];
  const LIMIET = 100;
  for (let start = 0; start < 500; start += LIMIET) {
    const url = `${LIJST_URL}?start=${start}&limit=${LIMIET}&startDate=${van}&endDate=${volgendeDag(tot)}`;
    const blok = await garminGet(env, url);
    if (!Array.isArray(blok)) throw new GarminFout('garmin', 200);
    uit.push(...blok);
    if (blok.length < LIMIET) break;
  }
  return uit.map(inkorten);
}

/* ---------- Herinneringen (Web Push) ---------- */

const ISO_DAG = /^\d{4}-\d{2}-\d{2}$/;
const TIJD = /^([01]\d|2[0-3]):[0-5]\d$/;

const encoder = new TextEncoder();
const naarB64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const vanB64u = (tekst) => Uint8Array.from(atob(tekst.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const herinneringIngesteld = (env) => Boolean(env.MELDINGEN && env.VAPID_PUBLIC && env.VAPID_PRIVATE && env.VAPID_SUBJECT);

// Nieuw sleutelpaar (P-256), in het formaat dat de browser en deze Worker gebruiken
async function nieuweSleutels() {
  const paar = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', paar.privateKey);
  const publiek = new Uint8Array([4, ...vanB64u(jwk.x), ...vanB64u(jwk.y)]); // 0x04 + x + y
  return { publiek: naarB64u(publiek), prive: jwk.d };
}

// 'vapid'-kop: een ondertekend bewijs dat de pushdienst laat zien dat dit bericht van jouw Worker komt
async function vapidKop(env, endpoint) {
  const kop = naarB64u(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const inhoud = naarB64u(encoder.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: env.VAPID_SUBJECT,
  })));
  const pub = vanB64u(env.VAPID_PUBLIC);
  const sleutel = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', x: naarB64u(pub.slice(1, 33)), y: naarB64u(pub.slice(33, 65)), d: env.VAPID_PRIVATE,
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const handtekening = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, sleutel, encoder.encode(`${kop}.${inhoud}`)));
  return `vapid t=${kop}.${inhoud}.${naarB64u(handtekening)}, k=${env.VAPID_PUBLIC}`;
}

// Stuurt een melding zonder tekst naar de telefoon. Is het abonnement verlopen, dan wordt het gewist.
async function stuurMelding(env, abonnement) {
  const r = await fetch(abonnement.endpoint, {
    method: 'POST',
    headers: { Authorization: await vapidKop(env, abonnement.endpoint), TTL: '43200', Urgency: 'normal' },
  });
  if (r.status === 404 || r.status === 410) await env.MELDINGEN.delete('abonnement');
  return r.status;
}

// Datum en minuut van de dag in Nederland, op het gegeven tijdstip
function nederlandseTijd(datum) {
  const delen = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(datum).map((d) => [d.type, d.value]));
  return { dag: `${delen.year}-${delen.month}-${delen.day}`, minuut: Number(delen.hour) * 60 + Number(delen.minute) };
}

// Draait elk kwartier: is het een trainingsdag en is het tijd? Dan één melding (hooguit één per dag).
async function controleerHerinnering(env, moment) {
  if (!herinneringIngesteld(env)) return;
  const ab = await env.MELDINGEN.get('abonnement', 'json');
  if (!ab || !Array.isArray(ab.dagen)) return;
  const nu = nederlandseTijd(moment);
  if (!ab.dagen.includes(nu.dag)) return;
  const [u, m] = ab.tijd.split(':').map(Number);
  const doel = u * 60 + m;
  if (nu.minuut < doel || nu.minuut >= doel + 60) return; // een uur de tijd, voor het geval een kwartier wordt overgeslagen
  if ((await env.MELDINGEN.get('verzonden')) === nu.dag) return;
  await env.MELDINGEN.put('verzonden', nu.dag, { expirationTtl: 172800 });
  await stuurMelding(env, ab);
}

// De routes onder /push. Geeft een Response, of null als dit geen push-route is.
async function pushRoute(request, url, env, origin) {
  if (!url.pathname.startsWith('/push/')) return null;
  const pad = url.pathname.slice(5);

  if (pad === '/nieuwe-sleutels' && request.method === 'GET') return antwoord(await nieuweSleutels(), 200, origin);

  if (!herinneringIngesteld(env)) {
    return antwoord({ fout: 'Herinneringen zijn nog niet ingesteld op de Worker (zie README, stap 5)' }, 503, origin);
  }

  if (pad === '/sleutel' && request.method === 'GET') return antwoord({ publiek: env.VAPID_PUBLIC }, 200, origin);

  if (pad === '/abonnement' && request.method === 'PUT') {
    let b = null;
    try { b = await request.json(); } catch (e) { /* geen JSON */ }
    const endpoint = b && b.abonnement && b.abonnement.endpoint;
    let geldig = typeof endpoint === 'string' && endpoint.length < 1000;
    try { geldig = geldig && new URL(endpoint).protocol === 'https:'; } catch (e) { geldig = false; }
    if (!geldig || !b || !TIJD.test(b.tijd || '') || !Array.isArray(b.dagen) || b.dagen.length > 400 || !b.dagen.every((d) => ISO_DAG.test(d))) {
      return antwoord({ fout: 'ongeldig abonnement' }, 400, origin);
    }
    // Alleen het adres van de pushdienst en wanneer: geen tekst van je trainingen
    await env.MELDINGEN.put('abonnement', JSON.stringify({ endpoint, tijd: b.tijd, dagen: b.dagen }));
    return antwoord({ ok: true }, 200, origin);
  }

  if (pad === '/abonnement' && request.method === 'DELETE') {
    await env.MELDINGEN.delete('abonnement');
    return antwoord({ ok: true }, 200, origin);
  }

  if (pad === '/test' && request.method === 'POST') {
    const ab = await env.MELDINGEN.get('abonnement', 'json');
    if (!ab) return antwoord({ fout: 'Je telefoon is nog niet aangemeld' }, 404, origin);
    try {
      const status = await stuurMelding(env, ab);
      return antwoord(status >= 200 && status < 300 ? { ok: true, status } : { fout: `De pushdienst gaf fout ${status}`, status }, status >= 200 && status < 300 ? 200 : 502, origin);
    } catch (e) {
      return antwoord({ fout: 'Versturen mislukte (is VAPID_PRIVATE de bijbehorende sleutel van VAPID_PUBLIC?)' }, 502, origin);
    }
  }

  return antwoord({ fout: 'onbekende route' }, 404, origin);
}

/* ---------- Stappen uit Google Health ---------- */

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly';
const GOOGLE_STAPPEN = 'https://health.googleapis.com/v4/users/me/dataTypes/steps/dataPoints:dailyRollUp';

let googleCache = { token: null, verloopt: 0 };

class GoogleFout extends Error {
  constructor(soort, status) { super(soort); this.soort = soort; this.status = status; }
}

const googleIngesteld = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.MELDINGEN);

const plusDagen = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

async function googleTokenAanvraag(env, velden) {
  return fetch(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...velden }),
  });
}

// Een toegangssleutel voor Google (1 uur geldig), vernieuwd met de bewaarde vernieuwingssleutel
async function googleToken(env) {
  if (googleCache.token && googleCache.verloopt - Date.now() > 60 * 1000) return googleCache.token;
  const vernieuw = await env.MELDINGEN.get('google-vernieuw');
  if (!vernieuw) throw new GoogleFout('niet-verbonden', 409);
  const r = await googleTokenAanvraag(env, { refresh_token: vernieuw, grant_type: 'refresh_token' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    if (j.error === 'invalid_grant') { // ingetrokken, of na 7 dagen verlopen omdat de app bij Google nog op 'Testen' staat
      await env.MELDINGEN.delete('google-vernieuw');
      throw new GoogleFout('verlopen', 409);
    }
    throw new GoogleFout('token', 502);
  }
  googleCache = { token: j.access_token, verloopt: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return j.access_token;
}

const googleDatum = (iso) => {
  const [year, month, day] = iso.split('-').map(Number);
  return { date: { year, month, day }, time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } };
};

// Stappen per dag van 'van' t/m 'tot', in stukken van 31 dagen. Het eind van het bereik is open, dus een dag erbij.
async function googleStappen(env, van, tot) {
  const uit = {};
  for (let begin = van; begin <= tot; begin = plusDagen(begin, 31)) {
    const eind = plusDagen(begin, 30) < tot ? plusDagen(begin, 30) : tot;
    let token = await googleToken(env);
    const vraag = (tk) => fetch(GOOGLE_STAPPEN, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tk}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ range: { start: googleDatum(begin), end: googleDatum(plusDagen(eind, 1)) }, windowSizeDays: 1 }),
    });
    let r = await vraag(token);
    if (r.status === 401) { googleCache = { token: null, verloopt: 0 }; token = await googleToken(env); r = await vraag(token); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new GoogleFout(r.status === 429 ? 'druk' : 'google', r.status === 429 ? 429 : 502);
    for (const punt of j.rollupDataPoints || []) {
      const d = punt.civilStartTime && punt.civilStartTime.date;
      if (!d) continue;
      uit[`${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`] = Number(punt.steps && punt.steps.countSum) || 0;
    }
  }
  return uit;
}

// De routes onder /google en /stappen. Geeft een Response, of null als dit geen stappen-route is.
async function googleRoute(request, url, env, origin) {
  const pad = url.pathname;
  if (!pad.startsWith('/google') && !pad.startsWith('/stappen')) return null;
  if (!googleIngesteld(env)) {
    return antwoord({ fout: 'Google Health is nog niet ingesteld op de Worker (zie worker/README.md)', code: 'niet-ingesteld' }, 503, origin);
  }

  if (pad === '/google/status' && request.method === 'GET') {
    return antwoord({ verbonden: Boolean(await env.MELDINGEN.get('google-vernieuw')) }, 200, origin);
  }

  // De app vraagt het adres; de browser gaat er zelf heen, omdat een omleiding geen wachtwoord kan meesturen
  if (pad === '/google/verbind' && request.method === 'GET') {
    const terug = url.searchParams.get('terug') || '';
    if (!TOEGESTAAN.some((o) => terug.startsWith(o + '/'))) return antwoord({ fout: 'ongeldig terugadres' }, 400, origin);
    const state = crypto.randomUUID();
    await env.MELDINGEN.put(`google-state:${state}`, terug, { expirationTtl: 600 });
    const p = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${url.origin}/google/callback`, response_type: 'code',
      scope: GOOGLE_SCOPE, access_type: 'offline', prompt: 'consent', state,
    });
    return antwoord({ url: `${GOOGLE_AUTH}?${p}` }, 200, origin);
  }

  if (pad === '/google' && request.method === 'DELETE') {
    await env.MELDINGEN.delete('google-vernieuw');
    googleCache = { token: null, verloopt: 0 };
    return antwoord({ ok: true }, 200, origin);
  }

  if (pad === '/stappen' && request.method === 'GET') {
    const van = url.searchParams.get('van') || '';
    const tot = url.searchParams.get('tot') || '';
    if (!ISO.test(van) || !ISO.test(tot) || van > tot || plusDagen(van, 400) < tot) return antwoord({ fout: 'ongeldige datums' }, 400, origin);
    try {
      return antwoord({ dagen: await googleStappen(env, van, tot) }, 200, origin);
    } catch (e) {
      if (!(e instanceof GoogleFout)) return antwoord({ fout: 'onverwachte fout' }, 500, origin);
      const tekst = {
        'niet-verbonden': 'Google Health is nog niet verbonden', verlopen: 'De koppeling met Google is verlopen: verbind opnieuw',
        token: 'Google gaf geen toegangssleutel', druk: 'Google vraagt om even te wachten', google: 'Google gaf een fout terug',
      }[e.soort];
      return antwoord({ fout: tekst, code: e.soort }, e.status, origin);
    }
  }

  if (pad === '/stappen/instellingen' && request.method === 'PUT') {
    let b = null;
    try { b = await request.json(); } catch (e) { /* geen JSON */ }
    if (!b || !Number.isInteger(b.doel) || b.doel < 100 || b.doel > 100000) return antwoord({ fout: 'ongeldig doel' }, 400, origin);
    await env.MELDINGEN.put('stappen-instellingen', JSON.stringify({ doel: b.doel, melding: b.melding !== false }));
    return antwoord({ ok: true }, 200, origin);
  }

  // De service worker haalt hier de tekst op nadat er een (lege) push kwam; eenmalig, dan is hij weg
  if (pad === '/stappen/melding' && request.method === 'GET') {
    const m = await env.MELDINGEN.get('stappen-melding', 'json');
    if (m) await env.MELDINGEN.delete('stappen-melding');
    return antwoord(m || {}, 200, origin);
  }

  return antwoord({ fout: 'onbekende route' }, 404, origin);
}

// Google stuurt je na het inloggen hierheen. Hier ruilen we de code in voor de vernieuwingssleutel.
async function googleTerugkeer(url, env) {
  const pagina = (tekst, status = 400) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font:16px system-ui;padding:24px"><p>${tekst}</p>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  if (!googleIngesteld(env)) return pagina('Google Health is nog niet ingesteld op de Worker.', 503);
  const state = url.searchParams.get('state') || '';
  const terug = state ? await env.MELDINGEN.get(`google-state:${state}`) : null;
  if (!terug) return pagina('Deze inlogpoging is verlopen of onbekend. Ga terug naar de app en probeer het opnieuw.');
  await env.MELDINGEN.delete(`google-state:${state}`);
  const naarApp = (extra = '') => new Response(null, { status: 302, headers: { Location: `${terug}#stappen${extra}` } });
  const code = url.searchParams.get('code');
  if (!code) return naarApp('-geweigerd'); // geen toestemming gegeven
  const r = await googleTokenAanvraag(env, { code, grant_type: 'authorization_code', redirect_uri: `${url.origin}/google/callback` });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.refresh_token) return pagina('Google gaf geen vernieuwingssleutel. Haal de app bij je Google-account weg (myaccount.google.com/permissions) en probeer het opnieuw.');
  await env.MELDINGEN.put('google-vernieuw', j.refresh_token);
  googleCache = { token: j.access_token, verloopt: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return naarApp();
}

// Draait elk kwartier: stappendoel van vandaag gehaald? Dan één melding per dag.
async function controleerStappen(env, moment) {
  if (!herinneringIngesteld(env) || !googleIngesteld(env)) return;
  const inst = await env.MELDINGEN.get('stappen-instellingen', 'json');
  if (!inst || inst.melding === false) return;
  const nu = nederlandseTijd(moment);
  if ((await env.MELDINGEN.get('stappen-gemeld')) === nu.dag) return;
  const ab = await env.MELDINGEN.get('abonnement', 'json');
  if (!ab || !(await env.MELDINGEN.get('google-vernieuw'))) return;
  let aantal;
  try { aantal = (await googleStappen(env, nu.dag, nu.dag))[nu.dag] || 0; } catch (e) { return; }
  if (aantal < inst.doel) return;
  await env.MELDINGEN.put('stappen-gemeld', nu.dag, { expirationTtl: 172800 });
  await env.MELDINGEN.put('stappen-melding', JSON.stringify({
    titel: 'Stappendoel gehaald!', tekst: `${aantal.toLocaleString('nl-NL')} stappen vandaag. Goed bezig.`,
  }), { expirationTtl: 3600 });
  await stuurMelding(env, ab);
}

export default {
  async scheduled(event, env, ctx) {
    const moment = new Date(event.scheduledTime);
    ctx.waitUntil(Promise.all([
      controleerHerinnering(env, moment).catch(() => {}),
      controleerStappen(env, moment).catch(() => {}),
    ]));
  },

  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
    if (request.method !== 'GET' && !/^\/(push|google|stappen)(\/|$)/.test(url.pathname)) return antwoord({ fout: 'niet toegestaan' }, 405, origin);

    if (url.pathname === '/health') {
      return antwoord({
        ok: true,
        sleutelIngesteld: Boolean(env.GARMIN_API_KEY),
        wachtwoordIngesteld: Boolean(env.APP_TOKEN),
        herinneringIngesteld: herinneringIngesteld(env),
        googleIngesteld: googleIngesteld(env),
      }, 200, origin);
    }

    // Google stuurt je hierheen na het inloggen: geen wachtwoord mogelijk, de 'state' is de beveiliging
    if (url.pathname === '/google/callback' && request.method === 'GET') return googleTerugkeer(url, env);

    // Alles hieronder vraagt om het wachtwoord uit APP_TOKEN
    if (!env.APP_TOKEN || !env.GARMIN_API_KEY) return antwoord({ fout: 'Worker is nog niet ingesteld' }, 500, origin);
    const auth = request.headers.get('Authorization') || '';
    const gegeven = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!gegeven || !(await gelijk(gegeven, env.APP_TOKEN))) return antwoord({ fout: 'wachtwoord klopt niet' }, 401, origin);

    try {
      const pushAntwoord = await pushRoute(request, url, env, origin);
      if (pushAntwoord) return pushAntwoord;
    } catch (e) {
      return antwoord({ fout: 'onverwachte fout' }, 500, origin);
    }

    try {
      const googleAntwoord = await googleRoute(request, url, env, origin);
      if (googleAntwoord) return googleAntwoord;
    } catch (e) {
      return antwoord({ fout: 'onverwachte fout' }, 500, origin);
    }

    // Een fout van Garmin vertalen naar een antwoord voor de app
    const foutAntwoord = (e) => {
      if (e instanceof GarminFout) {
        const tekst = {
          sleutel: 'Garmin accepteert de sleutel niet (verlopen of ingetrokken?)',
          token: 'Garmin gaf geen toegangstoken',
          druk: 'Garmin vraagt om even te wachten',
          garmin: 'Garmin gaf een fout terug',
        }[e.soort];
        return antwoord({ fout: tekst, code: e.soort, status: e.status }, 502, origin);
      }
      return antwoord({ fout: 'onverwachte fout' }, 500, origin);
    };

    if (url.pathname === '/activiteiten') {
      const van = url.searchParams.get('van') || '';
      const tot = url.searchParams.get('tot') || '';
      if (!ISO.test(van) || !ISO.test(tot) || van > tot) return antwoord({ fout: 'ongeldige datums' }, 400, origin);
      try {
        return antwoord({ activiteiten: await activiteiten(env, van, tot) }, 200, origin);
      } catch (e) {
        return foutAntwoord(e);
      }
    }

    // Het originele bestand van één loop. De app pakt de zip zelf uit en rekent je beste 1, 5 en 10 km uit.
    // De Worker geeft de bytes ongewijzigd door (geen rekenwerk, dus geen last van de rekentijd-limiet).
    if (url.pathname === '/bestand') {
      const id = url.searchParams.get('id') || '';
      if (!/^\d{1,20}$/.test(id)) return antwoord({ fout: 'ongeldige activiteit' }, 400, origin);
      try {
        const r = await garminAanvraag(env, BESTAND_URL + id, ZIP);
        return new Response(r.body, {
          status: 200,
          headers: { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store', ...corsHeaders(origin) },
        });
      } catch (e) {
        return foutAntwoord(e);
      }
    }

    return antwoord({ fout: 'onbekende route' }, 404, origin);
  },
};
