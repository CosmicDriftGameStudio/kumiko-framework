// @runtime client
// Sender settings, the sender test mail and the per-role team defaults.

export const deliverySenderFr: Readonly<Record<string, string>> = {
  "delivery.errors.unknownRole": "Ce rôle n'existe pas dans l'équipe",
  "delivery.errors.tooManyRecipients":
    "Trop de destinataires pour une recherche par nom. Veuillez d'abord choisir une période.",
  "delivery.errors.senderTestNoAddress":
    "Ce compte n'a pas d'adresse e-mail, aucun e-mail de test ne peut donc être envoyé",
  "delivery.errors.senderTestFailed": "L'e-mail de test n'a pas pu être envoyé",
  "delivery.sender.intro":
    "Vos e-mails arrivent sous ce nom et les réponses reviennent à l'adresse ci-dessous. L'adresse de l'expéditeur reste la même. Les e-mails de connexion et de sécurité continuent d'arriver sous le nom de l'app. Rien ne change tant que vous n'enregistrez pas.",
  "delivery.sender.field.senderName": "Nom de l'expéditeur",
  "delivery.sender.field.replyTo": "Les réponses vont à",
  "delivery.sender.help.senderName":
    "Apparaît avant l'adresse de l'expéditeur, par exemple le nom de votre entreprise. Laissez vide pour garder le nom de l'application. Pas d'adresse dans le nom.",
  "delivery.sender.help.replyTo":
    "Qui répond atteint cette adresse. Laissez vide et les réponses vont à l'adresse de l'expéditeur.",
  "delivery.sender.preview.title": "Ce que voient les destinataires",
  "delivery.sender.preview.empty":
    "Sans saisie, les e-mails arrivent sous le nom de l'application et les réponses vont à l'adresse de l'expéditeur.",
  "delivery.sender.test.label": "E-mail de test",
  "delivery.sender.test.description":
    "Envoie un e-mail à votre propre adresse seulement. Enregistrez d'abord : le bouton agit sur ce qui est enregistré.",
  "delivery.sender.test.button": "E-mail de test pour moi",
  "delivery.sender.test.sent":
    "Envoyé à votre adresse. Rien reçu ? Regardez aussi dans le dossier spam.",
  "delivery.sender.test.sentReply":
    "Envoyé à votre adresse. Répondez-y : la réponse doit arriver à {value}. Rien reçu ? Regardez aussi dans le dossier spam.",
  "delivery.sender.error.tooLong": "C'est trop long",
  "delivery.sender.error.controlCharacter":
    "Une seule ligne, sans saut de ligne ni caractère invisible",
  "delivery.sender.error.containsAddress": "Le nom ne doit contenir ni adresse ni @",
  "delivery.sender.error.invalidAddress": "Ce n'est pas une adresse e-mail valide",
  "screen:sender-settings.title": "Expéditeur",
  "delivery:nav.sender": "Expéditeur",
  "delivery:write:send-sender-test:title": "M'envoyer un e-mail de test",
  "mail.senderTest.subject": "E-mail de test : voici comment arrivent vos e-mails",
  "mail.senderTest.intro":
    "Ceci est un e-mail de test, envoyé uniquement à vous. Le nom avant l'adresse et l'adresse des réponses sont ceux que vous avez enregistrés pour {workspace}. Personne d'autre ne l'a reçu.",
  "delivery.team.appliesTo": "S'applique à",
  "delivery.team.appliesToAll": "Tout le monde",
  "delivery.team.appliesToRole": "{role} ({count})",
  "delivery.team.roleLikeAll": "Comme pour tout le monde. Personnes concernées : {count}",
  "delivery.team.introRole":
    "Voici le préréglage des notifications pour le rôle {role}. Les nouvelles personnes avec ce rôle démarrent avec ce réglage. Qui a plusieurs rôles reçoit le réglage le plus fort.",
  "delivery.team.roleOwn": "Réglage propre à ce rôle. Personnes concernées : {count}",
  "delivery.team.lockedForAll":
    "Fixé pour tout le monde, ce rôle ne peut donc pas descendre en dessous.",
  "delivery.team.resetToAll": "Comme pour tout le monde",
  "delivery.team.resetToAllDone":
    "« {role} » reçoit de nouveau le réglage de tout le monde. Personnes concernées : {count}",
  "delivery.team.savedRole":
    "Enregistré. C'est désormais le réglage des {count} personnes avec le rôle « {role} », tant qu'elles n'ont pas choisi elles-mêmes.",
  "delivery.team.savedRoleLocked":
    "Enregistré. Pour les {count} personnes avec le rôle « {role} », « {category} » arrive désormais par e-mail en « {mode} », et personne ne peut choisir moins.",
};
