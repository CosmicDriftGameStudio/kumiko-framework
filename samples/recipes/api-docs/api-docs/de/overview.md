---
title: "Erste Schritte"
description: "Was du brauchst und deine ersten Aufrufe der HTTP-API."
---

Jeder Aufruf ist ein POST mit JSON-Body. `type` nennt den Aufruf, `payload` enthält seine Felder.

## Das brauchst du

1. Der Token funktioniert nicht mehr, wenn du dein Passwort änderst oder das Konto verlässt. Für ein Programm, das dauerhaft läuft, lege ihn mit einem eigenen Benutzer an.
2. Dein Token braucht diese Rechte: Tickets (Lesen).
3. Lege unter Einstellungen › API-Tokens mit **Neuen Token erstellen** einen Token an. Die Schritte und die Rechte stehen unter Token, Fehler und Listen.
4. Ersetze in den Beispielen `https://ticketing.example.com` durch die Adresse deiner Installation und `$API_TOKEN` durch deinen Token.

## Dein erster Aufruf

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

## Wenn ein Aufruf scheitert

Ein gescheiterter Aufruf antwortet mit Status 4xx oder 5xx. Bei 5xx liegt der Fehler bei uns. `error.code` nennt den Grund, zum Beispiel:

**Beispielantwort**

```json
{
  "error": {
    "code": "access_denied",
    "httpStatus": 403,
    "message": "..."
  }
}
```

| Code | HTTP-Status | Bedeutung |
| --- | --- | --- |
| `validation_error` | 400 | Die Daten in `payload` passen nicht zu den Feldern des Aufrufs. `details` nennt die Felder. `unknown_field` kommt nur, wenn die Liste `fields` einer Listenabfrage ein Feld nennt, das sie nicht liefern kann. Sonst wird ein unbekannter Schlüssel in `payload` ohne Fehler ignoriert, auch beim Schreiben: Prüfe die Schreibweise. |
| `invalid_token` | 401 | Der Token ist unbekannt, widerrufen oder abgelaufen. |
| `missing_token` | 401 | Der Header `Authorization` fehlt. |
| `access_denied` | 403 | Dem Token fehlt das Recht für diesen Aufruf, oder es gibt den Aufruf nur in der App. Welches Recht nötig ist, steht bei jedem Aufruf in der Zeile „Recht“. |
| `pat_rate_limited` | 429 | Zu viele Aufrufe mit diesem Token. Warte so viele Sekunden, wie der Header `Retry-After` angibt. |
| `internal_error` | 500 | Unerwarteter Serverfehler. Lies nach einem Schreibaufruf erst nach, ob die Änderung angekommen ist. Wenn nicht, wiederhole später. |

Gar keine Antwort? Sende denselben Schreibaufruf mit derselben `requestId` innerhalb von 60 Sekunden erneut, dann passiert nichts doppelt.

Alle Fehlercodes stehen unter Token, Fehler und Listen.
