// @runtime client
// Notification settings screens (what reaches the phone and by email), team defaults and the saved/undo messages.

export const notificationSettingsFr: Readonly<Record<string, string>> = {
  "delivery.settings.introBefore":
    "Dans l'application, vous voyez toujours tout, en haut à droite avec",
  "delivery.settings.introAfter":
    ". Ici, vous choisissez, rien que pour vous, ce qui arrive en plus sur votre téléphone ou par e-mail.",
  "delivery.settings.introAfterNoPhone":
    ". Ici, vous choisissez, rien que pour vous, ce qui arrive en plus par e-mail.",
  "delivery.settings.introNoInbox":
    "Ici, vous choisissez, rien que pour vous, ce qui arrive sur votre téléphone ou par e-mail.",
  "delivery.settings.introMailOnly":
    "Ici, vous choisissez, rien que pour vous, ce qui arrive par e-mail.",
  "delivery.settings.nothingToSet": "Pour le moment, il n'y a rien à régler ici pour vous.",
  "delivery.settings.introIconLabel": "Liste des notifications",
  "delivery.settings.scopeTitle": "S'applique à",
  "delivery.settings.scopeIntroTwo": "Vous travaillez dans deux administrations.",
  "delivery.settings.scopeIntroMany": "Vous travaillez dans {count} administrations.",
  "delivery.settings.scopeBoth": "Les deux administrations",
  "delivery.settings.scopeAll": "Les {count} administrations",
  "delivery.settings.scopeOnly": "Seulement {name}",
  "delivery.settings.scopeOtherKeeps": "{names} garde son propre réglage.",
  "delivery.settings.scopeOthersKeep": "{names} gardent leurs propres réglages.",
  "delivery.settings.headingFor": "Vos réglages chez {name}",
  "delivery.settings.groupInstant": "Dès que quelque chose se passe",
  "delivery.settings.groupDigest": "Uniquement par e-mail",
  "delivery.settings.columnPush": "Téléphone, tablette",
  "delivery.settings.columnEmail": "E-mail",
  "delivery.settings.cellLabel": "{category} : {column}",
  "delivery.settings.mode.immediate": "Tout de suite",
  "delivery.settings.mode.whenUnread": "Seulement si non lu",
  "delivery.settings.mode.collected": "Tout ensemble dans un e-mail",
  "delivery.settings.mode.never": "Jamais",
  "delivery.settings.mode.on": "Activé",
  "delivery.settings.mode.off": "Désactivé",
  "delivery.settings.modeHint.immediate": "Chaque avis arrive tout de suite par e-mail.",
  "delivery.settings.modeHint.collected":
    "Tout ce qui est nouveau à ce sujet arrive ensemble dans un seul e-mail, à {times}. S'il n'y a rien de nouveau, aucun e-mail n'est envoyé. Ce que vous avez déjà lu d'ici là n'y figure plus. Les avis marqués comme urgents arrivent toujours tout de suite.",
  "delivery.settings.modeHint.collectedList":
    "Tout ce qui est nouveau arrive ensemble dans un seul e-mail, à {times}. Ce qui ne peut pas attendre arrive toujours tout de suite.",
  "delivery.settings.collectedNext": "Prochain e-mail groupé : {when}",
  "delivery.settings.collectedLast": "Dernier e-mail groupé : {when}",
  "delivery.settings.timesAnd": "et",
  "delivery.settings.when.today": "aujourd'hui, {time}",
  "delivery.settings.when.tomorrow": "demain, {time}",
  "delivery.settings.when.yesterday": "hier, {time}",
  "delivery.settings.when.other": "{date}, {time}",
  "delivery.team.collectedExplain":
    "« Tout ensemble dans un e-mail » est identique pour toute l'équipe : l'e-mail arrive à {times}. Dans l'application, chaque avis apparaît toujours tout de suite. Dans ce cas, seuls les avis marqués comme urgents arrivent quand même tout de suite par e-mail. Avec « Jamais », aucun e-mail n'arrive.",
  "delivery.settings.modeHint.whenUnread":
    "Si vous ne l'avez pas ouvert pendant {minutes} minutes.",
  "delivery.settings.modeHint.neverPushOff":
    "Pas d'e-mail. Téléphone et tablette sont aussi désactivés : vous ne le voyez qu'en consultant l'application.",
  "delivery.settings.modeHint.neverPushOn":
    "Pas d'e-mail. Sur le téléphone et la tablette, cela arrive toujours.",
  "delivery.settings.modeHint.locked": "Verrouillé, car c'est fixé.",
  "delivery.settings.modeHint.neverAppOnly":
    "Pas d'e-mail. Vous ne le voyez que dans l'application.",
  "delivery.settings.modeHint.neverPushOffNoInbox":
    "Pas d'e-mail. Téléphone et tablette sont aussi désactivés : vous ne le saurez pas.",
  "delivery.settings.modeHint.neverMailOnly": "Pas d'e-mail.",
  "delivery.settings.modeHint.neverNowhere": "Pas d'e-mail. Vous ne le saurez pas.",
  "delivery.settings.teamHolds": "Dans l'équipe : {mode}",
  "delivery.settings.differs": "Différent",
  "delivery.settings.differLine": "{workspace} : {mode}",
  "delivery.settings.differLineSetBy": "{workspace} : {mode}, fixé par {person}",
  "delivery.settings.differLineFixed": "{workspace} : {mode}, fixé pour tous",
  "delivery.settings.lockedByYou":
    "Fixé par vous pour l'équipe. Vous pouvez le modifier dans Notifications de l'équipe.",
  "delivery.settings.lockedBy":
    "Fixé par {person}. Demandez à {person} si vous ne le souhaitez pas.",
  "delivery.settings.lockedRemoved":
    "Fixé pour tous. Demandez à une personne ayant les droits d'administration si vous ne le souhaitez pas.",
  "delivery.settings.lockedUpwards": "Vous pouvez choisir plus, mais pas moins.",
  "delivery.settings.lockedLifted":
    "Si cela est levé, votre choix « {mode} » s'applique de nouveau.",
  "delivery.settings.lockedLine": "{workspace} : fixé par {person}",
  "delivery.settings.lockedLineFixed": "{workspace} : fixé pour tous",
  "delivery.settings.quietHours.title": "Heures calmes",
  "delivery.settings.quietHours.switch": "Activer les heures calmes",
  "delivery.settings.quietHours.from": "De",
  "delivery.settings.quietHours.to": "À",
  "delivery.settings.quietHours.hint":
    "Les e-mails et notifications qui peuvent attendre arrivent à la fin des heures calmes. Ce qui n'est plus valable d'ici là n'arrive pas. L'e-mail groupé arrive à ses heures fixes. Les alarmes et les messages de sécurité arrivent tout de même aussitôt.",
  "delivery.settings.quietHours.zone": "Les heures sont dans votre fuseau horaire : {zone}.",
  "delivery.settings.marketingNote": "S'applique à tout votre compte.",
  "delivery.settings.alwaysTitle": "Arrive toujours par e-mail",
  "delivery.settings.alwaysIntro": "Cela protège votre compte et ne peut donc pas être désactivé.",
  "delivery.settings.undo": "Annuler",
  "delivery.settings.undone": "Annulé",
  "delivery.settings.savedSingle": "Enregistré",
  "delivery.settings.savedBoth": "Enregistré pour les deux administrations",
  "delivery.settings.savedAll": "Enregistré pour les {count} administrations",
  "delivery.settings.savedOnly": "Enregistré, seulement pour {name}",
  "delivery.settings.systemTenant": "Plateforme",
  "delivery.settings.partialTitle": "Pas enregistré partout",
  "delivery.settings.partialSaved": "Enregistré pour {names}.",
  "delivery.settings.partialLocked": "{names} : fixé par l'équipe, non modifié.",
  "delivery.settings.partialFailed": "{names} : n'a pas pu être enregistré.",
  "delivery.settings.nothingSavedTitle": "Rien n'a été enregistré",
  "delivery.settings.saveFailedTitle": "Impossible d'enregistrer",
  "delivery.settings.undoFailedTitle": "Impossible d'annuler",
  "delivery.team.intro":
    "Voici le préréglage des notifications pour tous dans {workspace}. Les nouvelles personnes démarrent avec ce réglage. Qui a choisi autre chose le garde, tant que vous autorisez les modifications.",
  "delivery.team.columnTopic": "De quoi il s'agit",
  "delivery.team.columnCanChange": "Chacun peut le modifier",
  "delivery.team.canChangeYes": "Oui",
  "delivery.team.canChangeNo": "Non, pas moins",
  "delivery.team.choseMoreOne": "{count} sur {total} a choisi plus",
  "delivery.team.choseMoreMany": "{count} sur {total} ont choisi plus",
  "delivery.team.changedByOne": "{count} sur {total} l'a modifié soi-même",
  "delivery.team.changedByMany": "{count} sur {total} l'ont modifié eux-mêmes",
  "delivery.team.deviatingInline": "{summary} : {names}",
  "delivery.team.personChoice": "{name} « {mode} »",
  "delivery.team.andMore": "et {count} autres",
  "delivery.team.lockedApplies": "S'applique aux {count} personnes.",
  "delivery.team.keepsMode": "Qui a choisi « {mode} » le garde.",
  "delivery.team.saved":
    "Enregistré. C'est le réglage par défaut pour les nouvelles personnes et pour celles qui n'ont rien choisi.",
  "delivery.team.savedLocked":
    "Enregistré. Les {count} personnes reçoivent désormais « {category} » par e-mail : « {mode} ». Personne ne peut choisir moins.",
  "delivery.team.recommendTitle":
    "Pour l'instant, « {category} » n'arrive pas tout seul par e-mail",
  "delivery.team.recommendBody":
    "Qui manque l'avis dans l'application et sur le téléphone ne reçoit aucun autre message. Dans l'application, chacun voit toujours tout ; téléphone et tablette se règlent individuellement.",
  "delivery.team.recommendAction":
    "Recommandation : envoyer « {category} » à tous par e-mail s'il reste non lu pendant {minutes} minutes. Personne ne pourra le désactiver. Qui a choisi « {mode} » le garde.",
  "delivery.team.recommendButton": "Appliquer la recommandation",
  "delivery.team.resultTitle": "« {category} » arrive désormais chez tout le monde par e-mail",
  "delivery.team.resultBody":
    "Qui n’ouvre pas un message pendant {minutes} minutes le reçoit aussi par e-mail. Dans l’app, chacun voit toujours tout ; téléphone et tablette se règlent individuellement.",
  "screen:notification-settings.title": "Notifications",
  "screen:team-notification-settings.title": "Notifications de l'équipe",
};
