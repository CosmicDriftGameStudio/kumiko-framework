// Client keys of the help panel. Register with translationsByLocaleFromKeys(HELP_PANEL_I18N)
// merged into the handbook-knowledge client translations (and r.translations on the server).

type LocalizedString = { readonly en: string; readonly de: string };

export const HELP_PANEL_I18N: Readonly<Record<string, LocalizedString>> = {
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
