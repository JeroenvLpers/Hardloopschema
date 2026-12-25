'use strict';

/*
 * Herinnering op trainingsdagen (Web Push), de app-kant.
 *
 * Hoe het werkt:
 *  1. Je zet de herinnering aan. De telefoon maakt een abonnement bij zijn pushdienst (Apple of Google).
 *  2. De app geeft dat abonnement, je tijdstip en je trainingsdagen aan je eigen Worker (worker/index.js).
 *  3. Op een trainingsdag stuurt de Worker op dat tijdstip een melding zonder tekst.
 *  4. De service worker (sw.js) zet de training van vandaag erin. Die tekst heeft de app daarvoor in
 *     de opslag van de telefoon gezet (cache 'hardloopschema-meta'), zodat jouw schema nooit naar de Worker gaat.
 */

const HERINNERING_META = 'hardloopschema-meta';
const HERINNERING_STANDAARD = '07:30';

const herinneringOndersteund = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const herinneringIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const herinneringAlsApp = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// Het adres waaronder de service worker de teksten terugvindt (sw.js gebruikt precies hetzelfde)
const herinneringSleutel = (reg) => reg.scope + 'herinnering-schema';

// Wat er vandaag in de melding komt te staan, zoals de app het klaarzet
const herinneringVandaag = () => herinneringPlan()[isoVanNr(vandaag)] || null;

const b64uNaarBytes =(tekst) => Uint8Array.from(atob(tekst.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

// Meldingstekst per trainingsdag, voor trainingen die nog open staan
function herinneringPlan() {
  const plan = {};
  for (const x of alle()) {
    if (x.datum < vandaag || isKlaar(x)) continue;
    plan[isoVanNr(x.datum)] = [titelVan(x), km(x.t.km), doelTempo(x.t)].filter(Boolean).join(' · ');
  }
  return plan;
}

// Zet de teksten klaar voor de service worker en geef het abonnement door aan de Worker als er iets veranderde
async function herinneringSync(forceer = false) {
  const h = staat.herinnering;
  if (!schema || !h || !h.aan || !herinneringOndersteund() || !garminKlaar()) return;
  const plan = herinneringPlan();
  const reg = await navigator.serviceWorker.ready;
  const cache = await caches.open(HERINNERING_META);
  await cache.delete('schema').catch(() => {}); // oude sleutel uit een eerdere versie
  await cache.put(herinneringSleutel(reg), new Response(JSON.stringify(plan), { headers: { 'Content-Type': 'application/json' } }));

  // Is het abonnement door de telefoon of Chrome weggehaald, dan melden we ons zelf opnieuw aan (kan stil, de
  // toestemming is er al). Het adres van het abonnement zit in de hash: een nieuw adres gaat dus altijd naar de Worker.
  // Gaf de pushdienst bij de laatste push 404/410, dan kent die het abonnement niet meer: een nieuw nemen
  let verlopen = false;
  try {
    const s = await (await garminAanvraag(staat.garmin, '/push/status')).json();
    verlopen = Boolean(s && s.laatst && (s.laatst.status === 404 || s.laatst.status === 410) && s.laatst.t > (h.vernieuwd || 0));
  } catch (e) { /* oudere Worker of geen verbinding: dan blijft het abonnement zoals het is */ }
  let sub = await reg.pushManager.getSubscription();
  if (verlopen && sub && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    sub = await herinneringNieuwAbonnement(reg);
    h.vernieuwd = Date.now();
    forceer = true;
  }
  if (!sub) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') throw new Error('Je telefoon is niet meer aangemeld. Zet de herinnering opnieuw aan.');
    sub = await herinneringNieuwAbonnement(reg);
  }
  const hash = JSON.stringify([staat.garmin.url, h.tijd, Object.keys(plan), sub.endpoint]);
  if (h.hash === hash && !forceer) return;
  await garminAanvraag(staat.garmin, '/push/abonnement', { methode: 'PUT', body: { abonnement: sub.toJSON(), tijd: h.tijd, dagen: Object.keys(plan) } });
  h.hash = hash;
  delete h.fout;
  bewaar();
}

// Na elke wijziging (vinkje, verplaatsing, pauzeweek...) even wachten en dan bijwerken
let herinneringTimer = null;
function herinneringPlanning() {
  if (!staat.herinnering || !staat.herinnering.aan) return;
  clearTimeout(herinneringTimer);
  herinneringTimer = setTimeout(() => {
    herinneringSync().catch((e) => {
      if (staat.herinnering) staat.herinnering.fout = e.message;
      tekenHerinnering();
    });
  }, 2500);
}

function herinneringBezetting(sub, publiek) {
  const huidig = sub.options && sub.options.applicationServerKey;
  if (!huidig) return false;
  const a = new Uint8Array(huidig), b = b64uNaarBytes(publiek);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

// Haalt een gloednieuw push-abonnement op (het oude wordt eerst afgemeld). Nodig als de pushdienst het oude niet meer kent.
async function herinneringNieuwAbonnement(reg) {
  const r = await garminAanvraag(staat.garmin, '/push/sleutel');
  const { publiek } = await r.json();
  if (!publiek) throw new Error('De Worker gaf geen sleutel terug.');
  const oud = await reg.pushManager.getSubscription();
  if (oud) await oud.unsubscribe().catch(() => {});
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uNaarBytes(publiek) });
}

async function herinneringAanzetten() {
  if (!herinneringOndersteund()) throw new Error('Deze browser kan geen meldingen sturen.');
  if (herinneringIos() && !herinneringAlsApp()) throw new Error('Zet de app eerst op je beginscherm (Deel → Zet op beginscherm) en open hem daar.');
  if (!garminKlaar()) throw new Error('Koppel eerst je Worker bij Garmin hierboven.');
  // Toestemming vragen moet direct na de tik gebeuren
  const toestemming = await Notification.requestPermission();
  if (toestemming !== 'granted') throw new Error('Meldingen zijn niet toegestaan. Zet ze aan in de instellingen van je telefoon of browser.');

  const r = await garminAanvraag(staat.garmin, '/push/sleutel');
  const { publiek } = await r.json();
  if (!publiek) throw new Error('De Worker gaf geen sleutel terug.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !herinneringBezetting(sub, publiek)) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uNaarBytes(publiek) });

  staat.herinnering = { aan: true, tijd: (staat.herinnering && staat.herinnering.tijd) || HERINNERING_STANDAARD };
  bewaar();
  await herinneringSync(true);
}

async function herinneringUitzetten() {
  const tijd = (staat.herinnering && staat.herinnering.tijd) || HERINNERING_STANDAARD;
  const worker = garminKlaar() ? staat.garmin : null; // nu vastleggen: bij ontkoppelen is hij straks weg
  staat.herinnering = { aan: false, tijd };
  bewaar();
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
  } catch (e) { /* niets om af te melden */ }
  if (worker) await garminAanvraag(worker,'/push/abonnement', { methode: 'DELETE' }).catch(() => {});
}

/* ---------- Instellingen in het menu ---------- */

function herinneringStatusTekst() {
  const h = staat.herinnering;
  if (!herinneringOndersteund()) return 'Deze browser kan geen meldingen sturen.';
  if (herinneringIos() && !herinneringAlsApp()) return 'Op een iPhone werkt dit alleen als je de app eerst op je beginscherm zet (Deel → Zet op beginscherm) en hem daar opent.';
  if (!garminKlaar()) return 'Koppel eerst je Worker bij Garmin hierboven. De Worker verstuurt de meldingen.';
  if (h && h.aan) {
    if (h.fout) return `Aan, maar bijwerken mislukte: ${h.fout}`;
    if (typeof Notification !== 'undefined' && Notification.permission === 'denied') return 'Meldingen staan uit in de instellingen van je telefoon of browser.';
    const vandaagTekst = herinneringVandaag();
    return `Aan: op trainingsdagen om ${h.tijd}, als je training nog niet is afgevinkt. ${vandaagTekst ? `Vandaag: ${vandaagTekst}.` : 'Vandaag staat er geen open training.'}`;
  }
  return 'Een melding op trainingsdagen, met de training van vandaag.';
}

function tekenHerinnering() {
  const knop = document.getElementById('herinneringKnop');
  if (!knop) return;
  const h = staat.herinnering;
  const aan = !!(h && h.aan);
  const kan = herinneringOndersteund() && garminKlaar() && !(herinneringIos() && !herinneringAlsApp());
  knop.textContent = aan ? 'Herinnering uitzetten' : 'Herinnering aanzetten';
  knop.disabled = !kan && !aan;
  document.getElementById('herinneringTijdLabel').hidden = !aan;
  document.getElementById('herinneringTest').hidden = !aan;
  document.getElementById('herinneringTijd').value = (h && h.tijd) || HERINNERING_STANDAARD;
  document.getElementById('herinneringStatus').textContent = herinneringStatusTekst();
}

function herinneringMelding(tekst) {
  document.getElementById('herinneringStatus').textContent = tekst;
}

document.getElementById('herinneringKnop').addEventListener('click', async (e) => {
  const knop = e.currentTarget;
  knop.disabled = true;
  try {
    if (staat.herinnering && staat.herinnering.aan) await herinneringUitzetten();
    else {
      herinneringMelding('Bezig met aanzetten…');
      await herinneringAanzetten();
    }
    tekenHerinnering();
  } catch (fout) {
    tekenHerinnering();
    herinneringMelding(fout.message || 'Aanzetten mislukte.');
  } finally {
    knop.disabled = false;
  }
});

document.getElementById('herinneringTijd').addEventListener('change', async (e) => {
  const h = staat.herinnering;
  if (!h || !h.aan || !/^\d{2}:\d{2}$/.test(e.target.value)) return;
  h.tijd = e.target.value;
  bewaar();
  try { await herinneringSync(true); tekenHerinnering(); } catch (fout) { herinneringMelding(fout.message); }
});

document.getElementById('herinneringTest').addEventListener('click', async (e) => {
  const knop = e.currentTarget;
  knop.disabled = true;
  herinneringMelding('Testmelding versturen…');
  try {
    await herinneringSync(true);
    // Het huidige abonnement gaat mee: de Worker test dan precies dit adres en leest niet uit zijn (soms verouderde) opslag
    const reg = await navigator.serviceWorker.ready;
    const testen = async () => garminAanvraag(staat.garmin, '/push/test', { methode: 'POST', body: { abonnement: (await reg.pushManager.getSubscription()).toJSON() } });
    let hersteld = false;
    try {
      await testen();
    } catch (fout) {
      // 404/410: de pushdienst kent dit abonnement niet meer. Nieuw abonnement nemen, doorgeven en nog één keer proberen.
      if (!/fout (404|410)/.test(fout.message || '')) throw fout;
      await herinneringNieuwAbonnement(reg);
      await herinneringSync(true);
      await testen();
      hersteld = true;
    }
    const vandaagTekst = herinneringVandaag();
    herinneringMelding(`${hersteld ? 'Je telefoon was niet meer aangemeld en is nu opnieuw aangemeld. ' : ''}Testmelding verstuurd. ${vandaagTekst ? `Daarin staat: ${vandaagTekst}.` : 'Vandaag staat er geen open training, dus je krijgt de eerstvolgende te zien.'}`);
  } catch (fout) {
    herinneringMelding(fout.message || 'Versturen mislukte.');
  } finally {
    knop.disabled = false;
  }
});
