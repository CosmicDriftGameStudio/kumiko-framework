// @runtime client
// Sender settings, the sender test mail and the per-role team defaults.

export const deliverySenderIt: Readonly<Record<string, string>> = {
  "delivery.errors.unknownRole": "Questo ruolo non esiste nel team",
  "delivery.errors.tooManyRecipients":
    "Troppi destinatari per la ricerca per nome. Scegli prima un periodo.",
  "delivery.errors.senderTestNoAddress":
    "Questo account non ha un indirizzo e-mail, quindi non si può inviare un'e-mail di prova",
  "delivery.errors.senderTestFailed": "Non è stato possibile inviare l'e-mail di prova",
  "delivery.sender.intro":
    "Le tue e-mail arrivano con questo nome e le risposte tornano all'indirizzo qui sotto. L'indirizzo del mittente resta lo stesso. Le e-mail di accesso e di sicurezza continuano ad arrivare con il nome dell'app. Nulla cambia finché non salvi.",
  "delivery.sender.field.senderName": "Nome del mittente",
  "delivery.sender.field.replyTo": "Le risposte vanno a",
  "delivery.sender.help.senderName":
    "Compare prima dell'indirizzo del mittente, per esempio il nome della tua azienda. Lascia vuoto per mantenere il nome dell'app. Nessun indirizzo nel nome.",
  "delivery.sender.help.replyTo":
    "Chi risponde raggiunge questo indirizzo. Se lasci vuoto, le risposte vanno all'indirizzo del mittente.",
  "delivery.sender.preview.title": "Cosa vedono i destinatari",
  "delivery.sender.preview.empty":
    "Senza voce, le e-mail arrivano con il nome dell'app e le risposte vanno all'indirizzo del mittente.",
  "delivery.sender.test.label": "E-mail di prova",
  "delivery.sender.test.description":
    "Invia un'e-mail solo al tuo indirizzo. Salva prima: il pulsante lavora su ciò che è salvato.",
  "delivery.sender.test.button": "E-mail di prova per me",
  "delivery.sender.test.sent":
    "Inviata al tuo indirizzo. Niente? Controlla anche nella cartella spam.",
  "delivery.sender.test.sentReply":
    "Inviata al tuo indirizzo. Rispondi: la risposta deve arrivare a {value}. Niente? Controlla anche nella cartella spam.",
  "delivery.sender.error.tooLong": "È troppo lungo",
  "delivery.sender.error.controlCharacter": "Solo una riga, senza a capo né caratteri invisibili",
  "delivery.sender.error.containsAddress": "Il nome non può contenere un indirizzo né una @",
  "delivery.sender.error.invalidAddress": "Non è un indirizzo e-mail valido",
  "screen:sender-settings.title": "Mittente",
  "delivery:nav.sender": "Mittente",
  "delivery:write:send-sender-test:title": "Inviami un'e-mail di prova",
  "mail.senderTest.subject": "E-mail di prova: ecco come arrivano le tue e-mail",
  "mail.senderTest.intro":
    "Questa è un'e-mail di prova, inviata solo a te. Il nome prima dell'indirizzo e l'indirizzo per le risposte sono quelli che hai salvato per {workspace}. Nessun altro l'ha ricevuta.",
  "delivery.team.appliesTo": "Vale per",
  "delivery.team.appliesToAll": "Tutti",
  "delivery.team.appliesToRole": "{role} ({count})",
  "delivery.team.roleLikeAll": "Come per tutti. Persone interessate: {count}",
  "delivery.team.introRole":
    "Così sono preimpostate le notifiche per il ruolo {role}. Le nuove persone con questo ruolo partono con questo. Chi ha più ruoli riceve l'impostazione più forte.",
  "delivery.team.roleOwn": "Impostazione propria per questo ruolo. Persone interessate: {count}",
  "delivery.team.lockedForAll": "Fissato per tutti, quindi questo ruolo non può scendere sotto.",
  "delivery.team.resetToAll": "Come per tutti",
  "delivery.team.resetToAllDone":
    "«{role}» riceve di nuovo l'impostazione per tutti. Persone interessate: {count}",
  "delivery.team.savedRole":
    "Salvato. Questa è ora l'impostazione per le {count} persone con il ruolo «{role}», finché non scelgono da sole.",
  "delivery.team.savedRoleLocked":
    "Salvato. Per le {count} persone con il ruolo «{role}», «{category}» arriva ora via e-mail come «{mode}», e nessuno può scegliere meno.",
};
