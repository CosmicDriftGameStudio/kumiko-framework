// @runtime client
// Sender settings, the sender test mail and the per-role team defaults.

export const deliverySenderDe: Readonly<Record<string, string>> = {
  "delivery.errors.unknownRole": "Diese Rolle gibt es im Team nicht",
  "delivery.errors.tooManyRecipients":
    "Zu viele Empfänger für die Namenssuche. Bitte zuerst einen Zeitraum wählen.",
  "delivery.errors.senderTestNoAddress":
    "Zu diesem Konto ist keine E-Mail-Adresse hinterlegt, deshalb kann keine Test-Mail rausgehen",
  "delivery.errors.senderTestFailed": "Die Test-Mail konnte nicht abgeschickt werden",
  "delivery.sender.intro":
    "Deine Mails kommen unter diesem Namen an, Antworten gehen an die Adresse darunter. Die Absenderadresse selbst bleibt dieselbe. Login- und Sicherheitsmails kommen weiter unter dem Namen der App. Nichts ändert sich, bis du speicherst.",
  "delivery.sender.field.senderName": "Absendername",
  "delivery.sender.field.replyTo": "Antworten gehen an",
  "delivery.sender.help.senderName":
    "Steht vor der Absenderadresse, zum Beispiel der Name deiner Firma. Leer lassen, dann bleibt der Name der App. Keine Adresse im Namen.",
  "delivery.sender.help.replyTo":
    "Wer antwortet, erreicht diese Adresse. Leer lassen, dann gehen Antworten an die Absenderadresse.",
  "delivery.sender.preview.title": "So sehen es die Empfänger",
  "delivery.sender.preview.empty":
    "Ohne Eintrag kommen Mails unter dem Namen der App an, Antworten gehen an die Absenderadresse.",
  "delivery.sender.test.label": "Test-Mail",
  "delivery.sender.test.description":
    "Schickt eine Mail nur an deine eigene Adresse. Erst speichern: Der Knopf arbeitet mit dem Gespeicherten.",
  "delivery.sender.test.button": "Test-Mail an mich",
  "delivery.sender.test.sent":
    "Abgeschickt an deine Adresse. Nichts da? Schau auch im Spam-Ordner nach.",
  "delivery.sender.test.sentReply":
    "Abgeschickt an deine Adresse. Antworte darauf: Die Antwort muss bei {value} ankommen. Nichts da? Schau auch im Spam-Ordner nach.",
  "delivery.sender.error.tooLong": "Das ist zu lang",
  "delivery.sender.error.controlCharacter":
    "Nur eine Zeile, ohne Zeilenumbruch und unsichtbare Zeichen",
  "delivery.sender.error.containsAddress": "Der Name darf keine Adresse und kein @ enthalten",
  "delivery.sender.error.invalidAddress": "Das ist keine gültige E-Mail-Adresse",
  "screen:sender-settings.title": "Absender",
  "delivery:nav.sender": "Absender",
  "delivery:write:send-sender-test:title": "Test-Mail an mich selbst schicken",
  "mail.senderTest.subject": "Test-Mail: So kommen deine Mails an",
  "mail.senderTest.intro":
    "Das ist eine Test-Mail, nur an dich geschickt. Der Name vor der Adresse und die Adresse für Antworten sind die, die du für {workspace} gespeichert hast. Sonst hat sie niemand bekommen.",
  "delivery.team.appliesTo": "Gilt für",
  "delivery.team.appliesToAll": "Alle",
  "delivery.team.appliesToRole": "{role} ({count})",
  "delivery.team.roleLikeAll": "Wie für alle. Betroffen: {count}",
  "delivery.team.introRole":
    "So sind Mitteilungen für die Rolle {role} voreingestellt. Neue Mitarbeitende mit dieser Rolle starten damit. Wer mehrere Rollen hat, für den gilt das Stärkere.",
  "delivery.team.roleOwn": "Eigene Vorgabe für diese Rolle. Betroffen: {count}",
  "delivery.team.lockedForAll": "Für alle festgelegt, auch diese Rolle kann nicht darunter gehen.",
  "delivery.team.resetToAll": "Wie für alle",
  "delivery.team.resetToAllDone":
    "„{role}“ bekommt wieder die Vorgabe für alle. Betroffen: {count}",
  "delivery.team.savedRole":
    "Gespeichert. Das ist jetzt die Vorgabe für die {count} Personen mit der Rolle „{role}“, solange sie nicht selbst gewählt haben.",
  "delivery.team.savedRoleLocked":
    "Gespeichert. Für die {count} Personen mit der Rolle „{role}“ kommt „{category}“ jetzt per E-Mail als „{mode}“, und niemand kann weniger wählen.",
};
