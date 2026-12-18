'use strict';

/* Opstarten van de losse krachttraining-app: thema volgen en het scherm tekenen. */

// Het hardloopschema is standaard donker zonder data-theme en licht met data-theme="licht"
if (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) delete document.documentElement.dataset.theme;
vulIconen();
tekenKracht();
