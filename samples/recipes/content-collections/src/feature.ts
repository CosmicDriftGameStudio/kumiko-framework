import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

// The nav group the collection hangs under.
export const appFeature = defineFeature("support", (r) => {
  r.translations({
    keys: {
      "support:nav.content": { en: "Content" },
      "support:nav.snippets": { en: "Snippets" },
    },
  });
  r.nav({ id: "content", label: "support:nav.content" });
});

export const snippetsFeature = createTemplateResolverFeature({
  collections: [
    {
      id: "snippets",
      kind: "text-block",
      access: { roles: ["Admin", "Editor"] },
      nav: { label: "support:nav.snippets", parent: "support:nav:content" },
      contentFormat: "document",
    },
  ],
});
