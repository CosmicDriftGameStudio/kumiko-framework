import type { ApiDocsTexts } from "./types.ts";

export const deApiDocsTexts = {
  text: {
    "overview.title": "Erste Schritte",
    "overview.description": "Was du brauchst und deine ersten Aufrufe der HTTP-API.",
    "overview.intro":
      "Jeder Aufruf ist ein POST mit JSON-Body. `type` nennt den Aufruf, `payload` enthält seine Felder.",
    "overview.endpoints.heading": "Adressen",
    "overview.endpoints.query": "Liest Daten. Ändert nie etwas.",
    "overview.endpoints.write":
      "Ändert Daten: anlegen, ändern, löschen oder eine bestimmte Aktion.",
    "overview.endpoints.batch":
      "Führt mehrere Schreibaufrufe zusammen aus: entweder alle oder keinen.",
    "overview.endpoints.queryBatch":
      "Führt mehrere Abfragen in einem Aufruf aus. Jede wird einzeln geprüft, eine fehlgeschlagene beeinflusst die anderen nicht.",
    "overview.auth.heading": "Konto",
    "overview.auth.body":
      "Sende einen API-Token im Header `Authorization` als `Bearer <token>`. Anfragen mit Token brauchen weder Cookie noch CSRF-Token. Der Token legt auch das Konto fest, in dem die Anfrage läuft. Du sendest also nie eine Konto- oder Mandanten-ID.\n\nEin Browser-Frontend meldet sich stattdessen an: `POST /api/auth/login` mit `email` und `password` setzt das Session-Cookie `kumiko_auth` (HttpOnly) und das Cookie `kumiko_csrf`, das Skripte lesen können. Hat der Nutzer die Bestätigung in zwei Schritten eingeschaltet, lautet die Antwort `{ mfaRequired: true, challengeToken }` und setzt keine Cookies; sende `{ challengeToken, code }` an `POST /api/auth/mfa/verify`, das dann beide Cookies setzt. `{ mfaSetupRequired: true, preauthSetupToken }` heißt, der Nutzer muss zuerst die Bestätigung in zwei Schritten einrichten; starte mit `POST /api/auth/mfa/preauth-enable-start` und sende `preauthSetupToken` und `accountLabel` (die eingegebene E-Mail-Adresse). Welche Anmeldewege es gibt, hängt von der Konfiguration der App ab. Der Browser schickt das Session-Cookie bei jedem Aufruf mit. Kopiere den Wert von `kumiko_csrf` bei jedem Schreibaufruf in den Header `X-CSRF-Token`; fehlt er oder stimmt er nicht, antwortet der Server mit 403 `csrf_token_mismatch`. Mit sicheren Cookies (`auth.secureCookies`, standardmäßig an bei `NODE_ENV=production`) und ohne `cookieDomain` tragen beide Cookie-Namen das Präfix `__Host-`. Lies das CSRF-Cookie zuerst als `__Host-kumiko_csrf` und weiche sonst auf `kumiko_csrf` aus. Außerdem weist der Server Cookie-Anfragen, die Daten ändern und von einem fremden `Origin` kommen, mit 403 `origin_not_allowed` ab. Erlaubt sind die Einträge von `auth.allowedOrigins` (exakter Vergleich, keine Wildcards) oder, wenn das nicht gesetzt ist, der öffentliche Origin der App und der eigene Host der API. Ist kein öffentlicher Origin bekannt oder `auth.unsafeSkipOriginCheck: true` gesetzt, gibt es keinen Origin-Check und nur der CSRF-Token schützt Schreibzugriffe. Der Server setzt keine CORS-Header: Ein Frontend auf einem anderen Origin kann die API nicht direkt aus dem Browser aufrufen. Liefere es vom selben Origin aus, zum Beispiel hinter einem Reverse Proxy, oder rufe die API mit einem Token von deinem eigenen Server aus auf.",
    "overview.body.heading": "Request-Body",
    "overview.body.body":
      "`type` ist der Name des Aufrufs, zum Beispiel `{exampleType}`. `payload` enthält seine Felder. `requestId` ist optional, siehe unten. Das Payload darf höchstens {maxDepth} Ebenen tief verschachtelt sein.",
    "overview.responses.heading": "Antworten",
    "overview.responses.success":
      "Ein erfolgreiches Lesen liefert `data`. Ein erfolgreiches Schreiben liefert `isSuccess: true` und `data`.",
    "overview.responses.error":
      "Bei einem Fehler ist der HTTP-Status 4xx oder 5xx und der Body enthält `error`. Schreibaufrufe liefern zusätzlich `isSuccess: false`. Werte `error.code` und den Status aus. `message` ist für Menschen gedacht und kann sich ändern.",
    "overview.errors.heading": "Fehlercodes",
    "overview.errors.columns": "Code | HTTP-Status | Bedeutung",
    "overview.versions.heading": "Versionen und Konflikte",
    "overview.versions.body":
      "Jeder Datensatz hat eine `version`. Aufrufe mit dem Feld `version` nehmen die, die du zuletzt gelesen hast. Aufrufe ohne dieses Feld brauchen keine. Hat jemand den Datensatz zwischenzeitlich geändert, schlägt der Aufruf mit 409 `version_conflict` fehl. Lies den Datensatz neu, prüfe die Änderung und sende sie mit der neuen Version.",
    "overview.lists.heading": "Listen",
    "overview.lists.intro":
      "Aufrufe, die auf `:list` enden, liefern Listen und akzeptieren diese Felder:",
    "overview.lists.columns": "Feld | Typ | Beschreibung",
    "overview.lists.response":
      "Die Antwort enthält `rows` und `nextCursor`. Für die nächste Seite sendest du `nextCursor` als `cursor`. Auf der letzten Seite ist `nextCursor` `null`.",
    "overview.batch.heading": "Batches",
    "overview.batch.body":
      "`POST /api/batch` nimmt `commands`, eine Liste von Schreibaufrufen `{ type, payload }`. Sie laufen in einer Transaktion: Schlägt einer fehl, wirkt keiner. Die Antwort hat dann `isSuccess: false`, den `error` und `failedIndex`, die Position des gescheiterten Aufrufs ab 0 gezählt. `POST /api/query-batch` nimmt `queries`, eine Liste von 1 bis 50 Leseaufrufen `{ type, payload }`. Die Antwort enthält `results` in derselben Reihenfolge, jeweils mit `data` oder `error`.",
    "overview.retry.heading": "Sicher wiederholen",
    "overview.retry.body":
      "Sende bei Schreib- und Batch-Aufrufen eine `requestId` mit, eine beliebige Zeichenfolge, die pro Änderung eindeutig ist. Reißt die Verbindung ab, sende denselben Aufruf mit derselben `requestId` innerhalb von {minutes} Minuten erneut: Du bekommst das erste Ergebnis und die Änderung läuft nicht doppelt.",
    "tokens.title": "Token, Fehler und Listen",
    "tokens.description":
      "Lege einen Token für {appName} an, wähle seine Rechte und schlage Fehler und Listen nach.",
    "tokens.intro":
      "Mit einem API-Token kann ein Skript oder ein anderes Programm die API von {appName} in deinem Namen aufrufen. Seine Rechte bestimmen, welche Daten er lesen oder ändern darf.",
    "tokens.create.heading": "Token anlegen",
    "tokens.create.step1": "Öffne {menuPath}.",
    "tokens.create.step2": "Wähle **{createLabel}**.",
    "tokens.create.step3":
      "Gib einen Namen ein und lege fest, wie viele Tage der Token gültig ist. Wähle dann in der Zeile jedes Bereichs eine Stufe: Kein Zugriff, Lesen oder Lesen und ändern. Angeboten werden nur Stufen, die deine Rolle erlaubt. Erstelle den Token. Fragt die Seite nach, bestätige, dass du es bist.",
    "tokens.create.step4":
      "Kopiere den Token. Er beginnt mit `kpat_` und wird nur einmal angezeigt.",
    "tokens.expiry":
      "Ein Token läuft nach {defaultDays} Tagen ab, wenn du nichts anderes wählst, möglich sind höchstens {maxDays} Tage. Verschickt die App Benachrichtigungen, bekommst du {reminderDays} Tage vor Ablauf eine.",
    "tokens.use.heading": "Token verwenden",
    "tokens.use.body":
      "Sende den Token im Header `Authorization`. Anfragen mit Token brauchen weder Cookie noch CSRF-Token.",
    "tokens.scopes.heading": "Rechte",
    "tokens.scopes.intro":
      "Ohne Auswahl hat der Token auf einen Bereich keinen Zugriff. Sonst gibt es zwei Stufen, „Lesen“ und „Lesen und ändern“. Die zweite erlaubt auch alles, was die erste erlaubt. Der Name in Code-Schrift ist der, den die Token-Liste zeigt.",
    "tokens.scopes.columns": "Bereich | Stufe | Aufrufe",
    "tokens.rateLimit.heading": "Ratenbegrenzung",
    "tokens.rateLimit":
      "Diese App erlaubt {max} Aufrufe pro Token je {windowSeconds} Sekunden; der Standard ist {defaultMax} je {defaultWindowSeconds}. Darüber antwortet die API mit 429 `pat_rate_limited`.",
    "tokens.revoke.heading": "Token widerrufen",
    "tokens.revoke.body":
      "Widerrufe einen Token in {menuPath}, sobald du ihn nicht mehr brauchst. Ein Token handelt immer mit deinen aktuellen Rollen.",
    "tokens.security.heading": "Sicherheit",
    "tokens.security.item1":
      "Behandle einen Token wie ein Passwort. Bewahre ihn in einem Passwort-Manager oder Secret Store auf, nie im Code, in einem Repository, in einer App oder Webseite oder in einem Log.",
    "tokens.security.item2":
      "Gib jedem Skript einen eigenen Token mit nur den Rechten, die es braucht.",
    "tokens.security.item3":
      "Widerrufe Tokens, die du nicht mehr nutzt. Widerrufe einen Token sofort, wenn er in fremde Hände gelangt sein könnte.",
    "reference.description":
      "{scopeLabel}: jeder Aufruf mit seinen Feldern, einem Beispiel und den möglichen Fehlern.",
    "reference.right": "Recht",
    "reference.endpoint": "Adresse",
    "reference.fields.columns": "Feld | Typ | Pflicht | Beschreibung",
    "reference.yes": "ja",
    "reference.no": "nein",
    "reference.answers.heading": "Felder in Antworten",
    "reference.answers.body":
      "Ein schreibender Aufruf antwortet mit `isSuccess: true`, ein lesender nicht: Prüfe dort den HTTP-Status. Diese Felder kommen in vielen Antworten vor:\n\n- `version`: zählt die Änderungen eines Eintrags. Du sendest sie bei Aufrufen mit, die danach fragen.\n- `insertedAt`, `modifiedAt`: wann der Eintrag angelegt und zuletzt geändert wurde.\n- `insertedById`, `modifiedById`: welcher Benutzer das war.\n- `changes`, `previous`: was dieser Aufruf geändert hat, und der Eintrag davor.\n- `data.kind` mit `save` oder `delete`, `isNew`, `entityName`, `claimedFileRefIds` in der Antwort eines schreibenden Aufrufs: intern, du kannst sie übergehen.",
    "reference.noFields": "Dieser Aufruf nimmt keine Felder.",
    "reference.exampleRequest": "Beispielaufruf",
    "reference.exampleResponse": "Beispielantwort",
    "reference.status": "Status: {status}",
    "events.title": "Webhook-Ereignisse",
    "events.description":
      "Webhook-Ereignisse: wann sie gesendet werden und was ihre Nutzlast enthält.",
    "events.intro":
      "Ein Webhook-Ereignis meldet deinem System, dass sich etwas geändert hat. Jedes Ereignis hat einen Namen, eine Version und eine Nutzlast.",
    "events.delivery.heading": "Zustellung",
    "events.versions.heading": "Versionen",
    "events.versions.body":
      "Jedes Ereignis hat eine eigene Versionsnummer. Sie steigt nur, wenn ein Feld wegfällt, umbenannt wird oder seinen Typ ändert. Kommt ein Feld dazu, bleibt sie gleich. Übergehe deshalb Felder, die du nicht kennst.",
    "events.list.heading": "Ereignisse",
    "events.version": "Version des Ereignisses",
    "events.fields.columns": "Feld | Typ | Immer dabei | Beschreibung",
    "events.list.intro":
      "Unter jedem Ereignis stehen seine Felder und ein Beispiel. Beides zeigt nur die Nutzlast, ohne die Angaben zur Zustellung.",
    "events.example": "Beispiel für `data`",
    "events.noFields": "Dieses Ereignis enthält keine Felder.",
    "events.entity.created": "Ein Datensatz vom Typ {entity} wurde angelegt.",
    "events.entity.updated": "Ein Datensatz vom Typ {entity} wurde geändert.",
    "events.entity.deleted": "Ein Datensatz vom Typ {entity} wurde gelöscht.",
    "overview.need.heading": "Das brauchst du",
    "overview.firstCall.heading": "Dein erster Aufruf",
    "overview.failures.heading": "Wenn ein Aufruf scheitert",
    "overview.endpoints.columns": "Adresse | Was sie tut",
    "level.read": "Lesen",
    "level.write": "Lesen und ändern",
    "reference.tasks.columns": "Was du tun willst | Name in `type`",
    "reference.errors": "Mögliche Fehler",
    "reference.moreErrors": "Dazu kommen die Fehler bei jedem Aufruf",
    "reference.everyCall.heading": "Fehler bei jedem Aufruf",
    "events.overview.columns": "Ereignis | Wann es gesendet wird | ID in `data`",
    "address.note":
      "Ersetze in den Beispielen {baseUrl} durch die Adresse deiner Installation und `$API_TOKEN` durch deinen Token.",
    "overview.token":
      "Lege unter {menuPath} mit **{createLabel}** einen Token an. Die Schritte und die Rechte stehen unter {tokensTitle}.",
    "overview.rights": "Dein Token braucht diese Rechte: {rights}.",
    "overview.failures.body":
      "Ein gescheiterter Aufruf antwortet mit Status 4xx oder 5xx. Bei 5xx liegt der Fehler bei uns. `error.code` nennt den Grund, zum Beispiel:",
    "overview.noResponse":
      "Gar keine Antwort? Sende denselben Schreibaufruf mit derselben `requestId` innerhalb von {minutes} Minuten erneut, dann passiert nichts doppelt.",
    "overview.allErrors": "Alle Fehlercodes stehen unter {tokensTitle}.",
    "tokens.create.warning":
      "Der Token funktioniert nicht mehr, wenn du dein Passwort änderst oder das Konto verlässt. Für ein Programm, das dauerhaft läuft, lege ihn mit einem eigenen Benutzer an.",
    "reference.requestId":
      "`requestId` ist freiwillig, aber empfohlen: Nimm für jeden Aufruf eine neue. Kommt keine Antwort, sende denselben Aufruf mit derselben `requestId` innerhalb von {minutes} Minuten erneut: Du bekommst das erste Ergebnis und nichts passiert doppelt.",
    "reference.requestIdSecret":
      "Die Antwort dieses Aufrufs enthält etwas, das nur einmal gezeigt wird. Deshalb bekommst du das erste Ergebnis hier nur {seconds} Sekunden lang erneut.",
    "reference.listCall":
      "Dieser Aufruf liefert eine Liste und nimmt die gemeinsamen Listen-Felder, siehe {tokensTitle}.",
  },
  errorMeanings: {
    validation_error:
      "Die Daten in `payload` passen nicht zu den Feldern des Aufrufs. `details` nennt die Felder. `unknown_field` kommt nur, wenn die Liste `fields` einer Listenabfrage ein Feld nennt, das sie nicht liefern kann. Sonst wird ein unbekannter Schlüssel in `payload` ohne Fehler ignoriert, auch beim Schreiben: Prüfe die Schreibweise.",
    unauthenticated: "Es wurden keine gültigen Zugangsdaten gesendet.",
    missing_token: "Der Header `Authorization` fehlt.",
    invalid_token: "Der Token ist unbekannt, widerrufen oder abgelaufen.",
    ambiguous_auth: "Der Aufruf enthielt Session-Cookie und Token. Sende nur eines von beiden.",
    access_denied:
      "Dem Token fehlt das Recht für diesen Aufruf, oder es gibt den Aufruf nur in der App. Welches Recht nötig ist, steht bei jedem Aufruf in der Zeile „Recht“.",
    feature_disabled: "Diese Funktion ist abgeschaltet oder nicht Teil deines Tarifs.",
    not_found: "Der Datensatz existiert nicht oder du darfst ihn nicht sehen.",
    conflict: "Die Änderung widerspricht dem aktuellen Stand der Daten.",
    version_conflict:
      "Der Datensatz hat sich nach deinem Lesen geändert. Lies ihn neu und wiederhole mit der neuen `version`.",
    precondition_failed:
      "Ein Feld des Datensatzes hat nicht mehr den Wert, den die Änderung erwartet hat. Lies den Datensatz neu und wiederhole.",
    record_locked: "Eine andere Änderung sperrt den Datensatz. Wiederhole gleich.",
    idempotent_replay:
      "Diese Änderung hat schon ein früherer Aufruf gespeichert, nichts wurde doppelt geschrieben. Behandle das wie einen Erfolg. Das kommt selten vor: Wiederholst du einen Aufruf mit derselben `requestId`, bekommst du normalerweise einfach die erste Antwort.",
    unique_violation: "Ein Datensatz mit diesem Wert existiert bereits.",
    unprocessable:
      "Die Daten sind gültig, aber eine Regel lehnt die Änderung ab. `details.reason` nennt die Regel.",
    unconfigured:
      "Eine Einstellung, die diese Funktion braucht, ist noch leer. Richte sie zuerst in der App ein und wiederhole dann.",
    internal_error:
      "Unerwarteter Serverfehler. Lies nach einem Schreibaufruf erst nach, ob die Änderung angekommen ist. Wenn nicht, wiederhole später.",
    member_read_timeout:
      "Ein Lesevorgang auf dem Server hat zu lange gedauert und wurde abgebrochen. Wiederhole später.",
    rate_limited: "Zu viele Aufrufe. Warte so viele Sekunden, wie der Header `Retry-After` angibt.",
    rate_limit_unavailable:
      "Die Ratenbegrenzung ist vorübergehend nicht verfügbar, der Aufruf wurde abgelehnt und nichts geändert. Wiederhole gleich.",
    pat_rate_limited:
      "Zu viele Aufrufe mit diesem Token. Warte so viele Sekunden, wie der Header `Retry-After` angibt.",
  },
  listParameters: {
    changedSince:
      "Nur Zeilen, die zu diesem ISO-8601-Zeitpunkt oder danach angelegt oder geändert wurden.",
    cursor: "Position aus `nextCursor` der vorherigen Seite.",
    limit: "Zeilen pro Seite, standardmäßig {default}, höchstens {max}.",
    search: "Volltextsuche über die durchsuchbaren Felder.",
    sort: "Feld, nach dem sortiert wird.",
    sortDirection: "`asc` oder `desc`.",
    offset: "Anzahl der zu überspringenden Zeilen. Nutze besser `cursor` zum Blättern.",
    totalCount: "Mit `true` bekommst du zusätzlich `total`, die Anzahl der passenden Zeilen.",
    includeDeleted:
      "Mit `true` sind gelöschte Zeilen enthalten. Geht nur bei Einträgen, die sich wiederherstellen lassen.",
    onlyDeleted:
      "Mit `true` kommen nur gelöschte Zeilen zurück. Geht nur bei Einträgen, die sich wiederherstellen lassen, und nicht zusammen mit `includeDeleted`.",
    filter: "Ein Feldfilter mit `field`, `op` und `value`. `op` ist einer von {ops}.",
    filters: "Mehrere Feldfilter, je mit `field`, `op` und `value`. `op` ist einer von {ops}.",
    namedFilter: "Name eines Filters, den die App mitbringt.",
    aggregate:
      "Liefert Summen, Durchschnitte oder Anzahlen statt einzelner Zeilen. `measures` ist eine Liste von bis zu 20 `{ field, kind }`, `kind` ist `sum`, `avg`, `count`, `min` oder `max`. `groupBy` ist optional und nennt das Feld, nach dem gruppiert wird.",
    fields:
      "Nur diese gespeicherten Felder liefern. Die Zeilen enthalten dann `id`, `version` und die genannten Felder; berechnete Felder fehlen. Ein unbekannter Name scheitert mit `unknown_field`.",
  },
} as const satisfies ApiDocsTexts;
