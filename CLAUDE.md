# Hardloopschema – instructies voor Claude

Persoonlijke app van Jeroen, alleen voor eigen gebruik. Oorspronkelijk een hardloopschema (NN CPC Loop Den Haag, 14 maart 2027, halve marathon). Het plan is om er een Hevy-achtige krachttraining-tracker aan toe te voegen.

## Taal en toon
- Alles in het **Nederlands**: UI-teksten, commentaar in de code, commitberichten, PR's en antwoorden aan Jeroen.
- Commentaar legt uit *waarom*, in gewone taal (zie de kopcommentaren bovenaan elk bestand als voorbeeld).
- Het is een eigen app voor één persoon: geen accounts, geen over-engineering.

## Stack en opzet
- Statische PWA in **vanilla JavaScript**, HTML en CSS. Geen build-stap, geen bundler, geen npm, geen frameworks of bibliotheken. Grafieken zijn pure SVG/HTML.
- Elk bestand begint met `'use strict';` en een kopcommentaar dat zegt wat het doet. Houd dat zo.
- Scripts worden als gewone `<script>`-tags geladen in `index.html` en delen één globale scope. **Volgorde telt**: `app.js` laadt als laatste en roept functies uit de andere bestanden aan. Bestanden daarvoor bevatten alleen functies/constanten, geen code die direct draait.
- Het schema staat in `schema.json` (weken, trainingen, routes, wedstrijd). De logica in `app.js`.

## Bestanden
| Bestand | Rol |
|---|---|
| `index.html` | Navigatie en de view-secties (`#view-home`, `#view-schema`, …) |
| `app.js` | Alle hoofdlogica: staat, opslag, pagina's tekenen, afvinken |
| `style.css` | Alle styling; thema's via CSS-variabelen (o.a. `--accent`) |
| `schema.json` | Het trainingsschema en de standaardinstellingen |
| `voortgang.js` | Progressiekaart (deze week vs. eerdere weken) en nabespreking na afvinken |
| `grafieken.js` | Herbruikbare SVG-grafieken (geven HTML-strings terug) |
| `aanpassen.js` | Dynamisch schema: tempo's schuiven mee, alleen na Accepteren |
| `extra.js` | Weer (Open-Meteo), Race-tab, routekaart |
| `hartslag.js` | Hartslagzones en calculator |
| `garmin.js` / `fit.js` | Garmin-koppeling via eigen Worker en FIT-bestanden lezen |
| `wrapped.js` | Route tekenen, badges, weekoverzicht in Wrapped-stijl |
| `herinnering.js` | Web Push-herinneringen (app-kant) |
| `iconen.js` | Lucide-stijl iconen: `ico('home')` of `<i data-ico="home"></i>` |
| `kunst.js` | Gegenereerde berglandschappen uit een vast zaadje |
| `sw.js` | Service worker: offline, push-meldingen |

De Worker waar `garmin.js` en `herinnering.js` naar verwijzen (`worker/`) zit **niet** in deze repo.

## Navigatie
- Hash-routing: `#home`, `#schema`, `#statistieken`, `#wedstrijd`. De koppeling staat in `HASH` en `VIEWS` in `app.js`; `naarPagina()` en `tekenPagina()` doen het werk.
- Een nieuwe pagina vraagt: een `<section id="view-…" class="view" hidden>` plus een `nav-item` in `index.html`, een regel in `HASH` en `VIEWS`, en een tekenfunctie.

## Opslag en gegevens (belangrijk)
- Alle gebruikersdata staat in `localStorage` onder de sleutel `hardloopschema-v1` (`OPSLAG` in `app.js`). **Verander deze sleutel nooit**, anders is Jeroen zijn gegevens kwijt. Nieuwe velden voeg je toe aan het bestaande staat-object (met een veilige standaardwaarde voor oude data), geen nieuwe sleutel voor hetzelfde.
- Losse caches: `hardloopschema-weer` (localStorage) en de service-worker-caches `hardloopschema-fonts` en `hardloopschema-meta`.
- Voor krachttraining (workouts, oefeningen, sets, gewicht × herhalingen): bouw voort op hetzelfde staat-object, in een eigen module (bijv. `kracht.js`), en houd het schema.json-formaat van het hardlopen intact.

## Service worker en updates
- Elk nieuw bestand moet in de lijst `BESTANDEN` in `sw.js` én als `<script>` in `index.html`.
- **Verhoog `CACHE` in `sw.js`** (nu `hardloopschema-v17`) bij elke wijziging aan bestanden, anders ziet de telefoon de update niet of pas laat.
- De SW haalt eerst online op en valt terug op de cache; de app moet offline blijven werken.

## Stijl van code en UI
- Mobile-first, Hevy-/Strava-achtig: rustig, veel witruimte, duidelijke kaarten. Er is licht en donker thema; gebruik CSS-variabelen, geen vaste kleuren.
- Toegankelijkheid: `aria-label`s, `hidden` voor verborgen views, bruikbaar met één duim.
- Iconen via `iconen.js` (voeg daar nieuwe aan toe in Lucide-stijl, 24×24, lijndikte 2).
- Houd functies klein en gedeelde hulpjes herbruikbaar; plak geen kopieën van bestaande code.

## Draaien en testen
- Geen build. Serveer de map statisch en open in de browser, bijv. `python3 -m http.server 8000` en ga naar `http://localhost:8000` (een service worker werkt alleen via localhost of https).
- Er zijn geen geautomatiseerde tests. Controleer wijzigingen in de browser (ook donker thema, smal scherm en offline) en kijk in de console op fouten.
- Test dat bestaande data blijft werken na een wijziging aan de opslag.

## Git
- Hoofdbranch: `main`. Werk op een eigen branch en maak een PR; commitberichten in het Nederlands, kort en concreet.
- Commit geen geheimen of persoonlijke gegevens (Garmin-tokens, Worker-sleutels).
