---
title: "Tickets"
description: "Tickets: jeder Aufruf mit seinen Feldern, einem Beispiel und den möglichen Fehlern."
---

Ersetze in den Beispielen `https://ticketing.example.com` durch die Adresse deiner Installation und `$API_TOKEN` durch deinen Token.

| Was du tun willst | Name in `type` |
| --- | --- |
| [Ticket schließen](#ticket-close) | `ticketing:write:ticket:close` |
| [Ticket anlegen](#ticket-create) | `ticketing:write:ticket:create` |
| [Ticket ändern](#ticket-update) | `ticketing:write:ticket:update` |
| [Ticket anzeigen](#ticket-detail) | `ticketing:query:ticket:detail` |
| [Tickets auflisten](#ticket-list) | `ticketing:query:ticket:list` |

### ticket: close

**Ticket schließen**

Schließt ein Ticket und hält fest, wie es gelöst wurde.

- Recht: Tickets (Lesen und ändern)
- Adresse: `POST /api/write`
- `type`: `ticketing:write:ticket:close`

| Feld | Typ | Pflicht | Beschreibung |
| --- | --- | --- | --- |
| `id` | string (uuid) | ja | Ticket |
| `resolution` | string | ja | Lösung |

**Beispielaufruf**

```bash
curl -X POST \
  https://ticketing.example.com/api/write \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "type": "ticketing:write:ticket:close",
  "requestId": "ticket-close-1",
  "payload": {
    "id": "00000000-0000-4000-8000-000000000001",
    "resolution": "Replaced the cartridge"
  }
}'
```

`requestId` ist freiwillig, aber empfohlen: Nimm für jeden Aufruf eine neue. Kommt keine Antwort, sende denselben Aufruf mit derselben `requestId` innerhalb von 60 Sekunden erneut: Du bekommst das erste Ergebnis und nichts passiert doppelt.

**Beispielantwort**

Status: 200

```json
{
  "isSuccess": true,
  "data": {
    "id": "00000000-0000-4000-8000-000000000001"
  }
}
```

**Mögliche Fehler**

| Code | HTTP-Status | Bedeutung |
| --- | --- | --- |
| `validation_error` | 400 | Die Daten in `payload` passen nicht zu den Feldern des Aufrufs. `details` nennt die Felder. `unknown_field` kommt nur, wenn die Liste `fields` einer Listenabfrage ein Feld nennt, das sie nicht liefern kann. Sonst wird ein unbekannter Schlüssel in `payload` ohne Fehler ignoriert, auch beim Schreiben: Prüfe die Schreibweise. |
| `not_found` | 404 | Der Datensatz existiert nicht oder du darfst ihn nicht sehen. |
| `unprocessable` | 422 | Die Daten sind gültig, aber eine Regel lehnt die Änderung ab. `details.reason` nennt die Regel. |

[Dazu kommen die Fehler bei jedem Aufruf](#errors-every-call)

[Felder in Antworten](#answer-fields)

### ticket: create

**Ticket anlegen**

Legt ein neues Ticket an.

- Recht: Tickets (Lesen und ändern)
- Adresse: `POST /api/write`
- `type`: `ticketing:write:ticket:create`

| Feld | Typ | Pflicht | Beschreibung |
| --- | --- | --- | --- |
| `title` | string | ja | Titel |
| `status` | "open" \| "closed" | nein | Status |
| `priority` | "low" \| "normal" \| "high" | nein | Priorität |

**Beispielaufruf**

```bash
curl -X POST \
  https://ticketing.example.com/api/write \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "type": "ticketing:write:ticket:create",
  "requestId": "ticket-create-1",
  "payload": {
    "title": "Printer is on fire",
    "priority": "high"
  }
}'
```

`requestId` ist freiwillig, aber empfohlen: Nimm für jeden Aufruf eine neue. Kommt keine Antwort, sende denselben Aufruf mit derselben `requestId` innerhalb von 60 Sekunden erneut: Du bekommst das erste Ergebnis und nichts passiert doppelt.

**Beispielantwort**

Status: 200

```json
{
  "isSuccess": true,
  "data": {
    "kind": "save",
    "id": "00000000-0000-4000-8000-000000000001",
    "data": {
      "id": "00000000-0000-4000-8000-000000000001",
      "tenantId": "00000000-0000-4000-8000-000000000002",
      "version": 1,
      "insertedAt": "2026-01-15T09:30:00.000Z",
      "modifiedAt": null,
      "insertedById": "00000000-0000-4000-8000-000000000003",
      "modifiedById": null,
      "title": "Printer is on fire",
      "status": "open",
      "priority": "high"
    },
    "changes": {
      "title": "Printer is on fire",
      "status": "open",
      "priority": "high"
    },
    "previous": {},
    "isNew": true,
    "entityName": "ticket"
  }
}
```

**Mögliche Fehler**

| Code | HTTP-Status | Bedeutung |
| --- | --- | --- |
| `validation_error` | 400 | Die Daten in `payload` passen nicht zu den Feldern des Aufrufs. `details` nennt die Felder. `unknown_field` kommt nur, wenn die Liste `fields` einer Listenabfrage ein Feld nennt, das sie nicht liefern kann. Sonst wird ein unbekannter Schlüssel in `payload` ohne Fehler ignoriert, auch beim Schreiben: Prüfe die Schreibweise. |

[Dazu kommen die Fehler bei jedem Aufruf](#errors-every-call)

[Felder in Antworten](#answer-fields)

### ticket: update

**Ticket ändern**

Ändert Titel oder Priorität eines Tickets.

- Recht: Tickets (Lesen und ändern)
- Adresse: `POST /api/write`
- `type`: `ticketing:write:ticket:update`

| Feld | Typ | Pflicht | Beschreibung |
| --- | --- | --- | --- |
| `id` | string (uuid) | ja | Ticket-ID |
| `version` | number | ja |  |
| `changes` | object | ja |  |
| `changes.title` | string | nein | Titel |
| `changes.status` | "open" \| "closed" | nein | Status |
| `changes.priority` | "low" \| "normal" \| "high" | nein | Priorität |

**Beispielaufruf**

```bash
curl -X POST \
  https://ticketing.example.com/api/write \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "type": "ticketing:write:ticket:update",
  "requestId": "ticket-update-1",
  "payload": {
    "id": "00000000-0000-4000-8000-000000000001",
    "version": 1,
    "changes": {
      "priority": "normal"
    }
  }
}'
```

`requestId` ist freiwillig, aber empfohlen: Nimm für jeden Aufruf eine neue. Kommt keine Antwort, sende denselben Aufruf mit derselben `requestId` innerhalb von 60 Sekunden erneut: Du bekommst das erste Ergebnis und nichts passiert doppelt.

**Beispielantwort**

Status: 200

```json
{
  "isSuccess": true,
  "data": {
    "kind": "save",
    "id": "00000000-0000-4000-8000-000000000001",
    "data": {
      "id": "00000000-0000-4000-8000-000000000001",
      "tenantId": "00000000-0000-4000-8000-000000000002",
      "version": 2,
      "insertedAt": "2026-01-15T09:30:00.000Z",
      "modifiedAt": "2026-01-15T09:30:00.000Z",
      "insertedById": "00000000-0000-4000-8000-000000000003",
      "modifiedById": "00000000-0000-4000-8000-000000000003",
      "title": "Printer is on fire",
      "status": "open",
      "priority": "normal"
    },
    "changes": {
      "priority": "normal"
    },
    "previous": {
      "id": "00000000-0000-4000-8000-000000000001",
      "tenantId": "00000000-0000-4000-8000-000000000002",
      "version": 1,
      "insertedAt": "2026-01-15T09:30:00.000Z",
      "modifiedAt": null,
      "insertedById": "00000000-0000-4000-8000-000000000003",
      "modifiedById": null,
      "title": "Printer is on fire",
      "status": "open",
      "priority": "high"
    },
    "isNew": false,
    "entityName": "ticket"
  }
}
```

**Mögliche Fehler**

| Code | HTTP-Status | Bedeutung |
| --- | --- | --- |
| `validation_error` | 400 | Die Daten in `payload` passen nicht zu den Feldern des Aufrufs. `details` nennt die Felder. `unknown_field` kommt nur, wenn die Liste `fields` einer Listenabfrage ein Feld nennt, das sie nicht liefern kann. Sonst wird ein unbekannter Schlüssel in `payload` ohne Fehler ignoriert, auch beim Schreiben: Prüfe die Schreibweise. |
| `not_found` | 404 | Der Datensatz existiert nicht oder du darfst ihn nicht sehen. |
| `version_conflict` | 409 | Der Datensatz hat sich nach deinem Lesen geändert. Lies ihn neu und wiederhole mit der neuen `version`. |
| `unprocessable` | 422 | Die Daten sind gültig, aber eine Regel lehnt die Änderung ab. `details.reason` nennt die Regel. |

[Dazu kommen die Fehler bei jedem Aufruf](#errors-every-call)

[Felder in Antworten](#answer-fields)

### ticket: detail

**Ticket anzeigen**

Liefert ein Ticket.

- Recht: Tickets (Lesen)
- Adresse: `POST /api/query`
- `type`: `ticketing:query:ticket:detail`

| Feld | Typ | Pflicht | Beschreibung |
| --- | --- | --- | --- |
| `id` | string (uuid) | ja | Ticket-ID |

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

**Beispielantwort**

Status: 200

```json
{
  "data": {
    "id": "00000000-0000-4000-8000-000000000001",
    "tenantId": "00000000-0000-4000-8000-000000000002",
    "version": 1,
    "insertedAt": "2026-01-15T09:30:00.000Z",
    "modifiedAt": null,
    "insertedById": "00000000-0000-4000-8000-000000000003",
    "modifiedById": null,
    "title": "Printer is on fire",
    "status": "open",
    "priority": "high"
  }
}
```

**Mögliche Fehler**

| Code | HTTP-Status | Bedeutung |
| --- | --- | --- |
| `validation_error` | 400 | Die Daten in `payload` passen nicht zu den Feldern des Aufrufs. `details` nennt die Felder. `unknown_field` kommt nur, wenn die Liste `fields` einer Listenabfrage ein Feld nennt, das sie nicht liefern kann. Sonst wird ein unbekannter Schlüssel in `payload` ohne Fehler ignoriert, auch beim Schreiben: Prüfe die Schreibweise. |
| `not_found` | 404 | Der Datensatz existiert nicht oder du darfst ihn nicht sehen. |

[Dazu kommen die Fehler bei jedem Aufruf](#errors-every-call)

[Felder in Antworten](#answer-fields)

### ticket: list

**Tickets auflisten**

Listet Tickets, neueste zuerst.

- Recht: Tickets (Lesen)
- Adresse: `POST /api/query`
- `type`: `ticketing:query:ticket:list`

Dieser Aufruf liefert eine Liste und nimmt die gemeinsamen Listen-Felder, siehe Token, Fehler und Listen.

**Beispielaufruf**

```bash
curl -X POST \
  https://ticketing.example.com/api/query \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "type": "ticketing:query:ticket:list",
  "payload": {}
}'
```

**Beispielantwort**

Status: 200

```json
{
  "data": {
    "rows": [
      {
        "id": "00000000-0000-4000-8000-000000000001",
        "tenantId": "00000000-0000-4000-8000-000000000002",
        "version": 1,
        "insertedAt": "2026-01-15T09:30:00.000Z",
        "modifiedAt": null,
        "insertedById": "00000000-0000-4000-8000-000000000003",
        "modifiedById": null,
        "title": "Printer is on fire",
        "status": "open",
        "priority": "high"
      }
    ],
    "nextCursor": null
  }
}
```

**Mögliche Fehler**

| Code | HTTP-Status | Bedeutung |
| --- | --- | --- |
| `validation_error` | 400 | Die Daten in `payload` passen nicht zu den Feldern des Aufrufs. `details` nennt die Felder. `unknown_field` kommt nur, wenn die Liste `fields` einer Listenabfrage ein Feld nennt, das sie nicht liefern kann. Sonst wird ein unbekannter Schlüssel in `payload` ohne Fehler ignoriert, auch beim Schreiben: Prüfe die Schreibweise. |

[Dazu kommen die Fehler bei jedem Aufruf](#errors-every-call)

[Felder in Antworten](#answer-fields)

## Felder in Antworten

Ein schreibender Aufruf antwortet mit `isSuccess: true`, ein lesender nicht: Prüfe dort den HTTP-Status. Diese Felder kommen in vielen Antworten vor:

- `version`: zählt die Änderungen eines Eintrags. Du sendest sie bei Aufrufen mit, die danach fragen.
- `insertedAt`, `modifiedAt`: wann der Eintrag angelegt und zuletzt geändert wurde.
- `insertedById`, `modifiedById`: welcher Benutzer das war.
- `changes`, `previous`: was dieser Aufruf geändert hat, und der Eintrag davor.
- `data.kind` mit `save` oder `delete`, `isNew`, `entityName`, `claimedFileRefIds` in der Antwort eines schreibenden Aufrufs: intern, du kannst sie übergehen.

## Fehler bei jedem Aufruf

Ein gescheiterter Aufruf antwortet mit Status 4xx oder 5xx. Bei 5xx liegt der Fehler bei uns. `error.code` nennt den Grund, zum Beispiel:

**Beispielantwort**

```json
{
  "isSuccess": false,
  "error": {
    "code": "validation_error",
    "httpStatus": 400,
    "message": "...",
    "details": {
      "fields": [
        {
          "path": "title",
          "code": "invalid_type"
        }
      ]
    }
  }
}
```

| Code | HTTP-Status | Bedeutung |
| --- | --- | --- |
| `invalid_token` | 401 | Der Token ist unbekannt, widerrufen oder abgelaufen. |
| `missing_token` | 401 | Der Header `Authorization` fehlt. |
| `access_denied` | 403 | Dem Token fehlt das Recht für diesen Aufruf, oder es gibt den Aufruf nur in der App. Welches Recht nötig ist, steht bei jedem Aufruf in der Zeile „Recht“. |
| `pat_rate_limited` | 429 | Zu viele Aufrufe mit diesem Token. Warte so viele Sekunden, wie der Header `Retry-After` angibt. |
