// @runtime client
import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";

export const defaultTranslations: TranslationsByLocale = {
  en: {
    "oauth-server.consent.heading": "Connect {client} to your account?",
    "oauth-server.consent.loopbackHeading":
      "A program on this computer wants to connect to your account",
    "oauth-server.consent.localClient": "This program",
    "oauth-server.consent.localSender": "a program on this computer",
    "oauth-server.consent.localTarget": "a program on this computer",
    "oauth-server.consent.duration.day": "one day",
    "oauth-server.consent.duration.days": "{count} days",
    "oauth-server.consent.duration.year": "one year",
    "oauth-server.consent.account": "Signed in as {name}, {tenant}",
    "oauth-server.consent.pageTitle": "Connect an app",
    "oauth-server.consent.mayTitle": "{client} may",
    "oauth-server.consent.mayNotTitle": "{client} may not",
    "oauth-server.consent.may.default": "Work in your account within the limits this app sets",
    "oauth-server.consent.mayNot.default": "Do anything this app does not allow",
    "oauth-server.consent.scope.offline_access":
      "Stay connected until you disconnect. After {idle} without use, or after {max} at the latest, we ask again.",
    "oauth-server.consent.sender": "Sender: {host}",
    "oauth-server.consent.calledItself": "The app chose this name itself, it is not verified:",
    "oauth-server.consent.unavailable":
      "Temporary error: the request could not be loaded just now. Nothing was declined.",
    "oauth-server.consent.retry": "Try again",
    "oauth-server.consent.accountUnavailable":
      "The name of your account could not be loaded, so nothing can be connected. Reload the page or cancel.",
    "oauth-server.consent.disconnect":
      "You can end the connection at any time in the settings of this app.",
    "oauth-server.consent.redirectHost": "Back to: {host} (you return there after your choice)",
    "oauth-server.consent.loopbackWarning":
      "This address only points to this computer. Continue only if you started the connection yourself.",
    "oauth-server.consent.connect": "Connect",
    "oauth-server.consent.cancel": "Cancel",
    "oauth-server.consent.rejected":
      "This request is invalid or has expired. Go back to the app that sent you here and start again.",
    "oauth-server.consent.failed": "Could not complete your choice. Please try again.",
    "oauth-server.consent.accountChanged":
      "The account was switched in another tab. Reload the page and check what you are connecting.",
    "oauth-server.consent.loading": "One moment please",
    "oauth-server.consent.refused.mcpOff":
      "Connecting AI assistants is not enabled for this workspace, so nothing can be connected here.",
    "oauth-server.consent.refused.connectionLimit":
      "The maximum number of connections is reached. Disconnect one of them first, then start again.",
    "oauth-server.consent.refused.notAMember":
      "This account is not a member of this workspace, so it cannot be connected.",
  },
  de: {
    "oauth-server.consent.heading": "{client} mit dem Konto verbinden?",
    "oauth-server.consent.loopbackHeading":
      "Ein Programm auf diesem Rechner möchte sich mit dem Konto verbinden",
    "oauth-server.consent.localClient": "Dieses Programm",
    "oauth-server.consent.localSender": "ein Programm auf diesem Rechner",
    "oauth-server.consent.localTarget": "einem Programm auf diesem Rechner",
    "oauth-server.consent.duration.day": "einem Tag",
    "oauth-server.consent.duration.days": "{count} Tagen",
    "oauth-server.consent.duration.year": "einem Jahr",
    "oauth-server.consent.account": "Angemeldet als {name}, {tenant}",
    "oauth-server.consent.pageTitle": "App verbinden",
    "oauth-server.consent.mayTitle": "{client} darf",
    "oauth-server.consent.mayNotTitle": "{client} darf nicht",
    "oauth-server.consent.may.default": "Im Konto arbeiten, in den Grenzen dieser App",
    "oauth-server.consent.mayNot.default": "Alles, was diese App nicht erlaubt",
    "oauth-server.consent.scope.offline_access":
      "Verbunden bleiben, bis die Verbindung getrennt wird. Nach {idle} ohne Nutzung oder spätestens nach {max} wird neu gefragt.",
    "oauth-server.consent.sender": "Absender: {host}",
    "oauth-server.consent.calledItself":
      "Diesen Namen hat die App selbst gewählt, er ist nicht geprüft:",
    "oauth-server.consent.unavailable":
      "Vorübergehender Fehler: Die Anfrage konnte gerade nicht geladen werden. Es wurde nichts abgelehnt.",
    "oauth-server.consent.retry": "Erneut versuchen",
    "oauth-server.consent.accountUnavailable":
      "Der Name des Kontos konnte nicht geladen werden, deshalb lässt sich nichts verbinden. Lade die Seite neu oder brich ab.",
    "oauth-server.consent.disconnect":
      "Die Verbindung lässt sich jederzeit in den Einstellungen dieser App beenden.",
    "oauth-server.consent.redirectHost": "Zurück zu: {host} (Rückkehr nach der Wahl)",
    "oauth-server.consent.loopbackWarning":
      "Diese Adresse zeigt nur auf diesen Rechner. Nur weitermachen, wenn die Verbindung selbst gestartet wurde.",
    "oauth-server.consent.connect": "Verbinden",
    "oauth-server.consent.cancel": "Abbrechen",
    "oauth-server.consent.rejected":
      "Diese Anfrage ist ungültig oder abgelaufen. Zurück zur App, von der sie kam, und neu starten.",
    "oauth-server.consent.failed":
      "Die Auswahl konnte nicht abgeschlossen werden. Bitte noch einmal versuchen.",
    "oauth-server.consent.accountChanged":
      "Das Konto wurde in einem anderen Tab gewechselt. Bitte die Seite neu laden und prüfen, was verbunden wird.",
    "oauth-server.consent.loading": "Einen Moment bitte",
    "oauth-server.consent.refused.mcpOff":
      "Für diesen Arbeitsbereich ist das Verbinden mit KI-Assistenten nicht freigeschaltet, hier lässt sich nichts verbinden.",
    "oauth-server.consent.refused.connectionLimit":
      "Die Höchstzahl an Verbindungen ist erreicht. Bitte zuerst eine bestehende Verbindung trennen und dann neu starten.",
    "oauth-server.consent.refused.notAMember":
      "Dieses Konto ist kein Mitglied dieses Arbeitsbereichs und lässt sich deshalb nicht verbinden.",
  },
  es: {
    "oauth-server.consent.heading": "¿Conectar {client} con tu cuenta?",
    "oauth-server.consent.loopbackHeading":
      "Un programa de este equipo quiere conectarse con tu cuenta",
    "oauth-server.consent.localClient": "Este programa",
    "oauth-server.consent.localSender": "un programa de este equipo",
    "oauth-server.consent.localTarget": "un programa de este equipo",
    "oauth-server.consent.duration.day": "un día",
    "oauth-server.consent.duration.days": "{count} días",
    "oauth-server.consent.duration.year": "un año",
    "oauth-server.consent.account": "Sesión iniciada como {name}, {tenant}",
    "oauth-server.consent.pageTitle": "Conectar una aplicación",
    "oauth-server.consent.mayTitle": "{client} puede",
    "oauth-server.consent.mayNotTitle": "{client} no puede",
    "oauth-server.consent.may.default":
      "Trabajar en tu cuenta dentro de los límites que fija esta aplicación",
    "oauth-server.consent.mayNot.default": "Hacer cualquier cosa que esta aplicación no permita",
    "oauth-server.consent.scope.offline_access":
      "Seguir conectado hasta que desconectes. Tras {idle} sin uso, o como máximo tras {max}, volveremos a preguntarte.",
    "oauth-server.consent.sender": "Remitente: {host}",
    "oauth-server.consent.calledItself":
      "La aplicación eligió este nombre por sí misma, no está verificado:",
    "oauth-server.consent.unavailable":
      "Error temporal: no se ha podido cargar la solicitud. No se ha rechazado nada.",
    "oauth-server.consent.retry": "Reintentar",
    "oauth-server.consent.accountUnavailable":
      "No se ha podido cargar el nombre de tu cuenta, así que no se puede conectar nada. Recarga la página o cancela.",
    "oauth-server.consent.disconnect":
      "Puedes terminar la conexión en cualquier momento en los ajustes de esta aplicación.",
    "oauth-server.consent.redirectHost": "Volver a: {host} (regresas allí después de elegir)",
    "oauth-server.consent.loopbackWarning":
      "Esta dirección solo apunta a este equipo. Continúa solo si tú iniciaste la conexión.",
    "oauth-server.consent.connect": "Conectar",
    "oauth-server.consent.cancel": "Cancelar",
    "oauth-server.consent.rejected":
      "Esta solicitud no es válida o ha caducado. Vuelve a la aplicación que te envió aquí y empieza de nuevo.",
    "oauth-server.consent.failed": "No se ha podido completar tu elección. Inténtalo de nuevo.",
    "oauth-server.consent.accountChanged":
      "La cuenta se cambió en otra pestaña. Recarga la página y comprueba qué estás conectando.",
    "oauth-server.consent.loading": "Un momento, por favor",
    "oauth-server.consent.refused.mcpOff":
      "La conexión con asistentes de IA no está activada en este espacio de trabajo, así que aquí no se puede conectar nada.",
    "oauth-server.consent.refused.connectionLimit":
      "Se ha alcanzado el número máximo de conexiones. Desconecta primero una de ellas y vuelve a empezar.",
    "oauth-server.consent.refused.notAMember":
      "Esta cuenta no es miembro de este espacio de trabajo, por lo que no se puede conectar.",
  },
  fr: {
    "oauth-server.consent.heading": "Connecter {client} à votre compte ?",
    "oauth-server.consent.loopbackHeading":
      "Un programme sur cet ordinateur veut se connecter à votre compte",
    "oauth-server.consent.localClient": "Ce programme",
    "oauth-server.consent.localSender": "un programme sur cet ordinateur",
    "oauth-server.consent.localTarget": "un programme sur cet ordinateur",
    "oauth-server.consent.duration.day": "un jour",
    "oauth-server.consent.duration.days": "{count} jours",
    "oauth-server.consent.duration.year": "un an",
    "oauth-server.consent.account": "Connecté en tant que {name}, {tenant}",
    "oauth-server.consent.pageTitle": "Connecter une application",
    "oauth-server.consent.mayTitle": "{client} peut",
    "oauth-server.consent.mayNotTitle": "{client} ne peut pas",
    "oauth-server.consent.may.default":
      "Travailler dans votre compte, dans les limites fixées par cette application",
    "oauth-server.consent.mayNot.default":
      "Faire quoi que ce soit que cette application n'autorise pas",
    "oauth-server.consent.scope.offline_access":
      "Rester connecté jusqu'à ce que vous vous déconnectiez. Après {idle} sans utilisation, ou au plus tard après {max}, nous vous le redemanderons.",
    "oauth-server.consent.sender": "Expéditeur : {host}",
    "oauth-server.consent.calledItself":
      "L'application a choisi ce nom elle-même, il n'est pas vérifié :",
    "oauth-server.consent.unavailable":
      "Erreur temporaire : la demande n'a pas pu être chargée. Rien n'a été refusé.",
    "oauth-server.consent.retry": "Réessayer",
    "oauth-server.consent.accountUnavailable":
      "Le nom de votre compte n'a pas pu être chargé, rien ne peut donc être connecté. Rechargez la page ou annulez.",
    "oauth-server.consent.disconnect":
      "Vous pouvez mettre fin à la connexion à tout moment dans les réglages de cette application.",
    "oauth-server.consent.redirectHost": "Retour vers : {host} (vous y revenez après votre choix)",
    "oauth-server.consent.loopbackWarning":
      "Cette adresse pointe uniquement vers cet ordinateur. Continuez seulement si vous avez lancé la connexion vous-même.",
    "oauth-server.consent.connect": "Connecter",
    "oauth-server.consent.cancel": "Annuler",
    "oauth-server.consent.rejected":
      "Cette demande n'est pas valide ou a expiré. Retournez à l'application qui vous a envoyé ici et recommencez.",
    "oauth-server.consent.failed": "Votre choix n'a pas pu être enregistré. Veuillez réessayer.",
    "oauth-server.consent.accountChanged":
      "Le compte a été changé dans un autre onglet. Rechargez la page et vérifiez ce que vous connectez.",
    "oauth-server.consent.loading": "Un instant, s'il vous plaît",
    "oauth-server.consent.refused.mcpOff":
      "La connexion d'assistants IA n'est pas activée pour cet espace de travail, rien ne peut donc être connecté ici.",
    "oauth-server.consent.refused.connectionLimit":
      "Le nombre maximal de connexions est atteint. Déconnectez-en d'abord une, puis recommencez.",
    "oauth-server.consent.refused.notAMember":
      "Ce compte n'est pas membre de cet espace de travail, il ne peut donc pas être connecté.",
  },
  it: {
    "oauth-server.consent.heading": "Collegare {client} al tuo account?",
    "oauth-server.consent.loopbackHeading":
      "Un programma su questo computer vuole collegarsi al tuo account",
    "oauth-server.consent.localClient": "Questo programma",
    "oauth-server.consent.localSender": "un programma su questo computer",
    "oauth-server.consent.localTarget": "un programma su questo computer",
    "oauth-server.consent.duration.day": "un giorno",
    "oauth-server.consent.duration.days": "{count} giorni",
    "oauth-server.consent.duration.year": "un anno",
    "oauth-server.consent.account": "Accesso effettuato come {name}, {tenant}",
    "oauth-server.consent.pageTitle": "Collega un'app",
    "oauth-server.consent.mayTitle": "{client} può",
    "oauth-server.consent.mayNotTitle": "{client} non può",
    "oauth-server.consent.may.default":
      "Lavorare nel tuo account entro i limiti stabiliti da questa app",
    "oauth-server.consent.mayNot.default": "Fare qualsiasi cosa che questa app non consenta",
    "oauth-server.consent.scope.offline_access":
      "Resta collegato finché non scolleghi. Dopo {idle} senza utilizzo, o al più tardi dopo {max}, te lo chiederemo di nuovo.",
    "oauth-server.consent.sender": "Mittente: {host}",
    "oauth-server.consent.calledItself": "L'app ha scelto da sola questo nome, non è verificato:",
    "oauth-server.consent.unavailable":
      "Errore temporaneo: non è stato possibile caricare la richiesta. Nulla è stato rifiutato.",
    "oauth-server.consent.retry": "Riprova",
    "oauth-server.consent.accountUnavailable":
      "Non è stato possibile caricare il nome del tuo account, quindi non si può collegare nulla. Ricarica la pagina o annulla.",
    "oauth-server.consent.disconnect":
      "Puoi terminare il collegamento in qualsiasi momento nelle impostazioni di questa app.",
    "oauth-server.consent.redirectHost": "Torna a: {host} (vi ritorni dopo la scelta)",
    "oauth-server.consent.loopbackWarning":
      "Questo indirizzo punta solo a questo computer. Continua solo se hai avviato tu il collegamento.",
    "oauth-server.consent.connect": "Collega",
    "oauth-server.consent.cancel": "Annulla",
    "oauth-server.consent.rejected":
      "Questa richiesta non è valida o è scaduta. Torna all'app che ti ha mandato qui e ricomincia.",
    "oauth-server.consent.failed": "Non è stato possibile completare la tua scelta. Riprova.",
    "oauth-server.consent.accountChanged":
      "L'account è stato cambiato in un'altra scheda. Ricarica la pagina e controlla che cosa stai collegando.",
    "oauth-server.consent.loading": "Un momento",
    "oauth-server.consent.refused.mcpOff":
      "Il collegamento di assistenti IA non è attivo per questo spazio di lavoro, quindi qui non si può collegare nulla.",
    "oauth-server.consent.refused.connectionLimit":
      "È stato raggiunto il numero massimo di collegamenti. Scollegane prima uno, poi ricomincia.",
    "oauth-server.consent.refused.notAMember":
      "Questo account non è membro di questo spazio di lavoro, quindi non può essere collegato.",
  },
};
