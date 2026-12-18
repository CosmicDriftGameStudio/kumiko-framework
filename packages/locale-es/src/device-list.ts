// @runtime client
// Signed-in devices screen and the device summary card (channel-push).

export const deviceListEs: Readonly<Record<string, string>> = {
  "channel-push:write:sign-out-other-devices:title":
    "Cerrar la sesión en todos los demás dispositivos",
  "screen:my-devices.title": "Dispositivos con sesión iniciada",
  "channel-push.devices.leadOne":
    "Aquí has iniciado sesión. En móviles y tabletas también ves si las notificaciones están activadas.",
  "channel-push.devices.leadTwo":
    "Aquí has iniciado sesión. Un móvil o tableta con las notificaciones activadas se desconecta en las dos administraciones. En móviles y tabletas también ves si las notificaciones están activadas.",
  "channel-push.devices.leadMany":
    "Aquí has iniciado sesión. Un móvil o tableta con las notificaciones activadas se desconecta en todas tus administraciones. En móviles y tabletas también ves si las notificaciones están activadas.",
  "channel-push.devices.thisDevice": "Este dispositivo",
  "channel-push.devices.kindApp": "App",
  "channel-push.devices.unnamedPhone": "Móvil o tableta",
  "channel-push.devices.unnamedBrowser": "Navegador",
  "channel-push.devices.browserOnSystem": "{browser} en {system}",
  "channel-push.devices.signedInToday": "sesión iniciada hoy, {time}",
  "channel-push.devices.signedInSince": "sesión iniciada desde el {date}",
  "channel-push.devices.activeNow": "activo ahora",
  "channel-push.devices.lastActive": "última actividad {ago}",
  "channel-push.devices.ago.today": "hoy",
  "channel-push.devices.ago.yesterday": "ayer",
  "channel-push.devices.ago.days": "hace {count} días",
  "channel-push.devices.newToday": "Nuevo desde hoy",
  "channel-push.devices.notYou": "¿No has sido tú? Ciérrale la sesión y cambia tu contraseña.",
  "channel-push.devices.stateOn": "Activadas",
  "channel-push.devices.stateBrowser": "Solo en la propia app",
  "channel-push.devices.stateOff": "Desactivadas en el dispositivo",
  "channel-push.devices.stateUnknown": "Aún sin informar",
  "channel-push.devices.hintOff": "Solo se pueden activar en el dispositivo, en sus ajustes.",
  "channel-push.devices.hintOffAndroid":
    "Solo se pueden activar en el dispositivo: Ajustes, Aplicaciones, esta app, Notificaciones.",
  "channel-push.devices.hintOffIos":
    "Solo se pueden activar en el dispositivo: Ajustes, Aplicaciones, esta app, Notificaciones.",
  "channel-push.devices.hintOffAndroidNamed":
    "Solo se pueden activar en el dispositivo: Ajustes, Aplicaciones, {app}, Notificaciones.",
  "channel-push.devices.hintOffIosNamed":
    "Solo se pueden activar en el dispositivo: Ajustes, Aplicaciones, {app}, Notificaciones.",
  "channel-push.devices.hintUnknown":
    "El dispositivo aún no ha informado. Abre la app allí una vez.",
  "channel-push.devices.lastTest": "Última alarma de prueba {when}: {result}",
  "channel-push.devices.testRang": "sonó",
  "channel-push.devices.testSilent": "llegó sin sonido",
  "channel-push.devices.testNothing": "no llegó nada",
  "channel-push.devices.testOpen": "aún sin confirmar",
  "channel-push.devices.testRejected": "el proveedor no la aceptó",
  "channel-push.devices.testTooLate": "demasiado tarde, no se envió",
  "channel-push.devices.signOut": "Cerrar sesión",
  "channel-push.devices.signOutTitle": "¿Cerrar la sesión de {name}?",
  "channel-push.devices.signOutBody":
    "El dispositivo deja de recibir notificaciones de inmediato. Quien lo use tendrá que iniciar sesión de nuevo.",
  "channel-push.devices.signOutDone": "Se cerró la sesión de {name}.",
  "channel-push.devices.signOutFailed": "No se pudo cerrar la sesión. Inténtalo de nuevo.",
  "channel-push.devices.cancel": "Cancelar",
  "channel-push.devices.signOutOthers": "Cerrar la sesión en todos los demás dispositivos",
  "channel-push.devices.signOutOthersNote":
    "Aquí sigues con la sesión iniciada. En todos los demás dispositivos habrá que iniciar sesión de nuevo.",
  "channel-push.devices.signOutOthersTitle": "¿Cerrar la sesión en todos los demás dispositivos?",
  "channel-push.devices.signOutOthersBody":
    "Ninguno recibirá más notificaciones. Quien los use tendrá que iniciar sesión de nuevo.",
  "channel-push.devices.signOutOthersDone.one": "Se cerró la sesión en 1 otro dispositivo.",
  "channel-push.devices.signOutOthersDone.other":
    "Se cerró la sesión en {count} otros dispositivos.",
  "channel-push.devices.signOutOthersNone": "No hay ningún otro dispositivo.",
  "channel-push.devices.loadFailed": "No se pudieron cargar los dispositivos.",
  "channel-push.devices.empty": "No hay dispositivos con sesión iniciada.",
  "channel-push.summary.title": "Tus móviles y tabletas",
  "channel-push.summary.allOn": "En todos están activadas las notificaciones.",
  "channel-push.summary.someOff":
    "{names}: las notificaciones están desactivadas en el dispositivo.",
  "channel-push.summary.link": "Ver dispositivos con sesión iniciada",
  "channel-push.devices.colDevice": "Dispositivo",
  "channel-push.devices.colNotifications": "Notificaciones",
  "channel-push.devices.kindAppNamed": "App de {app}",
  "channel-push.devices.stateBrowserNamed": "Solo en {app}",
  "channel-push.devices.hintUnknownNamed":
    "El dispositivo aún no ha informado. Abre {app} allí una vez.",
  "channel-push.summary.someUnknown": "{names}: aún sin informar. Abre la app allí una vez.",
  "channel-push.summary.noPhone": "No has iniciado sesión en ningún móvil ni tableta.",
};
