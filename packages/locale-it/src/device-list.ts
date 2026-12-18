// @runtime client
// Signed-in devices screen and the device summary card (channel-push).

export const deviceListIt: Readonly<Record<string, string>> = {
  "channel-push:write:sign-out-other-devices:title": "Disconnetti tutti gli altri dispositivi",
  "screen:my-devices.title": "Dispositivi connessi",
  "channel-push.devices.leadOne":
    "Qui hai effettuato l'accesso. Su telefoni e tablet vedi anche se le notifiche sono attive.",
  "channel-push.devices.leadTwo":
    "Qui hai effettuato l'accesso. Un telefono o tablet con le notifiche attive viene disconnesso in entrambe le amministrazioni. Su telefoni e tablet vedi anche se le notifiche sono attive.",
  "channel-push.devices.leadMany":
    "Qui hai effettuato l'accesso. Un telefono o tablet con le notifiche attive viene disconnesso in tutte le tue amministrazioni. Su telefoni e tablet vedi anche se le notifiche sono attive.",
  "channel-push.devices.thisDevice": "Questo dispositivo",
  "channel-push.devices.kindApp": "App",
  "channel-push.devices.unnamedPhone": "Telefono o tablet",
  "channel-push.devices.unnamedBrowser": "Browser",
  "channel-push.devices.browserOnSystem": "{browser} su {system}",
  "channel-push.devices.signedInToday": "accesso oggi, {time}",
  "channel-push.devices.signedInSince": "connesso dal {date}",
  "channel-push.devices.activeNow": "attivo ora",
  "channel-push.devices.lastActive": "ultima attività {ago}",
  "channel-push.devices.ago.today": "oggi",
  "channel-push.devices.ago.yesterday": "ieri",
  "channel-push.devices.ago.days": "{count} giorni fa",
  "channel-push.devices.newToday": "Nuovo da oggi",
  "channel-push.devices.notYou": "Non sei stato tu? Disconnettilo e cambia la password.",
  "channel-push.devices.stateOn": "Attive",
  "channel-push.devices.stateBrowser": "Solo nell'app stessa",
  "channel-push.devices.stateOff": "Disattivate sul dispositivo",
  "channel-push.devices.stateUnknown": "Non ancora segnalato",
  "channel-push.devices.hintOff": "Si attivano solo sul dispositivo, nelle sue impostazioni.",
  "channel-push.devices.hintOffAndroid":
    "Si attivano solo sul dispositivo: Impostazioni, App, questa app, Notifiche.",
  "channel-push.devices.hintOffIos":
    "Si attivano solo sul dispositivo: Impostazioni, App, questa app, Notifiche.",
  "channel-push.devices.hintOffAndroidNamed":
    "Si attivano solo sul dispositivo: Impostazioni, App, {app}, Notifiche.",
  "channel-push.devices.hintOffIosNamed":
    "Si attivano solo sul dispositivo: Impostazioni, App, {app}, Notifiche.",
  "channel-push.devices.hintUnknown":
    "Il dispositivo non si è ancora segnalato. Apri l'app lì una volta.",
  "channel-push.devices.lastTest": "Ultimo allarme di prova {when}: {result}",
  "channel-push.devices.testRang": "ha suonato",
  "channel-push.devices.testSilent": "è arrivato senza suono",
  "channel-push.devices.testNothing": "non è arrivato nulla",
  "channel-push.devices.testOpen": "non ancora confermato",
  "channel-push.devices.testRejected": "non accettato dal fornitore",
  "channel-push.devices.testTooLate": "troppo tardi, non inviato",
  "channel-push.devices.signOut": "Disconnetti",
  "channel-push.devices.signOutTitle": "Disconnettere {name}?",
  "channel-push.devices.signOutBody":
    "Il dispositivo non riceve più notifiche subito. Chi lo usa dovrà accedere di nuovo.",
  "channel-push.devices.signOutDone": "{name} è stato disconnesso.",
  "channel-push.devices.signOutFailed": "Disconnessione non riuscita. Riprova.",
  "channel-push.devices.cancel": "Annulla",
  "channel-push.devices.signOutOthers": "Disconnetti tutti gli altri dispositivi",
  "channel-push.devices.signOutOthersNote":
    "Qui resti connesso. Su tutti gli altri dispositivi bisognerà accedere di nuovo.",
  "channel-push.devices.signOutOthersTitle": "Disconnettere tutti gli altri dispositivi?",
  "channel-push.devices.signOutOthersBody":
    "Nessuno riceverà più notifiche. Chi li usa dovrà accedere di nuovo.",
  "channel-push.devices.signOutOthersDone.one": "1 altro dispositivo è stato disconnesso.",
  "channel-push.devices.signOutOthersDone.other":
    "{count} altri dispositivi sono stati disconnessi.",
  "channel-push.devices.signOutOthersNone": "Non ci sono altri dispositivi.",
  "channel-push.devices.loadFailed": "Impossibile caricare i dispositivi.",
  "channel-push.devices.empty": "Nessun dispositivo connesso.",
  "channel-push.summary.title": "I tuoi telefoni e tablet",
  "channel-push.summary.allOn": "Su tutti le notifiche sono attive.",
  "channel-push.summary.someOff": "{names}: le notifiche sono disattivate sul dispositivo.",
  "channel-push.summary.link": "Vedere i dispositivi connessi",
  "channel-push.devices.colDevice": "Dispositivo",
  "channel-push.devices.colNotifications": "Notifiche",
  "channel-push.devices.kindAppNamed": "App {app}",
  "channel-push.devices.stateBrowserNamed": "Solo in {app}",
  "channel-push.devices.hintUnknownNamed":
    "Il dispositivo non si è ancora segnalato. Apri {app} lì una volta.",
  "channel-push.summary.someUnknown": "{names}: non ancora segnalato. Apri l'app lì una volta.",
  "channel-push.summary.noPhone": "Non hai effettuato l'accesso su nessun telefono o tablet.",
};
