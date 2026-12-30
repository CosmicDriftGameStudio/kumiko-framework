import { createHandbookKnowledgeFeature } from "@cosmicdrift/kumiko-bundled-features/handbook-knowledge";
import { HelpdeskScreens } from "@cosmicdrift/kumiko-bundled-features/helpdesk";

// In an app this object is the output of `kumiko handbuch knowledge <config> --out <file>`.
const handbook = {
  defaultLocale: "en",
  locales: {
    en: [
      {
        id: "prozess-add-tenant",
        kind: "process" as const,
        title: "Add a tenant",
        questions: ["How do I add a tenant?"],
        screens: ["lease-detail"],
        bodyMd:
          "Open the [lease](../masken/lease-detail.md), choose Add tenant.\n\n| Step | Result |\n| --- | --- |\n| Confirm | Tenant added |",
      },
      {
        id: "lease-detail",
        kind: "screen" as const,
        title: "Lease",
        questions: [],
        screens: [],
        bodyMd: "The lease screen shows tenants, rent and documents.",
      },
    ],
    de: [
      {
        id: "prozess-add-tenant",
        kind: "process" as const,
        title: "Mieter hinzufügen",
        questions: ["Wie füge ich einen Mieter hinzu?"],
        screens: [],
        bodyMd: "Vertrag öffnen, Mieter hinzufügen wählen und die Änderung bestätigen.",
      },
    ],
  },
};

// #region mount
export const handbookKnowledgeFeature = createHandbookKnowledgeFeature({
  pages: handbook, // the JSON from `kumiko handbuch knowledge`
  access: { roles: ["User"] }, // gates the AI tools
  readerAccess: { roles: ["User", "Reader"] }, // gates catalog, page HTML and the guides screen
  publicPath: "/handbuch", // links of the public handbook
  exampleSearches: ["handbook.example.add-tenant"], // i18n keys, you write the texts
  reportScreen: HelpdeskScreens.report, // enables the report buttons
});
// #endregion mount
