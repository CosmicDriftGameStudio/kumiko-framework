// @runtime client
// Substitutes: the list, the form and the texts of the substitute copy.

export const deliveryAbsenceFr: Readonly<Record<string, string>> = {
  "screen:delivery-absences.title": "Remplacements",
  "screen:delivery-absence-form.title": "Enregistrer un remplacement",
  "delivery.absence.notice":
    "Les messages qui demandent une réaction arrivent pendant ce temps aussi chez le remplaçant. La personne absente les reçoit toujours. Les droits ne changent pas. Les codes de connexion, les messages de sécurité et les éléments personnels ne vont jamais au remplaçant. Chacun ne peut saisir et terminer un remplacement que pour soi ; la direction peut le faire pour tous.",
  "delivery.absence.col.person": "Personne",
  "delivery.absence.col.substitute": "Remplaçant",
  "delivery.absence.col.from": "Du",
  "delivery.absence.col.to": "Au",
  "delivery.absence.col.state": "État",
  "delivery.absence.state.running": "En cours",
  "delivery.absence.state.upcoming": "À partir du {date}",
  "delivery.absence.state.ended": "Terminé",
  "delivery.absence.removedPerson": "Personne qui n'est plus dans l'équipe",
  "delivery.absence.enter": "Enregistrer un remplacement",
  "delivery.absence.end": "Terminer",
  "delivery.absence.end.confirm":
    "Mettre fin au remplacement maintenant ? Ensuite plus rien n'arrive chez le remplaçant.",
  "delivery.absence.end.done": "Le remplacement est terminé.",
  "delivery.absence.empty.title": "Pas encore de remplacement",
  "delivery.absence.empty.hint":
    "Indiquez qui prend le relais pendant une absence. Le remplacement se termine tout seul le dernier jour.",
  "delivery.absence.field.userId": "Qui est absent",
  "delivery.absence.field.substituteUserId": "Remplaçant",
  "delivery.absence.field.startsOn": "Du",
  "delivery.absence.field.endsOn": "Au (inclus)",
  "delivery.absence.help.substituteUserId":
    "Cette personne reçoit aussi les messages et lit pour qui elle intervient. À la prochaine saisie, cette personne est déjà proposée.",
  "delivery.absence.help.startsOn": "À partir d'aujourd'hui signifie : s'applique tout de suite.",
  "delivery.absence.help.endsOn":
    "Le dernier jour de l'absence. Ensuite plus rien n'arrive chez le remplaçant.",
  "delivery.absence.submit": "Enregistrer le remplacement",
  "delivery.absence.done": "Le remplacement est enregistré.",
  "delivery.absence.titleFor": "Remplacement de {name}",
  "delivery.absence.titleNoName": "Remplacement",
  "delivery.errors.absenceOnlyOwn": "Vous ne pouvez enregistrer un remplacement que pour vous.",
  "delivery.errors.absenceSamePerson": "Le remplaçant doit être une autre personne.",
  "delivery.errors.absenceEndBeforeStart": "Le dernier jour ne peut pas précéder le premier.",
  "delivery.errors.absenceInPast": "Le dernier jour est déjà passé.",
  "delivery.errors.absenceNotMember": "Les deux personnes doivent faire partie de l'équipe.",
  "delivery.errors.absenceOverlap":
    "{name} a déjà un remplaçant du {from} au {to}. Mettez-y d'abord fin ou choisissez d'autres jours.",
  "delivery.errors.absenceNotFound": "Ce remplacement n'existe pas.",
  "delivery.errors.absenceAlreadyEnded": "Ce remplacement est déjà terminé.",
};
