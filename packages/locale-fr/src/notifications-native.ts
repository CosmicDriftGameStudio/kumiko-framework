// @runtime client
// Notification masks of the native app (settings, test alarm, devices, home notice).

export const notificationsNativeFr: Readonly<Record<string, string>> = {
  "kumiko.native.notifications.loading": "Chargement …",
  "kumiko.native.notifications.retry": "Réessayer",
  "kumiko.native.notifications.back": "Retour",
  "kumiko.native.notifications.repeat": "Répéter l’alarme de test",
  "kumiko.native.notifications.openSettings": "Ouvrir les réglages",
  "kumiko.native.notifications.thisApp": "cette app",
  "kumiko.native.notifications.todayAt": "aujourd’hui, {time}",
  "kumiko.native.notifications.list.and": "{head} et {last}",
  "kumiko.native.notifications.whatAlarms": "alarmes",
  "kumiko.native.notifications.whatNotices": "notifications",
  "kumiko.native.notifications.accountHint.notice.one": "1 appareil sans notifications",
  "kumiko.native.notifications.accountHint.notice.many": "{count} appareils sans notifications",
  "kumiko.native.notifications.pushGroup": "Sur tes appareils",
  "kumiko.native.notifications.devicesRow": "Appareils connectés",
  "kumiko.native.notifications.devicesHint": "{off} sur {total} sans {what}",
  "kumiko.native.notifications.testRow.alarm.title": "Alarme de test dans 10 secondes",
  "kumiko.native.notifications.testRow.alarm.hint":
    "Sonne comme une vraie alarme, sur tous tes appareils",
  "kumiko.native.notifications.testRow.notice.title": "Envoyer une notification de test",
  "kumiko.native.notifications.mailGroup": "Par e-mail",
  "kumiko.native.notifications.rings": "Avec son.",
  "kumiko.native.notifications.quiet": "Silencieux.",
  "kumiko.native.notifications.choice.differsHead": "En ce moment",
  "kumiko.native.notifications.choice.nowSetBy": "{mode}, fixé par {person}",
  "kumiko.native.notifications.choice.nowFixed": "{mode}, fixé pour tous",
  "kumiko.native.notifications.choice.appliesToAll": "Par e-mail, pour toutes les administrations",
  "kumiko.native.notifications.choice.fixedStays":
    "Les valeurs fixées restent en vigueur. Là, il n’est pas possible de choisir moins.",
  "kumiko.native.notifications.mailAlways":
    "Les e-mails sur ton accès et ton contrat arrivent toujours.",
  "kumiko.native.notifications.scopeTwo":
    "Valable pour les deux administrations ; tu les règles une par une sur l’ordinateur.",
  "kumiko.native.notifications.scopeMany":
    "Valable pour les {count} administrations ; tu les règles une par une sur l’ordinateur.",
  "kumiko.native.notifications.testTitle": "Alarme de test",
  "kumiko.native.notifications.failedTitle": "Le test n’a pas pu démarrer",
  "kumiko.native.notifications.tooMany":
    "Tu as lancé le test trop souvent. Réessaie dans quelques minutes.",
  "kumiko.native.notifications.unavailable": "Le test n’est pas disponible pour le moment.",
  "kumiko.native.notifications.answerFailed": "Ta réponse n’a pas été enregistrée",
  "kumiko.native.notifications.plan.sentTitle": "Le test est envoyé",
  "kumiko.native.notifications.plan.sentLead":
    "La question apparaît sur l’appareil qui devait le recevoir.",
  "kumiko.native.notifications.plan.noneTitle": "Rien n’a pu être envoyé",
  "kumiko.native.notifications.plan.noneLead":
    "Aucun de tes appareils ne peut recevoir de notifications. Ci-dessous, comment les activer.",
  "kumiko.native.notifications.plan.goesTo": "Envoyé à",
  "kumiko.native.notifications.plan.notGoesTo": "Pas envoyé à",
  "kumiko.native.notifications.plan.howToSwitchOn": "Voici comment les activer",
  "kumiko.native.notifications.reason.permission_off":
    "Les notifications sont désactivées sur cet appareil.",
  "kumiko.native.notifications.reason.no_token":
    "Cet appareil n’est pas encore inscrit aux notifications.",
  "kumiko.native.notifications.question.home.alarm.title": "Ça a sonné ?",
  "kumiko.native.notifications.question.home.alarm.lead": "Alarme de test · {when}",
  "kumiko.native.notifications.question.home.notice.title": "C’est bien arrivé ?",
  "kumiko.native.notifications.question.home.notice.lead": "Notification de test · {when}",
  "kumiko.native.notifications.question.home.answer.rang": "Oui",
  "kumiko.native.notifications.question.home.answer.silent": "Sans son",
  "kumiko.native.notifications.question.home.answer.nothing": "Rien reçu",
  "kumiko.native.notifications.outcome.silent.title": "Il ne manque que le son",
  "kumiko.native.notifications.outcome.silent.lead":
    "Le plus souvent, l’appareil est en mode silencieux.",
  "kumiko.native.notifications.outcome.silent.action": "Activer le son",
  "kumiko.native.notifications.outcome.nothing.title": "On va trouver pourquoi",
  "kumiko.native.notifications.outcome.nothing.lead":
    "Le plus souvent, c’est l’un de trois réglages.",
  "kumiko.native.notifications.outcome.nothing.action": "Vérifier maintenant",
  "kumiko.native.notifications.outcome.later": "Plus tard",
  "kumiko.native.notifications.rang.title": "Super, ça marche",
  "kumiko.native.notifications.rang.lead": "Les notifications arrivent sur cet appareil.",
  "kumiko.native.notifications.silent.ios.step1.title": "Interrupteur silencieux désactivé",
  "kumiko.native.notifications.silent.ios.step1.text":
    "Sur le côté gauche de l’iPhone, ou la cloche dans le Centre de contrôle. Et monte le volume.",
  "kumiko.native.notifications.silent.ios.step2.title": "Mode Sommeil",
  "kumiko.native.notifications.silent.ios.step2.text":
    "Réglages, Concentration, Sommeil, Apps : ajoute {app} et autorise les notifications urgentes.",
  "kumiko.native.notifications.silent.ios.note":
    "Le bouton ouvre les réglages de {app}. Tu trouves le mode Sommeil un niveau plus haut, sous « Concentration ».",
  "kumiko.native.notifications.silent.android.step1.title": "Mode silencieux désactivé",
  "kumiko.native.notifications.silent.android.step1.text":
    "Monte le volume de la sonnerie et des notifications et désactive le mode silencieux.",
  "kumiko.native.notifications.silent.android.step2.title": "Ne pas déranger",
  "kumiko.native.notifications.silent.android.step2.text":
    "Réglages, Sons et vibrations, Ne pas déranger : autorise des exceptions pour {app}.",
  "kumiko.native.notifications.silent.android.note":
    "Le bouton ouvre les réglages de {app}. Tu trouves « Ne pas déranger » un niveau plus haut, sous « Sons et vibrations ».",
  "kumiko.native.notifications.nothing.title": "Rien n’est arrivé",
  "kumiko.native.notifications.nothing.ios.step1.title": "Internet",
  "kumiko.native.notifications.nothing.ios.step1.text":
    "L’iPhone a-t-il le Wi-Fi ou les données mobiles ? En mode avion, rien n’arrive.",
  "kumiko.native.notifications.nothing.ios.step2.title": "Notifications autorisées",
  "kumiko.native.notifications.nothing.ios.step2.text":
    "Réglages, Apps, {app}, Notifications : « Autoriser les notifications » et « Écran verrouillé » activés.",
  "kumiko.native.notifications.nothing.ios.step3.title": "Mode de concentration Sommeil",
  "kumiko.native.notifications.nothing.ios.step3.text":
    "Réglages, Concentration, Sommeil, Apps : ajoute {app} et autorise les notifications urgentes.",
  "kumiko.native.notifications.nothing.android.step1.title": "Internet",
  "kumiko.native.notifications.nothing.android.step1.text":
    "Le téléphone a-t-il le Wi-Fi ou les données mobiles ? En mode avion, rien n’arrive.",
  "kumiko.native.notifications.nothing.android.step2.title": "Notifications autorisées",
  "kumiko.native.notifications.nothing.android.step2.text":
    "Réglages, Applications, {app}, Notifications : autorise les notifications et active « Écran de verrouillage ».",
  "kumiko.native.notifications.nothing.android.step3.title": "Ne pas déranger",
  "kumiko.native.notifications.nothing.android.step3.text":
    "Réglages, Sons et vibrations, Ne pas déranger : autorise des exceptions pour {app}.",
  "kumiko.native.notifications.provider.ios": "Apple",
  "kumiko.native.notifications.provider.android": "Google",
  "kumiko.native.notifications.declined.rejected.title": "Le test n’a pas été accepté",
  "kumiko.native.notifications.declined.rejected.lead":
    "{provider} a refusé le message. Réessaie ; sinon, reconnecte-toi sur cet appareil.",
  "kumiko.native.notifications.declined.too_late.title": "Le test est arrivé trop tard",
  "kumiko.native.notifications.declined.too_late.lead":
    "{provider} l’a livré après le délai, il ne compte pas. Réessaie.",
  "kumiko.native.notifications.devicesPhones": "Téléphones et tablettes",
  "kumiko.native.notifications.devicesBrowsers": "Navigateurs",
  "kumiko.native.notifications.pushGroupAlarm": "Alarmes sur tes appareils",
  "kumiko.native.notifications.accountHint.alarm.one": "1 appareil sans alarmes",
  "kumiko.native.notifications.accountHint.alarm.many": "{count} appareils sans alarmes",
  "kumiko.native.notifications.device.alarm.on": "Alarmes autorisées",
  "kumiko.native.notifications.device.alarm.off": "Alarmes désactivées sur l’appareil",
  "kumiko.native.notifications.device.alarm.unconfirmed": "Alarmes autorisées, test non confirmé",
  "kumiko.native.notifications.device.alarm.browser": "Dans le navigateur, il n’y a pas d’alarmes",
  "kumiko.native.notifications.device.notice.on": "Notifications autorisées",
  "kumiko.native.notifications.device.notice.off": "Notifications désactivées sur l’appareil",
  "kumiko.native.notifications.device.notice.unconfirmed":
    "Notifications autorisées, test non confirmé",
  "kumiko.native.notifications.device.notice.browser":
    "Dans le navigateur, il n’y a pas de notifications",
  "kumiko.native.notifications.device.unconfirmedHint":
    "Ouvre l’app sur cet appareil et dis si elle a sonné.",
  "kumiko.native.notifications.help.lead":
    "Si cela ne t’aide pas, écris-nous. Nous voyons si {provider} a accepté l’alarme de test.",
  "kumiko.native.notifications.help.row": "Demander de l’aide",
  "kumiko.native.notifications.help.rowHint": "Nous répondons par e-mail.",
  "kumiko.native.notifications.testRow.last.rang": "Dernier test {when} : {device} a sonné",
  "kumiko.native.notifications.testRow.last.silent":
    "Dernier test {when} : {device} l’a reçu sans son",
  "kumiko.native.notifications.testRow.last.nothing":
    "Dernier test {when} : rien n’est arrivé sur {device}",
  "kumiko.native.notifications.testRow.last.open":
    "Dernier test {when} : la question sur {device} n’a pas encore de réponse",
  "kumiko.native.notifications.testRow.last.rejected":
    "Dernier test {when} : le test vers {device} n’a pas été accepté",
  "kumiko.native.notifications.testRow.last.too_late":
    "Dernier test {when} : le test est arrivé trop tard sur {device}",
  "kumiko.native.notifications.alarmNote.ios":
    "Pour qu’une alarme te réveille la nuit : ne mets pas l’appareil en silencieux et autorise les notifications urgentes dans le mode Sommeil.",
  "kumiko.native.notifications.alarmNote.android":
    "Pour qu’une alarme te réveille la nuit : ne mets pas l’appareil en silencieux et autorise des exceptions dans « Ne pas déranger ».",
  "kumiko.native.notifications.intro":
    "Dans {app}, tu vois toujours tout. Ici, tu choisis ce qui te parvient en plus.",
  "kumiko.native.notifications.plan.alarm.title": "Dans {seconds} secondes, ça sonne.",
  "kumiko.native.notifications.plan.alarm.lead":
    "Verrouille maintenant ton téléphone et pose-le comme la nuit.",
  "kumiko.native.notifications.plan.notice.title":
    "Dans {seconds} secondes, la notification de test arrive.",
  "kumiko.native.notifications.plan.notice.lead":
    "Verrouille maintenant ton téléphone et attends un instant.",
  "kumiko.native.notifications.question.alarm.title": "Ton {device} a-t-il sonné ?",
  "kumiko.native.notifications.question.notice.title": "La notification est-elle arrivée ?",
  "kumiko.native.notifications.deviceWord.ios": "iPhone",
  "kumiko.native.notifications.deviceWord.android": "téléphone",
  "kumiko.native.notifications.question.others.alarm.one":
    "L’alarme de test est aussi allée sur ton {devices}. Il te pose la même question quand tu y ouvres l’app.",
  "kumiko.native.notifications.question.others.alarm.many":
    "L’alarme de test est aussi allée sur tes appareils {devices}. Ils te posent la même question quand tu y ouvres l’app.",
  "kumiko.native.notifications.question.others.notice.one":
    "La notification de test est aussi allée sur ton {devices}. Il te pose la même question quand tu y ouvres l’app.",
  "kumiko.native.notifications.question.others.notice.many":
    "La notification de test est aussi allée sur tes appareils {devices}. Ils te posent la même question quand tu y ouvres l’app.",
  "kumiko.native.notifications.answer.alarm.rang": "Oui",
  "kumiko.native.notifications.answer.alarm.silent": "Elle est arrivée, mais sans son",
  "kumiko.native.notifications.answer.alarm.nothing": "Rien n’est arrivé",
  "kumiko.native.notifications.answer.notice.rang": "Oui",
  "kumiko.native.notifications.answer.notice.silent": "Oui, mais sans son",
  "kumiko.native.notifications.answer.notice.nothing": "Non, rien n’est arrivé",
  "kumiko.native.notifications.silent.alarm.title": "Comment faire sonner aussi la nuit",
  "kumiko.native.notifications.silent.notice.title": "Elle est arrivée, mais sans son",
  "kumiko.native.notifications.device.howOn.neutral":
    "À activer là-bas : dans les réglages de l’appareil, sous les notifications de {app}",
  "kumiko.native.notifications.device.howOn.ios":
    "À activer là-bas : Réglages, Apps, {app}, Notifications",
  "kumiko.native.notifications.device.howOn.android":
    "À activer là-bas : Réglages, Applications, {app}, Notifications",
  "kumiko.native.notifications.signOut.body.alarm":
    "L’appareil ne reçoit plus d’alarmes immédiatement. Qui l’utilise doit se reconnecter.",
  "kumiko.native.notifications.signOut.body.notice":
    "L’appareil ne reçoit plus de notifications immédiatement. Qui l’utilise doit se reconnecter.",
  "kumiko.native.notifications.denied.alarm.title": "Ce {device} ne reçoit pas d’alarmes.",
  "kumiko.native.notifications.denied.alarm.lead": "Une alarme ne te réveillerait pas.",
  "kumiko.native.notifications.denied.notice.title": "Ce {device} ne reçoit pas de notifications.",
  "kumiko.native.notifications.denied.notice.lead":
    "Tu n’apprends rien tant que l’app n’est pas ouverte.",
  "kumiko.native.notifications.denied.hint.ios":
    "Dans les réglages, touche « Notifications » et active-les.",
  "kumiko.native.notifications.denied.hint.android":
    "Dans les réglages, touche « Notifications » et active-les.",
  "kumiko.native.notifications.allowed.alarm.title": "Les alarmes sont de nouveau autorisées.",
  "kumiko.native.notifications.allowed.alarm.lead":
    "Si l’une te réveille, l’alarme de test le montre.",
  "kumiko.native.notifications.allowed.alarm.test": "Alarme de test dans 10 secondes",
  "kumiko.native.notifications.allowed.notice.title":
    "Les notifications sont de nouveau autorisées.",
  "kumiko.native.notifications.allowed.notice.lead": "Fais un test pour voir si elles arrivent.",
  "kumiko.native.notifications.allowed.notice.test": "Envoyer une notification de test",
};
