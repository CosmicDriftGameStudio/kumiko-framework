// @runtime client
import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";

export const defaultTranslations: TranslationsByLocale = {
  en: {
    "prompt-store.admin.model": "Model",
    "prompt-store.model.description":
      "Leave empty: the prompt uses the standard models. Set both to run this prompt on a different model. If the platform locks model choice, the fields are read-only.",
    "prompt-store.model.save": "Save new revision",
    "prompt-store.admin.col.key": "Key",
    "prompt-store.admin.col.revision": "Revision",
    "prompt-store.admin.col.activeRevision": "Active revision",
    "prompt-store.admin.col.note": "Note",
    "prompt-store.admin.col.model": "Model",
    "prompt-store.admin.col.author": "Author",
    "prompt-store.admin.col.isActive": "Active",
    "prompt-store.admin.author.unknown": "Unknown",
    "prompt-store.admin.open": "Open",
    "prompt-store.admin.content": "Content",
    "prompt-store.admin.save": "Save new revision",
    "prompt-store.admin.history": "Revision history",
    "prompt-store.admin.revert": "Roll back",
    "prompt-store.admin.revert.confirm": "Append a new revision copying this one's content?",
    "prompt-store:nav.promptAdmin": "Prompts",
    "prompt-store.admin.description":
      "Prompt templates that power your AI features. Open one to change its text or see who changed what and when.",
    "prompt-store.admin.edit.description":
      "Changes take effect immediately, with no deployment needed. Every save adds a new version instead of overwriting the last one, so you can always roll back without losing history.",
    "prompt-store.admin.content.description":
      "Saving creates a new version of this prompt and puts it into effect right away. The previous version isn't lost. Find it in the Revision history tab if you need to roll back.",
  },
  de: {
    "prompt-store.admin.model": "Modell",
    "prompt-store.model.description":
      "Leer lassen: der Prompt nutzt die Standard-Modelle. Beides setzen, damit dieser Prompt auf einem anderen Modell läuft. Ist die Modellwahl gesperrt, sind die Felder nur lesbar.",
    "prompt-store.model.save": "Neue Revision speichern",
    "prompt-store.admin.col.key": "Schlüssel",
    "prompt-store.admin.col.revision": "Revision",
    "prompt-store.admin.col.activeRevision": "Aktive Revision",
    "prompt-store.admin.col.note": "Notiz",
    "prompt-store.admin.col.model": "Modell",
    "prompt-store.admin.col.author": "Autor",
    "prompt-store.admin.col.isActive": "Aktiv",
    "prompt-store.admin.author.unknown": "Unbekannt",
    "prompt-store.admin.open": "Öffnen",
    "prompt-store.admin.content": "Inhalt",
    "prompt-store.admin.save": "Neue Revision speichern",
    "prompt-store.admin.history": "Revisionsverlauf",
    "prompt-store.admin.revert": "Zurücksetzen",
    "prompt-store.admin.revert.confirm":
      "Eine neue Revision mit dem Inhalt dieser Revision anhängen?",
    "prompt-store:nav.promptAdmin": "Prompts",
    "prompt-store.admin.description":
      "Prompt-Vorlagen, die die KI-Funktionen antreiben. Zum Ändern des Texts oder zum Nachvollziehen, wer wann was geändert hat, eine Vorlage öffnen.",
    "prompt-store.admin.edit.description":
      "Änderungen wirken sofort, ganz ohne Deployment. Jedes Speichern legt eine neue Version an, statt die vorherige zu überschreiben. So ist jederzeit ein Zurückrollen möglich, ohne die Historie zu verlieren.",
    "prompt-store.admin.content.description":
      "Speichern legt eine neue Version dieses Prompts an und setzt sie sofort in Kraft. Die vorherige Version geht nicht verloren. Sie ist im Tab „Revisionsverlauf“ zu finden, falls zurückgerollt werden soll.",
  },
  es: {
    "prompt-store.admin.model": "Modelo",
    "prompt-store.model.description":
      "Dejar vacío: el prompt usa los modelos estándar. Define ambos para que este prompt se ejecute en otro modelo. Si la elección de modelo está bloqueada, los campos son de solo lectura.",
    "prompt-store.model.save": "Guardar nueva revisión",
    "prompt-store.admin.col.key": "Clave",
    "prompt-store.admin.col.revision": "Revisión",
    "prompt-store.admin.col.activeRevision": "Revisión activa",
    "prompt-store.admin.col.note": "Nota",
    "prompt-store.admin.col.model": "Modelo",
    "prompt-store.admin.col.author": "Autor",
    "prompt-store.admin.col.isActive": "Activa",
    "prompt-store.admin.author.unknown": "Desconocido",
    "prompt-store.admin.open": "Abrir",
    "prompt-store.admin.content": "Contenido",
    "prompt-store.admin.save": "Guardar nueva revisión",
    "prompt-store.admin.history": "Historial de revisiones",
    "prompt-store.admin.revert": "Revertir",
    "prompt-store.admin.revert.confirm":
      "¿Añadir una nueva revisión copiando el contenido de esta?",
    "prompt-store:nav.promptAdmin": "Prompts",
    "prompt-store.admin.description":
      "Plantillas de prompts que impulsan tus funciones de IA. Abre una para cambiar su texto o ver quién cambió qué y cuándo.",
    "prompt-store.admin.edit.description":
      "Los cambios se aplican de inmediato, sin necesidad de despliegue. Cada guardado crea una nueva versión en lugar de sobrescribir la anterior, así que siempre puedes volver atrás sin perder el historial.",
    "prompt-store.admin.content.description":
      'Guardar crea una nueva versión de este prompt y la pone en vigor de inmediato. La versión anterior no se pierde: la encontrarás en la pestaña "Historial de revisiones" si necesitas revertir.',
  },
};
