// English copy of the substitute texts, harvested like en-catalog-delivery-admin.

export const deliveryAbsenceEnCatalog: Readonly<Record<string, string>> = {
  "screen:delivery-absences.title": "Substitutes",
  "screen:delivery-absence-form.title": "Enter a substitute",
  "delivery.absence.notice":
    "Messages that someone has to react to also go to the substitute during this time. The person who is away still receives them. Permissions do not change. Login codes, security messages and personal items never go to the substitute. Everyone can enter and end a substitution only for themselves; the team lead can do it for everyone.",
  "delivery.absence.col.person": "Person",
  "delivery.absence.col.substitute": "Substitute",
  "delivery.absence.col.from": "From",
  "delivery.absence.col.to": "Until",
  "delivery.absence.col.state": "Status",
  "delivery.absence.state.running": "Running",
  "delivery.absence.state.upcoming": "From {date}",
  "delivery.absence.state.ended": "Ended",
  "delivery.absence.removedPerson": "Person no longer in the team",
  "delivery.absence.enter": "Enter a substitute",
  "delivery.absence.end": "End",
  "delivery.absence.end.confirm":
    "End this substitution now? From then on nothing more goes to the substitute.",
  "delivery.absence.end.done": "The substitution has ended.",
  "delivery.absence.empty.title": "No substitutes yet",
  "delivery.absence.empty.hint":
    "Enter who steps in while someone is away. It ends by itself on the last day.",
  "delivery.absence.field.userId": "Who is away",
  "delivery.absence.field.substituteUserId": "Substitute",
  "delivery.absence.field.startsOn": "From",
  "delivery.absence.field.endsOn": "Until (including)",
  "delivery.absence.help.substituteUserId":
    "This person gets the messages as well and reads who they stand in for. Next time this person is already suggested.",
  "delivery.absence.help.startsOn": "From today means: it applies right away.",
  "delivery.absence.help.endsOn":
    "The last day of the absence. After it nothing more goes to the substitute.",
  "delivery.absence.submit": "Enter substitute",
  "delivery.absence.done": "The substitution is entered.",
  "delivery.absence.titleFor": "Substitute for {name}",
  "delivery.absence.titleNoName": "Substitute",
  "delivery.errors.absenceOnlyOwn": "You can only enter a substitute for yourself.",
  "delivery.errors.absenceSamePerson": "The substitute must be someone else.",
  "delivery.errors.absenceEndBeforeStart": "The last day cannot be before the first day.",
  "delivery.errors.absenceInPast": "The last day is already over.",
  "delivery.errors.absenceNotMember": "Both people must belong to the team.",
  "delivery.errors.absenceOverlap":
    "{name} already has a substitute from {from} to {to}. End that one first or choose other days.",
  "delivery.errors.absenceNotFound": "This substitution does not exist.",
  "delivery.errors.absenceAlreadyEnded": "This substitution has already ended.",
};
