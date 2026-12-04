import { createHandbookKnowledgeFeature } from "@cosmicdrift/kumiko-bundled-features/handbook-knowledge";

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

export const handbookKnowledgeFeature = createHandbookKnowledgeFeature({
  pages: handbook,
  access: { roles: ["User"] },
  publicPath: "/handbuch",
  // i18n keys the app translates; the guides screen shows them as search chips.
  exampleSearches: ["handbook.example.add-tenant"],
  // Guides get a report button that opens this screen with the guide as `page`.
  reportScreen: "helpdesk:screen:report",
});
