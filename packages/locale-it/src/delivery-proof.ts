// @runtime client
// Proof page of a delivery: result stages, kept text and the sentences around them.

export const deliveryProofIt: Readonly<Record<string, string>> = {
  "screen:delivery-proof-detail.title": "Prova del messaggio",
  "delivery.proof.back": "Torna all'elenco",
  "delivery.proof.result.bounced": "L'e-mail è tornata indietro",
  "delivery.proof.result.notSent": "L'e-mail non è stata inviata",
  "delivery.proof.result.sent": "L'e-mail è stata inviata e finora non è tornata indietro",
  "delivery.proof.result.waiting": "L'e-mail è in attesa di invio",
  "delivery.proof.subline": "E-mail a {name}, {when}",
  "delivery.proof.section.send": "Prova di invio",
  "delivery.proof.section.known": "Cosa sappiamo",
  "delivery.proof.field.tenant": "Amministrazione",
  "delivery.proof.field.kind": "Tipo di messaggio",
  "delivery.proof.field.address": "Indirizzo",
  "delivery.proof.field.when": "Data e ora",
  "delivery.proof.field.asOf": "Stato delle informazioni",
  "delivery.proof.field.onBehalf": "Sostituzione",
  "delivery.proof.field.subject": "Riguarda",
  "delivery.proof.subject": "{subject}",
  "delivery.proof.field.stepSent": "Inviato",
  "delivery.proof.field.stepAccepted": "Accettato dal servizio di posta",
  "delivery.proof.field.stepBounced": "Rimandato indietro",
  "delivery.proof.field.read": "Letto",
  "delivery.proof.field.nextStep": "Come proseguire",
  "delivery.proof.field.text": "Testo dell'e-mail",
  "delivery.proof.field.keep": "Conservazione",
  "delivery.proof.accepted.yes": "Sì. Questo non significa ancora che sia nella casella di posta.",
  "delivery.proof.unknown": "Non lo sappiamo",
  "delivery.proof.sent.yes": "Sì",
  "delivery.proof.sent.waiting": "Non ancora, è in attesa di invio",
  "delivery.proof.sent.failed": "No, l'invio non è riuscito: {reason}",
  "delivery.proof.sent.skipped": "No, non è stato inviato: {reason}",
  "delivery.proof.sent.skipped.address_blocked":
    "No. L'indirizzo era già bloccato perché le e-mail precedenti sono tornate indietro.",
  "delivery.proof.sent.skipped.blocked_address_daily_limit":
    "No. L'indirizzo era bloccato perché le e-mail precedenti sono tornate indietro, e il limite giornaliero per questi indirizzi era raggiunto.",
  "delivery.proof.bounced.yes": "Sì: {reason}",
  "delivery.proof.bounced.no": "No, finora no",
  "delivery.proof.notRead": "Non sappiamo se il messaggio è stato letto.",
  "delivery.proof.keep.until":
    "Nell'app nessuno può modificare questa voce. La voce e il testo restano fino al {date}; se la persona elimina il suo account, il testo scompare prima.",
  "delivery.proof.keep.none": "Il testo di questo tipo di messaggio non viene conservato.",
  "delivery.proof.keep.deleted":
    "Il testo è stato eliminato insieme all'account. Tipo, ora e risultato restano.",
  "delivery.proof.keep.expired":
    "Il testo non viene più conservato. Tipo, ora e risultato restano.",
  "delivery.proof.keep.missing":
    "Per questo messaggio non è stato conservato alcun testo. Tipo, ora e risultato restano.",
  "delivery.proof.keep.locked": "Il testo è conservato, ma al momento non si può aprire.",
  "delivery.proof.keep.notSent": "L'e-mail non è partita, quindi non c'è alcun testo.",
  "delivery.proof.keep.waiting": "Il testo viene salvato non appena l'e-mail parte.",
  "delivery.proof.keep.untilNotSent":
    "L'e-mail non è partita. Questo è il testo del tentativo. Nell'app nessuno può modificare questa voce. La voce e il testo restano fino al {date}; se la persona elimina il suo account, il testo scompare prima.",
  "delivery.proof.next.bounced":
    "Guarda l'indirizzo. Il passo successivo è un altro indirizzo o la posta. Questa pagina non invia nulla di nuovo.",
  "delivery.proof.next.spam":
    "La persona ha segnalato questa mail come spam. Chiedile di toglierla dalla cartella spam oppure raggiungila in un altro modo.",
  "delivery.proof.next.blocked":
    "Passo successivo: un altro indirizzo o la posta. Il blocco si può consultare sotto «Indirizzi bloccati». Questa pagina non invia nulla di nuovo.",
  "delivery.proof.viewAddress": "Vedi l'indirizzo",
  "delivery.proof.print": "Stampa",
  "delivery.log.onBehalf": "Sostituzione per {name}",
  "delivery.log.onBehalfUnknown": "Sostituzione per una persona",
  "delivery.log.col.note": "Nota",
  "delivery.log.subject": "Riguarda: {subject}",
  "delivery.log.facet.result": "Risultato",
  "delivery.log.facet.notArrived": "Non arrivato",
  "delivery.log.facet.when": "Ora",
  "delivery.log.search": "Persona o tipo",
  "delivery.log.openProof": "Apri i dettagli",
};
