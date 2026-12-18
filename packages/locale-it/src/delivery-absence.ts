// @runtime client
// Substitutes: the list, the form and the texts of the substitute copy.

export const deliveryAbsenceIt: Readonly<Record<string, string>> = {
  "screen:delivery-absences.title": "Sostituzioni",
  "screen:delivery-absence-form.title": "Inserire una sostituzione",
  "delivery.absence.notice":
    "I messaggi che richiedono una reazione in questo periodo arrivano anche al sostituto. Chi è assente li riceve comunque. I diritti non cambiano. I codici di accesso, i messaggi di sicurezza e le cose personali non vanno mai al sostituto. Ognuno può inserire e terminare una sostituzione solo per sé; la direzione può farlo per tutti.",
  "delivery.absence.col.person": "Persona",
  "delivery.absence.col.substitute": "Sostituto",
  "delivery.absence.col.from": "Dal",
  "delivery.absence.col.to": "Al",
  "delivery.absence.col.state": "Stato",
  "delivery.absence.state.running": "In corso",
  "delivery.absence.state.upcoming": "Dal {date}",
  "delivery.absence.state.ended": "Terminata",
  "delivery.absence.removedPerson": "Persona non più nel team",
  "delivery.absence.enter": "Inserire una sostituzione",
  "delivery.absence.end": "Termina",
  "delivery.absence.end.confirm":
    "Terminare ora la sostituzione? Da quel momento al sostituto non arriva più nulla.",
  "delivery.absence.end.done": "La sostituzione è terminata.",
  "delivery.absence.empty.title": "Ancora nessuna sostituzione",
  "delivery.absence.empty.hint":
    "Indica chi subentra quando qualcuno è assente. L'ultimo giorno termina da sola.",
  "delivery.absence.field.userId": "Chi è assente",
  "delivery.absence.field.substituteUserId": "Sostituto",
  "delivery.absence.field.startsOn": "Dal",
  "delivery.absence.field.endsOn": "Al (incluso)",
  "delivery.absence.help.substituteUserId":
    "Questa persona riceve anche i messaggi e legge per chi subentra. Alla prossima voce questa persona è già proposta.",
  "delivery.absence.help.startsOn": "Da oggi significa: vale subito.",
  "delivery.absence.help.endsOn":
    "L'ultimo giorno di assenza. Dopo non arriva più nulla al sostituto.",
  "delivery.absence.submit": "Inserisci sostituzione",
  "delivery.absence.done": "La sostituzione è inserita.",
  "delivery.absence.titleFor": "Sostituzione per {name}",
  "delivery.absence.titleNoName": "Sostituzione",
  "delivery.errors.absenceOnlyOwn": "Puoi inserire una sostituzione solo per te.",
  "delivery.errors.absenceSamePerson": "Il sostituto deve essere un'altra persona.",
  "delivery.errors.absenceEndBeforeStart": "L'ultimo giorno non può precedere il primo.",
  "delivery.errors.absenceInPast": "L'ultimo giorno è già passato.",
  "delivery.errors.absenceNotMember": "Entrambe le persone devono far parte del team.",
  "delivery.errors.absenceOverlap":
    "{name} ha già un sostituto dal {from} al {to}. Termina prima quella o scegli altri giorni.",
  "delivery.errors.absenceNotFound": "Questa sostituzione non esiste.",
  "delivery.errors.absenceAlreadyEnded": "Questa sostituzione è già terminata.",
};
