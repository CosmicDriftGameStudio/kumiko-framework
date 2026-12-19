// @runtime client
// Notification settings screens (what reaches the phone and by email), team defaults and the saved/undo messages.

export const notificationSettingsDe: Readonly<Record<string, string>> = {
  "delivery.settings.introBefore": "In der App siehst du immer alles, oben rechts bei",
  "delivery.settings.introAfter":
    ". Hier legst du nur für dich fest, was zusätzlich aufs Handy oder per E-Mail kommt.",
  "delivery.settings.introAfterNoPhone":
    ". Hier legst du nur für dich fest, was zusätzlich per E-Mail kommt.",
  "delivery.settings.introNoInbox":
    "Hier legst du nur für dich fest, was aufs Handy oder per E-Mail kommt.",
  "delivery.settings.introMailOnly": "Hier legst du nur für dich fest, was per E-Mail kommt.",
  "delivery.settings.nothingToSet": "Zurzeit gibt es hier für dich nichts einzustellen.",
  "delivery.settings.introIconLabel": "Liste der Mitteilungen",
  "delivery.settings.scopeTitle": "Gilt für",
  "delivery.settings.scopeIntroTwo": "Du arbeitest in zwei Verwaltungen.",
  "delivery.settings.scopeIntroMany": "Du arbeitest in {count} Verwaltungen.",
  "delivery.settings.scopeBoth": "Beide Verwaltungen",
  "delivery.settings.scopeAll": "Alle {count} Verwaltungen",
  "delivery.settings.scopeOnly": "Nur {name}",
  "delivery.settings.scopeOtherKeeps": "{names} behält ihre eigene Einstellung.",
  "delivery.settings.scopeOthersKeep": "{names} behalten ihre eigenen Einstellungen.",
  "delivery.settings.headingFor": "Deine Einstellungen bei {name}",
  "delivery.settings.groupInstant": "Sobald etwas passiert",
  "delivery.settings.groupDigest": "Nur per E-Mail",
  "delivery.settings.columnPush": "Handy, Tablet",
  "delivery.settings.columnEmail": "E-Mail",
  "delivery.settings.cellLabel": "{category}: {column}",
  "delivery.settings.mode.immediate": "Sofort",
  "delivery.settings.mode.whenUnread": "Nur wenn ungelesen",
  "delivery.settings.mode.collected": "Gesammelt",
  "delivery.settings.mode.never": "Nie",
  "delivery.settings.mode.on": "An",
  "delivery.settings.mode.off": "Aus",
  "delivery.settings.modeHint.immediate": "Jeder Hinweis kommt gleich als E-Mail.",
  "delivery.settings.modeHint.collected":
    "Alles Neue dazu kommt zusammen in einer E-Mail, um {times} Uhr. Gibt es nichts Neues, kommt keine E-Mail. Was du bis dahin gelesen hast, steht nicht mehr drin. Als dringend gekennzeichnete Mitteilungen kommen weiter sofort.",
  "delivery.settings.modeHint.collectedList":
    "Alles Neue kommt zusammen in einer E-Mail, um {times} Uhr. Besonders Eiliges kommt weiter sofort.",
  "delivery.settings.collectedNext": "Nächste gesammelte E-Mail: {when}",
  "delivery.settings.collectedLast": "Letzte gesammelte E-Mail: {when}",
  "delivery.settings.timesAnd": "und",
  "delivery.settings.when.today": "heute, {time}",
  "delivery.settings.when.tomorrow": "morgen, {time}",
  "delivery.settings.when.yesterday": "gestern, {time}",
  "delivery.settings.when.other": "{date}, {time}",
  "delivery.team.collectedExplain":
    "„Gesammelt“ gilt für alle im Team gleich: Die E-Mail kommt um {times} Uhr. In der App steht jede Mitteilung weiter sofort. Nur als dringend gekennzeichnete Mitteilungen kommen dann trotzdem sofort per E-Mail. Bei „Nie“ kommt gar keine E-Mail.",
  "delivery.settings.modeHint.whenUnread":
    "Wenn du ihn {minutes} Minuten lang nicht geöffnet hast.",
  "delivery.settings.modeHint.neverPushOff":
    "Keine E-Mail. Handy und Tablet sind auch aus: Das siehst du dann nur, wenn du in der App nachsiehst.",
  "delivery.settings.modeHint.neverPushOn":
    "Keine E-Mail. Aufs Handy und Tablet kommt es weiterhin.",
  "delivery.settings.modeHint.locked": "Gesperrt, weil fest vorgegeben.",
  "delivery.settings.modeHint.neverAppOnly": "Keine E-Mail. Das siehst du nur in der App.",
  "delivery.settings.modeHint.neverPushOffNoInbox":
    "Keine E-Mail. Handy und Tablet sind auch aus: Du bekommst das dann gar nicht mit.",
  "delivery.settings.modeHint.neverMailOnly": "Keine E-Mail.",
  "delivery.settings.modeHint.neverNowhere": "Keine E-Mail. Du bekommst das dann gar nicht mit.",
  "delivery.settings.teamHolds": "Im Team gilt: {mode}",
  "delivery.settings.differs": "Verschieden",
  "delivery.settings.differLine": "{workspace}: {mode}",
  "delivery.settings.differLineSetBy": "{workspace}: {mode}, festgelegt von {person}",
  "delivery.settings.differLineFixed": "{workspace}: {mode}, für alle fest vorgegeben",
  "delivery.settings.lockedByYou":
    "Von dir für das Team festgelegt. Ändern kannst du das unter Mitteilungen im Team.",
  "delivery.settings.lockedBy": "Festgelegt von {person}. Frag {person}, wenn du das nicht willst.",
  "delivery.settings.lockedRemoved":
    "Für alle fest vorgegeben. Frag jemanden mit Admin-Rechten, wenn du das nicht willst.",
  "delivery.settings.lockedUpwards": "Mehr kannst du wählen, weniger nicht.",
  "delivery.settings.lockedLifted": "Wird das aufgehoben, gilt wieder deine Wahl „{mode}“.",
  "delivery.settings.lockedLine": "{workspace}: festgelegt von {person}",
  "delivery.settings.lockedLineFixed": "{workspace}: für alle fest vorgegeben",
  "delivery.settings.marketingNote": "Gilt für dein ganzes Konto.",
  "delivery.settings.alwaysTitle": "Kommt immer per E-Mail",
  "delivery.settings.alwaysIntro":
    "Das schützt dein Konto und lässt sich deshalb nicht abschalten.",
  "delivery.settings.undo": "Rückgängig",
  "delivery.settings.undone": "Zurückgenommen",
  "delivery.settings.savedSingle": "Gespeichert",
  "delivery.settings.savedBoth": "Gespeichert für beide Verwaltungen",
  "delivery.settings.savedAll": "Gespeichert für alle {count} Verwaltungen",
  "delivery.settings.savedOnly": "Gespeichert, nur für {name}",
  "delivery.settings.systemTenant": "Plattform",
  "delivery.settings.partialTitle": "Nicht überall gespeichert",
  "delivery.settings.partialSaved": "Gespeichert für {names}.",
  "delivery.settings.partialLocked": "{names}: vom Team fest vorgegeben, nicht geändert.",
  "delivery.settings.partialFailed": "{names}: konnte nicht gespeichert werden.",
  "delivery.settings.nothingSavedTitle": "Nichts wurde gespeichert",
  "delivery.settings.saveFailedTitle": "Konnte nicht gespeichert werden",
  "delivery.settings.undoFailedTitle": "Rückgängig ging nicht",
  "delivery.team.intro":
    "So sind Mitteilungen für alle bei {workspace} voreingestellt. Neue Mitarbeitende starten damit. Wer selbst etwas gewählt hat, behält es, solange du das Ändern erlaubst.",
  "delivery.team.columnTopic": "Worum es geht",
  "delivery.team.columnCanChange": "Darf jeder selbst ändern",
  "delivery.team.canChangeYes": "Ja",
  "delivery.team.canChangeNo": "Nein, nicht weniger",
  "delivery.team.choseMoreOne": "{count} von {total} hat mehr gewählt",
  "delivery.team.choseMoreMany": "{count} von {total} haben mehr gewählt",
  "delivery.team.changedByOne": "{count} von {total} hat selbst etwas geändert",
  "delivery.team.changedByMany": "{count} von {total} haben selbst etwas geändert",
  "delivery.team.deviatingInline": "{summary}: {names}",
  "delivery.team.personChoice": "{name} „{mode}“",
  "delivery.team.andMore": "und {count} weitere",
  "delivery.team.lockedApplies": "Gilt für alle {count}.",
  "delivery.team.keepsMode": "Wer „{mode}“ gewählt hat, behält es.",
  "delivery.team.saved":
    "Gespeichert. Das ist die Vorgabe für neue Mitarbeitende und für alle, die nichts selbst gewählt haben.",
  "delivery.team.savedLocked":
    "Gespeichert. Alle {count} Mitarbeitenden bekommen „{category}“ jetzt per E-Mail: „{mode}“. Weniger kann niemand wählen.",
  "delivery.team.recommendTitle": "Zurzeit kommt „{category}“ nicht von selbst per E-Mail",
  "delivery.team.recommendBody":
    "Wer den Hinweis in der App und auf dem Handy übersieht, bekommt keine weitere Meldung. In der App sieht jeder immer alles, Handy und Tablet stellt jeder selbst ein.",
  "delivery.team.recommendAction":
    "Empfehlung: „{category}“ bei allen per E-Mail schicken, wenn es {minutes} Minuten ungelesen ist. Abschalten kann das dann niemand. Wer „{mode}“ gewählt hat, behält es.",
  "delivery.team.recommendButton": "Empfehlung übernehmen",
  "delivery.team.resultTitle": "„{category}“ kommt jetzt bei allen per E-Mail",
  "delivery.team.resultBody":
    "Wer einen Hinweis {minutes} Minuten lang nicht öffnet, bekommt ihn zusätzlich per E-Mail. In der App sieht jeder immer alles, Handy und Tablet stellt jeder selbst ein.",
  "screen:notification-settings.title": "Mitteilungen",
  "screen:team-notification-settings.title": "Mitteilungen im Team",
};
