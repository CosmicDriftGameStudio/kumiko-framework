// English copy of the substitute screens, the form and the title of a substitute's copy.

type LocalizedString = { readonly en: string };

export const DELIVERY_ABSENCE_I18N: Readonly<Record<string, LocalizedString>> = {
  "screen:delivery-absences.title": { en: "Substitutes" },
  "screen:delivery-absence-form.title": { en: "Enter a substitute" },
  "delivery.absence.notice": {
    en: "Messages that someone has to react to also go to the substitute during this time. The person who is away still receives them. Permissions do not change. Login codes, security messages and personal items never go to the substitute. Everyone can enter and end a substitution only for themselves; the team lead can do it for everyone.",
  },
  "delivery.absence.col.person": { en: "Person" },
  "delivery.absence.col.substitute": { en: "Substitute" },
  "delivery.absence.col.from": { en: "From" },
  "delivery.absence.col.to": { en: "Until" },
  "delivery.absence.col.state": { en: "Status" },
  "delivery.absence.state.running": { en: "Running" },
  "delivery.absence.state.upcoming": { en: "From {date}" },
  "delivery.absence.state.ended": { en: "Ended" },
  "delivery.absence.removedPerson": { en: "Person no longer in the team" },
  "delivery.absence.enter": { en: "Enter a substitute" },
  "delivery.absence.end": { en: "End" },
  "delivery.absence.end.confirm": {
    en: "End this substitution now? From then on nothing more goes to the substitute.",
  },
  "delivery.absence.end.done": { en: "The substitution has ended." },
  "delivery.absence.empty.title": { en: "No substitutes yet" },
  "delivery.absence.empty.hint": {
    en: "Enter who steps in while someone is away. It ends by itself on the last day.",
  },
  "delivery.absence.field.userId": { en: "Who is away" },
  "delivery.absence.field.substituteUserId": { en: "Substitute" },
  "delivery.absence.field.startsOn": { en: "From" },
  "delivery.absence.field.endsOn": { en: "Until (including)" },
  "delivery.absence.help.substituteUserId": {
    en: "This person gets the messages as well and reads who they stand in for. Next time this person is already suggested.",
  },
  "delivery.absence.help.startsOn": { en: "From today means: it applies right away." },
  "delivery.absence.help.endsOn": {
    en: "The last day of the absence. After it nothing more goes to the substitute.",
  },
  "delivery.absence.submit": { en: "Enter substitute" },
  "delivery.absence.done": { en: "The substitution is entered." },
  "delivery.absence.titleFor": { en: "Substitute for {name}" },
  "delivery.absence.titleNoName": { en: "Substitute" },
  "delivery.errors.absenceOnlyOwn": { en: "You can only enter a substitute for yourself." },
  "delivery.errors.absenceSamePerson": { en: "The substitute must be someone else." },
  "delivery.errors.absenceEndBeforeStart": { en: "The last day cannot be before the first day." },
  "delivery.errors.absenceInPast": { en: "The last day is already over." },
  "delivery.errors.absenceNotMember": { en: "Both people must belong to the team." },
  "delivery.errors.absenceOverlap": {
    en: "{name} already has a substitute from {from} to {to}. End that one first or choose other days.",
  },
  "delivery.errors.absenceNotFound": { en: "This substitution does not exist." },
  "delivery.errors.absenceAlreadyEnded": { en: "This substitution has already ended." },
};
