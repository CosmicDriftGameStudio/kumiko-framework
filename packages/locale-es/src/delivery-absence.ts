// @runtime client
// Substitutes: the list, the form and the texts of the substitute copy.

export const deliveryAbsenceEs: Readonly<Record<string, string>> = {
  "screen:delivery-absences.title": "Suplencias",
  "screen:delivery-absence-form.title": "Registrar una suplencia",
  "delivery.absence.notice":
    "Los mensajes que requieren una reacción llegan en ese tiempo además al suplente. Quien está ausente los sigue recibiendo. Los permisos no cambian. Los códigos de acceso, los avisos de seguridad y lo personal nunca van al suplente. Cada persona solo puede registrar y terminar una suplencia para sí misma; la dirección puede hacerlo para todos.",
  "delivery.absence.col.person": "Persona",
  "delivery.absence.col.substitute": "Suplente",
  "delivery.absence.col.from": "Desde",
  "delivery.absence.col.to": "Hasta",
  "delivery.absence.col.state": "Estado",
  "delivery.absence.state.running": "En curso",
  "delivery.absence.state.upcoming": "Desde el {date}",
  "delivery.absence.state.ended": "Terminada",
  "delivery.absence.removedPerson": "Persona que ya no está en el equipo",
  "delivery.absence.enter": "Registrar una suplencia",
  "delivery.absence.end": "Terminar",
  "delivery.absence.end.confirm":
    "¿Terminar la suplencia ahora? A partir de ese momento ya no llega nada al suplente.",
  "delivery.absence.end.done": "La suplencia ha terminado.",
  "delivery.absence.empty.title": "Todavía no hay suplencias",
  "delivery.absence.empty.hint":
    "Indica quién cubre mientras alguien está ausente. Termina sola el último día.",
  "delivery.absence.field.userId": "Quién está ausente",
  "delivery.absence.field.substituteUserId": "Suplente",
  "delivery.absence.field.startsOn": "Desde",
  "delivery.absence.field.endsOn": "Hasta (inclusive)",
  "delivery.absence.help.substituteUserId":
    "Esta persona también recibe los avisos y lee a quién sustituye. En la próxima entrada esta persona ya aparece sugerida.",
  "delivery.absence.help.startsOn": "Desde hoy significa: vale de inmediato.",
  "delivery.absence.help.endsOn":
    "El último día de la ausencia. Después ya no llega nada al suplente.",
  "delivery.absence.submit": "Registrar suplencia",
  "delivery.absence.done": "La suplencia está registrada.",
  "delivery.absence.titleFor": "Suplencia de {name}",
  "delivery.absence.titleNoName": "Suplencia",
  "delivery.errors.absenceOnlyOwn": "Solo puedes registrar una suplencia para ti.",
  "delivery.errors.absenceSamePerson": "El suplente debe ser otra persona.",
  "delivery.errors.absenceEndBeforeStart": "El último día no puede ser anterior al primero.",
  "delivery.errors.absenceInPast": "El último día ya ha pasado.",
  "delivery.errors.absenceNotMember": "Ambas personas deben pertenecer al equipo.",
  "delivery.errors.absenceOverlap":
    "{name} ya tiene una suplencia del {from} al {to}. Termínala primero o elige otros días.",
  "delivery.errors.absenceNotFound": "Esta suplencia no existe.",
  "delivery.errors.absenceAlreadyEnded": "Esta suplencia ya ha terminado.",
};
