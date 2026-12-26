// @runtime client
// Proof page of a delivery: result stages, kept text and the sentences around them.

export const deliveryProofFr: Readonly<Record<string, string>> = {
  "screen:delivery-proof-detail.title": "Justificatif du message",
  "delivery.proof.back": "Retour à la liste",
  "delivery.proof.result.bounced": "L'e-mail est revenu",
  "delivery.proof.result.notSent": "L'e-mail n'a pas été envoyé",
  "delivery.proof.result.sent": "L'e-mail a été envoyé et n'est pas revenu à ce jour",
  "delivery.proof.result.waiting": "L'e-mail est en attente d'envoi",
  "delivery.proof.subline": "E-mail à {name}, {when}",
  "delivery.proof.section.send": "Preuve d’envoi",
  "delivery.proof.section.known": "Ce que nous savons",
  "delivery.proof.field.tenant": "Gestion",
  "delivery.proof.field.kind": "Type de message",
  "delivery.proof.field.address": "Adresse",
  "delivery.proof.field.when": "Date et heure",
  "delivery.proof.field.asOf": "État des informations",
  "delivery.proof.field.onBehalf": "Remplacement",
  "delivery.proof.field.subject": "Concerne",
  "delivery.proof.subject": "{subject}",
  "delivery.proof.field.stepSent": "Envoyé",
  "delivery.proof.field.stepAccepted": "Accepté par le service de messagerie",
  "delivery.proof.field.stepBounced": "Revenu",
  "delivery.proof.field.read": "Lu",
  "delivery.proof.field.nextStep": "Et ensuite",
  "delivery.proof.field.text": "Texte de l'e-mail",
  "delivery.proof.field.keep": "Conservation",
  "delivery.proof.accepted.yes":
    "Oui. Cela ne veut pas encore dire qu'il est dans la boîte de réception.",
  "delivery.proof.unknown": "Nous ne le savons pas",
  "delivery.proof.sent.yes": "Oui",
  "delivery.proof.sent.waiting": "Pas encore, il attend d'être envoyé",
  "delivery.proof.sent.failed": "Non, l'envoi a échoué : {reason}",
  "delivery.proof.sent.skipped": "Non, il n'a pas été envoyé : {reason}",
  "delivery.proof.sent.skipped.address_blocked":
    "Non. L'adresse était déjà bloquée parce que des e-mails précédents sont revenus.",
  "delivery.proof.sent.skipped.blocked_address_daily_limit":
    "Non. L'adresse était bloquée parce que des e-mails précédents sont revenus, et la limite quotidienne pour ces adresses était atteinte.",
  "delivery.proof.bounced.yes": "Oui : {reason}",
  "delivery.proof.bounced.no": "Non, pas jusqu'ici",
  "delivery.proof.notRead": "Nous ne savons pas si le message a été lu.",
  "delivery.proof.keep.until":
    "Dans l'app, personne ne peut modifier cette entrée. L'entrée et le texte sont conservés jusqu'au {date} ; si la personne supprime son compte, le texte disparaît plus tôt.",
  "delivery.proof.keep.none": "Le texte de ce type de message n'est pas conservé.",
  "delivery.proof.keep.deleted":
    "Le texte a été supprimé avec le compte. Le type, l'heure et le résultat restent.",
  "delivery.proof.keep.expired":
    "Le texte n'est plus conservé. Le type, l'heure et le résultat restent.",
  "delivery.proof.keep.missing":
    "Aucun texte n'a été conservé pour ce message. Le type, l'heure et le résultat restent.",
  "delivery.proof.keep.locked":
    "Le texte est conservé, mais il ne peut pas être ouvert pour le moment.",
  "delivery.proof.keep.notSent": "L'e-mail n'est pas parti, il n'y a donc pas de texte.",
  "delivery.proof.keep.waiting": "Le texte est conservé dès que l'e-mail part.",
  "delivery.proof.keep.untilNotSent":
    "L'e-mail n'est pas parti. Voici le texte de la tentative. Dans l'app, personne ne peut modifier cette entrée. L'entrée et le texte sont conservés jusqu'au {date} ; si la personne supprime son compte, le texte disparaît plus tôt.",
  "delivery.proof.next.bounced":
    "Regardez l'adresse. Une autre adresse ou le courrier postal est l'étape suivante. Cette page n'envoie plus rien.",
  "delivery.proof.next.spam":
    "La personne a signalé ce message comme indésirable. Demandez-lui de le retirer du dossier des indésirables, ou joignez-la autrement.",
  "delivery.proof.next.blocked":
    "Étape suivante : une autre adresse ou le courrier postal. Le blocage peut être consulté sous « Adresses bloquées ». Cette page n'envoie rien de nouveau.",
  "delivery.proof.viewAddress": "Voir l'adresse",
  "delivery.proof.print": "Imprimer",
  "delivery.log.onBehalf": "Remplacement de {name}",
  "delivery.log.onBehalfUnknown": "Remplacement d'une personne",
  "delivery.log.col.note": "Remarque",
  "delivery.log.subject": "Concerne : {subject}",
  "delivery.log.facet.result": "Résultat",
  "delivery.log.facet.notArrived": "Non arrivé",
  "delivery.log.facet.when": "Heure",
  "delivery.log.search": "Personne ou type",
  "delivery.log.openProof": "Ouvrir les détails",
};
