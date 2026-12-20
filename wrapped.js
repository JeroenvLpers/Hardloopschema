'use strict';

/*
 * Extra's die op de rest van de app bouwen:
 *  - route tekenen (minimalistische lijn, zoals Strava)
 *  - badges en mijlpalen
 *  - hartslag (zones en trend) uit je Garmin-lopen
 *  - het weekoverzicht in 'Wrapped'-stijl
 * Alleen functies, geen code die direct draait: app.js laadt na dit bestand en roept ze aan.
 */

/* ---------- Route tekenen ---------- */

/*
 * route: [[lat, lon], ...] in 0,00001 graad (zie fitRoute in fit.js).
 * Geeft een <svg> die in een vierkant past, met noord boven. Kleur = currentColor.
 * Het beginpunt is een bolletje, het eindpunt een ring.
 */
function routeSvg(route, { dikte = 2, animeer = false, klasse = '' } = {}) {
  if (!route || route.length < 2) return '';
  const midLat = route.reduce((s, p) => s + p[0], 0) / route.length / 1e5;
  const kx = Math.cos((midLat * Math.PI) / 180);
  const pts = route.map((p) => [(p[1] / 1e5) * kx, -p[0] / 1e5]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const b = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1e-6;
  const rand = 12, f = (100 - 2 * rand) / b;
  const ox = (100 - (Math.max(...xs) - minX) * f) / 2, oy = (100 - (Math.max(...ys) - minY) * f) / 2;
  const xy = pts.map(([x, y]) => [ox + (x - minX) * f, oy + (y - minY) * f]);
  const d = xy.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
  const [bx, by] = xy[0], [ex, ey] = xy[xy.length - 1];
  return `<svg class="route-svg${animeer ? ' teken' : ''}${klasse ? ' ' + klasse : ''}" viewBox="0 0 100 100" role="img" aria-label="Route van je loop">
    <path d="${d}" pathLength="1" fill="none" stroke="currentColor" stroke-width="${dikte}" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${dikte * 1.5}" fill="currentColor"/>
    <circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="${dikte * 1.9}" fill="none" stroke="currentColor" stroke-width="${dikte * 0.8}"/>
  </svg>`;
}

/* ---------- Hartslag ---------- */

// Geschatte maximale hartslag: de hoogste die een van je lopen liet zien (0 zonder Garmin-data)
function maxHartslag() {
  const g = staat.garmin;
  if (!g || !g.acts) return 0;
  return Math.max(0, ...Object.values(g.acts).map((a) => a.maxHr || 0));
}

// Zones als deel van je maximale hartslag
const HR_ZONES = [
  { label: 'Z1 herstel', tot: 0.6 },
  { label: 'Z2 rustig', tot: 0.7 },
  { label: 'Z3 duur', tot: 0.8 },
  { label: 'Z4 tempo', tot: 0.9 },
  { label: 'Z5 max', tot: Infinity },
];

// Seconden per zone uit een of meer hartslagverdelingen (hokjes van 5 slagen/min vanaf 60)
function hrZoneTijden(histogrammen) {
  const grenzen = hrGrenzen(); // zie hartslag.js
  const uit = HR_ZONES.map(() => 0);
  for (const h of histogrammen) {
    h.forEach((sec, i) => {
      if (!sec) return;
      const z = grenzen.findIndex((g) => 62.5 + 5 * i < g);
      uit[z < 0 ? 4 : z] += sec;
    });
  }
  return uit;
}

function hrZoneVerdeling(histogrammen) {
  if (!hrGrenzen() || !histogrammen.length) return '';
  const tijden = hrZoneTijden(histogrammen);
  const totaal = som(tijden, (s) => s);
  if (!totaal) return '';
  return verdeling(HR_ZONES.map((z, i) => ({ label: z.label, pct: (tijden[i] / totaal) * 100 })));
}

// Rustige lopen met Garmin-hartslag, oud naar nieuw: slagen per km/u (lager = efficiënter)
function hrEfficientie() {
  return alle().map((x) => ({ x, a: garminAct(x.id) }))
    .filter((e) => e.a && e.a.hr > 0 && e.a.snelheid > 0 && ['rustig', 'lang'].includes(e.x.t.soort))
    .map((e) => ({ datum: e.x.datum, waarde: e.a.hr / (e.a.snelheid * 3.6) }));
}

function hartslagKaart() {
  const runs = alle().map((x) => ({ x, a: garminAct(x.id) })).filter((e) => e.a && e.a.hr > 0 && e.x.datum <= vandaag);
  if (!runs.length) return '';
  const max = maxHartslag();
  const recent = runs.filter((e) => e.x.datum > vandaag - VENSTER);
  const bron = recent.length ? recent : runs;
  const totSec = som(bron, (e) => e.a.duur || 0);
  const gem = totSec ? som(bron, (e) => e.a.hr * (e.a.duur || 0)) / totSec : 0;
  const zones = hrZoneVerdeling(bron.map((e) => garminHartslag(e.a)).filter(Boolean));

  const eff = hrEfficientie();
  let trend = '<p class="leeg">Na een paar rustige lopen zie je hier of je hartslag bij hetzelfde tempo daalt.</p>';
  if (eff.length >= 3) {
    const n = Math.max(1, Math.floor(eff.length / 3));
    const gemiddeld = (lijst) => som(lijst, (e) => e.waarde) / lijst.length;
    const eerst = gemiddeld(eff.slice(0, n)), laatst = gemiddeld(eff.slice(-n));
    const pct = ((laatst - eerst) / eerst) * 100;
    const van = eff[0].datum, tot = eff[eff.length - 1].datum;
    const punten = eff.map((e) => [tot === van ? 0 : (e.datum - van) / (tot - van), e.waarde]);
    trend = `${lijnGrafiek([{ punten, soort: 'hoofd' }], { hoogte: 90, omgekeerd: true })}
      <p class="uitleg-tekst">${Math.abs(pct) < 1 ? 'Bij je rustige lopen is je hartslag bij hetzelfde tempo gelijk gebleven.'
        : `Bij je rustige lopen is je hartslag bij hetzelfde tempo <strong>${getal(Math.abs(pct), 1)}% ${pct < 0 ? 'lager' : 'hoger'}</strong> dan in het begin.${pct < 0 ? ' Dat is een teken dat je conditie groeit.' : ''}`}</p>`;
  }

  return `<section class="kaart grafiek-kaart" aria-label="Hartslag">
    <div class="gk-kop"><h2>Hartslag</h2><span class="sub">uit Garmin</span></div>
    <div class="rv-cijfers hr-cijfers">
      <div><span class="label">${ico('activity')}Gemiddeld</span><strong>${Math.round(gem)}<small> /min</small></strong></div>
      <div><span class="label">${ico('zap')}Hoogst gemeten</span><strong>${max ? Math.round(max) : '–'}<small> /min</small></strong></div>
    </div>
    ${zones ? `<h3 class="sectietitel hr-titel">Tijd per zone · ${recent.length ? 'laatste 4 weken' : 'alle lopen'}</h3>${zones}
      <p class="sub">Zones op basis van een maximum van ${hrProfiel().max} (${hrProfiel().bron}). Aanpassen kan in Instellingen.</p>` : ''}
    <h3 class="sectietitel hr-titel">Hartslag bij rustig tempo</h3>
    ${trend}
  </section>`;
}

// Hartslagzones van één loop, voor in het trainingsdetail
function hrBlok(a) {
  const h = garminHartslag(a);
  const zones = h ? hrZoneVerdeling([h]) : '';
  return zones ? `<h4 class="label hr-titel">${ico('activity')}Tijd per hartslagzone</h4>${zones}` : '';
}

/* ---------- Badges en mijlpalen ---------- */

/*
 * Elke badge: { id, icoon, titel, tekst, waarde, doel, datum }.
 * 'datum' is de dag waarop je hem haalde (als dat bekend is). Behaald = waarde >= doel.
 */
function badges() {
  const lijst = alle();
  const gelopen = lijst.filter((x) => loopKm(x) > 0);
  const klaar = lijst.filter(isKlaar);

  let cum = 0;
  const cumDatum = {};
  for (const x of gelopen) {
    const voor = cum;
    cum = Math.round((cum + loopKm(x)) * 1000) / 1000; // anders telt 10,2 + 21,9 + 17,9 net geen 50
    for (const t of [25, 50, 100, 200, 300]) if (voor < t && cum >= t) cumDatum[t] = x.datum;
  }
  const langste = Math.max(0, ...gelopen.map(loopKm));
  const eerstOver = (drempel) => { const x = gelopen.find((y) => loopKm(y) >= drempel); return x && x.datum; };
  const snel = gelopen.filter((x) => invoerKm(x) >= 5 && loopSec(x) > 0 && loopSec(x) / invoerKm(x) < 360);
  const volleWeken = schema.weken.map((_, c) => trainingenVan(c)).filter((it) => it.length && it.every(isKlaar));
  const reeksMax = reeks().langste;
  const racedag = lijst.find((x) => x.t.soort === 'wedstrijd' && isKlaar(x));
  const pctKlaar = lijst.length ? (klaar.length / lijst.length) * 100 : 0;

  const b = (id, icoon, titel, tekst, waarde, doel, datum) => ({ id, icoon, titel, tekst, waarde, doel, datum: datum || null });
  return [
    b('eerste', 'footprints', 'Eerste stap', 'Je eerste loop in het schema', gelopen.length, 1, gelopen[0] && gelopen[0].datum),
    b('km25', 'route', '25 km', 'Samen 25 km gelopen', cum, 25, cumDatum[25]),
    b('km50', 'route', '50 km', 'Samen 50 km gelopen', cum, 50, cumDatum[50]),
    b('km100', 'route', '100 km', 'Samen 100 km gelopen', cum, 100, cumDatum[100]),
    b('km200', 'route', '200 km', 'Samen 200 km gelopen', cum, 200, cumDatum[200]),
    b('km300', 'route', '300 km', 'Samen 300 km gelopen', cum, 300, cumDatum[300]),
    b('lang10', 'mountain', 'Eerste 10 km', 'Een loop van 10 km of meer', langste, 10, eerstOver(10)),
    b('lang15', 'mountain', 'Eerste 15 km', 'Een loop van 15 km of meer', langste, 15, eerstOver(15)),
    b('lang20', 'mountain', 'Eerste 20 km', 'Een loop van 20 km of meer', langste, 20, eerstOver(20)),
    b('snel', 'zap', 'Onder 6:00', '5 km of meer onder 6:00 /km', snel.length, 1, snel[0] && snel[0].datum),
    b('reeks5', 'flame', 'Reeks van 5', '5 trainingen op rij voltooid', reeksMax, 5),
    b('reeks15', 'flame', 'Reeks van 15', '15 trainingen op rij voltooid', reeksMax, 15),
    b('week1', 'circleCheck', 'Volle week', 'Alle trainingen van een week gedaan', volleWeken.length, 1),
    b('week5', 'circleCheck', 'Vijf volle weken', 'Vijf weken met alle trainingen gedaan', volleWeken.length, 5),
    b('half', 'target', 'Halverwege', 'De helft van je trainingen voltooid', pctKlaar, 50),
    b('race', 'trophy', 'Gefinisht', `${schema.wedstrijd.naam} uitgelopen`, racedag ? 1 : 0, 1, racedag && racedag.datum),
  ].map((x) => ({ ...x, behaald: x.waarde >= x.doel }));
}

// Volgorde van minst naar meest bijzonder: bij meerdere nieuwe badges tegelijk komt de kleinste eerst en de grootste prestatie als laatste
const BADGE_RANG = ['eerste', 'week1', 'reeks5', 'km25', 'lang10', 'snel', 'lang15', 'km50', 'lang20', 'half', 'km100', 'reeks15', 'week5', 'km200', 'km300', 'race'];
const badgeRang = (b) => { const i = BADGE_RANG.indexOf(b.id); return i < 0 ? BADGE_RANG.length : i; };

const behaaldeBadges = () => badges().filter((x) => x.behaald).map((x) => x.id);

function badgeKaart() {
  const lijst = badges().sort((a, b) => Number(b.behaald) - Number(a.behaald)); // behaalde eerst (sort is stabiel)
  const n = lijst.filter((x) => x.behaald).length;
  const waardeTekst = (x) => `${Math.round(Math.min(x.waarde, x.doel))} / ${x.doel}`;
  const rij = (x) => `<li class="badge${x.behaald ? ' behaald' : ''}" title="${esc(x.tekst)}">
    <span class="badge-ico">${ico(x.icoon)}</span>
    <span class="badge-tekst"><strong>${esc(x.titel)}</strong>
      <span>${x.behaald ? (x.datum ? kort(x.datum, false) : 'Behaald') : x.id === 'half' ? `${Math.round(x.waarde)}%` : waardeTekst(x)}</span></span>
    ${x.behaald ? '' : `<span class="badge-balk" aria-hidden="true"><i style="width:${Math.min(100, (x.waarde / x.doel) * 100).toFixed(0)}%"></i></span>`}
  </li>`;
  return `<section class="kaart grafiek-kaart" aria-label="Badges">
    <div class="gk-kop"><h2>Badges</h2><span class="sub">${n} van ${lijst.length} behaald</span></div>
    <ul class="badges">${lijst.map(rij).join('')}</ul>
  </section>`;
}

/* ---------- Weekoverzicht in Wrapped-stijl ---------- */

// Een weekoverzicht kan als er een loop in staat. De huidige week pas op zondag,
// en dan pas nadat de training van zondag (als die er is) gedaan is.
function wrappedBeschikbaar(w) {
  if (w < 0 || w > huidigeWeek()) return false;
  if (w === huidigeWeek() && vandaag <= race) {
    const zondag = start + w * 7 + 6;
    if (vandaag < zondag) return false;
    if (alle().some((x) => x.datum === zondag && !isKlaar(x))) return false;
  }
  return trainingenVan(w).some((x) => loopKm(x) > 0);
}

// Banner bovenaan Home: op zondag voor deze week, op ma t/m wo nog voor de vorige week
function wrappedBanner() {
  const nu = huidigeWeek();
  let w = null;
  if (weekdag(vandaag) === 6 && wrappedBeschikbaar(nu)) w = nu;
  else if (weekdag(vandaag) <= 2 && nu > 0 && wrappedBeschikbaar(nu - 1)) w = nu - 1;
  if (w === null || (staat.wrappedGezien || {})[w]) return '';
  const c = cijfers(start + w * 7, start + w * 7 + 6);
  return `<button class="wrap-banner" type="button" data-wrapped="${w}">
    <span class="wb-ico">${ico('zap')}</span>
    <span class="wb-tekst"><strong>Weekoverzicht beschikbaar</strong><span>Week ${w + 1} · ${km(c.afstand)} gelopen</span></span>
    <span class="wb-pijl">${ico('arrowRight')}</span>
  </button>`;
}

// Hoogtepunten van de week: nieuwe records eerst, dan de mooiste prestaties
function weekHoogtepunten(items) {
  const gl = items.filter((x) => loopKm(x) > 0);
  if (!gl.length) return [];
  const rec = records();
  // Een record telt alleen als je eerder (in vorige weken) al lopen had om mee te vergelijken
  const weekBegin = items[0].datum - weekdag(items[0].datum);
  const eerder = () => alle().some((y) => y.datum < weekBegin && loopKm(y) > 0);
  const uit = [];
  const metGarmin = gl.map((x) => ({ x, a: garminAct(x.id) })).filter((e) => e.a);
  const beste = (meter) => metGarmin.filter((e) => garminBeste(e.a, meter) > 0).sort((p, q) => garminBeste(p.a, meter) - garminBeste(q.a, meter))[0];

  const m10 = beste(10000);
  if (m10) uit.push({ icoon: 'target', label: 'Beste 10 km', waarde: klok(garminBeste(m10.a, 10000)), sub: `${tempoTekst(garminBeste(m10.a, 10000) / 10)} /km`, pr: rec.beste10 && rec.beste10.x.id === m10.x.id && eerder(m10.x), rang: 1 });
  const m5 = beste(5000);
  if (m5) uit.push({ icoon: 'target', label: 'Beste 5 km', waarde: klok(garminBeste(m5.a, 5000)), sub: `${tempoTekst(garminBeste(m5.a, 5000) / 5)} /km`, pr: rec.beste5 && rec.beste5.x.id === m5.x.id && eerder(m5.x), rang: 2 });
  const m1 = beste(1000);
  if (m1) uit.push({ icoon: 'timer', label: 'Snelste kilometer', waarde: `${tempoTekst(garminBeste(m1.a, 1000))}`, sub: 'per km', pr: rec.besteKm && rec.besteKm.x.id === m1.x.id && eerder(m1.x), rang: 3 });
  const lang = gl.reduce((p, q) => (loopKm(q) > loopKm(p) ? q : p), gl[0]);
  uit.push({ icoon: 'mountain', label: 'Langste loop', waarde: km(loopKm(lang)), sub: `${kort(lang.datum)} · ${titelVan(lang)}`, pr: !!rec.langste && rec.langste.id === lang.id && eerder(lang), rang: 4 });
  const snelsteLoop = gl.filter((x) => invoerKm(x) >= 3 && topTempo(x)).sort((p, q) => topTempo(p).sec - topTempo(q).sec)[0];
  if (snelsteLoop) uit.push({ icoon: 'zap', label: 'Snelste tempo', waarde: tempoTekst(topTempo(snelsteLoop).sec), sub: `per km · ${titelVan(snelsteLoop)}`, pr: !!rec.snelste && rec.snelste.id === snelsteLoop.id && eerder(snelsteLoop), rang: 5 });
  return uit.sort((p, q) => (Number(!!q.pr) - Number(!!p.pr)) || p.rang - q.rang).slice(0, 3);
}

// Alle gegevens voor het overzicht van kalenderweek w
function weekData(w) {
  const ma = start + w * 7, zo = ma + 6;
  const c = cijfers(ma, zo);
  const vorige = w > 0 ? cijfers(ma - 7, zo - 7) : null;
  const gl = c.lijst.filter((x) => loopKm(x) > 0);
  const metHr = gl.map((x) => garminGekoppeld(x.id)).filter((a) => a && a.hr > 0);
  const hrSec = som(metHr, (a) => a.duur || 0);
  const routes = gl.map((x) => ({ x, route: garminRoute(garminGekoppeld(x.id)) })).filter((e) => e.route)
    .sort((p, q) => loopKm(q.x) - loopKm(p.x));
  const volgende = w + 1 < schema.weken.length ? trainingenVan(w + 1) : null;
  return {
    w, ma, zo, c, vorige, routes,
    hoogtepunten: weekHoogtepunten(c.lijst),
    hr: hrSec ? som(metHr, (a) => a.hr * (a.duur || 0)) / hrSec : 0,
    maxHr: Math.max(0, ...metHr.map((a) => a.maxHr || 0)),
    nieuweBadges: badges().filter((x) => x.behaald && x.datum && x.datum >= ma && x.datum <= zo),
    reeks: reeks().huidig,
    volgende,
  };
}

// Verschil met vorige week als korte zin, bijv. '+3,2 km t.o.v. vorige week'
function weekVerschil(nu, eerder, eenheid) {
  if (!(eerder > 0) || !(nu > 0)) return '';
  const v = nu - eerder;
  if (Math.abs(v) < 0.05) return `Even veel als vorige week`;
  return `${v > 0 ? '+' : '−'}${getal(Math.abs(v), 1)} ${eenheid} t.o.v. vorige week`;
}

function wrappedSlides(d) {
  const { c, vorige } = d;
  const lijst = c.lijst;
  const pct = c.geplandKm ? Math.round((c.afstand / c.geplandKm) * 100) : 0;
  const slide = (kleuren, inhoud) => `<section class="wrap-slide" style="--w1:${kleuren[0]};--w2:${kleuren[1]};--wt:${kleuren[2] || '#fff'};--wv:${kleuren[3] || 'rgba(255,255,255,.12)'}">${inhoud}</section>`;
  const uit = [];

  const zin = c.klaar === lijst.length && lijst.length ? 'Alle trainingen gedaan. Wat een week.'
    : c.klaar ? `${c.klaar} van ${lijst.length} trainingen gedaan. Dit is je week.` : 'Dit is wat je deze week deed.';
  uit.push(slide(['#2457B8', '#0A1F52'], `
    <p class="w-label">Weekoverzicht</p>
    <h2 class="w-groot">Week ${d.w + 1}</h2>
    <p class="w-sub">${kort(d.ma, false)} – ${kort(d.zo, false)}</p>
    <p class="w-tekst">${zin}</p>`));

  uit.push(slide(['#C8F169', '#7ED957', '#0E1A06', 'rgba(14,26,6,.08)'], `
    <p class="w-label">Je liep</p>
    <p class="w-getal" data-telop="${c.afstand}" data-dec="1">0</p>
    <p class="w-eenheid">kilometer</p>
    <div class="w-balk" aria-hidden="true"><i style="--b:${Math.min(100, pct)}%"></i></div>
    <p class="w-tekst">${pct}% van je plan van ${km(c.geplandKm)}</p>
    ${vorige ? `<p class="w-pil">${weekVerschil(c.afstand, vorige.afstand, 'km') || 'Je eerste weken samen'}</p>` : ''}`));

  if (c.tempo) {
    const tv = vorige && vorige.tempo ? c.tempo - vorige.tempo : 0;
    uit.push(slide(['#7B5CFF', '#3A1FB5'], `
      <p class="w-label">Je gemiddelde tempo</p>
      <p class="w-getal">${tempoTekst(c.tempo)}</p>
      <p class="w-eenheid">per kilometer</p>
      ${Math.abs(tv) >= 1 ? `<p class="w-pil">${Math.round(Math.abs(tv))} sec ${tv < 0 ? 'sneller' : 'langzamer'} dan vorige week</p>` : ''}
      <div class="w-duo">
        <div><strong>${duur(c.tijd)}</strong><span>onderweg</span></div>
        ${d.hr ? `<div><strong>${Math.round(d.hr)}</strong><span>gem. hartslag</span></div>` : `<div><strong>${km(c.langste)}</strong><span>langste loop</span></div>`}
      </div>`));
  }

  if (d.hoogtepunten.length) {
    const [top, ...rest] = d.hoogtepunten;
    uit.push(slide(['#FF5A4D', '#B3235B'], `
      <p class="w-label">${top.pr ? 'Nieuw record' : 'Hoogtepunt van de week'}</p>
      <p class="w-ico-groot">${ico(top.icoon)}</p>
      <p class="w-getal w-getal-m">${esc(top.waarde)}</p>
      <p class="w-eenheid">${esc(top.label)}</p>
      <p class="w-tekst">${esc(top.sub)}</p>
      ${rest.length ? `<ul class="w-lijst">${rest.map((r) => `<li><span>${ico(r.icoon)}${esc(r.label)}${r.pr ? ' <em>record</em>' : ''}</span><strong>${esc(r.waarde)}</strong></li>`).join('')}</ul>` : ''}`));
  }

  if (d.routes.length) {
    const hoofd = d.routes[0];
    const rest = d.routes.slice(1, 5);
    uit.push(slide(['#16181D', '#0B0C0F', '#F4F4F2', 'rgba(255,255,255,.04)'], `
      <p class="w-label">Je route</p>
      <div class="w-route">${routeSvg(hoofd.route, { dikte: 1.6, animeer: true })}</div>
      <p class="w-eenheid">${esc(titelVan(hoofd.x))} · ${km(loopKm(hoofd.x))}</p>
      <p class="w-tekst">${kort(hoofd.x.datum)}</p>
      ${rest.length ? `<div class="w-routes">${rest.map((r) => `<div>${routeSvg(r.route, { dikte: 2.4 })}<span>${kort(r.x.datum)}</span></div>`).join('')}</div>` : ''}`));
  }

  uit.push(slide(['#FFC53D', '#FF8A1F', '#241503', 'rgba(36,21,3,.08)'], `
    <p class="w-label">Consistentie</p>
    <p class="w-getal">${c.klaar}<small>/${lijst.length}</small></p>
    <p class="w-eenheid">trainingen voltooid</p>
    ${d.reeks > 1 ? `<p class="w-pil">${ico('flame')}${d.reeks} op rij</p>` : ''}
    ${d.nieuweBadges.length ? `<div class="w-badges">${d.nieuweBadges.map((b) => `<span>${ico(b.icoon)}${esc(b.titel)}</span>`).join('')}</div>
      <p class="w-tekst">${d.nieuweBadges.length === 1 ? 'Nieuwe badge' : 'Nieuwe badges'} deze week</p>` : ''}`));

  const vol = d.volgende || [];
  const dagenTot = race - vandaag;
  uit.push(slide(['#2457B8', '#0A1F52'], `
    <p class="w-label">${d.volgende ? `Volgende week · week ${d.w + 2}` : 'Wedstrijd'}</p>
    ${d.volgende ? (vol.length ? `<p class="w-getal w-getal-m">${getal(som(vol, (x) => x.t.km))}<small> km</small></p>
      <ul class="w-lijst">${vol.map((x) => `<li><span>${kort(x.datum)}</span><strong>${esc(titelVan(x))} · ${km(x.t.km)}</strong></li>`).join('')}</ul>`
      : '<p class="w-getal w-getal-m">Rust</p><p class="w-tekst">Volgende week is een pauzeweek.</p>')
      : `<p class="w-getal w-getal-m">${dagenTot > 0 ? dagenTot : 0}</p><p class="w-eenheid">dagen tot de wedstrijd</p>`}
    <button class="knop primair groot w-klaar" type="button" data-wrapsluit>Klaar</button>`));
  return uit;
}

function telOp(el) {
  const doel = Number(el.dataset.telop), dec = Number(el.dataset.dec || 0);
  if (!isFinite(doel)) return;
  const begin = performance.now(), duurMs = 1100;
  const stap = (nu) => {
    const t = Math.min(1, (nu - begin) / duurMs);
    el.textContent = getal(doel * (1 - Math.pow(1 - t, 3)), dec);
    if (t < 1 && el.isConnected) requestAnimationFrame(stap);
  };
  requestAnimationFrame(stap);
}

function openWrapped(w) {
  if (document.querySelector('.wrap-scherm') || !wrappedBeschikbaar(w)) return;
  const slides = wrappedSlides(weekData(w));
  const el = document.createElement('div');
  el.className = 'wrap-scherm';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', `Weekoverzicht week ${w + 1}`);
  el.innerHTML = `<div class="wrap-kaart">
    <div class="wrap-balk" aria-hidden="true">${slides.map(() => '<span><i></i></span>').join('')}</div>
    <button class="icoknop wrap-sluit" type="button" data-wrapsluit aria-label="Sluiten">${ico('x')}</button>
    ${slides.join('')}
    <p class="wrap-hint" aria-hidden="true">Tik om verder te gaan</p>
  </div>`;
  document.body.append(el);
  document.body.style.overflow = 'hidden';

  const kaart = el.querySelector('.wrap-kaart');
  const delen = [...el.querySelectorAll('.wrap-slide')];
  const balken = [...el.querySelectorAll('.wrap-balk span')];
  let nu = -1;

  const toon = (i) => {
    if (i < 0) i = 0;
    if (i >= delen.length) return; // op de laatste kaart sluit je met 'Klaar'
    nu = i;
    delen.forEach((s, j) => s.classList.toggle('aan', j === i));
    balken.forEach((b, j) => {
      b.classList.toggle('klaar', j < i);
      b.classList.toggle('nu', j === i);
      const vul = b.firstElementChild;
      vul.style.animation = 'none';
      void vul.offsetWidth;
      vul.style.animation = '';
    });
    kaart.classList.toggle('laatste', i === delen.length - 1);
    kaart.style.setProperty('--ak', delen[i].style.getPropertyValue('--wt')); // voortgangsbalk in de tekstkleur van deze kaart
    delen[i].querySelectorAll('[data-telop]').forEach(telOp);
    tril(12);
  };

  function sluit() {
    document.removeEventListener('keydown', toets);
    el.remove();
    document.body.style.overflow = '';
    staat.wrappedGezien = { ...staat.wrappedGezien, [w]: true };
    bewaar();
    teken();
  }

  const toets = (e) => {
    if (e.key === 'Escape') sluit();
    else if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); toon(nu + 1); }
    else if (e.key === 'ArrowLeft') toon(nu - 1);
  };
  document.addEventListener('keydown', toets);

  // Tik links = vorige, tik rechts = volgende, ingedrukt houden = pauze
  let neer = null;
  kaart.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    neer = { t: Date.now(), x: e.clientX };
    kaart.classList.add('pauze');
  });
  const los = (e) => {
    if (!neer) return;
    kaart.classList.remove('pauze');
    const kort_ = Date.now() - neer.t < 300;
    const r = kaart.getBoundingClientRect();
    const links = neer.x - r.left < r.width / 3;
    neer = null;
    if (kort_ && e.type === 'pointerup') toon(nu + (links ? -1 : 1));
  };
  kaart.addEventListener('pointerup', los);
  kaart.addEventListener('pointercancel', los);
  kaart.addEventListener('pointerleave', () => { if (neer) { neer = null; kaart.classList.remove('pauze'); } });
  el.addEventListener('click', (e) => { if (e.target.closest('[data-wrapsluit]')) sluit(); else if (e.target === el) sluit(); });
  // Vanzelf doorgaan als de balk vol is (niet bij 'minder beweging')
  el.addEventListener('animationend', (e) => {
    if (e.animationName === 'wrapVul' && nu < delen.length - 1) toon(nu + 1);
  });

  toon(0);
}
