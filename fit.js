'use strict';

/*
 * FIT-bestand lezen en daaruit je beste 1, 5 en 10 km rekenen.
 *
 * Garmin geeft het originele activiteitsbestand als zip met daarin één .fit-bestand
 * (zie worker/index.js, route /bestand). Alles hieronder draait in je eigen browser:
 * het bestand wordt niet bewaard. Alleen de uitkomsten (seconden per afstand) blijven staan.
 *
 * Een FIT-bestand bestaat uit "definities" (welke velden komen er in een bericht voor) en
 * "data" (de waarden zelf). Voor ons tellen twee soorten berichten:
 *   record (20)  tijd (veld 253, seconden) en afgelegde afstand (veld 5, in 1/100 m), meestal elke seconde
 *   event  (21)  timer gestart of gestopt, zodat pauzes niet meetellen als looptijd
 */

// ---------- Zip: het .fit-bestand eruit halen ----------

async function zipFit(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Einde van de zip: het "end of central directory"-blok
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Het bestand van Garmin is geen zip.');
  const aantal = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);

  for (let n = 0; n < aantal; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const methode = v.getUint16(p + 10, true);
    const gepakt = v.getUint32(p + 20, true);
    const naamLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commLen = v.getUint16(p + 32, true);
    const lokaal = v.getUint32(p + 42, true);
    const naam = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + naamLen));
    p += 46 + naamLen + extraLen + commLen;
    if (!/\.fit$/i.test(naam)) continue;

    if (v.getUint32(lokaal, true) !== 0x04034b50) throw new Error('De zip van Garmin is beschadigd.');
    const begin = lokaal + 30 + v.getUint16(lokaal + 26, true) + v.getUint16(lokaal + 28, true);
    const data = bytes.subarray(begin, begin + gepakt);
    if (methode === 0) return data;
    if (methode !== 8) throw new Error('De zip van Garmin gebruikt een onbekende inpakmethode.');
    if (typeof DecompressionStream === 'undefined') throw new Error('Deze browser kan zip-bestanden niet uitpakken.');
    const uit = new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')));
    return new Uint8Array(await uit.arrayBuffer());
  }
  throw new Error('In de zip van Garmin zit geen FIT-bestand.');
}

// ---------- FIT: tijd en afstand per meetpunt ----------

// Geeft [{ t: seconden looptijd (zonder pauzes), d: meters }], oplopend in afstand.
function fitPunten(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kopLen = v.getUint8(0);
  if (bytes.length < 14 || kopLen < 12 || String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) !== '.FIT') {
    throw new Error('Dit is geen FIT-bestand.');
  }
  const eind = Math.min(bytes.length, kopLen + v.getUint32(4, true));
  const defs = {};
  const punten = [];
  let p = kopLen;
  let tsRef = 0;          // laatst gelezen tijdstempel (voor de verkorte tijdstempels)
  let stopTs = null;      // tijdstip waarop de timer stopte, tot hij weer start
  let pauze = 0;          // totaal aantal seconden dat de timer stilstond

  const ONGELDIG = 0xFFFFFFFF;

  while (p < eind) {
    const h = bytes[p++];
    let nr, verkort = false, offset = 0;

    if (h & 0x80) {                      // verkorte header: bericht met tijdstempel-offset
      verkort = true; nr = (h >> 5) & 3; offset = h & 0x1f;
    } else if (h & 0x40) {               // definitie van een berichtsoort
      const dev = (h & 0x20) !== 0;
      nr = h & 0x0f;
      p += 1;                            // gereserveerd
      const little = bytes[p++] === 0;
      const globaal = v.getUint16(p, little); p += 2;
      const velden = [];
      let len = 0;
      for (let i = 0, n = bytes[p++]; i < n; i++) {
        velden.push({ nr: bytes[p], len: bytes[p + 1], off: len });
        len += bytes[p + 1];
        p += 3;
      }
      if (dev) for (let i = 0, n = bytes[p++]; i < n; i++) { len += bytes[p + 1]; p += 3; }
      defs[nr] = { globaal, little, velden, len };
      continue;
    } else {
      nr = h & 0x0f;
    }

    const d = defs[nr];
    if (!d) throw new Error('Het FIT-bestand is beschadigd.');
    const veld = (k) => d.velden.find((f) => f.nr === k && f.len === 4);
    const lees = (f) => { const x = v.getUint32(p + f.off, d.little); return x === ONGELDIG ? null : x; };

    // Tijdstempel van dit bericht
    let ts = null;
    const fTs = veld(253);
    if (fTs) { ts = lees(fTs); if (ts != null) tsRef = ts; }
    else if (verkort) {
      ts = (tsRef & ~0x1f) + offset;
      if (offset < (tsRef & 0x1f)) ts += 0x20;
      tsRef = ts;
    }

    if (d.globaal === 21 && ts != null) {          // event: timer start/stop
      const fEvent = d.velden.find((f) => f.nr === 0 && f.len === 1);
      const fSoort = d.velden.find((f) => f.nr === 1 && f.len === 1);
      if (fEvent && fSoort && bytes[p + fEvent.off] === 0) {   // event 0 = timer
        const soort = bytes[p + fSoort.off];
        if ([1, 4, 8, 9].includes(soort)) { if (stopTs == null) stopTs = ts; }
        else if (soort === 0 && stopTs != null) { pauze += ts - stopTs; stopTs = null; }
      }
    } else if (d.globaal === 20 && ts != null) {   // record: meetpunt
      const fAfst = veld(5);
      const afst = fAfst ? lees(fAfst) : null;
      if (afst != null) {
        const m = afst / 100;
        const vorige = punten[punten.length - 1];
        punten.push({ t: ts - pauze, d: vorige && m < vorige.d ? vorige.d : m });
      }
    }
    p += d.len;
  }
  return punten;
}

// ---------- Het snelste stuk van een bepaalde lengte ----------

/*
 * De kortste tijd (seconden) waarin je 'meter' aaneengesloten hebt gelopen, of null als de loop te kort is.
 * Het stuk mag overal beginnen, niet alleen bij een volle kilometer. Tussen twee meetpunten rekenen we
 * rechtlijnig door, zodat het begin of eind niet op een meetpunt hoeft te liggen. Pauzes tellen niet mee.
 */
function fitBesteTijd(punten, meter) {
  const n = punten.length;
  if (n < 2 || punten[n - 1].d - punten[0].d < meter) return null;
  let beste = Infinity;

  // Elk meetpunt als eindpunt; het beginpunt ligt meter terug
  let i = 0;
  for (let j = 0; j < n; j++) {
    const doel = punten[j].d - meter;
    if (doel < punten[0].d) continue;
    while (punten[i + 1].d <= doel) i++;
    const a = punten[i], b = punten[i + 1];
    const t0 = a.t + ((doel - a.d) / (b.d - a.d)) * (b.t - a.t);
    beste = Math.min(beste, punten[j].t - t0);
  }

  // Elk meetpunt als beginpunt; het eindpunt ligt meter verder
  let j = 1;
  for (let k = 0; k < n; k++) {
    const doel = punten[k].d + meter;
    if (doel > punten[n - 1].d) break;
    while (punten[j].d < doel) j++;
    const a = punten[j - 1], b = punten[j];
    const t1 = b.d === a.d ? b.t : a.t + ((doel - a.d) / (b.d - a.d)) * (b.t - a.t);
    beste = Math.min(beste, t1 - punten[k].t);
  }
  return isFinite(beste) && beste > 0 ? beste : null;
}

if (typeof module !== 'undefined') module.exports = { zipFit, fitPunten, fitBesteTijd };
