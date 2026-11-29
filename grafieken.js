'use strict';

/*
 * Herbruikbare grafieken (pure SVG/HTML, geen bibliotheken).
 * Alle functies geven een HTML-string terug.
 */

// Cirkelvormige voortgangsring
function ring(pct, { maat = 120, label = '' } = {}) {
  const p = Math.max(0, Math.min(100, pct));
  return `<div class="ring" style="--maat:${maat}px" role="img" aria-label="${Math.round(p)}% ${label}">
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle class="ring-bg" cx="50" cy="50" r="44" pathLength="100"/>
      <circle class="ring-fg${p === 0 ? ' leeg' : ''}" cx="50" cy="50" r="44" pathLength="100" style="--rest:${(100 - p).toFixed(2)}"/>
    </svg>
    <div class="ring-midden"><span class="ring-getal">${Math.round(p)}<small>%</small></span>${label ? `<span class="ring-label">${label}</span>` : ''}</div>
  </div>`;
}

let grafNr = 0;

/*
 * Lijngrafiek. reeksen: [{ punten: [[x 0..1, y], ...], soort: 'hoofd' | 'plan' }]
 * 'hoofd' krijgt een blauwe lijn met verloop eronder, 'plan' een dunne stippellijn.
 * scrub: optioneel, per punt van de hoofdlijn { html, label }. Dan kun je het puntje
 * over de lijn slepen en tonen [data-scrub-waarde] en [data-scrub-label] de waarde
 * van dat punt (zie 'Slepen over grafieken' in app.js).
 */
function lijnGrafiek(reeksen, { hoogte = 140, max, omgekeerd = false, scrub = null, vervaag = false } = {}) {
  const id = 'graf' + (++grafNr);
  const W = 300, H = 100, P = 8;
  const alleY = reeksen.flatMap((r) => r.punten.map((p) => p[1]));
  const hoog = max || Math.max(1, ...alleY);
  const laag = omgekeerd ? Math.min(...alleY) : 0;
  const bereik = hoog - laag || 1;
  const xy = ([x, y]) => {
    const f = (y - laag) / bereik;
    return [x * W, omgekeerd ? P + f * (H - 2 * P) : H - P - f * (H - 2 * P)];
  };

  let svg = '', punt = '', posities = null;
  for (const r of reeksen) {
    if (!r.punten.length) continue;
    const pts = r.punten.map(xy);
    const d = 'M' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L');
    if (r.soort === 'plan') {
      svg += `<path d="${d}" class="lg-plan" vector-effect="non-scaling-stroke"/>`;
    } else {
      posities = pts.map(([x, y]) => [+((x / W) * 100).toFixed(2), +((y / H) * 100).toFixed(2)]);
      const [ex, ey] = pts[pts.length - 1];
      svg += `<path d="${d} L${ex.toFixed(1)} ${H} L${pts[0][0].toFixed(1)} ${H} Z" fill="url(#${id})"/>`;
      svg += `<path d="${d}" class="lg-lijn" vector-effect="non-scaling-stroke"/>`;
      const [px, py] = posities[posities.length - 1];
      punt = `<span class="lg-punt" style="left:${px}%;top:${py}%"></span>`;
    }
  }

  let scrubData = '';
  if (scrub && posities) {
    const data = posities.map(([x, y], i) => ({ x, y, ...(scrub[i] || {}) }));
    scrubData = ` data-scrub="${String(JSON.stringify(data)).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
  }

  // Optioneel: linkerkant laten vervagen (bijv. zodat er tekst over kan staan)
  const masker = vervaag ? `
      <linearGradient id="${id}v" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="0">
        <stop class="vv-begin" offset="0" stop-color="#fff" stop-opacity="0"/>
        <stop class="vv-midden" offset=".18" stop-color="#fff" stop-opacity="0"/>
        <stop offset=".62" stop-color="#fff" stop-opacity="1"/>
      </linearGradient>
      <mask id="${id}m" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}">
        <rect width="${W}" height="${H}" fill="url(#${id}v)"/>
      </mask>` : '';

  return `<div class="lijngrafiek${scrubData ? ' scrubbaar' : ''}" style="height:${hoogte}px"${scrubData}>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#3478E8" stop-opacity="${omgekeerd ? '.22' : '.45'}"/><stop offset="1" stop-color="#3478E8" stop-opacity="0"/>
      </linearGradient>${masker}</defs>${vervaag ? `<g mask="url(#${id}m)">${svg}</g>` : svg}
    </svg>${scrubData ? '<span class="lg-gids" hidden></span>' : ''}${punt}</div>`;
}

/*
 * Staafgrafiek met geplande (omlijnd) en gelopen (blauw) waarde per kolom.
 * items: [{ label, waarde, plan, actief }]
 */
function staafGrafiek(items, { hoogte = 120, eenheid = 'km' } = {}) {
  const max = Math.max(1, ...items.map((i) => Math.max(i.waarde, i.plan || 0)));
  return `<div class="staven" style="height:${hoogte}px">${items.map((i) => `
    <div class="staaf${i.actief ? ' actief' : ''}" title="${i.label}: ${i.waarde.toLocaleString('nl-NL', { maximumFractionDigits: 1 })} van ${(i.plan || 0).toLocaleString('nl-NL', { maximumFractionDigits: 1 })} ${eenheid}">
      <div class="staaf-veld">
        ${i.plan ? `<span class="staaf-plan" style="height:${((i.plan / max) * 100).toFixed(1)}%"></span>` : ''}
        <span class="staaf-waarde" style="height:${((i.waarde / max) * 100).toFixed(1)}%"></span>
      </div>
      <span class="staaf-label">${i.label}</span>
    </div>`).join('')}</div>`;
}

// Horizontale verdelingsbalken. rijen: [{ label, pct }]
function verdeling(rijen) {
  return `<ul class="verdeling">${rijen.map((r, i) => `
    <li>
      <span class="vd-label">${r.label}</span>
      <span class="vd-balk"><span style="width:${r.pct.toFixed(1)}%;--tint:${i}"></span></span>
      <span class="vd-pct">${Math.round(r.pct)}%</span>
    </li>`).join('')}</ul>`;
}
