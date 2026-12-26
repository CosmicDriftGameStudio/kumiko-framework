// @runtime client
// Proof page of a delivery: result stages, kept text and the sentences around them.

export const deliveryProofEs: Readonly<Record<string, string>> = {
  "screen:delivery-proof-detail.title": "Justificante del correo",
  "delivery.proof.back": "Volver a la lista",
  "delivery.proof.result.bounced": "El correo fue devuelto",
  "delivery.proof.result.notSent": "El correo no se envió",
  "delivery.proof.result.sent": "El correo se envió y hasta ahora no ha sido devuelto",
  "delivery.proof.result.waiting": "El correo está pendiente de envío",
  "delivery.proof.subline": "Correo a {name}, {when}",
  "delivery.proof.section.send": "Comprobante de envío",
  "delivery.proof.section.known": "Lo que sabemos",
  "delivery.proof.field.tenant": "Administración",
  "delivery.proof.field.kind": "Tipo de mensaje",
  "delivery.proof.field.address": "Dirección",
  "delivery.proof.field.when": "Fecha y hora",
  "delivery.proof.field.asOf": "Estado de los datos",
  "delivery.proof.field.onBehalf": "Suplencia",
  "delivery.proof.field.subject": "Asunto",
  "delivery.proof.subject": "{subject}",
  "delivery.proof.field.stepSent": "Enviado",
  "delivery.proof.field.stepAccepted": "Aceptado por el servicio de correo",
  "delivery.proof.field.stepBounced": "Devuelto",
  "delivery.proof.field.read": "Leído",
  "delivery.proof.field.nextStep": "Cómo continuar",
  "delivery.proof.field.text": "Texto del correo",
  "delivery.proof.field.keep": "Conservación",
  "delivery.proof.accepted.yes": "Sí. Eso aún no significa que esté en la bandeja de entrada.",
  "delivery.proof.unknown": "No lo sabemos",
  "delivery.proof.sent.yes": "Sí",
  "delivery.proof.sent.waiting": "Todavía no, está esperando para enviarse",
  "delivery.proof.sent.failed": "No, el envío ha fallado: {reason}",
  "delivery.proof.sent.skipped": "No, no se envió: {reason}",
  "delivery.proof.sent.skipped.address_blocked":
    "No. La dirección ya estaba bloqueada porque correos anteriores fueron devueltos.",
  "delivery.proof.sent.skipped.blocked_address_daily_limit":
    "No. La dirección estaba bloqueada porque correos anteriores fueron devueltos, y se alcanzó el límite diario para estas direcciones.",
  "delivery.proof.bounced.yes": "Sí: {reason}",
  "delivery.proof.bounced.no": "No, hasta ahora no",
  "delivery.proof.notRead": "No sabemos si se leyó el correo.",
  "delivery.proof.keep.until":
    "En la app nadie puede cambiar este registro. El registro y el texto se conservan hasta el {date}; si la persona elimina su cuenta, el texto desaparece antes.",
  "delivery.proof.keep.none": "El texto de este tipo de mensaje no se conserva.",
  "delivery.proof.keep.deleted":
    "El texto se borró junto con la cuenta. El tipo, la hora y el resultado se conservan.",
  "delivery.proof.keep.expired":
    "El texto ya no se conserva. El tipo, la hora y el resultado se conservan.",
  "delivery.proof.keep.missing":
    "No se conservó ningún texto de este mensaje. El tipo, la hora y el resultado se conservan.",
  "delivery.proof.keep.locked": "El texto se conserva, pero ahora mismo no se puede abrir.",
  "delivery.proof.keep.notSent": "El correo no salió, por eso no hay texto.",
  "delivery.proof.keep.waiting": "El texto se guarda en cuanto sale el correo.",
  "delivery.proof.keep.untilNotSent":
    "El correo no salió. Este es el texto del intento. En la app nadie puede cambiar este registro. El registro y el texto se conservan hasta el {date}; si la persona elimina su cuenta, el texto desaparece antes.",
  "delivery.proof.next.bounced":
    "Mira la dirección. El siguiente paso es otra dirección o el correo postal. Esta página no vuelve a enviar nada.",
  "delivery.proof.next.spam":
    "La persona marcó este correo como spam. Pídele que lo saque de la carpeta de spam o contacta con ella por otra vía.",
  "delivery.proof.next.blocked":
    "Siguiente paso: otra dirección o el correo postal. El bloqueo se puede consultar en «Direcciones bloqueadas». Esta página no vuelve a enviar nada.",
  "delivery.proof.viewAddress": "Ver la dirección",
  "delivery.proof.print": "Imprimir",
  "delivery.log.onBehalf": "Suplencia de {name}",
  "delivery.log.onBehalfUnknown": "Suplencia de una persona",
  "delivery.log.col.note": "Nota",
  "delivery.log.subject": "Asunto: {subject}",
  "delivery.log.facet.result": "Resultado",
  "delivery.log.facet.notArrived": "No ha llegado",
  "delivery.log.facet.when": "Hora",
  "delivery.log.search": "Persona o tipo",
  "delivery.log.openProof": "Abrir detalles",
};
