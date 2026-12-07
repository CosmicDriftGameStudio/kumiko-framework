// Tasks feature i18n bundle. Platform-neutral — web and (later) native
// consume the same bundle.

import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";

export const tasksTranslations: TranslationsByLocale = {
  de: {
    "tasks.shell.tagline": "Design-Referenz",
    "tasks.assistant.label": "Assistent",
    "tasks.assistant.description": "Der Assistent ist im Walkthrough nicht angebunden.",
    "tasks.assistant.close": "Schließen",
    "tasks.help.label": "Hilfe",
    "tasks.help.description": "Kurzhilfe zur aktuellen Seite.",
    "tasks.help.body":
      "Die Seite bleibt bedienbar: Sie rückt neben das Hilfefenster, statt darunter zu verschwinden.",
    "tasks.nav.group": "Allgemein",
    "tasks.nav.list": "Aufgaben",
    "tasks.nav.new": "Neue Aufgabe",
    "tasks:actions.edit": "Bearbeiten",

    "screen:task-list.title": "Aufgaben",
    "screen:task-edit.title": "Aufgabe",
    "tasks.section.basics": "Grunddaten",

    "tasks:entity:task:field:title": "Titel",
    "tasks:entity:task:field:status": "Status",
    "tasks:entity:task:field:area": "Bereich",
    "tasks:entity:task:field:priority": "Priorität",
    "tasks:entity:task:field:isUrgent": "Dringend",
    "tasks:entity:task:field:notes": "Notizen",
    "tasks:entity:task:field:sprachnotiz": "Sprachnotiz",
  },
  en: {
    "tasks.shell.tagline": "Design reference",
    "tasks.assistant.label": "Assistant",
    "tasks.assistant.description": "The assistant is not connected in the walkthrough.",
    "tasks.assistant.close": "Close",
    "tasks.help.label": "Help",
    "tasks.help.description": "Quick help for the current page.",
    "tasks.help.body":
      "The page stays usable: it moves next to the help panel instead of disappearing under it.",
    "tasks.nav.group": "General",
    "tasks.nav.list": "Tasks",
    "tasks.nav.new": "New task",
    "tasks:actions.edit": "Edit",

    "screen:task-list.title": "Tasks",
    "screen:task-edit.title": "Task",
    "tasks.section.basics": "Task basics",

    "tasks:entity:task:field:title": "Title",
    "tasks:entity:task:field:status": "Status",
    "tasks:entity:task:field:area": "Area",
    "tasks:entity:task:field:priority": "Priority",
    "tasks:entity:task:field:isUrgent": "Urgent",
    "tasks:entity:task:field:notes": "Notes",
    "tasks:entity:task:field:sprachnotiz": "Voice note",
  },
};
