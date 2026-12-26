// @runtime client
// Proof page of a delivery: result stages, kept text and the sentences around them.

export const deliveryProofDe: Readonly<Record<string, string>> = {
  "screen:delivery-proof-detail.title": "Nachweis zur Mail",
  "delivery.proof.back": "Zurück zur Liste",
  "delivery.proof.result.bounced": "Die Mail kam zurück",
  "delivery.proof.result.notSent": "Die Mail wurde nicht verschickt",
  "delivery.proof.result.sent": "Die Mail wurde verschickt und kam bisher nicht zurück",
  "delivery.proof.result.waiting": "Die Mail wartet noch auf den Versand",
  "delivery.proof.subline": "E-Mail an {name}, {when}",
  "delivery.proof.section.send": "Versandnachweis",
  "delivery.proof.section.known": "Was wir wissen",
  "delivery.proof.field.tenant": "Firma",
  "delivery.proof.field.kind": "Art der Mitteilung",
  "delivery.proof.field.address": "Adresse",
  "delivery.proof.field.when": "Datum und Uhrzeit",
  "delivery.proof.field.asOf": "Stand der Angaben",
  "delivery.proof.field.onBehalf": "Vertretung",
  "delivery.proof.field.subject": "Betrifft",
  "delivery.proof.subject": "{subject}",
  "delivery.proof.field.stepSent": "Abgeschickt",
  "delivery.proof.field.stepAccepted": "Vom Mail-Dienst angenommen",
  "delivery.proof.field.stepBounced": "Zurückgekommen",
  "delivery.proof.field.read": "Gelesen",
  "delivery.proof.field.nextStep": "Wie es weitergeht",
  "delivery.proof.field.text": "Text der Mail",
  "delivery.proof.field.keep": "Aufbewahrung",
  "delivery.proof.accepted.yes": "Ja. Das heißt noch nicht, dass sie im Postfach liegt.",
  "delivery.proof.unknown": "Wissen wir nicht",
  "delivery.proof.sent.yes": "Ja",
  "delivery.proof.sent.waiting": "Noch nicht, sie wartet auf den Versand",
  "delivery.proof.sent.failed": "Nein, das Abschicken ist fehlgeschlagen: {reason}",
  "delivery.proof.sent.skipped": "Nein, sie wurde nicht abgeschickt: {reason}",
  "delivery.proof.sent.skipped.address_blocked":
    "Nein. Die Adresse war schon gesperrt, weil frühere Mails zurückkamen.",
  "delivery.proof.sent.skipped.blocked_address_daily_limit":
    "Nein. Die Adresse war gesperrt, weil frühere Mails zurückkamen, und die Tagesgrenze für solche Adressen war erreicht.",
  "delivery.proof.bounced.yes": "Ja: {reason}",
  "delivery.proof.bounced.no": "Nein, bisher nicht",
  "delivery.proof.notRead": "Ob die Mail gelesen wurde, wissen wir nicht.",
  "delivery.proof.keep.until":
    "In der App kann niemand diesen Eintrag ändern. Eintrag und Text bleiben bis {date}; löscht die Person ihr Konto, verschwindet der Text früher.",
  "delivery.proof.keep.none": "Für diese Art wird der Text nicht aufbewahrt.",
  "delivery.proof.keep.deleted":
    "Der Text wurde mit dem Konto gelöscht. Art, Zeit und Ergebnis bleiben.",
  "delivery.proof.keep.expired":
    "Der Text wird nicht mehr aufbewahrt. Art, Zeit und Ergebnis bleiben.",
  "delivery.proof.keep.missing":
    "Zu dieser Nachricht wurde kein Text aufbewahrt. Art, Zeit und Ergebnis bleiben.",
  "delivery.proof.keep.locked": "Der Text ist aufbewahrt, lässt sich aber gerade nicht öffnen.",
  "delivery.proof.keep.notSent": "Die Mail ging nicht raus, darum gibt es keinen Text.",
  "delivery.proof.keep.waiting": "Der Text wird gespeichert, sobald die Mail rausgeht.",
  "delivery.proof.keep.untilNotSent":
    "Die Mail ging nicht raus. Das ist der Text des Versuchs. In der App kann niemand diesen Eintrag ändern. Eintrag und Text bleiben bis {date}; löscht die Person ihr Konto, verschwindet der Text früher.",
  "delivery.proof.next.bounced":
    "Nächster Schritt: eine andere Adresse oder die Post. Die Adresse lässt sich ansehen. Diese Seite schickt nichts erneut ab.",
  "delivery.proof.next.spam":
    "Die Person hat diese Mail als Spam markiert. Nächster Schritt: sie bitten, die Mail aus dem Spam-Ordner zu holen, oder sie auf einem anderen Weg erreichen.",
  "delivery.proof.next.blocked":
    "Nächster Schritt: eine andere Adresse oder die Post. Die Sperre lässt sich bei „Gesperrte Adressen“ ansehen. Diese Seite schickt nichts erneut ab.",
  "delivery.proof.viewAddress": "Adresse ansehen",
  "delivery.proof.print": "Drucken",
  "delivery.log.onBehalf": "Vertretung für {name}",
  "delivery.log.onBehalfUnknown": "Vertretung für eine Person",
  "delivery.log.col.note": "Hinweis",
  "delivery.log.subject": "Betrifft: {subject}",
  "delivery.log.facet.result": "Ergebnis",
  "delivery.log.facet.notArrived": "Nicht angekommen",
  "delivery.log.facet.when": "Zeit",
  "delivery.log.search": "Person oder Art",
  "delivery.log.notice":
    "„Gesendet“ heißt: abgeschickt. Dass die Nachricht angekommen ist, heißt das noch nicht.",
  "delivery.log.openProof": "Details öffnen",
};
