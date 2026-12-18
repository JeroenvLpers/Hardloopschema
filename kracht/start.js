'use strict';

/*
 * Opstarten van de losse krachttraining-app: altijd het lichte thema (zoals het hardloopschema) en het scherm tekenen.
 * Verandert iets van buiten (bijv. de omgeving waarin de pagina draait) het thema, dan zetten we het terug op licht.
 */

const houLicht = () => {
  const el = document.documentElement;
  if (el.dataset.theme !== 'licht') el.dataset.theme = 'licht';
  if (el.style.colorScheme !== 'light') el.style.colorScheme = 'light';
};
houLicht();
new MutationObserver(houLicht).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });

vulIconen();
tekenKracht();
