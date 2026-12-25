import { handlerTranslationKeys } from "@cosmicdrift/kumiko-framework/engine";

// Server-registered i18n (nav + screen title). Client bundles live in web/i18n.ts.
// All shipped locales are required so a missing translation fails at compile time.
type LocalizedString = { readonly en: string; readonly de: string; readonly es: string };

export const PROMPT_STORE_I18N: Readonly<Record<string, LocalizedString>> = {
  "screen:prompt-admin.title": {
    en: "Prompt templates",
    de: "Prompt-Vorlagen",
    es: "Plantillas de prompts",
  },
  "prompt-store.admin.description": {
    en: "Prompt templates that power your AI features. Open one to change its text or see who changed what and when.",
    de: "Prompt-Vorlagen, die die KI-Funktionen antreiben. Zum Ändern des Texts oder zum Nachvollziehen, wer wann was geändert hat, eine Vorlage öffnen.",
    es: "Plantillas de prompts que impulsan tus funciones de IA. Abre una para cambiar su texto o ver quién cambió qué y cuándo.",
  },
  "screen:prompt-admin-edit.title": {
    en: "Edit prompt",
    de: "Prompt bearbeiten",
    es: "Editar prompt",
  },
  "prompt-store.admin.edit.description": {
    en: "Changes take effect immediately, with no deployment needed. Every save adds a new version instead of overwriting the last one, so you can always roll back without losing history.",
    de: "Änderungen wirken sofort, ganz ohne Deployment. Jedes Speichern legt eine neue Version an, statt die vorherige zu überschreiben. So ist jederzeit ein Zurückrollen möglich, ohne die Historie zu verlieren.",
    es: "Los cambios se aplican de inmediato, sin necesidad de despliegue. Cada guardado crea una nueva versión en lugar de sobrescribir la anterior, así que siempre puedes volver atrás sin perder el historial.",
  },
  "prompt-store.admin.content.description": {
    en: "Saving creates a new version of this prompt and puts it into effect right away. The previous version isn't lost. Find it in the Revision history tab if you need to roll back.",
    de: "Speichern legt eine neue Version dieses Prompts an und setzt sie sofort in Kraft. Die vorherige Version geht nicht verloren. Sie ist im Tab „Revisionsverlauf“ zu finden, falls zurückgerollt werden soll.",
    es: 'Guardar crea una nueva versión de este prompt y la pone en vigor de inmediato. La versión anterior no se pierde: la encontrarás en la pestaña "Historial de revisiones" si necesitas revertir.',
  },
  "prompt-store:nav.promptAdmin": { en: "Prompts", de: "Prompts", es: "Prompts" },
  "prompt-store:option.useDefault": {
    en: "Use default",
    de: "Standard verwenden",
    es: "Usar el valor predeterminado",
  },
  "prompt-store:entity:__write-form-section__:field:promptKey": {
    en: "Key",
    de: "Schlüssel",
    es: "Clave",
  },
  "prompt-store:entity:__write-form-section__:field:content": {
    en: "Content",
    de: "Inhalt",
    es: "Contenido",
  },
  "prompt-store:entity:__write-form-section__:field:note": {
    en: "Edit note",
    de: "Bearbeitungsnotiz",
    es: "Nota de edición",
  },
  "prompt-store:entity:__write-form-section__:field:providerId": {
    en: "Connection",
    de: "Verbindung",
    es: "Conexión",
  },
  "prompt-store:entity:__write-form-section__:field:model": {
    en: "Model",
    de: "Modell",
    es: "Modelo",
  },
  "prompt-store:entity:__write-form-section__:field:modelSettingsLocked": {
    en: "Model choice locked",
    de: "Modellwahl gesperrt",
    es: "Elección de modelo bloqueada",
  },
};

const PROMPT_KEY_LABEL: LocalizedString = { en: "Key", de: "Schlüssel", es: "Clave" };

export const PROMPT_STORE_HANDLER_I18N = handlerTranslationKeys("prompt-store", {
  writes: {
    edit: {
      title: { en: "Edit prompt", de: "Prompt bearbeiten", es: "Editar prompt" },
      fields: {
        promptKey: PROMPT_KEY_LABEL,
        content: { en: "Content", de: "Inhalt", es: "Contenido" },
        note: { en: "Edit note", de: "Bearbeitungsnotiz", es: "Nota de edición" },
        providerId: { en: "Connection", de: "Verbindung", es: "Conexión" },
        model: { en: "Model", de: "Modell", es: "Modelo" },
        effort: { en: "Reasoning effort", de: "Denkaufwand", es: "Esfuerzo de razonamiento" },
        maxTokens: { en: "Maximum tokens", de: "Maximale Tokens", es: "Tokens máximos" },
        clearModelSettings: {
          en: "Reset model settings",
          de: "Modell-Einstellungen zurücksetzen",
          es: "Restablecer ajustes del modelo",
        },
      },
    },
    revert: {
      title: {
        en: "Restore prompt revision",
        de: "Prompt-Revision wiederherstellen",
        es: "Restaurar revisión del prompt",
      },
      fields: {
        promptKey: PROMPT_KEY_LABEL,
        toRevision: { en: "Revision", de: "Revision", es: "Revisión" },
      },
    },
  },
});
