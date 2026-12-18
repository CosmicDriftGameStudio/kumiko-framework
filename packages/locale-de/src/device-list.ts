// @runtime client
// Signed-in devices screen and the device summary card (channel-push).

export const deviceListDe: Readonly<Record<string, string>> = {
  "channel-push:write:sign-out-other-devices:title": "Alle anderen Geräte abmelden",
  "screen:my-devices.title": "Angemeldete Geräte",
  "channel-push.devices.leadOne":
    "Hier bist du angemeldet. Auf Handys und Tablets siehst du auch, ob Mitteilungen dort eingeschaltet sind.",
  "channel-push.devices.leadTwo":
    "Hier bist du angemeldet. Ein Handy oder Tablet mit eingeschalteten Mitteilungen meldest du in beiden Verwaltungen ab. Auf Handys und Tablets siehst du auch, ob Mitteilungen dort eingeschaltet sind.",
  "channel-push.devices.leadMany":
    "Hier bist du angemeldet. Ein Handy oder Tablet mit eingeschalteten Mitteilungen meldest du in allen deinen Verwaltungen ab. Auf Handys und Tablets siehst du auch, ob Mitteilungen dort eingeschaltet sind.",
  "channel-push.devices.thisDevice": "Dieses Gerät",
  "channel-push.devices.kindApp": "App",
  "channel-push.devices.unnamedPhone": "Handy oder Tablet",
  "channel-push.devices.unnamedBrowser": "Browser",
  "channel-push.devices.browserOnSystem": "{browser} auf {system}",
  "channel-push.devices.signedInToday": "heute, {time} angemeldet",
  "channel-push.devices.signedInSince": "angemeldet seit {date}",
  "channel-push.devices.activeNow": "jetzt aktiv",
  "channel-push.devices.lastActive": "zuletzt {ago}",
  "channel-push.devices.ago.today": "heute",
  "channel-push.devices.ago.yesterday": "gestern",
  "channel-push.devices.ago.days": "vor {count} Tagen",
  "channel-push.devices.newToday": "Neu seit heute",
  "channel-push.devices.notYou": "Das warst du nicht? Melde es ab und ändere dein Passwort.",
  "channel-push.devices.stateOn": "Eingeschaltet",
  "channel-push.devices.stateBrowser": "Nur in der App selbst",
  "channel-push.devices.stateOff": "Am Gerät ausgeschaltet",
  "channel-push.devices.stateUnknown": "Noch nicht gemeldet",
  "channel-push.devices.hintOff": "Einschalten geht nur am Gerät, in den Einstellungen.",
  "channel-push.devices.hintOffAndroid":
    "Einschalten geht nur am Gerät: Einstellungen, Apps, diese App, Benachrichtigungen.",
  "channel-push.devices.hintOffIos":
    "Einschalten geht nur am Gerät: Einstellungen, Apps, diese App, Mitteilungen.",
  "channel-push.devices.hintOffAndroidNamed":
    "Einschalten geht nur am Gerät: Einstellungen, Apps, {app}, Benachrichtigungen.",
  "channel-push.devices.hintOffIosNamed":
    "Einschalten geht nur am Gerät: Einstellungen, Apps, {app}, Mitteilungen.",
  "channel-push.devices.hintUnknown":
    "Das Gerät hat sich noch nicht gemeldet. Öffne dort einmal die App.",
  "channel-push.devices.lastTest": "Letzter Testalarm {when}: {result}",
  "channel-push.devices.testRang": "hat geklingelt",
  "channel-push.devices.testSilent": "kam ohne Ton an",
  "channel-push.devices.testNothing": "nichts angekommen",
  "channel-push.devices.testOpen": "noch nicht bestätigt",
  "channel-push.devices.testRejected": "vom Anbieter nicht angenommen",
  "channel-push.devices.testTooLate": "zu spät, nicht gesendet",
  "channel-push.devices.signOut": "Abmelden",
  "channel-push.devices.signOutTitle": "{name} abmelden?",
  "channel-push.devices.signOutBody":
    "Das Gerät bekommt sofort keine Mitteilungen mehr. Wer es benutzt, muss sich neu anmelden.",
  "channel-push.devices.signOutDone": "{name} ist abgemeldet.",
  "channel-push.devices.signOutFailed":
    "Das Abmelden hat nicht geklappt. Bitte versuche es noch einmal.",
  "channel-push.devices.cancel": "Abbrechen",
  "channel-push.devices.signOutOthers": "Alle anderen Geräte abmelden",
  "channel-push.devices.signOutOthersNote":
    "Du bleibst hier angemeldet. Auf allen anderen Geräten muss man sich neu anmelden.",
  "channel-push.devices.signOutOthersTitle": "Alle anderen Geräte abmelden?",
  "channel-push.devices.signOutOthersBody":
    "Keines davon bekommt danach noch Mitteilungen. Wer sie benutzt, muss sich neu anmelden.",
  "channel-push.devices.signOutOthersDone.one": "1 anderes Gerät ist abgemeldet.",
  "channel-push.devices.signOutOthersDone.other": "{count} andere Geräte sind abgemeldet.",
  "channel-push.devices.signOutOthersNone": "Es gibt kein anderes Gerät.",
  "channel-push.devices.loadFailed": "Die Geräte konnten nicht geladen werden.",
  "channel-push.devices.empty": "Keine angemeldeten Geräte.",
  "channel-push.summary.title": "Deine Handys und Tablets",
  "channel-push.summary.allOn": "Auf allen sind Mitteilungen eingeschaltet.",
  "channel-push.summary.someOff": "{names}: Mitteilungen sind am Gerät ausgeschaltet.",
  "channel-push.summary.link": "Angemeldete Geräte ansehen",
  "channel-push.devices.colDevice": "Gerät",
  "channel-push.devices.colNotifications": "Mitteilungen",
  "channel-push.devices.kindAppNamed": "{app}-App",
  "channel-push.devices.stateBrowserNamed": "Nur in {app} selbst",
  "channel-push.devices.hintUnknownNamed":
    "Das Gerät hat sich noch nicht gemeldet. Öffne dort einmal {app}.",
  "channel-push.summary.someUnknown": "{names}: noch nicht gemeldet. Öffne dort einmal die App.",
  "channel-push.summary.noPhone": "Du bist auf keinem Handy oder Tablet angemeldet.",
};
