// @runtime client
// Notification masks of the native app (settings, test alarm, devices, home notice).

export const notificationsNativeIt: Readonly<Record<string, string>> = {
  "kumiko.native.notifications.loading": "Caricamento …",
  "kumiko.native.notifications.retry": "Riprova",
  "kumiko.native.notifications.back": "Indietro",
  "kumiko.native.notifications.repeat": "Ripeti l’allarme di prova",
  "kumiko.native.notifications.openSettings": "Apri le impostazioni",
  "kumiko.native.notifications.thisApp": "questa app",
  "kumiko.native.notifications.todayAt": "oggi, {time}",
  "kumiko.native.notifications.list.and": "{head} e {last}",
  "kumiko.native.notifications.whatAlarms": "allarmi",
  "kumiko.native.notifications.whatNotices": "notifiche",
  "kumiko.native.notifications.accountHint.notice.one": "1 dispositivo senza notifiche",
  "kumiko.native.notifications.accountHint.notice.many": "{count} dispositivi senza notifiche",
  "kumiko.native.notifications.pushGroup": "Sui tuoi dispositivi",
  "kumiko.native.notifications.devicesRow": "Dispositivi collegati",
  "kumiko.native.notifications.devicesHint": "{off} su {total} senza {what}",
  "kumiko.native.notifications.testRow.alarm.title": "Allarme di prova tra 10 secondi",
  "kumiko.native.notifications.testRow.alarm.hint":
    "Suona come un vero allarme, su tutti i tuoi dispositivi",
  "kumiko.native.notifications.testRow.notice.title": "Invia una notifica di prova",
  "kumiko.native.notifications.mailGroup": "Via e-mail",
  "kumiko.native.notifications.rings": "Con suono.",
  "kumiko.native.notifications.quiet": "Silenzioso.",
  "kumiko.native.notifications.choice.differsHead": "Vale al momento",
  "kumiko.native.notifications.choice.nowSetBy": "{mode}, stabilito da {person}",
  "kumiko.native.notifications.choice.nowFixed": "{mode}, stabilito per tutti",
  "kumiko.native.notifications.choice.appliesToAll": "Via e-mail, per tutte le amministrazioni",
  "kumiko.native.notifications.choice.fixedStays":
    "I valori stabiliti restano validi. Lì non si può scegliere di meno.",
  "kumiko.native.notifications.mailAlways":
    "Le e-mail sul tuo accesso e contratto arrivano sempre.",
  "kumiko.native.notifications.scopeTwo":
    "Vale per entrambe le amministrazioni; le imposti singolarmente al computer.",
  "kumiko.native.notifications.scopeMany":
    "Vale per tutte le {count} amministrazioni; le imposti singolarmente al computer.",
  "kumiko.native.notifications.testTitle.alarm": "Allarme di prova",
  "kumiko.native.notifications.testTitle.notice": "Notifica di prova",
  "kumiko.native.notifications.failedTitle": "Il test non è partito",
  "kumiko.native.notifications.tooMany":
    "Hai avviato il test troppe volte. Riprova tra qualche minuto.",
  "kumiko.native.notifications.unavailable": "Il test non è disponibile al momento.",
  "kumiko.native.notifications.answerFailed": "La tua risposta non è stata salvata",
  "kumiko.native.notifications.plan.sentTitle": "Il test è stato inviato",
  "kumiko.native.notifications.plan.sentLead":
    "La domanda compare sul dispositivo che doveva riceverlo.",
  "kumiko.native.notifications.plan.noneTitle": "Non è stato possibile inviare nulla",
  "kumiko.native.notifications.plan.noneLead":
    "Nessuno dei tuoi dispositivi può ricevere notifiche. Sotto vedi come attivarle.",
  "kumiko.native.notifications.plan.goesTo": "Va a",
  "kumiko.native.notifications.plan.notGoesTo": "Non va a",
  "kumiko.native.notifications.plan.howToSwitchOn": "Ecco come attivarle",
  "kumiko.native.notifications.reason.permission_off":
    "Le notifiche sono disattivate su questo dispositivo.",
  "kumiko.native.notifications.reason.no_token":
    "Questo dispositivo non è ancora registrato per le notifiche.",
  "kumiko.native.notifications.question.home.alarm.title": "Ha suonato?",
  "kumiko.native.notifications.question.home.alarm.lead": "Allarme di prova · {when}",
  "kumiko.native.notifications.question.home.notice.title": "È arrivata?",
  "kumiko.native.notifications.question.home.notice.lead": "Notifica di prova · {when}",
  "kumiko.native.notifications.question.home.answer.rang": "Sì",
  "kumiko.native.notifications.question.home.answer.silent": "Senza suono",
  "kumiko.native.notifications.question.home.answer.nothing": "Non arrivata",
  "kumiko.native.notifications.outcome.silent.title": "Manca solo il suono",
  "kumiko.native.notifications.outcome.silent.lead":
    "Di solito il dispositivo è in modalità silenziosa.",
  "kumiko.native.notifications.outcome.silent.action": "Attivare il suono",
  "kumiko.native.notifications.outcome.nothing.title": "Scopriamo il perché",
  "kumiko.native.notifications.outcome.nothing.lead":
    "Di solito dipende da una di tre impostazioni.",
  "kumiko.native.notifications.outcome.nothing.action": "Controlla ora",
  "kumiko.native.notifications.outcome.later": "Più tardi",
  "kumiko.native.notifications.rang.title": "Perfetto, funziona",
  "kumiko.native.notifications.rang.lead": "Le notifiche arrivano su questo dispositivo.",
  "kumiko.native.notifications.silent.ios.step1.title": "Interruttore silenzioso spento",
  "kumiko.native.notifications.silent.ios.step1.text":
    "A sinistra sull’iPhone, oppure la campana nel Centro di controllo. E alza il volume.",
  "kumiko.native.notifications.silent.ios.step2.title": "Full immersion Sonno",
  "kumiko.native.notifications.silent.ios.step2.text":
    "Impostazioni, Full immersion, Sonno, App: aggiungi {app} e consenti le notifiche urgenti.",
  "kumiko.native.notifications.silent.ios.note":
    "Il pulsante apre le impostazioni di {app}. La modalità Sonno è un livello più su, in «Full immersion».",
  "kumiko.native.notifications.silent.android.step1.title": "Modalità silenziosa spenta",
  "kumiko.native.notifications.silent.android.step1.text":
    "Alza il volume di suoneria e notifiche e disattiva la modalità silenziosa.",
  "kumiko.native.notifications.silent.android.step2.title": "Non disturbare",
  "kumiko.native.notifications.silent.android.step2.text":
    "Impostazioni, Suoni e vibrazione, Non disturbare: consenti eccezioni per {app}.",
  "kumiko.native.notifications.silent.android.note":
    "Il pulsante apre le impostazioni di {app}. «Non disturbare» è un livello più su, in «Suoni e vibrazione».",
  "kumiko.native.notifications.nothing.title": "Non è arrivato niente",
  "kumiko.native.notifications.nothing.ios.step1.title": "Internet",
  "kumiko.native.notifications.nothing.ios.step1.text":
    "L’iPhone ha Wi-Fi o dati mobili? In modalità aereo non arriva niente.",
  "kumiko.native.notifications.nothing.ios.step2.title": "Notifiche consentite",
  "kumiko.native.notifications.nothing.ios.step2.text":
    "Impostazioni, App, {app}, Notifiche: «Consenti notifiche» e «Schermata di blocco» attivi.",
  "kumiko.native.notifications.nothing.ios.step3.title": "Full immersion Sonno",
  "kumiko.native.notifications.nothing.ios.step3.text":
    "Impostazioni, Full immersion, Sonno, App: aggiungi {app} e consenti le notifiche urgenti.",
  "kumiko.native.notifications.nothing.android.step1.title": "Internet",
  "kumiko.native.notifications.nothing.android.step1.text":
    "Il telefono ha Wi-Fi o dati mobili? In modalità aereo non arriva niente.",
  "kumiko.native.notifications.nothing.android.step2.title": "Notifiche consentite",
  "kumiko.native.notifications.nothing.android.step2.text":
    "Impostazioni, App, {app}, Notifiche: consenti le notifiche e attiva «Schermata di blocco».",
  "kumiko.native.notifications.nothing.android.step3.title": "Non disturbare",
  "kumiko.native.notifications.nothing.android.step3.text":
    "Impostazioni, Suoni e vibrazione, Non disturbare: consenti eccezioni per {app}.",
  "kumiko.native.notifications.provider.ios": "Apple",
  "kumiko.native.notifications.provider.android": "Google",
  "kumiko.native.notifications.declined.rejected.title": "Il test non è stato accettato",
  "kumiko.native.notifications.declined.rejected.lead":
    "{provider} ha rifiutato il messaggio. Riprova; se non aiuta, accedi di nuovo su questo dispositivo.",
  "kumiko.native.notifications.declined.too_late.title": "Il test non è stato inviato",
  "kumiko.native.notifications.declined.too_late.lead":
    "È arrivato troppo tardi per contare, quindi non è stato inviato nulla. Riprova.",
  "kumiko.native.notifications.devicesPhones": "Telefoni e tablet",
  "kumiko.native.notifications.devicesBrowsers": "Browser",
  "kumiko.native.notifications.pushGroupAlarm": "Allarmi sui tuoi dispositivi",
  "kumiko.native.notifications.accountHint.alarm.one": "1 dispositivo senza allarmi",
  "kumiko.native.notifications.accountHint.alarm.many": "{count} dispositivi senza allarmi",
  "kumiko.native.notifications.device.alarm.on": "Allarmi consentiti",
  "kumiko.native.notifications.device.alarm.off": "Allarmi disattivati sul dispositivo",
  "kumiko.native.notifications.device.alarm.unconfirmed":
    "Allarmi consentiti, prova non confermata",
  "kumiko.native.notifications.device.alarm.browser": "Nel browser non ci sono allarmi",
  "kumiko.native.notifications.device.notice.on": "Notifiche consentite",
  "kumiko.native.notifications.device.notice.off": "Notifiche disattivate sul dispositivo",
  "kumiko.native.notifications.device.notice.unconfirmed":
    "Notifiche consentite, prova non confermata",
  "kumiko.native.notifications.device.notice.browser": "Nel browser non ci sono notifiche",
  "kumiko.native.notifications.device.alarm.unconfirmedHint": "Apri lì l’app e dì se ha suonato.",
  "kumiko.native.notifications.device.notice.unconfirmedHint": "Apri lì l’app e dì se è arrivata.",
  "kumiko.native.notifications.help.lead":
    "Se non basta, scrivici. Vediamo se {provider} ha accettato l’allarme di prova.",
  "kumiko.native.notifications.help.row": "Richiedi aiuto",
  "kumiko.native.notifications.help.rowHint": "Rispondiamo via e-mail.",
  "kumiko.native.notifications.testRow.last.rang": "Ultimo test {when}: {device} ha suonato",
  "kumiko.native.notifications.device.alarm.lastTest": "Ultimo allarme di prova {when}: {result}",
  "kumiko.native.notifications.device.notice.lastTest": "Ultima notifica di prova {when}: {result}",
  "kumiko.native.notifications.testRow.last.silent":
    "Ultimo test {when}: {device} l’ha ricevuto senza suono",
  "kumiko.native.notifications.testRow.last.nothing":
    "Ultimo test {when}: su {device} non è arrivato niente",
  "kumiko.native.notifications.testRow.last.open":
    "Ultimo test {when}: la domanda su {device} non ha ancora risposta",
  "kumiko.native.notifications.testRow.last.rejected":
    "Ultimo test {when}: il test a {device} non è stato accettato",
  "kumiko.native.notifications.testRow.last.too_late":
    "Ultimo test {when}: non inviato a {device}, è arrivato troppo tardi",
  "kumiko.native.notifications.alarmNote.ios":
    "Perché un allarme ti svegli di notte: non mettere il dispositivo in silenzioso e consenti le notifiche urgenti nella modalità Sonno.",
  "kumiko.native.notifications.alarmNote.android":
    "Perché un allarme ti svegli di notte: non mettere il dispositivo in silenzioso e consenti eccezioni in «Non disturbare».",
  "kumiko.native.notifications.intro":
    "In {app} vedi sempre tutto. Qui decidi, solo per te, cosa ti arriva in più.",
  "kumiko.native.notifications.plan.alarm.title": "Tra {seconds} secondi suonerà.",
  "kumiko.native.notifications.plan.alarm.lead": "Blocca ora il telefono e posalo come di notte.",
  "kumiko.native.notifications.plan.notice.title":
    "Tra {seconds} secondi arriva la notifica di prova.",
  "kumiko.native.notifications.plan.notice.lead": "Blocca ora il telefono e aspetta un momento.",
  "kumiko.native.notifications.question.alarm.title": "Il tuo {device} ha suonato?",
  "kumiko.native.notifications.question.notice.title": "La notifica è arrivata?",
  "kumiko.native.notifications.deviceWord.ios": "iPhone",
  "kumiko.native.notifications.deviceWord.android": "telefono",
  "kumiko.native.notifications.question.others.alarm.one":
    "L’allarme di prova è andato anche al tuo {devices}. Ti chiede la stessa cosa quando apri lì l’app.",
  "kumiko.native.notifications.question.others.alarm.many":
    "L’allarme di prova è andato anche ai tuoi dispositivi {devices}. Ti chiedono la stessa cosa quando apri lì l’app.",
  "kumiko.native.notifications.question.others.notice.one":
    "La notifica di prova è andata anche al tuo {devices}. Ti chiede la stessa cosa quando apri lì l’app.",
  "kumiko.native.notifications.question.others.notice.many":
    "La notifica di prova è andata anche ai tuoi dispositivi {devices}. Ti chiedono la stessa cosa quando apri lì l’app.",
  "kumiko.native.notifications.answer.alarm.rang": "Sì",
  "kumiko.native.notifications.answer.alarm.silent": "È arrivato, ma senza suono",
  "kumiko.native.notifications.answer.alarm.nothing": "Non è arrivato niente",
  "kumiko.native.notifications.answer.notice.rang": "Sì",
  "kumiko.native.notifications.answer.notice.silent": "Sì, ma senza suono",
  "kumiko.native.notifications.answer.notice.nothing": "No, non è arrivato niente",
  "kumiko.native.notifications.silent.alarm.title": "Come farlo suonare anche di notte",
  "kumiko.native.notifications.silent.notice.title": "È arrivato, ma senza suono",
  "kumiko.native.notifications.device.howOn.neutral":
    "Attivale lì: nelle impostazioni del dispositivo, tra le notifiche di {app}",
  "kumiko.native.notifications.device.howOn.ios":
    "Attivale lì: Impostazioni, App, {app}, Notifiche",
  "kumiko.native.notifications.device.howOn.android":
    "Attivale lì: Impostazioni, App, {app}, Notifiche",
  "kumiko.native.notifications.signOut.body.alarm":
    "Il dispositivo non riceve più allarmi subito. Chi lo usa deve accedere di nuovo.",
  "kumiko.native.notifications.signOut.body.notice":
    "Il dispositivo non riceve più notifiche subito. Chi lo usa deve accedere di nuovo.",
  "kumiko.native.notifications.denied.alarm.title": "Questo {device} non riceve allarmi.",
  "kumiko.native.notifications.denied.alarm.lead": "Un allarme non ti sveglierebbe.",
  "kumiko.native.notifications.denied.notice.title": "Questo {device} non riceve notifiche.",
  "kumiko.native.notifications.denied.notice.lead":
    "Non vieni a sapere nulla finché l’app non è aperta.",
  "kumiko.native.notifications.denied.hint.ios": "Nelle impostazioni tocca «Notifiche» e attivale.",
  "kumiko.native.notifications.denied.hint.android":
    "Nelle impostazioni tocca «Notifiche» e attivale.",
  "kumiko.native.notifications.allowed.alarm.title": "Gli allarmi sono di nuovo consentiti.",
  "kumiko.native.notifications.allowed.alarm.lead":
    "Se uno ti sveglia, lo mostra l’allarme di prova.",
  "kumiko.native.notifications.allowed.alarm.test": "Allarme di prova tra 10 secondi",
  "kumiko.native.notifications.allowed.notice.title": "Le notifiche sono di nuovo consentite.",
  "kumiko.native.notifications.allowed.notice.lead": "Fai una prova per vedere se arrivano.",
  "kumiko.native.notifications.allowed.notice.test": "Invia una notifica di prova",
};
