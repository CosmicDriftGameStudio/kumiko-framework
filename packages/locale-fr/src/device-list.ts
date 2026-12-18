// @runtime client
// Signed-in devices screen and the device summary card (channel-push).

export const deviceListFr: Readonly<Record<string, string>> = {
  "channel-push:write:sign-out-other-devices:title": "Déconnecter tous les autres appareils",
  "screen:my-devices.title": "Appareils connectés",
  "channel-push.devices.leadOne":
    "Voici où vous êtes connecté. Sur les téléphones et tablettes, vous voyez aussi si les notifications y sont activées.",
  "channel-push.devices.leadTwo":
    "Voici où vous êtes connecté. Un téléphone ou une tablette avec les notifications activées est déconnecté dans les deux administrations. Sur les téléphones et tablettes, vous voyez aussi si les notifications y sont activées.",
  "channel-push.devices.leadMany":
    "Voici où vous êtes connecté. Un téléphone ou une tablette avec les notifications activées est déconnecté dans toutes vos administrations. Sur les téléphones et tablettes, vous voyez aussi si les notifications y sont activées.",
  "channel-push.devices.thisDevice": "Cet appareil",
  "channel-push.devices.kindApp": "Appli",
  "channel-push.devices.unnamedPhone": "Téléphone ou tablette",
  "channel-push.devices.unnamedBrowser": "Navigateur",
  "channel-push.devices.browserOnSystem": "{browser} sur {system}",
  "channel-push.devices.signedInToday": "connecté aujourd'hui, {time}",
  "channel-push.devices.signedInSince": "connecté depuis le {date}",
  "channel-push.devices.activeNow": "actif maintenant",
  "channel-push.devices.lastActive": "dernière activité {ago}",
  "channel-push.devices.ago.today": "aujourd’hui",
  "channel-push.devices.ago.yesterday": "hier",
  "channel-push.devices.ago.days": "il y a {count} jours",
  "channel-push.devices.newToday": "Nouveau depuis aujourd'hui",
  "channel-push.devices.notYou":
    "Ce n'est pas vous ? Déconnectez-le et changez votre mot de passe.",
  "channel-push.devices.stateOn": "Activées",
  "channel-push.devices.stateBrowser": "Seulement dans l'appli elle-même",
  "channel-push.devices.stateOff": "Désactivées sur l'appareil",
  "channel-push.devices.stateUnknown": "Pas encore signalé",
  "channel-push.devices.hintOff": "Cela ne se règle que sur l'appareil, dans ses réglages.",
  "channel-push.devices.hintOffAndroid":
    "Cela ne se règle que sur l'appareil : Réglages, Applications, cette appli, Notifications.",
  "channel-push.devices.hintOffIos":
    "Cela ne se règle que sur l'appareil : Réglages, Applications, cette appli, Notifications.",
  "channel-push.devices.hintOffAndroidNamed":
    "Cela ne se règle que sur l'appareil : Réglages, Applications, {app}, Notifications.",
  "channel-push.devices.hintOffIosNamed":
    "Cela ne se règle que sur l'appareil : Réglages, Applications, {app}, Notifications.",
  "channel-push.devices.hintUnknown":
    "L'appareil ne s'est pas encore signalé. Ouvrez-y l'appli une fois.",
  "channel-push.devices.lastTest": "Dernière alarme de test {when} : {result}",
  "channel-push.devices.testRang": "a sonné",
  "channel-push.devices.testSilent": "est arrivée sans son",
  "channel-push.devices.testNothing": "rien n'est arrivé",
  "channel-push.devices.testOpen": "pas encore confirmée",
  "channel-push.devices.testRejected": "non acceptée par le fournisseur",
  "channel-push.devices.testTooLate": "trop tard, non envoyée",
  "channel-push.devices.signOut": "Déconnecter",
  "channel-push.devices.signOutTitle": "Déconnecter {name} ?",
  "channel-push.devices.signOutBody":
    "L'appareil ne reçoit plus aucune notification immédiatement. Qui l'utilise doit se reconnecter.",
  "channel-push.devices.signOutDone": "{name} est déconnecté.",
  "channel-push.devices.signOutFailed": "La déconnexion a échoué. Veuillez réessayer.",
  "channel-push.devices.cancel": "Annuler",
  "channel-push.devices.signOutOthers": "Déconnecter tous les autres appareils",
  "channel-push.devices.signOutOthersNote":
    "Vous restez connecté ici. Sur tous les autres appareils, il faudra se reconnecter.",
  "channel-push.devices.signOutOthersTitle": "Déconnecter tous les autres appareils ?",
  "channel-push.devices.signOutOthersBody":
    "Aucun ne recevra plus de notifications. Qui les utilise doit se reconnecter.",
  "channel-push.devices.signOutOthersDone.one": "1 autre appareil est déconnecté.",
  "channel-push.devices.signOutOthersDone.other": "{count} autres appareils sont déconnectés.",
  "channel-push.devices.signOutOthersNone": "Il n'y a aucun autre appareil.",
  "channel-push.devices.loadFailed": "Les appareils n'ont pas pu être chargés.",
  "channel-push.devices.empty": "Aucun appareil connecté.",
  "channel-push.summary.title": "Vos téléphones et tablettes",
  "channel-push.summary.allOn": "Les notifications sont activées sur tous.",
  "channel-push.summary.someOff": "{names} : les notifications sont désactivées sur l'appareil.",
  "channel-push.summary.link": "Voir les appareils connectés",
  "channel-push.devices.colDevice": "Appareil",
  "channel-push.devices.colNotifications": "Notifications",
  "channel-push.devices.kindAppNamed": "Appli {app}",
  "channel-push.devices.stateBrowserNamed": "Seulement dans {app}",
  "channel-push.devices.hintUnknownNamed":
    "L'appareil ne s'est pas encore signalé. Ouvrez-y {app} une fois.",
  "channel-push.summary.someUnknown": "{names} : pas encore signalé. Ouvrez-y l'appli une fois.",
  "channel-push.summary.noPhone": "Vous n'êtes connecté sur aucun téléphone ni aucune tablette.",
};
