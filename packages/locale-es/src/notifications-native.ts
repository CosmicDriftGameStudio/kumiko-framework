// @runtime client
// Notification masks of the native app (settings, test alarm, devices, home notice).

export const notificationsNativeEs: Readonly<Record<string, string>> = {
  "kumiko.native.notifications.loading": "Cargando …",
  "kumiko.native.notifications.retry": "Reintentar",
  "kumiko.native.notifications.back": "Volver",
  "kumiko.native.notifications.repeat": "Repetir la alarma de prueba",
  "kumiko.native.notifications.openSettings": "Abrir ajustes",
  "kumiko.native.notifications.thisApp": "esta app",
  "kumiko.native.notifications.todayAt": "hoy, {time}",
  "kumiko.native.notifications.list.and": "{head} y {last}",
  "kumiko.native.notifications.whatAlarms": "alarmas",
  "kumiko.native.notifications.whatNotices": "notificaciones",
  "kumiko.native.notifications.accountHint.notice.one": "1 dispositivo sin notificaciones",
  "kumiko.native.notifications.accountHint.notice.many": "{count} dispositivos sin notificaciones",
  "kumiko.native.notifications.pushGroup": "En tus dispositivos",
  "kumiko.native.notifications.devicesRow": "Dispositivos con sesión iniciada",
  "kumiko.native.notifications.devicesHint": "{off} de {total} sin {what}",
  "kumiko.native.notifications.testRow.alarm.title": "Alarma de prueba en 10 segundos",
  "kumiko.native.notifications.testRow.alarm.hint":
    "Suena como una alarma real, en todos tus dispositivos",
  "kumiko.native.notifications.testRow.notice.title": "Enviar notificación de prueba",
  "kumiko.native.notifications.mailGroup": "Por correo electrónico",
  "kumiko.native.notifications.rings": "Con sonido.",
  "kumiko.native.notifications.quiet": "Silencioso.",
  "kumiko.native.notifications.choice.differsHead": "Vale ahora mismo",
  "kumiko.native.notifications.choice.nowSetBy": "{mode}, fijado por {person}",
  "kumiko.native.notifications.choice.nowFixed": "{mode}, fijado para todos",
  "kumiko.native.notifications.choice.appliesToAll":
    "Por correo electrónico, en todas las administraciones",
  "kumiko.native.notifications.choice.fixedStays":
    "Los valores fijados siguen vigentes. Ahí no se puede elegir menos.",
  "kumiko.native.notifications.mailAlways":
    "Los correos sobre tu acceso y contrato siempre te llegan.",
  "kumiko.native.notifications.scopeTwo":
    "Vale para ambas administraciones; las ajustas por separado en el ordenador.",
  "kumiko.native.notifications.scopeMany":
    "Vale para las {count} administraciones; las ajustas por separado en el ordenador.",
  "kumiko.native.notifications.testTitle.alarm": "Alarma de prueba",
  "kumiko.native.notifications.testTitle.notice": "Notificación de prueba",
  "kumiko.native.notifications.failedTitle": "La prueba no pudo empezar",
  "kumiko.native.notifications.tooMany":
    "Has iniciado la prueba demasiadas veces. Inténtalo de nuevo en unos minutos.",
  "kumiko.native.notifications.unavailable": "La prueba no está disponible ahora.",
  "kumiko.native.notifications.answerFailed": "Tu respuesta no se guardó",
  "kumiko.native.notifications.plan.sentTitle": "La prueba se envió",
  "kumiko.native.notifications.plan.sentLead":
    "La pregunta aparece en el dispositivo que debía recibirla.",
  "kumiko.native.notifications.plan.noneTitle": "No se pudo enviar nada",
  "kumiko.native.notifications.plan.noneLead":
    "Ninguno de tus dispositivos puede recibir notificaciones. Abajo ves cómo activarlas.",
  "kumiko.native.notifications.plan.goesTo": "Se envía a",
  "kumiko.native.notifications.plan.notGoesTo": "No se envía a",
  "kumiko.native.notifications.plan.howToSwitchOn": "Así las activas",
  "kumiko.native.notifications.reason.permission_off":
    "Las notificaciones están desactivadas en este dispositivo.",
  "kumiko.native.notifications.reason.no_token":
    "Este dispositivo aún no está registrado para notificaciones.",
  "kumiko.native.notifications.question.home.alarm.title": "¿Ha sonado?",
  "kumiko.native.notifications.question.home.alarm.lead": "Alarma de prueba · {when}",
  "kumiko.native.notifications.question.home.notice.title": "¿Ha llegado?",
  "kumiko.native.notifications.question.home.notice.lead": "Notificación de prueba · {when}",
  "kumiko.native.notifications.question.home.answer.rang": "Sí",
  "kumiko.native.notifications.question.home.answer.silent": "Sin sonido",
  "kumiko.native.notifications.question.home.answer.nothing": "No llegó",
  "kumiko.native.notifications.outcome.silent.title": "Solo falta el sonido",
  "kumiko.native.notifications.outcome.silent.lead":
    "Casi siempre el dispositivo está en silencio.",
  "kumiko.native.notifications.outcome.silent.action": "Activar el sonido",
  "kumiko.native.notifications.outcome.nothing.title": "Vamos a averiguarlo",
  "kumiko.native.notifications.outcome.nothing.lead": "Casi siempre se debe a uno de tres ajustes.",
  "kumiko.native.notifications.outcome.nothing.action": "Comprobar ahora",
  "kumiko.native.notifications.outcome.later": "Más tarde",
  "kumiko.native.notifications.rang.title": "Perfecto, funciona",
  "kumiko.native.notifications.rang.lead": "Las notificaciones llegan a este dispositivo.",
  "kumiko.native.notifications.silent.ios.step1.title": "Interruptor de silencio apagado",
  "kumiko.native.notifications.silent.ios.step1.text":
    "En el lateral izquierdo del iPhone, o la campana en el Centro de control. Y sube el volumen.",
  "kumiko.native.notifications.silent.ios.step2.title": "Concentración Dormir",
  "kumiko.native.notifications.silent.ios.step2.text":
    "Ajustes, Concentración, Dormir, Apps: añade {app} y permite las notificaciones urgentes.",
  "kumiko.native.notifications.silent.ios.note":
    "El botón abre los ajustes de {app}. La concentración Dormir está un nivel más arriba, en «Concentración».",
  "kumiko.native.notifications.silent.android.step1.title": "Modo silencio apagado",
  "kumiko.native.notifications.silent.android.step1.text":
    "Sube el volumen del timbre y de las notificaciones y desactiva el modo silencio.",
  "kumiko.native.notifications.silent.android.step2.title": "No molestar",
  "kumiko.native.notifications.silent.android.step2.text":
    "Ajustes, Sonidos y vibración, No molestar: permite excepciones para {app}.",
  "kumiko.native.notifications.silent.android.note":
    "El botón abre los ajustes de {app}. «No molestar» está un nivel más arriba, en «Sonidos y vibración».",
  "kumiko.native.notifications.nothing.title": "No llegó nada",
  "kumiko.native.notifications.nothing.ios.step1.title": "Internet",
  "kumiko.native.notifications.nothing.ios.step1.text":
    "¿Tiene el iPhone wifi o datos móviles? En modo avión no llega nada.",
  "kumiko.native.notifications.nothing.ios.step2.title": "Notificaciones permitidas",
  "kumiko.native.notifications.nothing.ios.step2.text":
    "Ajustes, Apps, {app}, Notificaciones: «Permitir notificaciones» y «Pantalla bloqueada» activados.",
  "kumiko.native.notifications.nothing.ios.step3.title": "Modo de concentración Dormir",
  "kumiko.native.notifications.nothing.ios.step3.text":
    "Ajustes, Concentración, Dormir, Apps: añade {app} y permite las notificaciones urgentes.",
  "kumiko.native.notifications.nothing.android.step1.title": "Internet",
  "kumiko.native.notifications.nothing.android.step1.text":
    "¿Tiene el móvil wifi o datos móviles? En modo avión no llega nada.",
  "kumiko.native.notifications.nothing.android.step2.title": "Notificaciones permitidas",
  "kumiko.native.notifications.nothing.android.step2.text":
    "Ajustes, Aplicaciones, {app}, Notificaciones: permite las notificaciones y activa «Pantalla de bloqueo».",
  "kumiko.native.notifications.nothing.android.step3.title": "No molestar",
  "kumiko.native.notifications.nothing.android.step3.text":
    "Ajustes, Sonidos y vibración, No molestar: permite excepciones para {app}.",
  "kumiko.native.notifications.provider.ios": "Apple",
  "kumiko.native.notifications.provider.android": "Google",
  "kumiko.native.notifications.declined.rejected.title": "La prueba no fue aceptada",
  "kumiko.native.notifications.declined.rejected.lead":
    "{provider} rechazó el mensaje. Inténtalo de nuevo; si no ayuda, vuelve a iniciar sesión en este dispositivo.",
  "kumiko.native.notifications.declined.too_late.title": "La prueba no se envió",
  "kumiko.native.notifications.declined.too_late.lead":
    "Llegó demasiado tarde para contar, así que no se envió nada. Inténtalo de nuevo.",
  "kumiko.native.notifications.devicesPhones": "Móviles y tabletas",
  "kumiko.native.notifications.devicesBrowsers": "Navegadores",
  "kumiko.native.notifications.pushGroupAlarm": "Alarmas en tus dispositivos",
  "kumiko.native.notifications.accountHint.alarm.one": "1 dispositivo sin alarmas",
  "kumiko.native.notifications.accountHint.alarm.many": "{count} dispositivos sin alarmas",
  "kumiko.native.notifications.device.alarm.on": "Alarmas permitidas",
  "kumiko.native.notifications.device.alarm.off": "Alarmas desactivadas en el dispositivo",
  "kumiko.native.notifications.device.alarm.unconfirmed":
    "Alarmas permitidas, prueba sin confirmar",
  "kumiko.native.notifications.device.alarm.browser": "En el navegador no hay alarmas",
  "kumiko.native.notifications.device.notice.on": "Notificaciones permitidas",
  "kumiko.native.notifications.device.notice.off": "Notificaciones desactivadas en el dispositivo",
  "kumiko.native.notifications.device.notice.unconfirmed":
    "Notificaciones permitidas, prueba sin confirmar",
  "kumiko.native.notifications.device.notice.browser": "En el navegador no hay notificaciones",
  "kumiko.native.notifications.device.alarm.unconfirmedHint": "Abre la app allí y di si ha sonado.",
  "kumiko.native.notifications.device.notice.unconfirmedHint":
    "Abre la app allí y di si ha llegado.",
  "kumiko.native.notifications.help.lead":
    "Si esto no ayuda, escríbenos. Vemos si {provider} ha aceptado la alarma de prueba.",
  "kumiko.native.notifications.help.row": "Pedir ayuda",
  "kumiko.native.notifications.help.rowHint": "Respondemos por correo electrónico.",
  "kumiko.native.notifications.testRow.last.rang": "Última prueba {when}: {device} sonó",
  "kumiko.native.notifications.device.alarm.lastTest": "Última alarma de prueba {when}: {result}",
  "kumiko.native.notifications.device.notice.lastTest":
    "Última notificación de prueba {when}: {result}",
  "kumiko.native.notifications.testRow.last.silent":
    "Última prueba {when}: {device} la recibió sin sonido",
  "kumiko.native.notifications.testRow.last.nothing":
    "Última prueba {when}: no llegó nada a {device}",
  "kumiko.native.notifications.testRow.last.open":
    "Última prueba {when}: la pregunta en {device} aún no está respondida",
  "kumiko.native.notifications.testRow.last.rejected":
    "Última prueba {when}: la prueba a {device} no fue aceptada",
  "kumiko.native.notifications.testRow.last.too_late":
    "Última prueba {when}: no se envió a {device}, llegó demasiado tarde",
  "kumiko.native.notifications.alarmNote.ios":
    "Para que una alarma te despierte de noche: no pongas el dispositivo en silencio y permite las notificaciones urgentes en el modo Dormir.",
  "kumiko.native.notifications.alarmNote.android":
    "Para que una alarma te despierte de noche: no pongas el dispositivo en silencio y permite excepciones en «No molestar».",
  "kumiko.native.notifications.intro":
    "En {app} siempre ves todo. Aquí decides, solo para ti, qué te llega además.",
  "kumiko.native.notifications.plan.alarm.title": "En {seconds} segundos sonará.",
  "kumiko.native.notifications.plan.alarm.lead":
    "Bloquea ahora el móvil y déjalo como lo dejas de noche.",
  "kumiko.native.notifications.plan.notice.title":
    "En {seconds} segundos llega la notificación de prueba.",
  "kumiko.native.notifications.plan.notice.lead": "Bloquea ahora el móvil y espera un momento.",
  "kumiko.native.notifications.question.alarm.title": "¿Sonó tu {device}?",
  "kumiko.native.notifications.question.notice.title": "¿Llegó la notificación?",
  "kumiko.native.notifications.deviceWord.ios": "iPhone",
  "kumiko.native.notifications.deviceWord.android": "móvil",
  "kumiko.native.notifications.question.others.alarm.one":
    "La alarma de prueba también fue a tu {devices}. Te pregunta lo mismo cuando abres allí la app.",
  "kumiko.native.notifications.question.others.alarm.many":
    "La alarma de prueba también fue a tus dispositivos {devices}. Te preguntan lo mismo cuando abres allí la app.",
  "kumiko.native.notifications.question.others.notice.one":
    "La notificación de prueba también fue a tu {devices}. Te pregunta lo mismo cuando abres allí la app.",
  "kumiko.native.notifications.question.others.notice.many":
    "La notificación de prueba también fue a tus dispositivos {devices}. Te preguntan lo mismo cuando abres allí la app.",
  "kumiko.native.notifications.answer.alarm.rang": "Sí",
  "kumiko.native.notifications.answer.alarm.silent": "Llegó, pero sin sonido",
  "kumiko.native.notifications.answer.alarm.nothing": "No llegó nada",
  "kumiko.native.notifications.answer.notice.rang": "Sí",
  "kumiko.native.notifications.answer.notice.silent": "Sí, pero sin sonido",
  "kumiko.native.notifications.answer.notice.nothing": "No, no llegó nada",
  "kumiko.native.notifications.silent.alarm.title": "Así suena también de noche",
  "kumiko.native.notifications.silent.notice.title": "Llegó, pero sin sonido",
  "kumiko.native.notifications.device.howOn.neutral":
    "Actívalas allí: en los ajustes del dispositivo, en las notificaciones de {app}",
  "kumiko.native.notifications.device.howOn.ios":
    "Actívalas allí: Ajustes, Apps, {app}, Notificaciones",
  "kumiko.native.notifications.device.howOn.android":
    "Actívalas allí: Ajustes, Aplicaciones, {app}, Notificaciones",
  "kumiko.native.notifications.signOut.body.alarm":
    "El dispositivo deja de recibir alarmas de inmediato. Quien lo use tendrá que volver a iniciar sesión.",
  "kumiko.native.notifications.signOut.body.notice":
    "El dispositivo deja de recibir notificaciones de inmediato. Quien lo use tendrá que volver a iniciar sesión.",
  "kumiko.native.notifications.denied.alarm.title": "Este {device} no recibe alarmas.",
  "kumiko.native.notifications.denied.alarm.lead": "Una alarma no te despertaría.",
  "kumiko.native.notifications.denied.notice.title": "Este {device} no recibe notificaciones.",
  "kumiko.native.notifications.denied.notice.lead":
    "No te enteras de nada mientras la app no esté abierta.",
  "kumiko.native.notifications.denied.hint.ios":
    "En los ajustes, toca «Notificaciones» y actívalas.",
  "kumiko.native.notifications.denied.hint.android":
    "En los ajustes, toca «Notificaciones» y actívalas.",
  "kumiko.native.notifications.allowed.alarm.title": "Las alarmas vuelven a estar permitidas.",
  "kumiko.native.notifications.allowed.alarm.lead":
    "Si te despierta una, lo muestra la alarma de prueba.",
  "kumiko.native.notifications.allowed.alarm.test": "Alarma de prueba en 10 segundos",
  "kumiko.native.notifications.allowed.notice.title":
    "Las notificaciones vuelven a estar permitidas.",
  "kumiko.native.notifications.allowed.notice.lead": "Haz una prueba y verás si llegan.",
  "kumiko.native.notifications.allowed.notice.test": "Enviar una notificación de prueba",
};
