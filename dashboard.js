'use strict';

/*
 * Voorpagina van de hele app (#start): wat je vandaag moet doen (hardlopen) en twee tegels
 * om naar de onderdelen te gaan: het hardloopschema en de krachttraining.
 * Gebruikt de hulpjes van app.js (volgende, volgendeKaart, ...) en kracht.js (kr, weekStart);
 * alles pas op het moment van tekenen, dus de laadvolgorde blijft zoals die was.
 */

function tekenStart() {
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
