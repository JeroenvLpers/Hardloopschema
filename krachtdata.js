'use strict';

/*
 * Krachttraining – gegevens en berekeningen (geen scherm, geen opslag).
 * Hier staat de standaard oefeningenbibliotheek en de rekenregels voor volume,
 * geschat 1-herhalingsmaximum (1RM), records (PR's), prestaties en statistieken.
 * kracht.js gebruikt dit voor de schermen. De data zelf staat in staat.kracht (zie app.js).
 */

const SPIERGROEPEN = ['Borst', 'Rug', 'Schouders', 'Biceps', 'Triceps', 'Onderarmen', 'Quadriceps', 'Hamstrings', 'Billen', 'Kuiten', 'Core', 'Heel lichaam'];

// Soort invoer: 'kg' = gewicht × herhalingen, 'reps' = alleen herhalingen (eigen lichaamsgewicht), 'tijd' = seconden (bijv. plank)
const OEF_SOORT = { kg: 'Gewicht × herhalingen', reps: 'Alleen herhalingen', tijd: 'Tijd' };

// [naam, spiergroep, materiaal, soort]. Het id wordt 'std-' + de positie in deze lijst, dus alleen onderaan toevoegen!
const STANDAARD_OEFENINGEN = [
  ['Bench Press (Barbell)', 'Borst', 'Stang'], ['Bench Press (Dumbbell)', 'Borst', 'Dumbbell'], ['Incline Bench Press (Barbell)', 'Borst', 'Stang'],
  ['Incline Bench Press (Dumbbell)', 'Borst', 'Dumbbell'], ['Chest Press (Machine)', 'Borst', 'Machine'], ['Dumbbell Fly', 'Borst', 'Dumbbell'],
  ['Cable Crossover', 'Borst', 'Kabel'], ['Push Up', 'Borst', 'Lichaamsgewicht', 'reps'], ['Dip', 'Triceps', 'Lichaamsgewicht', 'reps'],
  ['Deadlift', 'Rug', 'Stang'], ['Romanian Deadlift', 'Hamstrings', 'Stang'], ['Pull Up', 'Rug', 'Lichaamsgewicht', 'reps'],
  ['Lat Pulldown', 'Rug', 'Kabel'], ['Bent Over Row (Barbell)', 'Rug', 'Stang'], ['One Arm Row (Dumbbell)', 'Rug', 'Dumbbell'],
  ['Seated Cable Row', 'Rug', 'Kabel'], ['T-Bar Row', 'Rug', 'Stang'], ['Face Pull', 'Schouders', 'Kabel'], ['Back Extension', 'Rug', 'Lichaamsgewicht', 'reps'],
  ['Shoulder Press (Barbell)', 'Schouders', 'Stang'], ['Shoulder Press (Dumbbell)', 'Schouders', 'Dumbbell'], ['Shoulder Press (Machine)', 'Schouders', 'Machine'],
  ['Lateral Raise (Dumbbell)', 'Schouders', 'Dumbbell'], ['Front Raise (Dumbbell)', 'Schouders', 'Dumbbell'], ['Reverse Fly (Dumbbell)', 'Schouders', 'Dumbbell'], ['Shrug (Dumbbell)', 'Schouders', 'Dumbbell'],
  ['Bicep Curl (Barbell)', 'Biceps', 'Stang'], ['Bicep Curl (Dumbbell)', 'Biceps', 'Dumbbell'], ['Hammer Curl', 'Biceps', 'Dumbbell'],
  ['Preacher Curl', 'Biceps', 'Stang'], ['Cable Curl', 'Biceps', 'Kabel'],
  ['Triceps Pushdown', 'Triceps', 'Kabel'], ['Skull Crusher', 'Triceps', 'Stang'], ['Overhead Triceps Extension', 'Triceps', 'Dumbbell'], ['Close Grip Bench Press', 'Triceps', 'Stang'],
  ['Wrist Curl (Dumbbell)', 'Onderarmen', 'Dumbbell'],
  ['Squat (Barbell)', 'Quadriceps', 'Stang'], ['Front Squat', 'Quadriceps', 'Stang'], ['Leg Press', 'Quadriceps', 'Machine'], ['Leg Extension', 'Quadriceps', 'Machine'],
  ['Bulgarian Split Squat', 'Quadriceps', 'Dumbbell'], ['Lunge (Dumbbell)', 'Quadriceps', 'Dumbbell'], ['Goblet Squat', 'Quadriceps', 'Dumbbell'], ['Hack Squat', 'Quadriceps', 'Machine'],
  ['Lying Leg Curl', 'Hamstrings', 'Machine'], ['Seated Leg Curl', 'Hamstrings', 'Machine'], ['Good Morning', 'Hamstrings', 'Stang'],
  ['Hip Thrust (Barbell)', 'Billen', 'Stang'], ['Glute Bridge', 'Billen', 'Lichaamsgewicht', 'reps'], ['Cable Glute Kickback', 'Billen', 'Kabel'], ['Step Up', 'Billen', 'Dumbbell'],
  ['Standing Calf Raise', 'Kuiten', 'Machine'], ['Seated Calf Raise', 'Kuiten', 'Machine'],
  ['Plank', 'Core', 'Lichaamsgewicht', 'tijd'], ['Crunch', 'Core', 'Lichaamsgewicht', 'reps'], ['Hanging Leg Raise', 'Core', 'Lichaamsgewicht', 'reps'],
  ['Cable Crunch', 'Core', 'Kabel'], ['Russian Twist', 'Core', 'Lichaamsgewicht', 'reps'], ['Ab Wheel Rollout', 'Core', 'Overig', 'reps'], ['Side Plank', 'Core', 'Lichaamsgewicht', 'tijd'],
  ['Kettlebell Swing', 'Heel lichaam', 'Kettlebell'], ["Farmer's Walk", 'Heel lichaam', 'Dumbbell', 'tijd'], ['Burpee', 'Heel lichaam', 'Lichaamsgewicht', 'reps'],
  ['Overhead Press (Barbell)', 'Schouders', 'Stang'], ['Weighted Pull Up', 'Rug', 'Lichaamsgewicht'], ['Weighted Dip', 'Triceps', 'Lichaamsgewicht'],
].map(([naam, groep, materiaal, soort], i) => ({ id: 'std-' + i, naam, groep, materiaal, soort: soort || 'kg', eigen: false }));

const SET_SOORT = { n: { label: 'Normaal', kort: '' }, w: { label: 'Warming-up', kort: 'W' }, d: { label: 'Dropset', kort: 'D' }, f: { label: 'Tot falen', kort: 'F' } };

/* ---------- Rekenregels ---------- */

// Geschat 1RM volgens Epley. Bij 1 herhaling is het gewoon het gewicht zelf.
const e1rm = (kg, reps) => (reps <= 1 ? kg : kg * (1 + reps / 30));

// Volume van één set: kg × reps (bij alleen reps/tijd telt het aantal zelf)
function setVolume(s, soort) {
  if (soort === 'kg') return (s.kg || 0) * (s.reps || 0);
  return s.reps || 0;
}

// Telt een set mee voor statistieken en records? Afgevinkt en niet warming-up.
const telt = (s) => !!s.klaar && s.t !== 'w';
const isLeeg = (s, soort) => !(soort === 'kg' ? s.kg > 0 && s.reps > 0 : s.reps > 0);

// Tekst bij een set, bijv. '80 kg × 8', '12 reps', '0:45'
function setTekst(s, soort) {
  const g = (n) => n.toLocaleString('nl-NL', { maximumFractionDigits: 2 });
  if (soort === 'kg') return `${g(s.kg || 0)} kg × ${s.reps || 0}`;
  if (soort === 'tijd') return `${Math.floor((s.reps || 0) / 60)}:${String((s.reps || 0) % 60).padStart(2, '0')}`;
  return `${s.reps || 0} reps`;
}

// Tekst met komma of punt naar getal ('82,5' -> 82.5). Ongeldig of negatief wordt 0.
function leesKrachtGetal(tekst) {
  const n = parseFloat(String(tekst).replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

// Tijd als '1:30' of '90' naar seconden
function leesTijd(tekst) {
  const t = String(tekst).trim();
  const m = t.match(/^(\d+):(\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return Math.round(leesKrachtGetal(t));
}

/* ---------- Records (PR's) ---------- */

// Beste waarden per oefening uit een lijst trainingen: { [oefId]: { gewicht, e1rm, setVol } }
function recordsVan(trainingen, vind) {
  const rec = {};
  for (const w of trainingen) {
    for (const o of w.oef) {
      const soort = (vind(o.id) || {}).soort || 'kg';
      const r = rec[o.id] || (rec[o.id] = { gewicht: 0, e1rm: 0, setVol: 0, reps: 0 });
      for (const s of o.sets.filter(telt)) {
        if (soort === 'kg') {
          r.gewicht = Math.max(r.gewicht, s.kg || 0);
          r.e1rm = Math.max(r.e1rm, e1rm(s.kg || 0, s.reps || 0));
          r.setVol = Math.max(r.setVol, setVolume(s, soort));
        } else {
          r.reps = Math.max(r.reps, s.reps || 0);
        }
      }
    }
  }
  return rec;
}

// Welke records zijn er in deze training gebroken t.o.v. alles ervoor? [{ oef, soort, waarde }]
// Alleen als er al eerder een waarde was (de allereerste keer een oefening doen is nog geen record).
function krachtNieuweRecords(training, eerder, vind) {
  const oud = recordsVan(eerder, vind);
  const nu = recordsVan([training], vind);
  const uit = [];
  for (const [id, n] of Object.entries(nu)) {
    const o = oud[id];
    if (!o) continue;
    const check = (soort, a, b) => { if (a > b && b > 0) uit.push({ oef: id, soort, waarde: a }); };
    check('gewicht', n.gewicht, o.gewicht);
    check('e1rm', n.e1rm, o.e1rm);
    check('setVol', n.setVol, o.setVol);
    check('reps', n.reps, o.reps);
  }
  return uit;
}

const RECORD_NAAM = { gewicht: 'Zwaarste gewicht', e1rm: 'Beste 1RM', setVol: 'Beste set-volume', reps: 'Meeste herhalingen' };

/* ---------- Samenvattingen ---------- */

// Totalen van één training: volume (kg), sets, reps, duur (sec)
function samenvatting(w, vind) {
  let volume = 0, sets = 0, reps = 0;
  for (const o of w.oef) {
    const soort = (vind(o.id) || {}).soort || 'kg';
    for (const s of o.sets.filter(telt)) {
      sets++;
      reps += soort === 'tijd' ? 0 : s.reps || 0;
      if (soort === 'kg') volume += setVolume(s, soort);
    }
  }
  return { volume, sets, reps, duur: w.eind && w.start ? Math.round((w.eind - w.start) / 1000) : 0 };
}

// Alle afgeronde sets van één oefening, oud naar nieuw: [{ datum (ms), set, training }]
function historieVan(trainingen, oefId) {
  const uit = [];
  for (const w of trainingen) for (const o of w.oef) if (o.id === oefId) for (const s of o.sets.filter(telt)) uit.push({ datum: w.eind || w.start, set: s, training: w });
  return uit.sort((a, b) => a.datum - b.datum);
}

// Per trainingsdag de beste waarde van een oefening, voor de voortgangsgrafiek
// maat: 'e1rm' | 'gewicht' | 'volume' (totaal volume per training) | 'reps'
function reeksVan(trainingen, oefId, soort, maat) {
  const perDag = new Map();
  for (const h of historieVan(trainingen, oefId)) {
    const sleutel = h.training.id;
    const v = soort === 'kg'
      ? (maat === 'e1rm' ? e1rm(h.set.kg || 0, h.set.reps || 0) : maat === 'gewicht' ? h.set.kg || 0 : setVolume(h.set, soort))
      : h.set.reps || 0;
    const huidig = perDag.get(sleutel) || { datum: h.datum, waarde: 0 };
    huidig.waarde = maat === 'volume' ? huidig.waarde + v : Math.max(huidig.waarde, v);
    perDag.set(sleutel, huidig);
  }
  return [...perDag.values()].sort((a, b) => a.datum - b.datum);
}

// Maandag 00:00 (lokale tijd) van de week waarin ms valt
function weekStart(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
const WEEK_MS = 7 * 864e5;

// Aantal trainingen per week, laatste n weken (oud naar nieuw): [{ start (ms), aantal, volume }]
function perWeek(trainingen, n, nu, vind) {
  const eerste = weekStart(nu) - (n - 1) * WEEK_MS;
  const rij = Array.from({ length: n }, (_, i) => ({ start: eerste + i * WEEK_MS, aantal: 0, volume: 0 }));
  for (const w of trainingen) {
    const i = Math.round((weekStart(w.start) - eerste) / WEEK_MS);
    if (i >= 0 && i < n) { rij[i].aantal++; rij[i].volume += samenvatting(w, vind).volume; }
  }
  return rij;
}

// Aantal sets per spiergroep in de laatste dagen: [{ groep, sets }] van veel naar weinig
function setsPerGroep(trainingen, dagen, nu, vind) {
  const vanaf = nu - dagen * 864e5;
  const tel = {};
  for (const w of trainingen) {
    if (w.start < vanaf) continue;
    for (const o of w.oef) {
      const g = (vind(o.id) || {}).groep;
      if (g) tel[g] = (tel[g] || 0) + o.sets.filter(telt).length;
    }
  }
  return Object.entries(tel).filter(([, n]) => n > 0).map(([groep, sets]) => ({ groep, sets })).sort((a, b) => b.sets - a.sets);
}

// Hoeveel weken op rij (t/m deze week) minstens één training? Een lege huidige week breekt de reeks nog niet.
function weekReeks(trainingen, nu) {
  const weken = new Set(trainingen.map((w) => weekStart(w.start)));
  let w = weekStart(nu);
  if (!weken.has(w)) w -= WEEK_MS;
  let n = 0;
  while (weken.has(w)) { n++; w -= WEEK_MS; }
  return n;
}

/* ---------- Prestaties ---------- */

// Mijlpalen. Elke heeft een id, titel, uitleg en of hij behaald is (met voortgang 0..1).
function krachtPrestaties(trainingen, vind) {
  const aantal = trainingen.length;
  let volume = 0, sets = 0, records = 0;
  for (const w of trainingen) {
    const s = samenvatting(w, vind);
    volume += s.volume; sets += s.sets;
    records += (w.prs || []).length;
  }
  const lang = Math.max(0, ...trainingen.map((w) => samenvatting(w, vind).duur));
  const reeks = Math.max(weekReeks(trainingen, Date.now()), 0);
  const stap = (id, icoon, titel, uitleg, nu, doel) => ({ id, icoon, titel, uitleg, nu, doel, behaald: nu >= doel, voortgang: Math.min(1, nu / doel) });
  return [
    stap('k1', 'dumbbell', 'Eerste training', 'Rond je eerste krachttraining af', aantal, 1),
    stap('k10', 'dumbbell', '10 trainingen', 'Rond 10 krachttrainingen af', aantal, 10),
    stap('k25', 'medal', '25 trainingen', 'Rond 25 krachttrainingen af', aantal, 25),
    stap('k50', 'medal', '50 trainingen', 'Rond 50 krachttrainingen af', aantal, 50),
    stap('k100', 'trophy', '100 trainingen', 'Rond 100 krachttrainingen af', aantal, 100),
    stap('v10k', 'zap', '10.000 kg getild', 'Totaal volume van 10 ton', volume, 1e4),
    stap('v100k', 'zap', '100.000 kg getild', 'Totaal volume van 100 ton', volume, 1e5),
    stap('v1m', 'mountain', '1 miljoen kg getild', 'Totaal volume van 1000 ton', volume, 1e6),
    stap('s100', 'target', '100 sets', 'Doe 100 sets in totaal', sets, 100),
    stap('s1000', 'target', '1000 sets', 'Doe 1000 sets in totaal', sets, 1000),
    stap('pr1', 'flame', 'Eerste record', 'Verbreek een persoonlijk record', records, 1),
    stap('pr25', 'flame', '25 records', 'Verbreek 25 persoonlijke records', records, 25),
    stap('w4', 'calendar', '4 weken op rij', 'Train 4 weken achter elkaar', reeks, 4),
    stap('w12', 'calendar', '12 weken op rij', 'Train 12 weken achter elkaar', reeks, 12),
    stap('u1', 'clock', 'Uurtje doorzetten', 'Een training van minstens 1 uur', lang, 3600),
  ];
}
