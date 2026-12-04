// Keys of the guides screen and the help panel. Register with translationsByLocaleFromKeys on the client and r.translations on the server.

type Localized = { readonly en: string; readonly de: string };

export const GUIDES_I18N: Readonly<Record<string, Localized>> = {
  "screen:guides.title": { en: "Guides", de: "Anleitungen" },
  "handbook-knowledge:guides.search.label": { en: "Search guides", de: "Anleitungen durchsuchen" },
  "handbook-knowledge:guides.search.placeholder": {
    en: "What do you need help with? For example …",
    de: "Wobei brauchst du Hilfe? Zum Beispiel …",
  },
  "handbook-knowledge:guides.search.showAll": {
    en: "Show all {count} results",
    de: "Alle {count} Treffer zeigen",
  },
  "handbook-knowledge:guides.search.results": { en: "{count} results", de: "{count} Treffer" },
  "handbook-knowledge:guides.search.emptyTitle": {
    en: "No matching guide",
    de: "Keine passende Anleitung",
  },
  "handbook-knowledge:guides.search.emptyHint": {
    en: "Try other words, or ask the AI below.",
    de: "Probiere andere Wörter oder frag unten die KI.",
  },
  "handbook-knowledge:guides.context.title": {
    en: "Fits your last page: {screen}",
    de: "Passt zu deiner letzten Seite: {screen}",
  },
  "handbook-knowledge:guides.context.total": { en: "{count} in total", de: "{count} insgesamt" },
  "handbook-knowledge:guides.areas.title": {
    en: "All {count} guides by area",
    de: "Alle {count} Anleitungen nach Bereich",
  },
  "handbook-knowledge:guides.areas.other": { en: "Other", de: "Weitere" },
  "handbook-knowledge:guides.areas.count.one": { en: "{count} guide", de: "{count} Anleitung" },
  "handbook-knowledge:guides.areas.count.other": {
    en: "{count} guides",
    de: "{count} Anleitungen",
  },
  "handbook-knowledge:guides.row.aiPrepares": { en: "AI prepares", de: "KI bereitet vor" },
  "handbook-knowledge:guides.ask.title": {
    en: "A question about your work, no matching guide?",
    de: "Frage zur Arbeit, keine passende Anleitung?",
  },
  "handbook-knowledge:guides.ask.text": {
    en: "The AI knows the same guides and prepares the steps. Nothing goes out without your approval.",
    de: "Die KI kennt dieselben Anleitungen und bereitet den Ablauf vor. Es geht nichts raus, ohne dass du es freigibst.",
  },
  "handbook-knowledge:guides.report.title": {
    en: "Is something not working right?",
    de: "Läuft etwas falsch?",
  },
  "handbook-knowledge:guides.report.text": {
    en: "Tell us what went wrong and we will look at it.",
    de: "Sag uns, was schiefgelaufen ist, dann schauen wir es uns an.",
  },
  "handbook-knowledge:guides.report.button": { en: "Report a problem", de: "Problem melden" },
  "handbook-knowledge:guides.reader.breadcrumb": { en: "Guides", de: "Anleitungen" },
  "handbook-knowledge:guides.reader.breadcrumbLabel": { en: "Where you are", de: "Wo du bist" },
  "handbook-knowledge:guides.reader.aiStart": { en: "Start with AI", de: "Mit KI starten" },
  "handbook-knowledge:guides.reader.aiStarted": {
    en: "The AI created a proposal. You review the steps and approve them.",
    de: "Die KI hat einen Vorschlag angelegt. Du prüfst die Schritte und gibst sie frei.",
  },
  "handbook-knowledge:guides.reader.aiFailed": {
    en: "The AI could not create a proposal: {reason}",
    de: "Die KI konnte keinen Vorschlag anlegen: {reason}",
  },
  "handbook-knowledge:guides.reader.doItYourself": {
    en: "Do it yourself: open {screen}",
    de: "Selbst machen: {screen} öffnen",
  },
  "handbook-knowledge:guides.reader.onThisPage": { en: "On this page", de: "Auf dieser Seite" },
  "handbook-knowledge:guides.reader.helpful": {
    en: "Did this help you?",
    de: "Hat dir das geholfen?",
  },
  "handbook-knowledge:guides.reader.yes": { en: "Yes", de: "Ja" },
  "handbook-knowledge:guides.reader.no": { en: "No, report a problem", de: "Nein, Problem melden" },
  "handbook-knowledge:guides.reader.reportPage": {
    en: "Guide: {title}",
    de: "Anleitung: {title}",
  },
  "handbook-knowledge:guides.reader.thanks": {
    en: "Thank you for the feedback.",
    de: "Danke für deine Rückmeldung.",
  },
  "handbook-knowledge:guides.reader.notFound": {
    en: "This guide does not exist.",
    de: "Diese Anleitung gibt es nicht.",
  },
};

export const HELP_PANEL_I18N: Readonly<Record<string, Localized>> = {
  "handbook-knowledge:help.button": { en: "Help for this page", de: "Hilfe zu dieser Seite" },
  "handbook-knowledge:help.title": { en: "Help for “{title}”", de: "Hilfe zu „{title}“" },
  "handbook-knowledge:help.titleFallback": { en: "Help", de: "Hilfe" },
  "handbook-knowledge:help.close": { en: "Close help", de: "Hilfe schließen" },
  "handbook-knowledge:help.morePage": { en: "More about this page", de: "Mehr zu dieser Seite" },
  "handbook-knowledge:help.guidesHeading": {
    en: "Guides that start here",
    de: "Anleitungen, die hier anfangen",
  },
  "handbook-knowledge:help.noGuides": {
    en: "There is no guide for this page yet.",
    de: "Zu dieser Seite gibt es noch keine Anleitung.",
  },
  "handbook-knowledge:help.aiPrepares": { en: "AI prepares", de: "KI bereitet vor" },
  "handbook-knowledge:help.allGuides": { en: "All guides", de: "Alle Anleitungen" },
  "handbook-knowledge:help.reportProblem": {
    en: "Report a problem on this page",
    de: "Problem auf dieser Seite melden",
  },
};
