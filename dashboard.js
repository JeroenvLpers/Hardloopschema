'use strict';

/*
 * Voorpagina van de hele app (#start): wat je vandaag moet doen (hardlopen) en twee tegels
 * om naar de onderdelen te gaan: het hardloopschema en de krachttraining.
 * Gebruikt de hulpjes van app.js (volgende, volgendeKaart, ...) en kracht.js (kr, weekStart);
 * alles pas op het moment van tekenen, dus de laadvolgorde blijft zoals die was.
 */

function tekenStart() {
  if (staat.ontwerp === 'modular') return tekenStartModular();
  const lijst = alle();
  const v = volgende();
  const k = kr();
  const klaar = lijst.filter(isKlaar).length;
  const naam = schema.naam ? esc(schema.naam) : '';
  const dezeWeek = k.trainingen.filter((w) => w.start >= weekStart(Date.now())).length;
  const bezig = !!k.actief;
  const laatste = k.trainingen[k.trainingen.length - 1];
  const krachtSub = bezig ? `<strong>${esc(k.actief.naam)}</strong> is bezig`
    : dezeWeek ? `${dezeWeek} training${dezeWeek === 1 ? '' : 'en'} deze week`
    : laatste ? `Laatste training ${datumKort(laatste.start)}` : 'Start je eerste training';
  const dagenTot = race - vandaag;

  $('view-start').innerHTML = `
    <header class="home-kop">
      <div class="kop-kunst" aria-hidden="true">${bergen(23, { top: 0.1, onder: 0.48 })}</div>
      <div class="kopbalk">${menuKnop()}</div>
      <p class="groet">${groet()}${naam ? ',' : '.'}</p>
      ${naam ? `<h1 class="naam">${naam}.</h1>` : ''}
      <p class="label doel-regel">${ico('calendar')}<span>${lang(vandaag)} ${jaar(vandaag)}</span></p>
    </header>

    <div class="home-raster">
      <div class="ha-volgende">${vandaagRegel()}${volgendeKaart(v)}${weerBlok(v)}</div>
      <h2 class="st-kop">Jouw trainingen</h2>
      <nav class="st-apps" aria-label="Onderdelen">
        <a class="kaart st-app" href="#home">
          <span class="st-ico">${ico('footprints')}</span>
          <strong>Hardloopschema</strong>
          <span class="sub">${klaar} van ${lijst.length} trainingen${dagenTot > 0 ? ` · nog ${dagenTot} dagen` : ''}</span>
          <span class="st-pijl">${ico('arrowRight')}</span>
        </a>
        <a class="kaart st-app${bezig ? ' bezig' : ''}" href="#kracht">
          <span class="st-ico">${ico('dumbbell')}</span>
          <strong>Kracht</strong>
          <span class="sub">${krachtSub}</span>
          <span class="st-pijl">${ico('arrowRight')}</span>
        </a>
      </nav>
    </div>`;
}

/*
 * Modular-variant van de voorpagina: donkere kaart met de volgende training, weer in twee compacte
 * kaarten, voortgangsring van deze week, laatste training en een aparte module voor kracht.
 * Zelfde gegevens en dezelfde knoppen als de klassieke voorpagina (data-open, links naar #home en #kracht).
 */
function tekenStartModular() {
  const v = volgende();
  const k = kr();
  const naam = schema.naam ? esc(schema.naam) : '';
  const week = trainingenVan(huidigeWeek());
  const gedaan = week.filter(isKlaar).length;
  const pct = week.length ? Math.round((gedaan / week.length) * 100) : 0;
  const omtrek = 2 * Math.PI * 38;
  const laatste = alle().filter((x) => isKlaar(x) && x.datum <= vandaag).pop();
  const bezig = !!k.actief;
  const dezeWeekK = k.trainingen.filter((w) => w.start >= weekStart(Date.now())).length;
  const lastK = k.trainingen[k.trainingen.length - 1];
  const krachtSub = bezig ? `${esc(k.actief.naam)} is bezig`
    : dezeWeekK ? `${dezeWeekK} training${dezeWeekK === 1 ? '' : 'en'} deze week`
    : lastK ? `Laatste training ${datumKort(lastK.start)}` : 'Start je eerste training';

  const voorKaart = v
    ? `<button class="m-donker" type="button" data-open="${v.id}" aria-label="Details van de volgende training openen">
        <span class="m-lab">${v.datum === vandaag ? 'Vandaag' : 'Volgende training'}</span>
        <span class="m-groot">${esc(titelVan(v))} · ${km(v.t.km)}</span>
        <span class="m-regel">${ico('clock')}${esc(doelTempo(v.t))} · ${lang(v.datum)}</span>
        <span class="m-pijl">${ico('chevronRight')}</span>
      </button>`
    : `<div class="m-donker"><span class="m-lab">Schema</span><span class="m-groot">Geen trainingen meer</span><span class="m-regel">${ico('medal')}${esc(schema.wedstrijd.naam)}</span></div>`;

  // Weer: alleen echte gegevens uit extra.js; anders een nette melding
  let weer = '';
  if (v && plek()) {
    weerHalen();
    const w = weerData && weerData.plek === plek() && weerData.dagen[isoVanNr(v.datum)];
    if (w && w.max !== null && w.min !== null) {
      const [icoon, wnaam] = weerSoort(w.code);
      weer = `<div class="g-twee"><div class="kaart m-weer">${ico(icoon)}<span><strong>${Math.round(w.max)}°</strong><span class="sub">${esc(wnaam)}</span></span></div>
        <div class="kaart m-weer">${ico('activity')}<span><strong>${Math.round(w.wind)} <small>km/u</small></strong><span class="sub">Wind</span></span></div></div>`;
    } else {
      weer = `<div class="kaart m-weer m-weerleeg">${ico('cloudSun')}<span class="sub">Weer ${v.datum === vandaag ? 'vandaag' : kort(v.datum)} · ${esc(plek())}: nu geen verwachting beschikbaar.</span></div>`;
    }
  }

  const laatsteKaart = laatste
    ? (() => {
      const g = staat.gelopen[laatste.id] || {};
      const t = tempo(g);
      const sec = loopSec(laatste);
      return `<button class="kaart m-laatste" type="button" data-open="${laatste.id}">
        <span><span class="m-lab">Laatste training</span><span class="m-waarde">${getal(loopKm(laatste))}<small> km</small></span>
        <span class="sub">${[t, sec ? klok(sec) : ''].filter(Boolean).join(' · ') || esc(titelVan(laatste))}</span></span>
        <span class="m-mini" aria-hidden="true"><i style="height:45%"></i><i style="height:65%"></i><i style="height:85%"></i><i class="nu" style="height:100%"></i></span>
      </button>`;
    })()
    : '';

  $('view-start').innerHTML = `
    <header class="m-kop">
      <div>
        <p class="groet">${groet()}${naam ? ',' : '.'}</p>
        ${naam ? `<h1 class="naam">${naam}</h1>` : ''}
        <p class="m-datum">${lang(vandaag)} ${jaar(vandaag)}</p>
      </div>
      ${menuKnop()}
    </header>
    <div class="m-stapel">
      ${voorKaart}
      ${vandaagRegel()}
      ${weer}
      <a class="kaart m-week" href="#home" aria-label="Naar het overzicht van je hardloopschema">
        <span><span class="m-lab">Deze week</span><span class="m-waarde">${gedaan} / ${week.length}</span><span class="sub">trainingen · ${pct}%</span></span>
        <svg width="96" height="96" viewBox="0 0 96 96" role="img" aria-label="${gedaan} van ${week.length} trainingen, ${pct} procent">
          <circle class="m-ring" cx="48" cy="48" r="38"/>
          ${pct ? `<circle class="m-ring m-ring-v" cx="48" cy="48" r="38" stroke-dasharray="${(omtrek * pct / 100).toFixed(1)} ${omtrek.toFixed(1)}" transform="rotate(-90 48 48)"/>` : ''}
        </svg>
      </a>
      ${laatsteKaart}
      <a class="kaart m-kracht" href="#kracht">
        <span class="m-kracht-ico">${ico('dumbbell')}</span>
        <span><strong>Krachttraining</strong><span class="sub">${krachtSub}</span></span>
        <span class="m-pijl-klein">${ico('chevronRight')}</span>
      </a>
    </div>`;
}
