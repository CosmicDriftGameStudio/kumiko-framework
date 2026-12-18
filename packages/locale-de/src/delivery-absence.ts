// @runtime client
// Substitutes: the list, the form and the texts of the substitute copy.

export const deliveryAbsenceDe: Readonly<Record<string, string>> = {
  "screen:delivery-absences.title": "Vertretungen",
  "screen:delivery-absence-form.title": "Vertretung eintragen",
  "delivery.absence.notice":
    "Mitteilungen, auf die jemand reagieren muss, gehen in dieser Zeit zusätzlich an die Vertretung. Wer weg ist, bekommt sie weiter. Rechte ändern sich nicht. Anmeldecodes, Sicherheitsmitteilungen und Persönliches gehen nie an die Vertretung. Eintragen und beenden kann jeder nur für sich selbst, die Leitung für alle.",
  "delivery.absence.col.person": "Person",
  "delivery.absence.col.substitute": "Vertretung",
  "delivery.absence.col.from": "von",
  "delivery.absence.col.to": "bis",
  "delivery.absence.col.state": "Zustand",
  "delivery.absence.state.running": "Läuft",
  "delivery.absence.state.upcoming": "Ab {date}",
  "delivery.absence.state.ended": "Beendet",
  "delivery.absence.removedPerson": "Person nicht mehr im Team",
  "delivery.absence.enter": "Vertretung eintragen",
  "delivery.absence.end": "Beenden",
  "delivery.absence.end.confirm":
    "Vertretung jetzt beenden? Ab dann geht nichts mehr an die Vertretung.",
  "delivery.absence.end.done": "Die Vertretung ist beendet.",
  "delivery.absence.empty.title": "Noch keine Vertretung",
  "delivery.absence.empty.hint":
    "Trag ein, wer einspringt, wenn jemand weg ist. Am letzten Tag endet sie von selbst.",
  "delivery.absence.field.userId": "Wer ist weg",
  "delivery.absence.field.substituteUserId": "Vertretung",
  "delivery.absence.field.startsOn": "von",
  "delivery.absence.field.endsOn": "bis (einschließlich)",
  "delivery.absence.help.substituteUserId":
    "Diese Person bekommt die Mitteilungen zusätzlich und liest dabei, für wen sie einspringt. Beim nächsten Eintrag ist diese Person schon vorgeschlagen.",
  "delivery.absence.help.startsOn": "Ab heute heißt: gilt sofort.",
  "delivery.absence.help.endsOn":
    "Der letzte Tag der Abwesenheit. Danach geht nichts mehr an die Vertretung.",
  "delivery.absence.submit": "Vertretung eintragen",
  "delivery.absence.done": "Die Vertretung ist eingetragen.",
  "delivery.absence.titleFor": "Vertretung für {name}",
  "delivery.absence.titleNoName": "Vertretung",
  "delivery.errors.absenceOnlyOwn": "Du kannst nur für dich selbst eine Vertretung eintragen.",
  "delivery.errors.absenceSamePerson": "Die Vertretung muss eine andere Person sein.",
  "delivery.errors.absenceEndBeforeStart": "Der letzte Tag kann nicht vor dem ersten liegen.",
  "delivery.errors.absenceInPast": "Der letzte Tag liegt schon in der Vergangenheit.",
  "delivery.errors.absenceNotMember": "Beide Personen müssen zum Team gehören.",
  "delivery.errors.absenceOverlap":
    "{name} hat von {from} bis {to} schon eine Vertretung. Beende sie zuerst oder wähle andere Tage.",
  "delivery.errors.absenceNotFound": "Diese Vertretung gibt es nicht.",
  "delivery.errors.absenceAlreadyEnded": "Diese Vertretung ist schon beendet.",
};
