// @runtime client
// Sender settings, the sender test mail and the per-role team defaults.

export const deliverySenderEs: Readonly<Record<string, string>> = {
  "delivery.errors.unknownRole": "Este rol no existe en el equipo",
  "delivery.errors.tooManyRecipients":
    "Hay demasiados destinatarios para buscar por nombre. Elige primero un período.",
  "delivery.errors.senderTestNoAddress":
    "Esta cuenta no tiene dirección de correo, por eso no se puede enviar un correo de prueba",
  "delivery.errors.senderTestFailed": "No se pudo enviar el correo de prueba",
  "delivery.sender.intro":
    "Tus correos llegan con este nombre y las respuestas vuelven a la dirección de abajo. La dirección del remitente sigue siendo la misma. Los correos de inicio de sesión y de seguridad siguen llegando con el nombre de la app. Nada cambia hasta que guardes.",
  "delivery.sender.field.senderName": "Nombre del remitente",
  "delivery.sender.field.replyTo": "Las respuestas van a",
  "delivery.sender.help.senderName":
    "Aparece antes de la dirección del remitente, por ejemplo el nombre de tu empresa. Déjalo vacío para mantener el nombre de la app. Sin dirección en el nombre.",
  "delivery.sender.help.replyTo":
    "Quien responda llegará a esta dirección. Si lo dejas vacío, las respuestas van a la dirección del remitente.",
  "delivery.sender.preview.title": "Lo que ven los destinatarios",
  "delivery.sender.preview.empty":
    "Sin entrada, los correos llegan con el nombre de la app y las respuestas van a la dirección del remitente.",
  "delivery.sender.test.label": "Correo de prueba",
  "delivery.sender.test.description":
    "Envía un correo solo a tu propia dirección. Guarda primero: el botón trabaja con lo guardado.",
  "delivery.sender.test.button": "Correo de prueba para mí",
  "delivery.sender.test.sent":
    "Enviado a tu dirección. ¿No llega nada? Mira también en la carpeta de spam.",
  "delivery.sender.test.sentReply":
    "Enviado a tu dirección. Responde a él: la respuesta debe llegar a {value}. ¿No llega nada? Mira también en la carpeta de spam.",
  "delivery.sender.error.tooLong": "Es demasiado largo",
  "delivery.sender.error.controlCharacter":
    "Solo una línea, sin saltos de línea ni caracteres invisibles",
  "delivery.sender.error.containsAddress": "El nombre no puede contener una dirección ni una @",
  "delivery.sender.error.invalidAddress": "No es una dirección de correo válida",
  "screen:sender-settings.title": "Remitente",
  "delivery:nav.sender": "Remitente",
  "delivery:write:send-sender-test:title": "Enviarme un correo de prueba",
  "mail.senderTest.subject": "Correo de prueba: así llegan tus correos",
  "mail.senderTest.intro":
    "Este es un correo de prueba, enviado solo a ti. El nombre antes de la dirección y la dirección a la que van las respuestas son los que guardaste para {workspace}. Nadie más lo ha recibido.",
  "delivery.team.appliesTo": "Se aplica a",
  "delivery.team.appliesToAll": "Todos",
  "delivery.team.appliesToRole": "{role} ({count})",
  "delivery.team.roleLikeAll": "Igual que para todos. Personas afectadas: {count}",
  "delivery.team.introRole":
    "Así están preconfiguradas las notificaciones para el rol {role}. Las personas nuevas con este rol empiezan con ello. Quien tiene varios roles recibe el ajuste más fuerte.",
  "delivery.team.roleOwn": "Valor propio para este rol. Personas afectadas: {count}",
  "delivery.team.lockedForAll": "Fijado para todos, por eso este rol no puede quedar por debajo.",
  "delivery.team.resetToAll": "Igual que para todos",
  "delivery.team.resetToAllDone":
    "«{role}» vuelve a recibir el valor de todos. Personas afectadas: {count}",
  "delivery.team.savedRole":
    "Guardado. Este es ahora el valor para las {count} personas con el rol «{role}», mientras no hayan elegido ellas mismas.",
  "delivery.team.savedRoleLocked":
    "Guardado. Para las {count} personas con el rol «{role}», «{category}» llega ahora por correo como «{mode}», y nadie puede elegir menos.",
};
