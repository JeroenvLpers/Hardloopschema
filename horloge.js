'use strict';

/*
 * Training naar je horloge sturen.
 * De app zet de stappen van een training om in de tekst-syntaxis van Intervals.icu en stuurt die via je Worker
 * naar je Intervals.icu-kalender. Intervals.icu geeft de training door aan Garmin Connect, en je horloge haalt
 * hem op bij de volgende synchronisatie.
 *
 * Let op de syntaxis van Intervals.icu: 'm' betekent minuten, dus 400 meter schrijf je als '0.4km'.
 * Tempo's zijn absoluut ('5:10/km'), omdat Garmin alleen die goed overneemt. Een bereik loopt van langzaam naar snel.
 * Stuurt de app dezelfde training nog eens, dan werkt de Worker de bestaande bij (external_id) en komt er geen kopie bij.
 * Gebruikt functies uit app.js (stapInfo, tempoBereik, leesGetal, tempoTekst) pas bij het aanroepen, niet bij het laden.
 */

// 1.5 -> '1.5km', 0.4 -> '0.4km' (punt als decimaalteken, geen onnodige nullen)
const horlogeKm = (km) => `${Math.round(km * 1000) / 1000}km`;

// Seconden -> '90s' of '2m' (in Intervals.icu is 'm' minuten)
const horlogeTijd = (sec) => (sec % 60 === 0 ? `${sec / 60}m` : `${sec}s`);

// Tempo van een stap als '5:10/km', het rustige bereik '7:00-6:30/km', of '' (volle inzet, raceplan)
function horlogeTempo(s, rustig) {
  const p = (s.detail || '').match(/(\d+):(\d{2})\s*\/km/);
  if (p) return `${p[1]}:${p[2]}/km`;
  if (/rustig/i.test(s.detail || '')) {
    const b = tempoBereik(rustig || schema.rustigTempo);
    if (b) return `${tempoTekst(b[1])}-${tempoTekst(b[0])}/km`;
  }
  return '';
}

// Rust in seconden uit een stap ('60 s rust tussen elke herhaling', 'daarna 2 min rust'), of 0
function horlogeRust(s) {
  const r = (s.rust || '').match(/(\d+)\s*(s|min)\b/);
  return r ? +r[1] * (r[2] === 'min' ? 60 : 1) : 0;
}

// De rust bij een training zonder herhalingen ('daarna 2 min rust') hoort als aparte stap erna
const horlogeTussen = (s) => /tussen|ertussen/.test(s.rust || '');

// Zet de stappen van een training om in de tekst voor Intervals.icu
function horlogeTekst(t) {
  const rustig = t.rustigTempo;
  // Tekst vóór de tijd wordt de naam van de stap op het horloge. Rust is wandelen: dus geen tempodoel. intensity=recovery maakt er een Herstel-stap van op het horloge (anders staat er Run).
  const rustStap = (sec) => `- Wandelen ${horlogeTijd(sec)} intensity=recovery`;
  const regels = [];
  const stappen = t.stappen || [];
  stappen.forEach((s, i) => {
    const titel = (s.titel || '').toLowerCase();
    const tempo = horlogeTempo(s, rustig);
    const doel = tempo ? ` ${tempo} Pace` : '';
    const h = (s.titel || '').match(/^(\d+)\s*[×x]\s*([\d,]+)\s*(km|m)\b/);
    if (h) {
      const km = leesGetal(h[2]) * (h[3] === 'm' ? 0.001 : 1);
      const rust = horlogeRust(s);
      regels.push('', `Main Set ${h[1]}x`, `- ${horlogeKm(km)}${doel}`);
      if (rust) regels.push(rustStap(rust));
      return;
    }
    const km = stapInfo(s, rustig).afstand;
    if (!(km > 0)) return;
    if (titel === 'opwarmen') regels.push('', 'Warmup');
    else if (titel === 'afkoelen') regels.push('', 'Cooldown');
    else if (i === 0 || /^(opwarmen|afkoelen)$/.test((stappen[i - 1].titel || '').toLowerCase())) regels.push('', 'Main Set');
    regels.push(`- ${horlogeKm(km)}${doel}`);
    const rust = horlogeRust(s);
    if (rust && !horlogeTussen(s)) regels.push(rustStap(rust));
  });
  return regels.join('\n').trim();
}

// Wat er naar de Worker gaat voor één training: { id, datum, naam, tekst }
function horlogeLading(x) {
  const t = x.t;
  return {
    id: x.id,
    datum: isoVanNr(x.datum),
    naam: t.soort === 'wedstrijd' ? schema.wedstrijd.naam : `${t.titel} ${getal(t.km)} km`,
    tekst: horlogeTekst(t),
  };
}

let horlogeBezig = false;

async function horlogeStuur(id) {
  const x = vind(id);
  if (!x || horlogeBezig) return;
  if (!garminKlaar()) return toast('Nog niet gekoppeld', 'Koppel eerst je Worker bij Instellingen > Garmin.', true);
  horlogeBezig = true;
  tekenDetail();
  try {
    const lading = horlogeLading(x);
    if (!lading.tekst) throw new Error('Van deze training kan ik geen stappen maken.');
    await garminAanvraag(staat.garmin, '/intervals/training', { methode: 'PUT', body: lading });
    if (!isObject(staat.horloge)) staat.horloge = {};
    staat.horloge[id] = Date.now();
    bewaar();
    toast('Naar je horloge gestuurd', 'Synchroniseer je horloge; de training staat in Garmin Connect.');
  } catch (e) {
    toast('Versturen mislukt', e.message, true);
  }
  horlogeBezig = false;
  tekenDetail();
}

// De knop onder de trainingsopbouw
function horlogeKnop(x) {
  if (x.t.soort !== 'wedstrijd' && !(x.t.stappen || []).length) return '';
  const eerder = staat.horloge && staat.horloge[x.id];
  return `<button class="knop" type="button" data-horloge="${x.id}"${horlogeBezig ? ' disabled' : ''}>${ico('watch')}${horlogeBezig ? 'Bezig met versturen…' : eerder ? 'Opnieuw naar horloge sturen' : 'Stuur naar horloge'}</button>
    ${eerder ? `<p class="sub">Verstuurd op ${new Date(eerder).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Opnieuw sturen werkt de training bij.</p>` : ''}`;
}

// Na het afvinken: haal de training weer uit Intervals.icu, zodat hij ook uit Garmin Connect en van je horloge verdwijnt.
// Stil op de achtergrond: lukt het niet, dan blijft de training staan en proberen we het bij het volgende afvinken niet opnieuw.
async function horlogeVerwijder(x) {
  if (!x || !isObject(staat.horloge) || !staat.horloge[x.id] || !garminKlaar()) return;
  try {
    await garminAanvraag(staat.garmin, '/intervals/training', { methode: 'DELETE', body: { id: x.id, datum: isoVanNr(x.datum) } });
    delete staat.horloge[x.id];
    bewaar();
  } catch (e) {
    toast('Horloge niet bijgewerkt', 'De training staat nog in Intervals.icu en Garmin Connect: ' + e.message, true);
  }
}
