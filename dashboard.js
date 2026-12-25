'use strict';

/*
 * Voorpagina van de hele app (#start): wat je vandaag moet doen (hardlopen) en twee tegels
 * om naar de onderdelen te gaan: het hardloopschema en de krachttraining.
 * Gebruikt de hulpjes van app.js (volgende, volgendeKaart, ...) en kracht.js (kr, weekStart);
 * alles pas op het moment van tekenen, dus de laadvolgorde blijft zoals die was.
 */

// Inhoud van de tegel Voortgang op de voorpagina: stappen van vandaag, een balkje, reeks en week
function voortgangTegel() {
  const s = stap();
  if (!(stappenViaWorker() ? s.workerStatus === 'ja' : s.token)) return '<span class="sub">Koppel Google Health om je stappen en doelen te volgen</span>';
  const n = stappenAantal(stappenIso(vandaag)), doel = stappenDoel();
  const week = Array.from({ length: 7 }, (_, i) => stappenGehaald(stappenIso(vandaag - i))).filter(Boolean).length;
  const { huidig } = stappenReeks();
  return `<span class="sub"><strong>${stappenGetal(n)}</strong> van ${stappenGetal(doel)} stappen vandaag</span>
    <span class="st-balk" aria-hidden="true"><i style="width:${Math.min(100, Math.round(n / doel * 100))}%"></i></span>
    <span class="sub">${ico('flame')} ${huidig} ${huidig === 1 ? 'dag' : 'dagen'} op rij · ${week}/7 deze week</span>`;
}

// De kaart Voortgang: staat op de voorpagina tussen de volgende training en het weer
// Onder de kaart staat wanneer de stappen voor het laatst zijn opgehaald, met de knop om ze nu bij te werken.
// Die staat buiten de link, want een knop in een link werkt niet goed.
const voortgangKaart = () => `<div class="st-voortgang-blok">
  <a class="kaart st-app st-breed st-voortgang" href="#stappen">
    <span class="st-ico">${ico('footprints')}</span>
    <span class="st-tekst"><strong>Voortgang</strong>${voortgangTegel()}</span>
    <span class="st-pijl">${ico('arrowRight')}</span>
  </a>
  ${stappenVerbonden() ? `<div class="st-bijwerk">
    <span class="sub" aria-live="polite">${esc(stappenStatus())}</span>
    <button class="knop st-bijwerk-knop" type="button" data-stappen-sync${stappenBezig ? ' disabled' : ''}>${ico('refresh')}Nu bijwerken</button>
  </div>` : ''}
</div>`;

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
      <div class="ha-volgende">${vandaagRegel()}${volgendeKaart(v)}${voortgangKaart()}${weerBlok(v)}</div>
      <h2 class="st-kop">Jouw trainingen</h2>
      <nav class="st-apps" aria-label="Onderdelen">
        <a class="kaart st-app" href="#home">
          <span class="st-ico">${ico('sneaker')}</span>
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
  const alleLijst = alle();
  const klaarTotaal = alleLijst.filter(isKlaar).length;
  const dagenTot = race - vandaag;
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
      <div class="st-apps m-tabs m-voortgang">${voortgangKaart()}</div>
      ${weer}
    </div>
    <h2 class="st-kop">Jouw trainingen</h2>
    <nav class="st-apps m-tabs" aria-label="Onderdelen">
      <a class="kaart st-app" href="#home">
        <span class="st-ico">${ico('sneaker')}</span>
        <strong>Hardlopen</strong>
        <span class="sub">${klaarTotaal} van ${alleLijst.length} trainingen${dagenTot > 0 ? ` · nog ${dagenTot} dagen` : ''}</span>
        <span class="st-pijl">${ico('arrowRight')}</span>
      </a>
      <a class="kaart st-app${bezig ? ' bezig' : ''}" href="#kracht">
        <span class="st-ico">${ico('dumbbell')}</span>
        <strong>Krachttraining</strong>
        <span class="sub">${krachtSub}</span>
        <span class="st-pijl">${ico('arrowRight')}</span>
      </a>
    </nav>`;
}
