---
title: "Token, Fehler und Listen"
description: "Lege einen Token für Helpdesk an, wähle seine Rechte und schlage Fehler und Listen nach."
---

Mit einem API-Token kann ein Skript oder ein anderes Programm die API von Helpdesk in deinem Namen aufrufen. Seine Rechte bestimmen, welche Daten er lesen oder ändern darf.

## Token anlegen

1. Öffne Einstellungen › API-Tokens.
2. Wähle **Neuen Token erstellen**.
3. Gib einen Namen ein und lege fest, wie viele Tage der Token gültig ist. Wähle dann in der Zeile jedes Bereichs eine Stufe: Kein Zugriff, Lesen oder Lesen und ändern. Angeboten werden nur Stufen, die deine Rolle erlaubt. Erstelle den Token. Fragt die Seite nach, bestätige, dass du es bist.
4. Kopiere den Token. Er beginnt mit `kpat_` und wird nur einmal angezeigt.

Der Token funktioniert nicht mehr, wenn du dein Passwort änderst oder das Konto verlässt. Für ein Programm, das dauerhaft läuft, lege ihn mit einem eigenen Benutzer an.

Ein Token läuft nach 90 Tagen ab, wenn du nichts anderes wählst, möglich sind höchstens 3650 Tage. Verschickt die App Benachrichtigungen, bekommst du 14 Tage vor Ablauf eine.

## Token verwenden

Sende den Token im Header `Authorization`. Anfragen mit Token brauchen weder Cookie noch CSRF-Token.

**Beispielaufruf**

```bash
curl -X POST \
  https://ticketing.example.com/api/query \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "type": "ticketing:query:ticket:detail",
  "payload": {
    "id": "00000000-0000-4000-8000-000000000001"
  }
}'
```

Ersetze in den Beispielen `https://ticketing.example.com` durch die Adresse deiner Installation und `$API_TOKEN` durch deinen Token.

## Rechte

Ohne Auswahl hat der Token auf einen Bereich keinen Zugriff. Sonst gibt es zwei Stufen, „Lesen“ und „Lesen und ändern“. Die zweite erlaubt auch alles, was die erste erlaubt. Der Name in Code-Schrift ist der, den die Token-Liste zeigt.

| Bereich | Stufe | Aufrufe |
| --- | --- | --- |
| Tickets | Lesen `tickets:read` | Ticket anzeigen, Tickets auflisten |
| Tickets | Lesen und ändern `tickets:write` | Ticket schließen, Ticket anlegen, Ticket ändern |

## Ratenbegrenzung

Diese App erlaubt 60 Aufrufe pro Token je 60 Sekunden; der Standard ist 120 je 60. Darüber antwortet die API mit 429 `pat_rate_limited`.

## Token widerrufen

Widerrufe einen Token in Einstellungen › API-Tokens, sobald du ihn nicht mehr brauchst. Ein Token handelt immer mit deinen aktuellen Rollen.

## Sicherheit

- Behandle einen Token wie ein Passwort. Bewahre ihn in einem Passwort-Manager oder Secret Store auf, nie im Code, in einem Repository, in einer App oder Webseite oder in einem Log.
- Gib jedem Skript einen eigenen Token mit nur den Rechten, die es braucht.
- Widerrufe Tokens, die du nicht mehr nutzt. Widerrufe einen Token sofort, wenn er in fremde Hände gelangt sein könnte.

## Adressen

| Adresse | Was sie tut |
| --- | --- |
| `POST /api/query` | Liest Daten. Ändert nie etwas. |
| `POST /api/query-batch` | Führt mehrere Abfragen in einem Aufruf aus. Jede wird einzeln geprüft, eine fehlgeschlagene beeinflusst die anderen nicht. |
| `POST /api/write` | Ändert Daten: anlegen, ändern, löschen oder eine bestimmte Aktion. |
| `POST /api/batch` | Führt mehrere Schreibaufrufe zusammen aus: entweder alle oder keinen. |

## Konto

Sende einen API-Token im Header `Authorization` als `Bearer <token>`. Anfragen mit Token brauchen weder Cookie noch CSRF-Token. Der Token legt auch das Konto fest, in dem die Anfrage läuft. Du sendest also nie eine Konto- oder Mandanten-ID.

Ein Browser-Frontend meldet sich stattdessen an: `POST /api/auth/login` mit `email` und `password` setzt das Session-Cookie `kumiko_auth` (HttpOnly) und das Cookie `kumiko_csrf`, das Skripte lesen können. Hat der Nutzer die Bestätigung in zwei Schritten eingeschaltet, lautet die Antwort `{ mfaRequired: true, challengeToken }` und setzt keine Cookies; sende `{ challengeToken, code }` an `POST /api/auth/mfa/verify`, das dann beide Cookies setzt. `{ mfaSetupRequired: true, preauthSetupToken }` heißt, der Nutzer muss zuerst die Bestätigung in zwei Schritten einrichten; starte mit `POST /api/auth/mfa/preauth-enable-start` und sende `preauthSetupToken` und `accountLabel` (die eingegebene E-Mail-Adresse). Welche Anmeldewege es gibt, hängt von der Konfiguration der App ab. Der Browser schickt das Session-Cookie bei jedem Aufruf mit. Kopiere den Wert von `kumiko_csrf` bei jedem Schreibaufruf in den Header `X-CSRF-Token`; fehlt er oder stimmt er nicht, antwortet der Server mit 403 `csrf_token_mismatch`. Mit sicheren Cookies (`auth.secureCookies`, standardmäßig an bei `NODE_ENV=production`) und ohne `cookieDomain` tragen beide Cookie-Namen das Präfix `__Host-`. Lies das CSRF-Cookie zuerst als `__Host-kumiko_csrf` und weiche sonst auf `kumiko_csrf` aus. Außerdem weist der Server Cookie-Anfragen, die Daten ändern und von einem fremden `Origin` kommen, mit 403 `origin_not_allowed` ab. Erlaubt sind die Einträge von `auth.allowedOrigins` (exakter Vergleich, keine Wildcards) oder, wenn das nicht gesetzt ist, der öffentliche Origin der App und der eigene Host der API. Ist kein öffentlicher Origin bekannt oder `auth.unsafeSkipOriginCheck: true` gesetzt, gibt es keinen Origin-Check und nur der CSRF-Token schützt Schreibzugriffe. Der Server setzt keine CORS-Header: Ein Frontend auf einem anderen Origin kann die API nicht direkt aus dem Browser aufrufen. Liefere es vom selben Origin aus, zum Beispiel hinter einem Reverse Proxy, oder rufe die API mit einem Token von deinem eigenen Server aus auf.

## Request-Body

`type` ist der Name des Aufrufs, zum Beispiel `ticketing:query:ticket:detail`. `payload` enthält seine Felder. `requestId` ist optional, siehe unten. Das Payload darf höchstens 20 Ebenen tief verschachtelt sein.

## Antworten

Ein erfolgreiches Lesen liefert `data`. Ein erfolgreiches Schreiben liefert `isSuccess: true` und `data`.

Bei einem Fehler ist der HTTP-Status 4xx oder 5xx und der Body enthält `error`. Schreibaufrufe liefern zusätzlich `isSuccess: false`. Werte `error.code` und den Status aus. `message` ist für Menschen gedacht und kann sich ändern.

## Fehlercodes

| Code | HTTP-Status | Bedeutung |
| --- | --- | --- |
| `ambiguous_auth` | 400 | Der Aufruf enthielt Session-Cookie und Token. Sende nur eines von beiden. |
| `validation_error` | 400 | Die Daten in `payload` passen nicht zu den Feldern des Aufrufs. `details` nennt die Felder. `unknown_field` kommt nur, wenn die Liste `fields` einer Listenabfrage ein Feld nennt, das sie nicht liefern kann. Sonst wird ein unbekannter Schlüssel in `payload` ohne Fehler ignoriert, auch beim Schreiben: Prüfe die Schreibweise. |
| `invalid_token` | 401 | Der Token ist unbekannt, widerrufen oder abgelaufen. |
| `missing_token` | 401 | Der Header `Authorization` fehlt. |
| `unauthenticated` | 401 | Es wurden keine gültigen Zugangsdaten gesendet. |
| `access_denied` | 403 | Dem Token fehlt das Recht für diesen Aufruf, oder es gibt den Aufruf nur in der App. Welches Recht nötig ist, steht bei jedem Aufruf in der Zeile „Recht“. |
| `feature_disabled` | 403 | Diese Funktion ist abgeschaltet oder nicht Teil deines Tarifs. |
| `not_found` | 404 | Der Datensatz existiert nicht oder du darfst ihn nicht sehen. |
| `conflict` | 409 | Die Änderung widerspricht dem aktuellen Stand der Daten. |
| `idempotent_replay` | 409 | Diese Änderung hat schon ein früherer Aufruf gespeichert, nichts wurde doppelt geschrieben. Behandle das wie einen Erfolg. Das kommt selten vor: Wiederholst du einen Aufruf mit derselben `requestId`, bekommst du normalerweise einfach die erste Antwort. |
| `precondition_failed` | 409 | Ein Feld des Datensatzes hat nicht mehr den Wert, den die Änderung erwartet hat. Lies den Datensatz neu und wiederhole. |
| `record_locked` | 409 | Eine andere Änderung sperrt den Datensatz. Wiederhole gleich. |
| `unique_violation` | 409 | Ein Datensatz mit diesem Wert existiert bereits. |
| `version_conflict` | 409 | Der Datensatz hat sich nach deinem Lesen geändert. Lies ihn neu und wiederhole mit der neuen `version`. |
| `unconfigured` | 422 | Eine Einstellung, die diese Funktion braucht, ist noch leer. Richte sie zuerst in der App ein und wiederhole dann. |
| `unprocessable` | 422 | Die Daten sind gültig, aber eine Regel lehnt die Änderung ab. `details.reason` nennt die Regel. |
| `pat_rate_limited` | 429 | Zu viele Aufrufe mit diesem Token. Warte so viele Sekunden, wie der Header `Retry-After` angibt. |
| `rate_limited` | 429 | Zu viele Aufrufe. Warte so viele Sekunden, wie der Header `Retry-After` angibt. |
| `internal_error` | 500 | Unerwarteter Serverfehler. Lies nach einem Schreibaufruf erst nach, ob die Änderung angekommen ist. Wenn nicht, wiederhole später. |
| `rate_limit_unavailable` | 503 | Die Ratenbegrenzung ist vorübergehend nicht verfügbar, der Aufruf wurde abgelehnt und nichts geändert. Wiederhole gleich. |
| `member_read_timeout` | 504 | Ein Lesevorgang auf dem Server hat zu lange gedauert und wurde abgebrochen. Wiederhole später. |

## Versionen und Konflikte

Jeder Datensatz hat eine `version`. Aufrufe mit dem Feld `version` nehmen die, die du zuletzt gelesen hast. Aufrufe ohne dieses Feld brauchen keine. Hat jemand den Datensatz zwischenzeitlich geändert, schlägt der Aufruf mit 409 `version_conflict` fehl. Lies den Datensatz neu, prüfe die Änderung und sende sie mit der neuen Version.

## Listen

Aufrufe, die auf `:list` enden, liefern Listen und akzeptieren diese Felder:

| Feld | Typ | Beschreibung |
| --- | --- | --- |
| `changedSince` | string (date-time) | Nur Zeilen, die zu diesem ISO-8601-Zeitpunkt oder danach angelegt oder geändert wurden. |
| `cursor` | string | Position aus `nextCursor` der vorherigen Seite. |
| `limit` | integer | Zeilen pro Seite, standardmäßig 50, höchstens 200. |
| `search` | string | Volltextsuche über die durchsuchbaren Felder. |
| `sort` | string | Feld, nach dem sortiert wird. |
| `sortDirection` | "asc" \| "desc" | `asc` oder `desc`. |
| `offset` | integer | Anzahl der zu überspringenden Zeilen. Nutze besser `cursor` zum Blättern. |
| `totalCount` | boolean | Mit `true` bekommst du zusätzlich `total`, die Anzahl der passenden Zeilen. |
| `includeDeleted` | boolean | Mit `true` sind gelöschte Zeilen enthalten. Geht nur bei Einträgen, die sich wiederherstellen lassen. |
| `onlyDeleted` | boolean | Mit `true` kommen nur gelöschte Zeilen zurück. Geht nur bei Einträgen, die sich wiederherstellen lassen, und nicht zusammen mit `includeDeleted`. |
| `filter` | object | Ein Feldfilter mit `field`, `op` und `value`. `op` ist einer von `eq`, `ne`, `lt`, `gt`, `lte`, `gte`, `in`, `containsIgnoreCase`. |
| `filters` | array of object | Mehrere Feldfilter, je mit `field`, `op` und `value`. `op` ist einer von `eq`, `ne`, `lt`, `gt`, `lte`, `gte`, `in`, `containsIgnoreCase`. |
| `namedFilter` | string | Name eines Filters, den die App mitbringt. |
| `aggregate` | object | Liefert Summen, Durchschnitte oder Anzahlen statt einzelner Zeilen. `measures` ist eine Liste von bis zu 20 `{ field, kind }`, `kind` ist `sum`, `avg`, `count`, `min` oder `max`. `groupBy` ist optional und nennt das Feld, nach dem gruppiert wird. |
| `fields` | array of string | Nur diese gespeicherten Felder liefern. Die Zeilen enthalten dann `id`, `version` und die genannten Felder; berechnete Felder fehlen. Ein unbekannter Name scheitert mit `unknown_field`. |

Die Antwort enthält `rows` und `nextCursor`. Für die nächste Seite sendest du `nextCursor` als `cursor`. Auf der letzten Seite ist `nextCursor` `null`.

## Batches

`POST /api/batch` nimmt `commands`, eine Liste von Schreibaufrufen `{ type, payload }`. Sie laufen in einer Transaktion: Schlägt einer fehl, wirkt keiner. Die Antwort hat dann `isSuccess: false`, den `error` und `failedIndex`, die Position des gescheiterten Aufrufs ab 0 gezählt. `POST /api/query-batch` nimmt `queries`, eine Liste von 1 bis 50 Leseaufrufen `{ type, payload }`. Die Antwort enthält `results` in derselben Reihenfolge, jeweils mit `data` oder `error`.

## Sicher wiederholen

Sende bei Schreib- und Batch-Aufrufen eine `requestId` mit, eine beliebige Zeichenfolge, die pro Änderung eindeutig ist. Reißt die Verbindung ab, sende denselben Aufruf mit derselben `requestId` innerhalb von 60 Sekunden erneut: Du bekommst das erste Ergebnis und die Änderung läuft nicht doppelt.
