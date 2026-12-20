'use strict';

/*
 *  - het weer bij de volgende training (Open-Meteo, gratis en zonder account; alleen de plaatsnaam gaat mee)
 *  - het tabblad Race: aftellen naar de wedstrijd
 *  - de routekaart met al je gelopen routes
 */

/* ---------- Weer ---------- */

const WEER_OPSLAG = 'hardloopschema-weer';
const WEER_VERS = 3 * 3600 * 1000;
const WEER_DAGEN = 16; // zo ver vooruit geeft Open-Meteo een verwachting

let weerData = null; // { plek, op, dagen: { 'JJJJ-MM-DD': {...} } }
let weerBezig = false;
let weerPoging = 0;
try { weerData = JSON.parse(localStorage.getItem(WEER_OPSLAG)); } catch (e) { /* niets bewaard */ }

async function weerHalen() {
  const p = plek();
  if (!p || weerBezig) return;
  const vers = weerData && weerData.plek === p && Date.now() - weerData.op < WEER_VERS;
  if (vers || Date.now() - weerPoging < 60000) return;
  weerBezig = true;
  weerPoging = Date.now();
  try {
    const geo = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(p)}&count=1&language=nl`)).json();
    const g = geo.results && geo.results[0];
    if (!g) throw new Error('plaats niet gevonden');
    const r = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${g.latitude.toFixed(2)}&longitude=${g.longitude.toFixed(2)}`
      + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max'
      + `&timezone=Europe%2FAmsterdam&forecast_days=${WEER_DAGEN}`)).json();
    const d = r.daily;
    const dagen = {};
    d.time.forEach((t, i) => {
      dagen[t] = { code: d.weather_code[i], max: d.temperature_2m_max[i], min: d.temperature_2m_min[i], regen: d.precipitation_probability_max[i], wind: d.wind_speed_10m_max[i] };
    });
    weerData = { plek: p, op: Date.now(), dagen };
    try { localStorage.setItem(WEER_OPSLAG, JSON.stringify(weerData)); } catch (e) { /* dan alleen voor nu */ }
    if (ui.pagina === 'home') tekenHome();
  } catch (e) {
    // Geen verbinding of onbekende plaats: het weerblok laat dat zien
    if (ui.pagina === 'home') tekenHome();
  } finally {
    weerBezig = false;
  }
}

function weerSoort(code) {
  if (code === 0) return ['sun', 'Zonnig'];
  if (code <= 2) return ['cloudSun', 'Half bewolkt'];
  if (code === 3) return ['cloud', 'Bewolkt'];
  if (code <= 48) return ['fog', 'Mist'];
  if (code <= 67 || (code >= 80 && code <= 82)) return ['rain', 'Regen'];
  if (code <= 86) return ['snow', 'Sneeuw'];
  return ['zap', 'Onweer'];
}

function weerAdvies(w) {
  if (w.code >= 95) return 'Onweer verwacht: verschuif je training als het kan.';
  if ((w.code >= 71 && w.code <= 77) || (w.min <= 0)) return 'Kans op gladheid. Kies verharde, verlichte paden en draag handschoenen.';
  if (w.wind >= 35) return 'Harde wind: begin tegen de wind in, dan heb je hem op de terugweg mee.';
  if (w.regen >= 60) return 'Grote kans op regen: neem een licht jasje en een pet mee.';
  if (w.max >= 23) return 'Warm: loop wat rustiger en drink vooraf goed.';
  if (w.max <= 6) return 'Koud: laagjes, handschoenen en even goed warmlopen.';
  return 'Prima loopweer.';
}

function weerBlok(v) {
  if (!v || !plek()) return '';
  weerHalen();
  const blok = (inhoud) => `<div class="weer kaart">${inhoud}</div>`;
  const wanneer = v.datum === vandaag ? 'Weer vandaag' : `Weer ${kort(v.datum)}`;
  const w = weerData && weerData.plek === plek() && weerData.dagen[isoVanNr(v.datum)];
  if (!w || w.max === null || w.min === null) {
    const reden = v.datum - vandaag >= WEER_DAGEN ? `De verwachting verschijnt ${WEER_DAGEN} dagen van tevoren.`
      : weerBezig ? 'Verwachting ophalen…' : 'Nu geen verwachting beschikbaar.';
    return blok(`<span class="label">${ico('cloudSun')}${wanneer} · ${esc(plek())}</span><p class="sub">${reden}</p>`);
  }
  const [icoon, naam] = weerSoort(w.code);
  return blok(`<span class="label">${wanneer} · ${esc(plek())}</span>
    <div class="weer-rij">${ico(icoon)}
      <strong>${Math.round(w.max)}°<small> / ${Math.round(w.min)}°</small></strong>
      <span>${naam}<br>${w.regen ?? 0}% regen · wind ${Math.round(w.wind)} km/u</span>
    </div>
    <p class="weer-advies">${weerAdvies(w)}</p>`);
}

/* ---------- Tabblad Race ---------- */

const PAKLIJST = [
  'Startbewijs / startnummer', 'Ingelopen schoenen', 'Sokken en kleding die je al kent', 'Sporthorloge opgeladen',
  'Gels of sportdrank die je hebt geoefend', 'Vaseline tegen schuren', 'Warme kleding voor na de finish', 'Reis en parkeren geregeld',
];

function tekenRace() {
  const w = schema.wedstrijd;
  const dagen = race - vandaag;
  const afstand = wedstrijdKm();
  const v = voorspelling(vandaag, afstand);
  const lijst = alle();
  const rest = lijst.filter((x) => !isKlaar(x) && x.datum >= vandaag && x.t.soort !== 'wedstrijd');
  const lange = lijst.filter((x) => x.t.soort === 'lang');
  const piek = lange.length ? Math.max(...lange.map((x) => x.t.km)) : 0;
  const gedaanLang = Math.max(0, ...lijst.filter((x) => loopKm(x) > 0 && x.t.soort !== 'wedstrijd').map(loopKm));
  const pct = klem((vandaag - start) / (race - start), 0, 1) * 100;

  const groot = dagen > 0 ? `<p class="rd-getal">${dagen}</p><p class="rd-eenheid">${dagen === 1 ? 'dag' : 'dagen'} te gaan</p>
      <p class="sub">${dagen >= 7 ? `dat is ${Math.floor(dagen / 7)} ${Math.floor(dagen / 7) === 1 ? 'week' : 'weken'}${dagen % 7 ? ` en ${dagen % 7} ${dagen % 7 === 1 ? 'dag' : 'dagen'}` : ''}` : 'de laatste week: rustig aan'}</p>`
    : dagen === 0 ? '<p class="rd-getal">Nu</p><p class="rd-eenheid">Vandaag is de dag. Succes!</p>'
    : '<p class="rd-getal">✓</p><p class="rd-eenheid">De wedstrijd is geweest</p>';

  const punten = [5, 10, 15, 20].filter((k) => k < afstand - 0.5).concat(afstand);
  const tussentijden = v ? punten.map((k) => `<li><span class="rc-tekst"><span class="rc-label">${k === afstand ? 'Finish' : `${k} km`}</span></span><strong class="rc-waarde">${klok(v.tempo * k)}</strong></li>`).join('') : '';
  const paklijst = staat.paklijst || [];

  $('view-race').innerHTML = `
    ${paginaKop(esc(w.naam), `${esc(w.afstand)} · ${lang(race)} ${jaar(race)}`, 61)}
    <div class="race-raster">
      <section class="rd-held donker blauw" aria-label="Aftellen">
        <div class="kunst" aria-hidden="true">${bergen(99, { top: 0.2, onder: 0.55 })}</div>
        <div class="rd-inhoud">${groot}
          <div class="tb-spoor" aria-hidden="true"><span class="tb-vul" style="width:${pct}%"></span><span class="tb-loper" style="left:${pct}%"></span></div>
          <div class="tb-labels"><span>Start ${kort(start, false)}</span><span>${kort(race, false)}</span></div>
          ${staat.ontwerp === 'modular' ? '<button type="button" class="rd-details" data-race-details>Bekijk details</button>' : ''}
        </div>
      </section>

      <div class="tegels">
        ${tegel('circleCheck', 'Nog te doen', String(rest.length), 'trainingen')}
        ${tegel('route', 'Nog te lopen', getal(som(rest, (x) => x.t.km), 0), 'km', true)}
        ${tegel('mountain', 'Jouw langste', gedaanLang ? getal(gedaanLang) : '–', gedaanLang ? 'km' : '')}
        ${tegel('target', 'Piek in schema', getal(piek), 'km')}
      </div>

      ${staat.ontwerp === 'modular' ? (() => {
        const tot = lijst.filter((x) => x.t.soort !== 'wedstrijd').length || 1;
        const klaar = lijst.filter((x) => x.t.soort !== 'wedstrijd' && isKlaar(x)).length;
        const pr = Math.round((klaar / tot) * 100), omtrek = 2 * Math.PI * 30;
        return `<section class="kaart rm-voorbereiding" aria-label="Voorbereiding">
          <svg viewBox="0 0 72 72" width="72" height="72" aria-hidden="true"><circle cx="36" cy="36" r="30" fill="none" stroke="var(--rand)" stroke-width="7"/>${pr ? `<circle cx="36" cy="36" r="30" fill="none" stroke="#E53935" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(omtrek * pr / 100).toFixed(1)} ${omtrek.toFixed(1)}" transform="rotate(-90 36 36)"/>` : ''}</svg>
          <div><h2>Voorbereiding</h2><p class="sub">${klaar} van ${tot} trainingen gedaan</p></div><strong>${pr}%</strong></section>`;
      })() : ''}

      <section class="kaart grafiek-kaart" aria-label="Verwachte eindtijd">
        <div class="gk-kop"><h2>Verwachte eindtijd</h2><span class="sub">${v ? `${tempoTekst(v.tempo)} /km` : ''}</span></div>
        ${v ? `<p class="rv-tijd">${klok(v.tijd)}</p>
          <h3 class="sectietitel">Tussentijden bij een gelijk tempo</h3>
          <ul class="records">${tussentijden}</ul>`
          : '<p class="leeg">Vul bij een training van minimaal 3 km je km en tijd in voor een verwachting.</p>'}
      </section>

      <section class="kaart grafiek-kaart" aria-label="Raceplan">
        <div class="gk-kop"><h2>Raceplan</h2></div>
        <ol class="uitleg-stappen">
          <li><strong>Avond ervoor.</strong> Eet wat je gewend bent met genoeg koolhydraten, leg je spullen klaar en ga op tijd slapen.</li>
          <li><strong>Ontbijt.</strong> 2 à 3 uur voor de start, niets nieuws.</li>
          <li><strong>Warming-up.</strong> 10 minuten rustig en een paar korte versnellingen.</li>
          <li><strong>Eerste 5 km.</strong> Houd je in: liever iets langzamer dan je doeltempo.</li>
          <li><strong>Onderweg.</strong> Neem water bij de posten en je gel voordat je hem nodig hebt.</li>
          <li><strong>Laatste 5 km.</strong> Heb je over, dan mag het nu sneller.</li>
        </ol>
      </section>

      <section class="kaart grafiek-kaart" aria-label="Paklijst">
        <div class="gk-kop"><h2>Paklijst</h2><span class="sub">${paklijst.length} van ${PAKLIJST.length}</span></div>
        <ul class="paklijst">${PAKLIJST.map((p) => `<li><label><input type="checkbox" data-pak="${esc(p)}"${paklijst.includes(p) ? ' checked' : ''}><span>${esc(p)}</span></label></li>`).join('')}</ul>
      </section>
    </div>`;
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-race-details]')) return;
  const doel = document.querySelector('#view-race [aria-label="Verwachte eindtijd"]');
  if (doel) doel.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

document.addEventListener('change', (e) => {
  const item = e.target.dataset && e.target.dataset.pak;
  if (!item) return;
  const lijst = (staat.paklijst || []).filter((p) => p !== item);
  if (e.target.checked) lijst.push(item);
  staat.paklijst = lijst;
  bewaar();
  tekenRace();
});

/* ---------- Routekaart ---------- */

// Alle routes over elkaar, op dezelfde schaal en plek. Lopen ver van je gewone gebied (vakantie) blijven weg.
function routeKaart() {
  const routes = alle().map((x) => garminRoute(garminAct(x.id))).filter((r) => r && r.length > 1);
  const kop = (sub) => `<div class="gk-kop"><h2>Routekaart</h2><span class="sub">${sub}</span></div>`;
  if (!routes.length) {
    return `<section class="kaart grafiek-kaart routekaart" aria-label="Routekaart">${kop('')}
      <p class="leeg">Hier komen al je gelopen routes over elkaar te staan. Daarvoor moet Garmin gekoppeld zijn (Instellingen → Garmin) en je lopen moeten gps hebben.</p></section>`;
  }
  const mediaan = (l) => l.slice().sort((a, b) => a - b)[Math.floor(l.length / 2)];
  const lat0 = mediaan(routes.map((r) => r[0][0])), lon0 = mediaan(routes.map((r) => r[0][1]));
  const kx = Math.cos((lat0 / 1e5) * Math.PI / 180);
  const dichtbij = routes.filter((r) => Math.hypot(r[0][0] - lat0, (r[0][1] - lon0) * kx) < 15000); // ongeveer 17 km
  const lijnen = dichtbij.map((r) => r.map((p) => [p[1] * kx, -p[0]]));
  const xs = lijnen.flatMap((l) => l.map((p) => p[0])), ys = lijnen.flatMap((l) => l.map((p) => p[1]));
  const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs), maxY = Math.max(...ys);
  const b = Math.max(maxX - minX, maxY - minY) || 1;
  const f = 92 / b;
  const ox = (100 - (maxX - minX) * f) / 2, oy = (100 - (maxY - minY) * f) / 2;
  const paden = lijnen.map((l, i) => `<path class="${i === lijnen.length - 1 ? 'laatste' : ''}" d="${l.map(([x, y], j) => `${j ? 'L' : 'M'}${(ox + (x - minX) * f).toFixed(2)} ${(oy + (y - minY) * f).toFixed(2)}`).join('')}"/>`).join('');
  const weg = routes.length - dichtbij.length;
  return `<section class="kaart grafiek-kaart routekaart donker" aria-label="Routekaart">
    ${kop(`${dichtbij.length} ${dichtbij.length === 1 ? 'route' : 'routes'}`)}
    <svg viewBox="0 0 100 100" role="img" aria-label="Al je gelopen routes over elkaar">${paden}</svg>
    <p class="sub">Hoe feller, hoe vaker je daar liep. De lichtste lijn is je nieuwste loop.${weg ? ` ${weg} ${weg === 1 ? 'route' : 'routes'} ver hiervandaan niet getoond.` : ''}</p>
  </section>`;
}
