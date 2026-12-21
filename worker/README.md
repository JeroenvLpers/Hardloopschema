# Worker (Cloudflare)

`index.js` is de code van je Worker. Plak hem in het Cloudflare-dashboard (Workers & Pages, je Worker, **Edit code**) en klik op **Deploy**. Er staan geen geheimen in; die zet je in het dashboard.

## Bestaande instellingen (Garmin en herinneringen)

Geheimen: `GARMIN_API_KEY`, `APP_TOKEN`, `VAPID_PUBLIC`, `VAPID_PRIVATE`, `VAPID_SUBJECT`.
KV-binding: `MELDINGEN`. Cron Trigger: elk kwartier (`*/15 * * * *`).

## Nieuw: stappen uit Google Health

### 1. Google Cloud
1. Maak een project en zet de **Google Health API** aan (APIs & Services, Bibliotheek).
2. Google Auth Platform: doelgroep **Extern**, toegangsbereik `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly`, en je eigen account als **testgebruiker**.
3. Clients, **Client maken**, type **Webtoepassing**:
   - Geautoriseerde JavaScript-bronnen: leeg laten.
   - Geautoriseerde omleidings-URI: `https://JOUW-WORKER.workers.dev/google/callback` (het adres van je Worker, met `/google/callback` erachter).
4. Kopieer het **client-ID** en het **client-geheim**.
5. Zet de publicatiestatus bij Doelgroep op **In productie** ("Publiceren"). Je hoeft niets te laten verifiëren; je krijgt alleen de waarschuwing "niet geverifieerd". Blijft de status op Testen, dan verloopt de koppeling elke 7 dagen.

### 2. Cloudflare-dashboard
Workers & Pages, je Worker, **Settings**, **Variables and Secrets**, **Add**:

| Type | Naam | Waarde |
|---|---|---|
| Secret | `GOOGLE_CLIENT_ID` | het client-ID |
| Secret | `GOOGLE_CLIENT_SECRET` | het client-geheim |

Verder niets: de KV-binding `MELDINGEN` en de Cron Trigger heb je al. Klik daarna op **Deploy**.

Controle: open `https://JOUW-WORKER.workers.dev/health`. Daar moet nu `"googleIngesteld": true` staan.

### 3. In de app
Open de app, ga naar Stappen en tik op **Verbind met Google Health**. Meldingen als de app dicht is werken alleen als de herinnering (Web Push) aanstaat in het menu.
