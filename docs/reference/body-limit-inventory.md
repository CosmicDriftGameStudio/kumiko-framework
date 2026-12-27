---
status: reference
verified: 2026-12-21
---

# Body-Limit-Inventar: welche Routes ein Request-Body-Limit haben

`registerBodyLimit` (`packages/framework/src/api/route-registrars.ts`) hängt ein
Limit an `/api/*`, standardmäßig 1 MiB (`DEFAULT_MAX_REQUEST_BYTES`,
`maxRequestBytes` an der Server-Option). Eine neue Route unter `/api/` ist damit
ohne Eintrag abgedeckt. `maxRequestBytes <= 0` schaltet das Limit ab, gedacht für
einen Reverse-Proxy, der vorgelagert deckelt. Es gibt keine Liste der limitierten
Pfade mehr, nur eine Liste der Ausnahmen.

## Ausnahmen und eigene Limits

| Route | Pfad | Limit |
|---|---|---|
| `files` | `/api/files` | `BODY_LIMIT_OPT_OUT_PATHS` (`api-constants.ts`): kein Default-Limit, stattdessen ein eigenes `bodyLimit` in `file-routes.ts` vor `parseBody`, abgeleitet aus `maxUploadSize` und den Feld-`maxSize`; anonyme Aufrufer nur nach den Feldern mit Anonym-Upload |
| `clientErrors` | `/api/client-errors` | Default plus eigenes, kleineres `bodyLimit` in `client-error-route.ts` |
| Signatur-Routes außerhalb von `/api` (Webhook-Empfänger, OAuth-Callbacks) | beliebig | `bodyLimitForRoutePath` setzt dasselbe Limit auf die eigene Handler-Kette, weil `/api/*` sie nicht erfasst |
| `r.signatureRoute`, jede Methode | auch unter `/api` | wie die Signatur-Einträge der `extraRoutes`; kein Opt-out pro Route |
| `r.httpRoute`, jede Methode | außerhalb von `/api` | Default (`maxRequestBytes`) über `bodyLimitForRoutePath`; kein Opt-out pro Route |

Eine Route auf `BODY_LIMIT_OPT_OUT_PATHS` zu setzen ist nur für Routes mit eigenem,
bewusst anderem Größenvertrag richtig. Ein vergessener Eintrag ist ungefährlich
(zu streng, nie unlimitiert).

## Routes ohne Request-Body-Limit

`health` (`/health`), `healthReady` (`/health/ready`) und `version` (`/version`)
hängen am Root-`app`, nicht unter `/api`, und lesen den Body nie. `sse`
(`GET /api/sse`) liegt unter `/api/*`; das Limit prüft nur den Request-Body, die
gestreamte Antwort läuft unverändert durch.

## Alles andere unter `/api/*`

`write`, `batch`, `query`, `queryBatch`, `command`, `stream` und alle
`auth*`-Routes (auch die, die erst durch `config.passwordReset`,
`emailVerification`, `accountUnlock`, `signup` oder `invite` gemountet werden)
fallen unter das Default-Limit, ohne dass sie irgendwo aufgelistet sind.
