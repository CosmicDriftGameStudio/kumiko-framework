import type { ApiDocsTexts } from "./types.ts";

export const itApiDocsTexts = {
  text: {
    "overview.title": "Primi passi",
    "overview.description": "Cosa ti serve e le tue prime chiamate all'API HTTP.",
    "overview.intro":
      "Ogni chiamata è un POST con corpo JSON. `type` indica la chiamata, `payload` contiene i suoi campi.",
    "overview.endpoints.heading": "Indirizzi",
    "overview.endpoints.query": "Legge dati. Non modifica mai nulla.",
    "overview.endpoints.write":
      "Modifica dati: creare, aggiornare, eliminare o un'azione specifica.",
    "overview.endpoints.batch": "Esegue più chiamate di scrittura insieme: o tutte o nessuna.",
    "overview.endpoints.queryBatch":
      "Esegue più letture in una sola richiesta. Ognuna viene verificata separatamente e un errore non influisce sulle altre.",
    "overview.auth.heading": "Account",
    "overview.auth.body":
      "Invia un token API nell'header `Authorization` come `Bearer <token>`. Le richieste con token non richiedono cookie né token CSRF. Il token stabilisce anche l'account in cui gira la richiesta, quindi non invii mai un ID di account o di tenant.\n\nUn frontend nel browser accede invece così: `POST /api/auth/login` con `email` e `password` imposta il cookie di sessione `kumiko_auth` (HttpOnly) e il cookie `kumiko_csrf`, leggibile dagli script. Se l'utente ha un secondo fattore, la risposta è `{ mfaRequired: true, challengeToken }` e non imposta cookie; invia `{ challengeToken, code }` a `POST /api/auth/mfa/verify`, che imposta allora entrambi i cookie. `{ mfaSetupRequired: true, preauthSetupToken }` significa che l'utente deve prima configurare un secondo fattore; inizia con `POST /api/auth/mfa/preauth-enable-start` e invia `preauthSetupToken` e `accountLabel` (l'indirizzo e-mail inserito). Quali metodi di accesso esistono dipende dalla configurazione dell'app. Il browser invia il cookie di sessione a ogni chiamata. Copia il valore di `kumiko_csrf` nell'header `X-CSRF-Token` a ogni scrittura; se manca o non coincide, la risposta è 403 `csrf_token_mismatch`. Con cookie sicuri (`auth.secureCookies`, attivi per impostazione predefinita con `NODE_ENV=production`) e senza `cookieDomain`, entrambi i nomi dei cookie portano il prefisso `__Host-`. Leggi il cookie CSRF prima come `__Host-kumiko_csrf` e ripiega su `kumiko_csrf`. Il server rifiuta inoltre con 403 `origin_not_allowed` le richieste con cookie che modificano dati e provengono da un `Origin` estraneo. Sono ammesse le voci di `auth.allowedOrigins` (confronto esatto, senza wildcard) oppure, se non è impostato, l'origine pubblica dell'app e l'host proprio dell'API. Se non è nota alcuna origine pubblica o è impostato `auth.unsafeSkipOriginCheck: true`, non c'è alcun controllo dell'origine e solo il token CSRF protegge le scritture. Il server non imposta header CORS: un frontend su un altro origin non può chiamare l'API direttamente dal browser. Servilo dallo stesso origin, per esempio dietro un reverse proxy, oppure chiama l'API con un token dal tuo server.",
    "overview.body.heading": "Corpo della richiesta",
    "overview.body.body":
      "`type` è il nome della chiamata, per esempio `{exampleType}`. `payload` contiene i suoi campi. `requestId` è facoltativo, vedi sotto. Il payload può essere annidato al massimo per {maxDepth} livelli.",
    "overview.responses.heading": "Risposte",
    "overview.responses.success":
      "Una lettura riuscita restituisce `data`. Una scrittura riuscita restituisce `isSuccess: true` e `data`.",
    "overview.responses.error":
      "In caso di errore lo stato HTTP è 4xx o 5xx e il corpo contiene `error`. Le chiamate di scrittura restituiscono anche `isSuccess: false`. Valuta `error.code` e lo stato. `message` è pensato per le persone e può cambiare.",
    "overview.errors.heading": "Codici di errore",
    "overview.errors.columns": "Codice | Stato HTTP | Significato",
    "overview.versions.heading": "Versioni e conflitti",
    "overview.versions.body":
      "Ogni record ha una `version`. Le chiamate con il campo `version` usano quella che hai letto per ultima. Le chiamate senza questo campo non ne hanno bisogno. Se nel frattempo qualcuno ha modificato il record, la chiamata fallisce con 409 `version_conflict`. Rileggi il record, controlla la modifica e inviala con la nuova versione.",
    "overview.lists.heading": "Elenchi",
    "overview.lists.intro":
      "Le chiamate che finiscono con `:list` restituiscono elenchi e accettano questi campi:",
    "overview.lists.columns": "Campo | Tipo | Descrizione",
    "overview.lists.response":
      "La risposta contiene `rows` e `nextCursor`. Per la pagina successiva invia `nextCursor` come `cursor`. Nell'ultima pagina `nextCursor` è `null`.",
    "overview.batch.heading": "Batch",
    "overview.batch.body":
      "`POST /api/batch` accetta `commands`, un elenco di chiamate di scrittura `{ type, payload }`. Vengono eseguite in una transazione: se una fallisce, nessuna ha effetto. La risposta ha allora `isSuccess: false`, l'`error` e `failedIndex`, la posizione della chiamata fallita contata da 0. `POST /api/query-batch` accetta `queries`, un elenco da 1 a 50 chiamate di lettura `{ type, payload }`. La risposta contiene `results` nello stesso ordine, ciascuno con `data` o `error`.",
    "overview.retry.heading": "Ripetere in sicurezza",
    "overview.retry.body":
      "Invia un `requestId` con le chiamate di scrittura e di batch, una stringa qualsiasi unica per ogni modifica. Se la connessione cade, invia di nuovo la stessa chiamata con lo stesso `requestId` entro {minutes} minuti: ricevi il primo risultato e la modifica non viene eseguita due volte.",
    "tokens.title": "Token, errori ed elenchi",
    "tokens.description":
      "Crea un token per {appName}, scegli i suoi permessi e consulta errori ed elenchi.",
    "tokens.intro":
      "Un token API permette a uno script o a un altro servizio di chiamare l'API di {appName} a tuo nome. I suoi permessi decidono quali dati può leggere o modificare.",
    "tokens.create.heading": "Creare un token",
    "tokens.create.step1": "Apri {menuPath}.",
    "tokens.create.step2": "Scegli **{createLabel}**.",
    "tokens.create.step3":
      "Inserisci un nome e indica per quanti giorni è valido il token. Poi scegli un livello nella riga di ogni area: Nessun accesso, Leggere o Leggere e modificare. Vengono proposti solo i livelli consentiti dal tuo ruolo. Crea il token. Se la pagina lo chiede, conferma che sei tu.",
    "tokens.create.step4": "Copia il token. Inizia con `kpat_` e viene mostrato una sola volta.",
    "tokens.expiry":
      "Un token scade dopo {defaultDays} giorni se non scegli un'altra scadenza, al massimo {maxDays} giorni. Se l'app invia notifiche, ne ricevi una {reminderDays} giorni prima della scadenza.",
    "tokens.use.heading": "Usare il token",
    "tokens.use.body":
      "Invia il token nell'header `Authorization`. Le richieste con token non richiedono cookie né token CSRF.",
    "tokens.scopes.heading": "Permessi",
    "tokens.scopes.intro":
      "Senza scelta il token non ha accesso a un'area. Altrimenti ci sono due livelli, «Leggere» e «Leggere e modificare». Il secondo consente anche tutto ciò che consente il primo. Il nome in carattere di codice è quello mostrato nell'elenco dei token.",
    "tokens.scopes.columns": "Area | Livello | Chiamate",
    "tokens.rateLimit.heading": "Limite di richieste",
    "tokens.rateLimit":
      "Questa app consente {max} chiamate per token ogni {windowSeconds} secondi; il valore predefinito è {defaultMax} ogni {defaultWindowSeconds}. Oltre, l'API risponde 429 `pat_rate_limited`.",
    "tokens.revoke.heading": "Revocare un token",
    "tokens.revoke.body":
      "Revoca un token in {menuPath} non appena smetti di usarlo. Un token agisce sempre con i tuoi ruoli attuali.",
    "tokens.security.heading": "Sicurezza",
    "tokens.security.item1":
      "Tratta un token come una password. Conservalo in un archivio di segreti, mai nel codice, in un repository, in un'app o pagina web o in un log.",
    "tokens.security.item2": "Dai a ogni script il suo token con solo i permessi necessari.",
    "tokens.security.item3":
      "Revoca i token che non usi più. Revoca subito un token se potrebbe essere trapelato.",
    "reference.description":
      "{scopeLabel}: ogni chiamata con i suoi campi, un esempio e gli errori possibili.",
    "reference.right": "Permesso",
    "reference.endpoint": "Indirizzo",
    "reference.fields.columns": "Campo | Tipo | Obbligatorio | Descrizione",
    "reference.yes": "sì",
    "reference.no": "no",
    "reference.answers.heading": "Campi delle risposte",
    "reference.answers.body":
      "Una chiamata di scrittura risponde con `isSuccess: true`, una di lettura no: lì controlla lo stato HTTP. Questi campi compaiono in molte risposte:\n\n- `version`: conta le modifiche di un record. La invii nelle chiamate che la richiedono.\n- `insertedAt`, `modifiedAt`: quando il record è stato creato e modificato l'ultima volta.\n- `insertedById`, `modifiedById`: l'utente che l'ha fatto.\n- `changes`, `previous`: che cosa ha cambiato questa chiamata e il record precedente.\n- `data.kind` con `save` o `delete`, `isNew`, `entityName`, `claimedFileRefIds` nella risposta di una chiamata di scrittura: interni, puoi ignorarli.",
    "reference.noFields": "Questa chiamata non accetta campi.",
    "reference.exampleRequest": "Richiesta di esempio",
    "reference.exampleResponse": "Risposta di esempio",
    "reference.status": "Stato: {status}",
    "events.title": "Eventi webhook",
    "events.description": "Eventi webhook: quando vengono inviati e cosa contiene il loro payload.",
    "events.intro":
      "Un evento webhook segnala al tuo sistema che qualcosa è cambiato. Ogni evento ha un nome, una versione e un payload.",
    "events.delivery.heading": "Consegna",
    "events.versions.heading": "Versioni",
    "events.versions.body":
      "Ogni evento ha un proprio numero di versione. Aumenta solo quando un campo viene rimosso, rinominato o cambia tipo. Se si aggiunge un campo, resta uguale. Ignora quindi i campi che non conosci.",
    "events.list.heading": "Eventi",
    "events.version": "Versione dell'evento",
    "events.fields.columns": "Campo | Tipo | Sempre presente | Descrizione",
    "events.list.intro":
      "Ogni evento è elencato con i suoi campi e un esempio. Entrambi mostrano solo il payload, senza i dati della consegna.",
    "events.example": "Esempio di `data`",
    "events.noFields": "Questo evento non contiene campi.",
    "events.entity.created": "È stato creato un record di tipo {entity}.",
    "events.entity.updated": "È stato aggiornato un record di tipo {entity}.",
    "events.entity.deleted": "È stato eliminato un record di tipo {entity}.",
    "overview.need.heading": "Cosa ti serve",
    "overview.firstCall.heading": "La tua prima chiamata",
    "overview.failures.heading": "Se una chiamata fallisce",
    "overview.endpoints.columns": "Indirizzo | Cosa fa",
    "level.read": "Leggere",
    "level.write": "Leggere e modificare",
    "reference.tasks.columns": "Cosa vuoi fare | Nome in `type`",
    "reference.errors": "Errori possibili",
    "reference.moreErrors": "In più, gli errori di ogni chiamata",
    "reference.everyCall.heading": "Errori di ogni chiamata",
    "events.overview.columns": "Evento | Quando viene inviato | ID in `data`",
    "address.note":
      "Negli esempi sostituisci {baseUrl} con l'indirizzo della tua installazione e `$API_TOKEN` con il tuo token.",
    "overview.token":
      "Crea un token in {menuPath} con **{createLabel}**. I passaggi e i permessi sono spiegati in {tokensTitle}.",
    "overview.rights": "Il tuo token ha bisogno di questi permessi: {rights}.",
    "overview.failures.body":
      "Una chiamata fallita risponde con uno stato 4xx o 5xx. Con un 5xx l'errore è nostro. `error.code` indica il motivo, per esempio:",
    "overview.noResponse":
      "Nessuna risposta? Invia di nuovo la stessa chiamata di scrittura con lo stesso `requestId` entro {minutes} minuti, così nulla avviene due volte.",
    "overview.allErrors": "Tutti i codici di errore sono elencati in {tokensTitle}.",
    "tokens.create.warning":
      "Il token smette di funzionare se cambi la password o lasci l'account. Per un programma sempre in esecuzione, crealo con un utente dedicato.",
    "reference.requestId":
      "`requestId` è facoltativo ma consigliato: usane uno nuovo per ogni chiamata. Se non arriva risposta, invia di nuovo la stessa chiamata con lo stesso `requestId` entro {minutes} minuti: ricevi il primo risultato e nulla avviene due volte.",
    "reference.requestIdSecret":
      "La risposta di questa chiamata contiene qualcosa che viene mostrato una sola volta. Per questo qui ricevi di nuovo il primo risultato solo per {seconds} secondi.",
    "reference.listCall":
      "Questa chiamata restituisce un elenco e accetta i campi comuni degli elenchi, vedi {tokensTitle}.",
  },
  errorMeanings: {
    validation_error:
      "Il payload non corrisponde ai campi della chiamata. `details` indica i campi. `unknown_field` compare solo quando l’elenco `fields` di una query di elenco nomina un campo che non può restituire. Negli altri casi una chiave sconosciuta in `payload` viene ignorata senza errore, anche in scrittura: controlla come è scritta.",
    unauthenticated: "Non sono state inviate credenziali valide.",
    missing_token: "Manca l'header `Authorization`.",
    invalid_token: "Il token è sconosciuto, revocato o scaduto.",
    ambiguous_auth:
      "La richiesta conteneva sia un cookie di sessione sia un token. Invia solo uno dei due.",
    access_denied:
      "Al token manca il permesso per questa chiamata, oppure la chiamata esiste solo nell'app. Il permesso necessario è indicato nella riga «Permesso» di ogni chiamata.",
    feature_disabled: "Questa funzione è disattivata o non fa parte del tuo piano.",
    not_found: "Il record non esiste o non puoi vederlo.",
    conflict: "La modifica è in conflitto con lo stato attuale dei dati.",
    version_conflict:
      "Il record è cambiato dopo la tua lettura. Rileggilo e riprova con la nuova `version`.",
    precondition_failed:
      "Un campo del record non ha più il valore che la modifica si aspettava. Rileggi il record e riprova.",
    record_locked: "Un'altra modifica blocca il record. Riprova tra poco.",
    idempotent_replay:
      "Una chiamata precedente ha già salvato questa modifica, nulla è stato scritto due volte. Trattala come un successo. È raro: se ripeti una chiamata con lo stesso `requestId`, di solito ricevi la prima risposta.",
    unique_violation: "Esiste già un record con questo valore.",
    unprocessable:
      "I dati sono validi, ma una regola di business rifiuta la modifica. `details.reason` indica la regola.",
    unconfigured:
      "Un'impostazione necessaria a questa funzione è ancora vuota. Configurala prima nell'app, poi riprova.",
    internal_error:
      "Errore imprevisto del server. Dopo una chiamata di scrittura controlla prima se la modifica è arrivata. Se no, riprova più tardi.",
    member_read_timeout:
      "Una lettura sul server ha impiegato troppo tempo ed è stata interrotta. Riprova più tardi.",
    rate_limited:
      "Troppe richieste. Attendi il numero di secondi indicato dall'header `Retry-After`.",
    rate_limit_unavailable:
      "Il limite di frequenza è temporaneamente non disponibile: la chiamata è stata rifiutata e nulla è cambiato. Riprova tra poco.",
    pat_rate_limited:
      "Troppe chiamate con questo token. Attendi i secondi indicati dall'header `Retry-After`.",
  },
  listParameters: {
    changedSince:
      "Restituisce solo le righe create o modificate in questo istante ISO 8601 o dopo.",
    cursor: "Posizione da `nextCursor` della pagina precedente.",
    limit: "Righe per pagina, {default} per impostazione predefinita, al massimo {max}.",
    search: "Ricerca full-text nei campi ricercabili.",
    sort: "Campo per cui ordinare.",
    sortDirection: "`asc` o `desc`.",
    offset: "Numero di righe da saltare. Per sfogliare è meglio `cursor`.",
    totalCount: "Con `true` ricevi anche `total`, il numero di righe corrispondenti.",
    includeDeleted:
      "Con `true` sono incluse le righe eliminate. Funziona solo con record che si possono ripristinare.",
    onlyDeleted:
      "Con `true` vengono restituite solo le righe eliminate. Funziona solo con record che si possono ripristinare, e non insieme a `includeDeleted`.",
    filter: "Un filtro di campo con `field`, `op` e `value`. `op` è uno tra {ops}.",
    filters: "Più filtri di campo, ciascuno con `field`, `op` e `value`. `op` è uno tra {ops}.",
    namedFilter: "Nome di un filtro fornito dall'app.",
    aggregate:
      "Restituisce somme, medie o conteggi invece di singole righe. `measures` è un elenco di massimo 20 `{ field, kind }`, dove `kind` è `sum`, `avg`, `count`, `min` o `max`. `groupBy` è facoltativo e indica il campo per cui raggruppare.",
    fields:
      "Restituisce solo questi campi memorizzati. Le righe contengono allora `id`, `version` e i campi indicati; mancano i campi calcolati. Un nome sconosciuto fallisce con `unknown_field`.",
  },
} as const satisfies ApiDocsTexts;
