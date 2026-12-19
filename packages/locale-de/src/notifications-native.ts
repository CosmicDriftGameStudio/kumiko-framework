// @runtime client
// Notification masks of the native app (settings, test alarm, devices, home notice).

export const notificationsNativeDe: Readonly<Record<string, string>> = {
  "kumiko.native.notifications.loading": "Wird geladen …",
  "kumiko.native.notifications.retry": "Erneut versuchen",
  "kumiko.native.notifications.back": "Zurück",
  "kumiko.native.notifications.repeat": "Testalarm wiederholen",
  "kumiko.native.notifications.openSettings": "Einstellungen öffnen",
  "kumiko.native.notifications.thisApp": "diese App",
  "kumiko.native.notifications.todayAt": "heute, {time}",
  "kumiko.native.notifications.list.and": "{head} und {last}",
  "kumiko.native.notifications.whatAlarms": "Alarme",
  "kumiko.native.notifications.whatNotices": "Mitteilungen",
  "kumiko.native.notifications.accountHint.notice.one": "1 Gerät ohne Mitteilungen",
  "kumiko.native.notifications.accountHint.notice.many": "{count} Geräte ohne Mitteilungen",
  "kumiko.native.notifications.pushGroup": "Auf deine Geräte",
  "kumiko.native.notifications.devicesRow": "Angemeldete Geräte",
  "kumiko.native.notifications.devicesHint": "{off} von {total} ohne {what}",
  "kumiko.native.notifications.testRow.alarm.title": "Testalarm in 10 Sekunden",
  "kumiko.native.notifications.testRow.alarm.hint":
    "Klingelt wie ein echter Alarm, auf allen Geräten",
  "kumiko.native.notifications.testRow.notice.title": "Testmitteilung schicken",
  "kumiko.native.notifications.mailGroup": "Per E-Mail",
  "kumiko.native.notifications.rings": "Mit Ton.",
  "kumiko.native.notifications.quiet": "Leise.",
  "kumiko.native.notifications.choice.differsHead": "Gilt im Moment",
  "kumiko.native.notifications.choice.nowSetBy": "{mode}, festgelegt von {person}",
  "kumiko.native.notifications.choice.nowFixed": "{mode}, für alle fest vorgegeben",
  "kumiko.native.notifications.choice.appliesToAll": "Per E-Mail, für alle Verwaltungen",
  "kumiko.native.notifications.choice.fixedStays":
    "Feste Vorgaben gelten weiter. Weniger geht dort nicht.",
  "kumiko.native.notifications.mailAlways": "E-Mails zu deinem Zugang und Vertrag kommen immer.",
  "kumiko.native.notifications.scopeTwo":
    "Gilt für beide Verwaltungen, einzeln stellst du sie am Computer ein.",
  "kumiko.native.notifications.scopeMany":
    "Gilt für alle {count} Verwaltungen, einzeln stellst du sie am Computer ein.",
  "kumiko.native.notifications.testTitle.alarm": "Testalarm",
  "kumiko.native.notifications.testTitle.notice": "Testmitteilung",
  "kumiko.native.notifications.failedTitle": "Der Test konnte nicht starten",
  "kumiko.native.notifications.tooMany":
    "Du hast den Test zu oft gestartet. Versuche es in ein paar Minuten noch einmal.",
  "kumiko.native.notifications.unavailable": "Der Test ist gerade nicht verfügbar.",
  "kumiko.native.notifications.answerFailed": "Deine Antwort wurde nicht gespeichert",
  "kumiko.native.notifications.plan.sentTitle": "Der Test ist gesendet",
  "kumiko.native.notifications.plan.sentLead":
    "Die Frage erscheint auf dem Gerät, das ihn bekommen sollte.",
  "kumiko.native.notifications.plan.noneTitle": "Es konnte nichts gesendet werden",
  "kumiko.native.notifications.plan.noneLead":
    "Kein Gerät von dir kann Mitteilungen empfangen. Unten steht, wie du sie einschaltest.",
  "kumiko.native.notifications.plan.goesTo": "Geht an",
  "kumiko.native.notifications.plan.notGoesTo": "Geht nicht an",
  "kumiko.native.notifications.plan.howToSwitchOn": "So schaltest du sie ein",
  "kumiko.native.notifications.reason.permission_off":
    "Mitteilungen sind auf diesem Gerät ausgeschaltet.",
  "kumiko.native.notifications.reason.no_token":
    "Dieses Gerät ist noch nicht für Mitteilungen angemeldet.",
  "kumiko.native.notifications.question.home.alarm.title": "Hat es geklingelt?",
  "kumiko.native.notifications.question.home.alarm.lead": "Testalarm · {when}",
  "kumiko.native.notifications.question.home.notice.title": "Ist es angekommen?",
  "kumiko.native.notifications.question.home.notice.lead": "Testmitteilung · {when}",
  "kumiko.native.notifications.question.home.answer.rang": "Ja",
  "kumiko.native.notifications.question.home.answer.silent": "Ohne Ton",
  "kumiko.native.notifications.question.home.answer.nothing": "Kam nicht an",
  "kumiko.native.notifications.outcome.silent.title": "Da fehlt nur der Ton",
  "kumiko.native.notifications.outcome.silent.lead": "Meist ist das Gerät lautlos gestellt.",
  "kumiko.native.notifications.outcome.silent.action": "Ton einschalten",
  "kumiko.native.notifications.outcome.nothing.title": "Das finden wir heraus",
  "kumiko.native.notifications.outcome.nothing.lead":
    "Meist liegt es an einer von drei Einstellungen.",
  "kumiko.native.notifications.outcome.nothing.action": "Jetzt prüfen",
  "kumiko.native.notifications.outcome.later": "Später",
  "kumiko.native.notifications.rang.title": "Super, das klappt",
  "kumiko.native.notifications.rang.lead": "Mitteilungen erreichen dieses Gerät.",
  "kumiko.native.notifications.silent.ios.step1.title": "Stummschalter aus",
  "kumiko.native.notifications.silent.ios.step1.text":
    "Am iPhone links, oder im Kontrollzentrum die Glocke. Und stell die Lautstärke hoch.",
  "kumiko.native.notifications.silent.ios.step2.title": "Schlaf-Fokus",
  "kumiko.native.notifications.silent.ios.step2.text":
    "Einstellungen, Fokus, Schlafen, Apps: {app} hinzufügen und dringliche Mitteilungen erlauben.",
  "kumiko.native.notifications.silent.ios.note":
    "Der Knopf öffnet die Einstellungen von {app}. Den Schlaf-Fokus findest du eine Ebene höher unter „Fokus“.",
  "kumiko.native.notifications.silent.android.step1.title": "Lautlos aus",
  "kumiko.native.notifications.silent.android.step1.text":
    "Stelle Klingel- und Benachrichtigungslautstärke hoch und schalte den Lautlos-Modus aus.",
  "kumiko.native.notifications.silent.android.step2.title": "Nicht stören",
  "kumiko.native.notifications.silent.android.step2.text":
    "Einstellungen, Töne und Vibration, Nicht stören: Ausnahmen für {app} erlauben.",
  "kumiko.native.notifications.silent.android.note":
    "Der Knopf öffnet die Einstellungen von {app}. „Nicht stören“ findest du eine Ebene höher unter „Töne und Vibration“.",
  "kumiko.native.notifications.nothing.title": "Es kam nichts an",
  "kumiko.native.notifications.nothing.ios.step1.title": "Internet",
  "kumiko.native.notifications.nothing.ios.step1.text":
    "Hat das iPhone WLAN oder mobile Daten? Im Flugmodus kommt nichts an.",
  "kumiko.native.notifications.nothing.ios.step2.title": "Mitteilungen erlaubt",
  "kumiko.native.notifications.nothing.ios.step2.text":
    "Einstellungen, Apps, {app}, Mitteilungen: „Mitteilungen erlauben“ und „Sperrbildschirm“ an.",
  "kumiko.native.notifications.nothing.ios.step3.title": "Schlaf-Fokus",
  "kumiko.native.notifications.nothing.ios.step3.text":
    "Einstellungen, Fokus, Schlafen, Apps: {app} hinzufügen und dringliche Mitteilungen erlauben.",
  "kumiko.native.notifications.nothing.android.step1.title": "Internet",
  "kumiko.native.notifications.nothing.android.step1.text":
    "Hat das Handy WLAN oder mobile Daten? Im Flugmodus kommt nichts an.",
  "kumiko.native.notifications.nothing.android.step2.title": "Mitteilungen erlaubt",
  "kumiko.native.notifications.nothing.android.step2.text":
    "Einstellungen, Apps, {app}, Benachrichtigungen: Benachrichtigungen erlauben und „Sperrbildschirm“ an.",
  "kumiko.native.notifications.nothing.android.step3.title": "Nicht stören",
  "kumiko.native.notifications.nothing.android.step3.text":
    "Einstellungen, Töne und Vibration, Nicht stören: Ausnahmen für {app} erlauben.",
  "kumiko.native.notifications.provider.ios": "Apple",
  "kumiko.native.notifications.provider.android": "Google",
  "kumiko.native.notifications.declined.rejected.title": "Der Test wurde nicht angenommen",
  "kumiko.native.notifications.declined.rejected.lead":
    "{provider} hat die Nachricht abgelehnt. Versuche es erneut; hilft das nicht, melde dich auf diesem Gerät neu an.",
  "kumiko.native.notifications.declined.too_late.title": "Der Test wurde nicht gesendet",
  "kumiko.native.notifications.declined.too_late.lead":
    "Er kam zu spät, um zu zählen, deshalb wurde nichts gesendet. Versuche es erneut.",
  "kumiko.native.notifications.devicesPhones": "Handys und Tablets",
  "kumiko.native.notifications.devicesBrowsers": "Browser",
  "kumiko.native.notifications.pushGroupAlarm": "Alarme auf deine Geräte",
  "kumiko.native.notifications.accountHint.alarm.one": "1 Gerät ohne Alarme",
  "kumiko.native.notifications.accountHint.alarm.many": "{count} Geräte ohne Alarme",
  "kumiko.native.notifications.device.alarm.on": "Alarme erlaubt",
  "kumiko.native.notifications.device.alarm.off": "Alarme am Gerät ausgeschaltet",
  "kumiko.native.notifications.device.alarm.unconfirmed": "Alarme erlaubt, Test nicht bestätigt",
  "kumiko.native.notifications.device.alarm.browser": "Im Browser gibt es keine Alarme",
  "kumiko.native.notifications.device.notice.on": "Mitteilungen erlaubt",
  "kumiko.native.notifications.device.notice.off": "Mitteilungen am Gerät ausgeschaltet",
  "kumiko.native.notifications.device.notice.unconfirmed":
    "Mitteilungen erlaubt, Test nicht bestätigt",
  "kumiko.native.notifications.device.notice.browser": "Im Browser gibt es keine Mitteilungen",
  "kumiko.native.notifications.device.alarm.unconfirmedHint":
    "Öffne dort die App und sag, ob es geklingelt hat.",
  "kumiko.native.notifications.device.notice.unconfirmedHint":
    "Öffne dort die App und sag, ob sie angekommen ist.",
  "kumiko.native.notifications.help.lead":
    "Hilft das nicht, schreib uns. Wir sehen, ob {provider} den Testalarm angenommen hat.",
  "kumiko.native.notifications.help.row": "Hilfe anfordern",
  "kumiko.native.notifications.help.rowHint": "Wir antworten per E-Mail.",
  "kumiko.native.notifications.testRow.last.rang": "Letzter Test {when}: {device} hat geklingelt",
  "kumiko.native.notifications.device.alarm.lastTest": "Letzter Testalarm {when}: {result}",
  "kumiko.native.notifications.device.notice.lastTest": "Letzte Testmitteilung {when}: {result}",
  "kumiko.native.notifications.testRow.last.silent":
    "Letzter Test {when}: {device} kam ohne Ton an",
  "kumiko.native.notifications.testRow.last.nothing":
    "Letzter Test {when}: Bei {device} kam nichts an",
  "kumiko.native.notifications.testRow.last.open":
    "Letzter Test {when}: Die Frage auf {device} ist noch nicht beantwortet",
  "kumiko.native.notifications.testRow.last.rejected":
    "Letzter Test {when}: Der Test an {device} wurde nicht angenommen",
  "kumiko.native.notifications.testRow.last.too_late":
    "Letzter Test {when}: An {device} nicht gesendet, er kam zu spät",
  "kumiko.native.notifications.alarmNote.ios":
    "Damit dich ein Alarm nachts weckt: Gerät nicht lautlos stellen und im Schlaf-Fokus dringliche Mitteilungen erlauben.",
  "kumiko.native.notifications.alarmNote.android":
    "Damit dich ein Alarm nachts weckt: Gerät nicht lautlos stellen und bei „Nicht stören“ Ausnahmen erlauben.",
  "kumiko.native.notifications.intro":
    "In {app} siehst du immer alles. Hier legst du nur für dich fest, was zusätzlich kommt.",
  "kumiko.native.notifications.plan.alarm.title": "In {seconds} Sekunden klingelt es.",
  "kumiko.native.notifications.plan.alarm.lead":
    "Sperr jetzt dein Handy und leg es so hin wie nachts.",
  "kumiko.native.notifications.plan.notice.title":
    "In {seconds} Sekunden kommt die Testmitteilung.",
  "kumiko.native.notifications.plan.notice.lead": "Sperr jetzt dein Handy und warte kurz.",
  "kumiko.native.notifications.question.alarm.title": "Hat dein {device} geklingelt?",
  "kumiko.native.notifications.question.notice.title": "Ist die Mitteilung angekommen?",
  "kumiko.native.notifications.deviceWord.ios": "iPhone",
  "kumiko.native.notifications.deviceWord.android": "Handy",
  "kumiko.native.notifications.question.others.alarm.one":
    "Der Testalarm ging auch an dein {devices}. Es fragt dich dasselbe, wenn du dort die App öffnest.",
  "kumiko.native.notifications.question.others.alarm.many":
    "Der Testalarm ging auch an deine Geräte {devices}. Sie fragen dich dasselbe, wenn du dort die App öffnest.",
  "kumiko.native.notifications.question.others.notice.one":
    "Die Testmitteilung ging auch an dein {devices}. Es fragt dich dasselbe, wenn du dort die App öffnest.",
  "kumiko.native.notifications.question.others.notice.many":
    "Die Testmitteilung ging auch an deine Geräte {devices}. Sie fragen dich dasselbe, wenn du dort die App öffnest.",
  "kumiko.native.notifications.answer.alarm.rang": "Ja",
  "kumiko.native.notifications.answer.alarm.silent": "Es kam an, aber ohne Ton",
  "kumiko.native.notifications.answer.alarm.nothing": "Es kam nichts an",
  "kumiko.native.notifications.answer.notice.rang": "Ja",
  "kumiko.native.notifications.answer.notice.silent": "Ja, aber ohne Ton",
  "kumiko.native.notifications.answer.notice.nothing": "Nein, es kam nichts an",
  "kumiko.native.notifications.silent.alarm.title": "So klingelt es auch nachts",
  "kumiko.native.notifications.silent.notice.title": "Es kam an, aber ohne Ton",
  "kumiko.native.notifications.device.howOn.neutral":
    "Dort einschalten: in den Geräte-Einstellungen unter den Benachrichtigungen von {app}",
  "kumiko.native.notifications.device.howOn.ios":
    "Dort einschalten: Einstellungen, Apps, {app}, Mitteilungen",
  "kumiko.native.notifications.device.howOn.android":
    "Dort einschalten: Einstellungen, Apps, {app}, Benachrichtigungen",
  "kumiko.native.notifications.signOut.body.alarm":
    "Das Gerät bekommt sofort keine Alarme mehr. Wer es benutzt, muss sich neu anmelden.",
  "kumiko.native.notifications.signOut.body.notice":
    "Das Gerät bekommt sofort keine Mitteilungen mehr. Wer es benutzt, muss sich neu anmelden.",
  "kumiko.native.notifications.denied.alarm.title": "Dieses {device} bekommt keine Alarme.",
  "kumiko.native.notifications.denied.alarm.lead": "Ein Alarm würde dich nicht wecken.",
  "kumiko.native.notifications.denied.notice.title": "Dieses {device} bekommt keine Mitteilungen.",
  "kumiko.native.notifications.denied.notice.lead":
    "Du erfährst nichts, solange die App nicht offen ist.",
  "kumiko.native.notifications.denied.hint.ios":
    "Tippe in den Einstellungen auf „Mitteilungen“ und schalte sie ein.",
  "kumiko.native.notifications.denied.hint.android":
    "Tippe in den Einstellungen auf „Benachrichtigungen“ und schalte sie ein.",
  "kumiko.native.notifications.allowed.alarm.title": "Alarme sind wieder erlaubt.",
  "kumiko.native.notifications.allowed.alarm.lead": "Ob dich einer weckt, zeigt der Testalarm.",
  "kumiko.native.notifications.allowed.alarm.test": "Testalarm in 10 Sekunden",
  "kumiko.native.notifications.allowed.notice.title": "Mitteilungen sind wieder erlaubt.",
  "kumiko.native.notifications.allowed.notice.lead":
    "Mach einen Test, dann siehst du, ob sie ankommen.",
  "kumiko.native.notifications.allowed.notice.test": "Testmitteilung schicken",
};
