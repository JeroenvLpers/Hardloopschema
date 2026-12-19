'use strict';

/*
 * Dynamisch schema: de tempo's schuiven mee met hoe je loopt.
 * Bewust niet te gevoelig:
 *  - alleen trainingen met een doeltempo tellen mee (rustige "op gevoel"-lopen niet);
 *  - er zijn minstens 3 van die trainingen nodig, en ze moeten alle 3 dezelfde kant op wijzen;
 *  - langzamer lopen weegt minder snel dan sneller lopen;
 *  - de stap is klein (5 s/km, hooguit 10) en in totaal nooit meer dan 30 s/km;
 *  - na een keuze (ja of nee) begint het tellen opnieuw.
 * Er verandert niets zonder dat je op Accepteren tikt. Keuzes staan in staat.aanpassingen:
 *  { op: dag van je keuze, vanaf: eerste dag waarop het geldt, delta: s/km (negatief = sneller), ok }
 */

const MAX_VERSCHUIVING = 30;
const BEWIJS_AANTAL = 3;
const BEWIJS_DAGEN = 35;

// Totale verschuiving (s/km) die geldt voor een training op deze dag
const tempoVerschuiving = (datum) => som((staat.aanpassingen || []).filter((a) => a.ok && a.vanaf <= datum), (a) => a.delta);

const schuifTekst = (tekst, delta) => String(tekst).replace(/(\d+):(\d{2})/g, (_, m, s) => tempoTekst(m * 60 + +s + delta));

// Kopie van een training met de verschoven tempo's (het schema zelf blijft zoals het is)
function pasAan(t, delta) {
  if (!delta || t.soort === 'wedstrijd') return t;
  return {
    ...t,
    rustigTempo: schema.rustigTempo ? schuifTekst(schema.rustigTempo, delta) : schema.rustigTempo,
    stappen: t.stappen.map((s) => (/\/km/.test(s.detail || '') ? { ...s, detail: schuifTekst(s.detail, delta) } : s)),
  };
}

// Heeft deze training een vast doeltempo (en niet alleen "rustig")?
const heeftDoeltempo = (t) => t.soort !== 'wedstrijd' && t.stappen.some((s) => stapInfo(s, t.rustigTempo).expliciet);

/*
 * Hoeveel s/km je van het doel zat (negatief = sneller), of null als dat niet eerlijk te zeggen is.
 * Bij een Garmin-interval: je werkstukken tegen het doeltempo van de werkstukken.
 * Anders: je gemiddelde tegen het verwachte gemiddelde van de hele training (opwarmen en rust meegerekend).
 */
function doelVerschil(x) {
  if (!isKlaar(x) || !heeftDoeltempo(x.t)) return null;
  const info = x.t.stappen.map((s) => stapInfo(s, x.t.rustigTempo));
  const a = garminAct(x.id);
  const werk = a && garminActief(a);
  if (werk && x.t.soort !== 'lang') {
    const vast = info.filter((i) => i.expliciet && i.afstand);
    const afstand = som(vast, (i) => i.afstand);
    if (!afstand) return null;
    const doel = som(vast, (i) => i.afstand * i.tempoSec) / afstand;
    const d = werk.tempo - doel;
    return Math.abs(d) <= 90 ? { d, doel, gelopen: werk.tempo, werk: true } : null;
  }
  const k = invoerKm(x), s = loopSec(x);
  const est = geschatteTijd(x.t);
  const geplandKm = som(info, (i) => i.afstand);
  if (!(k > 0 && s > 0 && est && geplandKm) || (k < x.t.km * 0.8 && !genoegGelopen(x))) return null;
  const doel = est / geplandKm, gelopen = s / k;
  const d = gelopen - doel;
  return Math.abs(d) <= 90 ? { d, doel, gelopen, werk: false } : null; // grotere verschillen zijn vrijwel zeker een tikfout
}

// Een voorstel tot aanpassen, of null
function voorstel() {
  const besluiten = staat.aanpassingen || [];
  const sinds = Math.max(-Infinity, ...besluiten.map((a) => a.op));
  const lijst = alle();
  const bewijs = lijst
    .filter((x) => x.datum > sinds && x.datum > vandaag - BEWIJS_DAGEN && x.datum <= vandaag)
    .map((x) => ({ x, v: doelVerschil(x) }))
    .filter((e) => e.v)
    .sort((a, b) => a.x.datum - b.x.datum)
    .slice(-BEWIJS_AANTAL);
  if (bewijs.length < BEWIJS_AANTAL) return null;

  const ds = bewijs.map((e) => e.v.d).sort((a, b) => a - b);
  const midden = ds[Math.floor(ds.length / 2)];
  let delta = 0;
  if (ds.every((d) => d < -4) && midden <= -8) delta = midden <= -20 ? -10 : -5;
  else if (ds.every((d) => d > 6) && midden >= 12) delta = midden >= 30 ? 10 : 5;
  const nu = tempoVerschuiving(Infinity);
  delta = klem(nu + delta, -MAX_VERSCHUIVING, MAX_VERSCHUIVING) - nu;
  if (!delta) return null;

  // Geldt vanaf vandaag; is de training van vandaag al gedaan, dan vanaf morgen
  const vanaf = lijst.some((x) => x.datum === vandaag && isKlaar(x)) ? vandaag + 1 : vandaag;
  const komend = lijst.filter((x) => x.datum >= vanaf && !isKlaar(x) && x.t.soort !== 'wedstrijd');
  if (!komend.length) return null;
  return { delta, vanaf, bewijs, komend };
}

function voorstelInhoud(v) {
  const sneller = v.delta < 0;
  const gem = Math.round(Math.abs(som(v.bewijs, (e) => e.v.d) / v.bewijs.length));
  const rij = (links, sub, rechts) => `<li><span class="rc-tekst"><span class="rc-label">${links}</span><span class="rc-sub">${sub}</span></span><strong class="rc-waarde">${rechts}</strong></li>`;
  const bewijs = v.bewijs.map((e) => rij(`${kort(e.x.datum)} · ${esc(titelVan(e.x))}`, `doel ${tempoTekst(e.v.doel)} /km${e.v.werk ? ' (werkstukken)' : ' gemiddeld'}`, `${tempoTekst(e.v.gelopen)} /km`)).join('');
  const metTempo = v.komend.filter((x) => heeftDoeltempo(x.t));
  const veranderingen = metTempo.slice(0, 3).map((x) => rij(`${kort(x.datum)} · ${esc(titelVan(x))}`,
    `<s>${esc(doelTempo(x.t))}</s>`, esc(doelTempo(pasAan(x.t, v.delta))))).join('');
  const rustig = v.komend[0].t.rustigTempo || schema.rustigTempo;
  return `
    <p class="vs-kop">${ico(sneller ? 'trendUp' : 'trendDown')}<strong>Je tempo's ${Math.abs(v.delta)} s/km ${sneller ? 'sneller' : 'rustiger'}</strong></p>
    <p class="vs-waarom"><strong>Waarom:</strong> je laatste ${v.bewijs.length} trainingen met een doeltempo liep je allemaal ${sneller ? 'sneller' : 'langzamer'} dan gepland, gemiddeld ${gem} s/km.</p>
    <ul class="records">${bewijs}</ul>
    <p class="vs-waarom"><strong>Wat verandert er:</strong> alle tempo's van je ${v.komend.length} komende trainingen. Afstanden, dagen en de wedstrijd blijven hetzelfde.</p>
    <ul class="records">
      ${rustig ? rij('Rustig tempo', `<s>${esc(rustig)}</s>`, esc(schuifTekst(rustig, v.delta))) : ''}
      ${veranderingen}
    </ul>
    ${metTempo.length > 3 ? `<p class="sub">En nog ${metTempo.length - 3} trainingen met een doeltempo.</p>` : ''}
    <div class="vs-knoppen">
      <button class="knop primair" type="button" data-voorstel="ja">Accepteren</button>
      <button class="knop" type="button" data-voorstel="nee">Weigeren</button>
    </div>`;
}

// Kaartje op Home: er wacht een voorstel
function voorstelBanner() {
  const v = voorstel();
  if (!v) return '';
  return `<button class="wrap-banner vs-banner" type="button" data-voorstel="toon">
    <span class="wb-ico">${ico('target')}</span>
    <span class="wb-tekst"><strong>Nieuw schema voorgesteld</strong><span>Tempo's ${Math.abs(v.delta)} s/km ${v.delta < 0 ? 'sneller' : 'rustiger'} · bekijk en kies</span></span>
    <span class="wb-pijl">${ico('arrowRight')}</span>
  </button>`;
}

// Regel op de schemapagina: wat er nu is aangepast, met een weg terug
function verschuivingRegel() {
  const d = tempoVerschuiving(Infinity);
  if (!d) return '';
  return `<div class="weekstatus verschoven"><span class="sub">Tempo's ${Math.abs(d)} s/km ${d < 0 ? 'sneller' : 'rustiger'} dan het startschema</span>
    <button class="chip" type="button" data-voorstel="terug">Terugzetten</button></div>`;
}

function openVoorstel() {
  const v = voorstel();
  if (!v) return;
  $('uitlegInhoud').innerHTML = `
    <div class="uitleg-kop"><span class="greep" aria-hidden="true"></span><button class="icoknop" type="button" data-sluit aria-label="Sluiten">${ico('x')}</button></div>
    <div class="detail-body"><span class="label">${ico('target')}Nieuw schema voorgesteld</span>${voorstelInhoud(v)}</div>`;
  if (!$('uitleg').open) $('uitleg').showModal();
}

function voorstelKeuze(keuze) {
  if (keuze === 'toon') return openVoorstel();
  if (keuze === 'terug') {
    const totaal = tempoVerschuiving(Infinity);
    if (!totaal || !confirm('Alle tempo\'s terugzetten naar het startschema?')) return;
    staat.aanpassingen = [...staat.aanpassingen, { op: vandaag, vanaf: vandaag, delta: -totaal, ok: true }];
  } else {
    const v = voorstel();
    if (!v) return;
    staat.aanpassingen = [...(staat.aanpassingen || []), { op: vandaag, vanaf: v.vanaf, delta: v.delta, ok: keuze === 'ja' }];
  }
  bewaar();
  if ($('uitleg').open) $('uitleg').close();
  teken();
  if (keuze === 'ja') toast('Schema aangepast', 'Je komende trainingen hebben de nieuwe tempo\'s.');
  else if (keuze === 'nee') toast('Schema blijft zoals het is', 'Na een paar nieuwe trainingen kijkt de app opnieuw.');
}
