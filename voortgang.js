'use strict';

/*
 * Twee dingen over hoe je het doet:
 *  - de progressiekaart: deze week (laatste 7 dagen) tegenover de weken ervoor;
 *  - de nabespreking: het venster dat opent als je een training afvinkt.
 */

/* ---------- Progressie ---------- */

const PERIODEN = 5; // aantal blokken van 7 dagen in de balkjes

// Blok i: 0 = de laatste 7 dagen, 1 = de 7 dagen daarvoor, enz.
function blok(i) {
  const tot = vandaag - 7 * i, van = tot - 6;
  return alle().filter((x) => x.datum >= van && x.datum <= tot && loopKm(x) > 0);
}

const gemiddelde = (lijst) => (lijst.length ? som(lijst, (n) => n) / lijst.length : null);

const rustigeTraining = (x) => x.t.soort === 'rustig' || x.t.soort === 'lang';
const rustigeActs = (l) => l.filter(rustigeTraining).map((x) => garminAct(x.id)).filter((a) => a && a.hr > 0);
const rustigTempoVan = (l) => {
  const r = l.filter((x) => rustigeTraining(x) && invoerKm(x) > 0 && loopSec(x) > 0);
  const k = som(r, invoerKm);
  return k ? som(r, loopSec) / k : null;
};

/*
 * Elke meting: waarde per blok, en hoe je het verschil leest.
 * beter: 1 = hoger is beter, -1 = lager is beter. drempel: kleinere verschillen zijn "gelijk".
 * Bij rustige lopen draait het om je hartslag; tempo telt daar alleen als winst als je hartslag niet meesteeg.
 */
const METINGEN = [
  { groep: 'Rustige lopen', naam: 'Hartslag', beter: -1, drempel: 2,
    waarde: (l) => gemiddelde(rustigeActs(l).map((a) => a.hr)),
    toon: (v) => `${Math.round(v)}<small> /min · Z${hrZoneVan(v)}</small>`,
    verschil: (d) => `${Math.round(Math.abs(d))} slagen ${d < 0 ? 'lager' : 'hoger'}`,
    balk: (v) => v },
  { groep: 'Rustige lopen', naam: 'Tijd in zone 1–2', beter: 1, drempel: 5,
    waarde: (l) => gemiddelde(rustigeActs(l).map((a) => hrAandeel(a, 1, 2)).filter((n) => n !== null)),
    toon: (v) => `${Math.round(v)}<small> %</small>`,
    verschil: (d) => `${Math.round(Math.abs(d))}% ${d > 0 ? 'meer' : 'minder'}`,
    vanafNul: true },
  { groep: 'Rustige lopen', naam: 'Tempo', beter: -1, drempel: 3, metHartslag: true,
    waarde: rustigTempoVan,
    toon: (v) => `${tempoTekst(v)}<small> /km</small>`,
    verschil: (d) => `${Math.round(Math.abs(d))} s/km ${d < 0 ? 'sneller' : 'langzamer'}` },
  { groep: 'Intervallen en tempo', naam: 'Werk vs. doel', beter: -1, drempel: 3,
    waarde: (l) => gemiddelde(l.filter((x) => x.t.soort === 'interval' || x.t.soort === 'tempo').map(doelVerschil).filter(Boolean).map((v) => v.d)),
    toon: (v) => (Math.abs(v) < 1 ? 'op doel' : `${v < 0 ? '−' : '+'}${Math.round(Math.abs(v))}<small> s/km</small>`),
    verschil: (d) => `${Math.round(Math.abs(d))} s/km ${d < 0 ? 'scherper' : 'minder scherp'}`,
    balk: (v) => 90 - v },
  { groep: 'Omvang', naam: 'Kilometers', beter: 1, drempel: 0.5,
    waarde: (l) => (l.length ? som(l, loopKm) : null),
    toon: (v) => `${getal(v)}<small> km</small>`,
    verschil: (d) => `${getal(Math.abs(d))} km ${d > 0 ? 'meer' : 'minder'}`,
    vanafNul: true },
  { groep: 'Omvang', naam: 'Langste loop', beter: 1, drempel: 0.3,
    waarde: (l) => (l.length ? Math.max(...l.map(loopKm)) : null),
    toon: (v) => `${getal(v)}<small> km</small>`,
    verschil: (d) => `${getal(Math.abs(d))} km ${d > 0 ? 'verder' : 'korter'}`,
    vanafNul: true },
];
// Nieuwe persoonlijke records in de laatste 7 dagen
function nieuweRecords() {
  const nu = blok(0), eerder = alle().filter((x) => x.datum <= vandaag - 7 && loopKm(x) > 0);
  if (!nu.length || !eerder.length) return [];
  const uit = [];
  const langste = Math.max(...nu.map(loopKm));
  if (langste > Math.max(...eerder.map(loopKm)) + 0.05) uit.push(`Langste loop ooit: ${km(langste)}`);
  for (const [meter, naam] of [[1000, 'kilometer'], [5000, '5 km'], [10000, '10 km']]) {
    const beste = (l) => Math.min(...l.map((x) => garminAct(x.id)).filter(Boolean).map((a) => garminBeste(a, meter)).filter((t) => t > 0));
    const n = beste(nu), e = beste(eerder);
    if (isFinite(n) && isFinite(e) && n < e) uit.push(`Snelste ${naam}: ${klok(n)}`);
  }
  return uit;
}

function progressieKaart() {
  if (vandaag < start) return '';
  const blokken = Array.from({ length: PERIODEN }, (_, i) => blok(i));
  let vooruit = 0, vergeleken = 0;
  const groepen = new Map();
  // Hartslag van de rustige lopen: steeg die, dan is sneller lopen geen winst
  const hrNu = METINGEN[0].waarde(blokken[0]);
  const hrEerder = gemiddelde(blokken.slice(1, 4).map(METINGEN[0].waarde).filter((v) => v !== null));
  const hrGestegen = hrNu !== null && hrEerder !== null && hrNu - hrEerder >= 2;

  for (const m of METINGEN) {
    const waarden = blokken.map(m.waarde);
    const nu = waarden[0];
    // Vergelijken met het gemiddelde van de (hooguit) 3 weken ervoor
    const eerder = gemiddelde(waarden.slice(1, 4).filter((v) => v !== null));
    if (nu === null && eerder === null) continue;

    let oordeel = '<span class="pg-delta gelijk">Eerste meting</span>';
    if (nu === null) oordeel = '<span class="pg-delta gelijk">Deze week nog niet</span>';
    else if (eerder !== null) {
      const d = nu - eerder;
      if (Math.abs(d) < m.drempel) { vergeleken++; oordeel = '<span class="pg-delta gelijk">Gelijk</span>'; }
      else if (m.metHartslag && d < 0 && hrGestegen) oordeel = `<span class="pg-delta gelijk">${m.verschil(d)}, hogere hartslag</span>`;
      else {
        vergeleken++;
        const goed = d * m.beter > 0;
        if (goed) vooruit++;
        oordeel = `<span class="pg-delta ${goed ? 'goed' : 'minder'}">${ico(goed ? 'trendUp' : 'trendDown')}${m.verschil(d)}</span>`;
      }
    }

    // Balkjes, oud naar nieuw. Kleine verschillen (tempo, hartslag) tekenen we vanaf het minimum
    const vanBalk = m.balk || (m.beter < 0 ? (v) => 1 / v : (v) => v);
    const h = waarden.map((v) => (v === null ? null : vanBalk(v))).reverse();
    const geldig = h.filter((v) => v !== null);
    const max = Math.max(...geldig), min = Math.min(...geldig);
    const hoogte = (v) => (m.vanafNul ? (v / (max || 1)) * 100 : max === min ? 70 : 30 + ((v - min) / (max - min)) * 70);
    const balkjes = h.map((v, i) => `<i class="${i === h.length - 1 ? 'nu' : ''}${v === null ? ' leeg' : ''}" style="height:${v === null ? 10 : Math.max(10, hoogte(v)).toFixed(0)}%"></i>`).join('');

    if (!groepen.has(m.groep)) groepen.set(m.groep, []);
    groepen.get(m.groep).push(`<li class="pg-tegel">
      <span class="pg-naam">${m.naam}</span>
      <span class="pg-rij"><strong class="pg-waarde">${nu === null ? '–' : m.toon(nu)}</strong><span class="pg-balkjes" aria-hidden="true">${balkjes}</span></span>
      ${oordeel}
    </li>`);
  }

  const records = nieuweRecords().map((r) => `<li>${ico('trophy')}${esc(r)}</li>`).join('');
  const kop = !blokken[0].length ? 'Nog niet gelopen deze week'
    : !vergeleken ? 'Je eerste week staat erin'
    : vooruit ? `Vooruit op ${vooruit} van ${vergeleken}`
    : 'Geen vooruitgang, dat hoort erbij';

  return `<section class="kaart progressie ha-progressie" aria-label="Jouw progressie">
    <div class="pg-boven"><h2 class="pg-kop">${kop}</h2><span class="sub">7 dagen vs. eerder</span></div>
    ${records ? `<ul class="pg-records">${records}</ul>` : ''}
    ${groepen.size ? [...groepen].map(([naam, tegels]) => `<h3 class="sectietitel">${naam}</h3><ul class="pg-lijst">${tegels.join('')}</ul>`).join('')
      : '<p class="leeg">Vink een training af en vul je km en tijd in, dan zie je hier je vooruitgang.</p>'}
  </section>`;
}

/* ---------- Nabespreking na het afvinken ---------- */

let naId = null;

/*
 * Warming-up en uitlopen zijn vaak korter dan het schema (of het uitlopen is wandelen zonder tracking).
 * Dat is geen te korte training: bij een training met opwarmen of afkoelen telt de kern (de werkstukken).
 * kernKm geeft { kern, rand } in km: de geplande afstand van de werkstukken en van opwarmen + afkoelen samen.
 */
const RAND_STAP = /opwarm|warming|afkoel|uitloop|cooldown/i;
function kernKm(t) {
  const rand = som(t.stappen.filter((s) => RAND_STAP.test(s.titel)), (s) => stapInfo(s, t.rustigTempo).afstand);
  return { kern: Math.max(0, t.km - rand), rand };
}

// Is er genoeg gelopen voor deze training? Voor een training met opwarmen en afkoelen: zijn de werkstukken gedaan?
function genoegGelopen(x) {
  const k = invoerKm(x);
  if (!(k > 0)) return false;
  if (k >= x.t.km * 0.9) return true;
  const { kern, rand } = kernKm(x.t);
  if (!rand || !kern) return false;                       // geen opwarmen of afkoelen in het schema: het hele stuk telt
  const a = garminAct(x.id), w = a && garminActief(a);
  if (w) return w.afstand / 1000 >= kern * 0.9;           // met Garmin: de werkstukken zelf
  return k >= kern + rand * 0.4;                          // zonder: minstens de kern plus een deel van opwarmen en afkoelen
}

function oordeelVan(x) {
  if (!(invoerKm(x) > 0 && loopSec(x) > 0)) return 'Training afgerond';
  if (invoerKm(x) < x.t.km * 0.9) return genoegGelopen(x) ? 'Werkstukken gedaan' : 'Korter dan gepland, maar je ging';
  const v = doelVerschil(x);
  if (v) return Math.abs(v.d) <= 8 ? 'Precies op doel' : v.d < 0 ? 'Sneller dan gepland' : 'Iets onder je doeltempo';
  return 'Lekker gelopen';
}

/*
 * Per soort training kijkt de nabespreking naar iets anders:
 *  rustig: hartslag en zone (tempo is bijzaak); lange duurloop: hartslag, opbouw en voeding;
 *  interval en tempo: de werkstukken. Elk geeft { cijfers: html, tips: [] }.
 */
function analyseVan(x) {
  const { soort } = x.t;
  const k = invoerKm(x), s = loopSec(x);
  const p = k > 0 && s > 0 ? s / k : 0;
  const a = garminAct(x.id);
  const g = hrGrenzen();
  const tips = [];
  let cijfers = '';
  const rij = (label, sub, waarde) => `<li><span class="rc-tekst"><span class="rc-label">${label}</span>${sub ? `<span class="rc-sub">${sub}</span>` : ''}</span><strong class="rc-waarde">${waarde}</strong></li>`;
  const zones = () => {
    const h = a && garminHartslag(a);
    const balken = h ? hrZoneVerdeling([h]) : '';
    return balken ? `<h3 class="sectietitel">Tijd per hartslagzone</h3>${balken}` : '';
  };
  if (k > 0 && k < x.t.km * 0.9) {
    if (genoegGelopen(x)) tips.push(`Je opwarmen en uitlopen waren korter dan gepland (${km(k)} van ${km(x.t.km)}), maar de kern van de training zit erin. Zorg wel dat je goed warm bent voor de werkstukken.`);
    else tips.push(`Je liep ${km(k)} van de geplande ${km(x.t.km)}. Haal dat niet in, volg gewoon het schema.`);
  }

  if (soort === 'interval' || soort === 'tempo') {
    const werkStap = x.t.stappen.map((st) => ({ st, i: stapInfo(st, x.t.rustigTempo) })).filter((e) => e.i.expliciet);
    const doelAfstand = som(werkStap, (e) => e.i.afstand);
    const doel = doelAfstand ? som(werkStap, (e) => e.i.afstand * e.i.tempoSec) / doelAfstand : 0;
    const gepland = werkStap.map((e) => e.st.titel).join(' + ');
    const werk = a && garminActief(a);
    const hard = hrAandeel(a, 4, 5);
    if (werk) {
      const herstel = garminHerstel(a);
      const onderdeel = (soort, titel, label) => {
        const o = garminOnderdelen(a), som2 = o && garminSom(o, soort);
        const gepland = som(x.t.stappen.filter((s) => titel.test(s.titel)), (s) => stapInfo(s, x.t.rustigTempo).afstand);
        return som2 && gepland ? rij(label, `gepland ${km(gepland)}`, km(som2.afstand / 1000)) : '';
      };
      cijfers = `<h3 class="sectietitel">Je werkstukken</h3><ul class="records">
        ${rij('Tempo', doel ? `doel ${tempoTekst(doel)} /km` : '', `${tempoTekst(werk.tempo)} /km`)}
        ${rij('Gelopen', `gepland ${esc(gepland)}`, `${werk.aantal}× · ${km(werk.afstand / 1000)}`)}
        ${herstel ? rij('Herstel', 'tussen de werkstukken', herstel.afstand >= 100 ? `${tempoTekst(herstel.tempo)} /km` : klok(herstel.duur)) : ''}
        ${onderdeel('warmup', /opwarm|warming/i, 'Warming-up')}
        ${onderdeel('uitlopen', /afkoel|uitloop|cooldown/i, 'Uitlopen')}
        ${hard !== null ? rij('Tijd in zone 4–5', 'van de hele training', `${Math.round(hard)}%`) : ''}
      </ul>`;
      const herhaal = werkStap.map((e) => e.st.titel.match(/^(\d+)\s*[×x]/)).find(Boolean);
      if (herhaal && werk.aantal < +herhaal[1]) tips.push(`Je deed ${werk.aantal} van de ${herhaal[1]} herhalingen. Begin de volgende keer iets rustiger, zodat je ze allemaal haalt.`);
      if (doel) {
        const d = werk.tempo - doel;
        if (d < -8) tips.push(`Je werkstukken gingen ${Math.round(-d)} s/km sneller dan het doel. Houd je in: het gaat erom dat de laatste net zo goed is als de eerste.`);
        else if (d > 8) tips.push(`Je werkstukken waren ${Math.round(d)} s/km langzamer dan ${tempoTekst(doel)}. Loop goed warm en start de eerste herhaling niet te hard.`);
        else tips.push(`Je werkstukken zaten op doeltempo (${tempoTekst(werk.tempo)} /km). Precies goed gedoseerd.`);
      }
    } else {
      tips.push(`Zonder rondes van Garmin kan de app je werkstukken (${gepland || 'volle inzet'}) niet apart beoordelen. Loop de training als workout op je horloge, dan zie je ze hier.`);
    }
    if (hard !== null) tips.push(hard < 10 ? 'Je kwam maar kort in zone 4–5. De werkstukken mogen echt stevig voelen.' : `${Math.round(hard)}% in zone 4–5: je hebt de juiste prikkel gegeven. Houd de volgende dag rustig.`);
    else tips.push('Snelle trainingen vragen herstel: houd de volgende dag rustig.');
    cijfers += zones();
  } else if (soort !== 'wedstrijd') {
    const laag = hrAandeel(a, 1, 2);
    const lang = soort === 'lang';
    const opbouw = heeftDoeltempo(x.t); // duurloop met snellere slotkilometers: een hogere hartslag hoort erbij
    if (a && a.hr > 0 && g) {
      cijfers = `<h3 class="sectietitel">Je hartslag</h3><ul class="records">
        ${rij('Gemiddeld', `zone ${hrZoneVan(a.hr)}`, `${Math.round(a.hr)} /min`)}
        ${opbouw ? '' : rij('Doel', 'rustig = zone 1–2', `onder ${g[1]}`)}
        ${laag !== null ? rij('Tijd in zone 1–2', '', `${Math.round(laag)}%`) : ''}
      </ul>`;
      const grens = opbouw ? g[2] : g[1];
      if (a.hr >= grens) tips.push(`Gemiddeld ${Math.round(a.hr)} slagen (zone ${hrZoneVan(a.hr)}) is te hoog voor deze loop. Blijf onder ${grens}, ook als je daarvoor langzamer moet of even wandelt op een helling.`);
      else if (laag !== null && laag < 60 && !opbouw) tips.push(`Je gemiddelde is goed, maar je zat ${Math.round(100 - laag)}% van de tijd boven zone 2. Vooral op helling en aan het eind rustiger aan.`);
      else tips.push(`Mooi: gemiddeld ${Math.round(a.hr)} slagen, netjes ${opbouw ? 'onder zone 4' : 'in je rustige zone'}. Zo bouw je conditie op.`);
    } else {
      tips.push('Geen hartslag bij deze loop (koppel Garmin). Gebruik de praattest: je moet in hele zinnen kunnen blijven praten.');
      const b = tempoBereik(x.t.rustigTempo || schema.rustigTempo);
      if (p && b && !opbouw && p < b[0] - 10) tips.push(`${tempoTekst(p)} /km was snel voor een rustige loop (${x.t.rustigTempo || schema.rustigTempo}).`);
    }
    if (lang && opbouw) {
      const v = doelVerschil(x);
      if (v) tips.push(Math.abs(v.d) <= 8 ? 'Je opbouw klopte met het plan. Zo leer je op de wedstrijd te versnellen.' : `Gemiddeld ${Math.round(Math.abs(v.d))} s/km ${v.d < 0 ? 'sneller' : 'langzamer'} dan gepland. Loop de eerste kilometers op het rustige tempo en versnel pas in het slot.`);
    }
    if (lang) tips.push(x.t.km >= 12 ? 'Eet binnen een uur iets met eiwit en koolhydraten, en oefen onderweg alvast met drinken en gels.' : 'Deze duurloop bouwt je uithoudingsvermogen: afstand telt, niet het tempo.');
    else tips.push('Rustige lopen zijn je herstel. Morgen mag je je fris voelen.');
    cijfers += zones();
  }
  return { cijfers, tips: tips.slice(0, 3) };
}

// Alles onder de invulvelden; dit wordt ververst terwijl je typt
function naRest(x) {
  const k = invoerKm(x), s = loopSec(x);
  const { cijfers, tips } = analyseVan(x);
  // Met de vorige van dezelfde soort vergelijken: bij rustige lopen op hartslag, anders op tempo
  const vorige = alle().filter((y) => y.t.soort === x.t.soort && y.datum < x.datum && invoerKm(y) > 0 && loopSec(y) > 0).pop();
  let vergelijk = '';
  if (vorige) {
    const a = garminAct(x.id), b = garminAct(vorige.id);
    let d = null, tekst = '';
    if (rustigeTraining(x) && a && b && a.hr > 0 && b.hr > 0) {
      d = a.hr - b.hr;
      tekst = Math.abs(d) < 2 ? 'Zelfde hartslag als' : `Hartslag ${Math.round(Math.abs(d))} slagen ${d < 0 ? 'lager' : 'hoger'} dan`;
    } else if (k > 0 && s > 0) {
      d = s / k - loopSec(vorige) / invoerKm(vorige);
      tekst = Math.abs(d) < 2 ? 'Even snel als' : `${Math.round(Math.abs(d))} s/km ${d < 0 ? 'sneller' : 'langzamer'} dan`;
    }
    if (d !== null) vergelijk = `<p class="na-vergelijk">${ico(d <= 0 ? 'trendUp' : 'trendDown')}<span>${tekst} je vorige ${esc(titelVan(x).toLowerCase())} (${kort(vorige.datum, false)})</span></p>`;
  }
  const week = trainingenVan(x.w), gedaan = week.filter(isKlaar).length;
  const straks = volgende();
  const vs = voorstel();
  return `
    <div class="tegels drie">
      ${tegel('route', 'Afstand', k ? getal(k) : '–', k ? 'km' : '')}
      ${tegel('clock', 'Tijd', s ? klok(s) : '–', '')}
      ${tegel('gauge', 'Tempo', k && s ? tempoTekst(s / k) : '–', k && s ? '/km' : '', true)}
    </div>
    ${k && s ? '' : '<p class="sub">Vul je km en tijd in voor een vergelijking.</p>'}
    ${vergelijk}
    ${cijfers}
    <h3 class="sectietitel">Tips</h3>
    <ul class="na-tips">${tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
    ${vs ? `<div class="na-voorstel"><span class="label">${ico('target')}Nieuw schema voorgesteld</span>${voorstelInhoud(vs)}</div>` : ''}
    <p class="na-week">${gedaan === week.length ? `${ico('circleCheck')}Week ${x.w + 1} voltooid!` : `Week ${x.w + 1}: ${gedaan} van ${week.length} gedaan`}${straks ? `<span>Volgende: ${lang(straks.datum)} · ${km(straks.t.km)} · ${esc(doelTempo(straks.t))}</span>` : ''}</p>
    <button class="knop groot" type="button" data-sluit>Sluiten</button>`;
}

function tekenNabespreking() {
  const x = naId && vind(naId);
  if (!x || !isKlaar(x)) { if ($('na').open) $('na').close(); return; }
  const g = staat.gelopen[x.id] || {};
  const actief = document.activeElement;
  const focusVeld = actief && $('na').contains(actief) && actief.dataset.veld;
  $('naInhoud').innerHTML = `
    <div class="detail-held donker">
      <div class="kunst" aria-hidden="true">${bergen(zaadVan(x.id) + 17, { top: 0.12, onder: 0.48 })}</div>
      <div class="dh-balk"><span class="greep" aria-hidden="true"></span><button class="icoknop" type="button" data-sluit aria-label="Sluiten">${ico('x')}</button></div>
      <span class="label">${lang(x.datum)} · ${esc(titelVan(x))} · ${km(x.t.km)}</span>
      <h2 class="na-oordeel">${esc(oordeelVan(x))}</h2>
    </div>
    <div class="detail-body">
      <div class="velden">
        <label>Gelopen km<input class="veld" data-veld="km" inputmode="decimal" placeholder="${getal(x.t.km)}" value="${esc(g.km || '')}"${kmOngeldig(g.km) ? ' aria-invalid="true"' : ''}></label>
        <label>Tijd<input class="veld" data-veld="tijd" inputmode="numeric" placeholder="uu:mm:ss" value="${esc(g.tijd || '')}"${tijdOngeldig(g.tijd) ? ' aria-invalid="true"' : ''}></label>
      </div>
      <div id="naRest">${naRest(x)}</div>
    </div>`;
  if (focusVeld) {
    const veld = $('na').querySelector(`[data-veld="${focusVeld}"]`);
    veld.focus({ preventScroll: true });
    veld.setSelectionRange(veld.value.length, veld.value.length);
  }
}

function openNabespreking(id) {
  if (!staat.klaar[id]) return;
  if ($('detail').open) $('detail').close();
  if ($('uitleg').open) $('uitleg').close();
  naId = id;
  tekenNabespreking();
  if (!$('na').open) $('na').showModal();
  $('na').querySelector('.sheet-binnen').scrollTop = 0;
  // Nog geen cijfers en wel Garmin gekoppeld? Dan meteen ophalen; het venster ververst vanzelf
  if (!(staat.gelopen[id]) && garminKlaar()) garminSync();
}
