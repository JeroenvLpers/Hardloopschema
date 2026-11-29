'use strict';

/*
 * Berglandschappen als lichte, scherpe vectorillustratie (in plaats van foto's).
 * Elke illustratie wordt uit een vast 'zaadje' getekend, dus dezelfde training
 * krijgt altijd hetzelfde silhouet. De kleuren komen uit CSS-variabelen
 * (--berg-ver, --berg-mid, --berg-dicht, --berg-rand, --mist), zodat ze
 * automatisch meekleuren met donker/licht en met blauwe kaarten.
 */

function rngVan(seed) {
  let s = (Math.imul(seed | 0, 2654435761) >>> 0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

// Getal uit een tekst (bijv. een training-id) als zaadje
function zaadVan(tekst) {
  let h = 7;
  for (const c of String(tekst)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

// Bergkam via 'midpoint displacement': n moet een macht van 2 zijn
function bergkam(rnd, n, ruwheid) {
  const v = new Array(n + 1).fill(0);
  v[0] = rnd() * 2 - 1;
  v[n] = rnd() * 2 - 1;
  let stap = n, schaal = 1;
  while (stap > 1) {
    const h = stap / 2;
    for (let i = h; i < n; i += stap) v[i] = (v[i - h] + v[i + h]) / 2 + (rnd() * 2 - 1) * schaal;
    stap = h;
    schaal *= ruwheid;
  }
  return v;
}

let kunstNr = 0;

/*
 * top   = hoogte van de hoogste top van de verste laag (0 = bovenrand, 1 = onderrand)
 * onder = hoogte van de hoogste top van de dichtstbijzijnde laag
 */
function bergen(seed = 1, { lagen = 3, top = 0.18, onder = 0.55, hoogte = 1 } = {}) {
  const rnd = rngVan(seed);
  const W = 400, H = 240, N = 64;
  const id = 'berg' + (++kunstNr);
  const kleuren = ['var(--berg-ver)', 'var(--berg-mid)', 'var(--berg-dicht)'];
  let defs = `<linearGradient id="${id}m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--mist);stop-opacity:0"/><stop offset="1" style="stop-color:var(--mist);stop-opacity:.9"/></linearGradient>`;
  let inhoud = '';

  for (let i = 0; i < lagen; i++) {
    const t = lagen === 1 ? 1 : i / (lagen - 1); // 0 = ver weg, 1 = dichtbij
    const piekY = H * (top + (onder - top) * t);
    const dalY = Math.min(H, piekY + H * (0.4 - 0.14 * t) * hoogte);
    const kam = bergkam(rnd, N, 0.7 - 0.08 * t);
    const midden = 0.2 + rnd() * 0.6;
    const breed = 0.06 + rnd() * 0.08;
    const piek = 1.4 - 0.7 * t;

    // Ruwe hoogtes, daarna geschaald tussen dal en top (zo wordt er niets afgekapt)
    const h = kam.map((v, j) => v * 0.5 + piek * Math.exp(-(((j / N - midden) / breed) ** 2)));
    const laag = Math.min(...h), hoog = Math.max(...h);
    const pts = h.map((v, j) => [(j / N) * W, dalY - ((v - laag) / (hoog - laag || 1)) * (dalY - piekY)]);
    const lijn = pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L');
    const kleur = kleuren[Math.min(2, Math.round(t * 2))];
    const vorm = `M0 ${H} L${lijn} L${W} ${H} Z`;

    // Lichte toppen: verloop van de kam naar beneden (sneeuw / licht op de pieken)
    defs += `<linearGradient id="${id}t${i}" gradientUnits="userSpaceOnUse" x1="0" y1="${piekY.toFixed(1)}" x2="0" y2="${dalY.toFixed(1)}"><stop offset="0" style="stop-color:var(--berg-rand);stop-opacity:${(0.42 - 0.3 * t).toFixed(2)}"/><stop offset=".55" style="stop-color:var(--berg-rand);stop-opacity:0"/></linearGradient>`;

    inhoud += `<path d="${vorm}" style="fill:${kleur}"/>`;
    inhoud += `<path d="${vorm}" fill="url(#${id}t${i})"/>`;
    // Dun licht randje langs de kam
    inhoud += `<path d="M${lijn}" fill="none" style="stroke:var(--berg-rand)" stroke-width=".8" stroke-linejoin="round" opacity="${(0.6 - 0.4 * t).toFixed(2)}"/>`;
    // Mist in de dalen tussen de lagen
    if (i < lagen - 1) {
      const y = dalY - (dalY - piekY) * 0.45;
      inhoud += `<rect x="0" y="${y.toFixed(1)}" width="${W}" height="${(H - y).toFixed(1)}" fill="url(#${id}m)"/>`;
    }
  }

  return `<svg class="bergen" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false"><defs>${defs}</defs>${inhoud}</svg>`;
}
