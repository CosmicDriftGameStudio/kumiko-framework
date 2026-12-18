// @runtime client
// Proof page of a delivery: result stages, kept text and the sentences around them.

export const deliveryProofFr: Readonly<Record<string, string>> = {
  "screen:delivery-proof-detail.title": "Justificatif du message",
  "delivery.proof.subline": "E-mail à {name}, {when}",
  "delivery.proof.section.send": "Preuve d’envoi",
  "delivery.proof.section.known": "Ce que nous savons",
  "delivery.proof.section.text": "Texte de l'e-mail",
  "delivery.proof.field.tenant": "Gestion",
  "delivery.proof.field.kind": "Type de message",
  "delivery.proof.field.address": "Adresse",
  "delivery.proof.field.when": "Date et heure",
  "delivery.proof.field.onBehalf": "Remplacement",
  "delivery.proof.field.stepSent": "Envoyé",
  "delivery.proof.field.stepAccepted": "Accepté par le fournisseur de messagerie",
  "delivery.proof.field.stepBounced": "Revenu",
  "delivery.proof.field.read": "Lu",
  "delivery.proof.field.nextStep": "Et ensuite",
  "delivery.proof.field.text": "Texte de l'e-mail",
  "delivery.proof.field.keep": "Conservation",
  "delivery.proof.yes": "Oui",
  "delivery.proof.unknown": "Nous ne le savons pas",
  "delivery.proof.sent.yes": "Oui",
  "delivery.proof.sent.waiting": "Pas encore, il attend d'être envoyé",
  "delivery.proof.sent.failed": "Non, l'envoi a échoué : {reason}",
  "delivery.proof.sent.skipped": "Non, il n'a pas été envoyé : {reason}",
  "delivery.proof.bounced.yes": "Oui : {reason}",
  "delivery.proof.bounced.no": "Non, pas jusqu'ici",
  "delivery.proof.bounced.notSent": "Non, le message n'a pas été envoyé",
  "delivery.proof.notRead": "Nous ne savons pas si le message a été lu.",
  "delivery.proof.keep.until": "Le texte est conservé jusqu'au {date}.",
  "delivery.proof.keep.none": "Le texte de ce type de message n'est pas conservé.",
  "delivery.proof.keep.deleted":
    "Le texte a été supprimé avec le compte. Le type, l'heure et le résultat restent.",
  "delivery.proof.keep.expired":
    "Le texte n'est plus conservé. Le type, l'heure et le résultat restent.",
  "delivery.proof.keep.missing":
    "Aucun texte n'a été conservé pour ce message. Le type, l'heure et le résultat restent.",
  "delivery.proof.keep.locked":
    "Le texte est conservé, mais il ne peut pas être ouvert pour le moment.",
  "delivery.proof.next.bounced":
    "Regarde l'adresse. Une autre adresse ou le courrier postal est l'étape suivante. Cette page n'envoie plus rien.",
  "delivery.proof.viewAddress": "Voir l'adresse",
  "delivery.proof.print": "Imprimer",
  "delivery.log.onBehalf": "Remplacement de {name}",
  "delivery.log.onBehalfUnknown": "Remplacement d'une personne",
  "delivery.log.col.note": "Remarque",
  "delivery.log.facet.result": "Résultat",
  "delivery.log.facet.notArrived": "Non arrivé",
  "delivery.log.facet.when": "Heure",
  "delivery.log.search": "Personne ou type",
  "delivery.log.openProof": "Ouvrir les détails",
};
