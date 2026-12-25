import { describe, expect, test } from "bun:test";
import { PROMPT_ADMIN_AUTHOR_CELL_COMPONENT, PROMPT_STORE_FEATURE } from "../../constants.ts";
import { promptStoreClient } from "../client-plugin.ts";
import { defaultTranslations } from "../i18n.ts";

describe("promptStoreClient", () => {
  test("carries the feature name, default translations, and the author cell renderer", () => {
    const def = promptStoreClient();
    expect(def.name).toBe(PROMPT_STORE_FEATURE);
    expect(def.translations).toEqual(defaultTranslations);
    expect(Object.keys(def.columnRenderers ?? {})).toEqual([PROMPT_ADMIN_AUTHOR_CELL_COMPONENT]);
  });

  test("merges caller-supplied translations over the defaults", () => {
    const def = promptStoreClient({
      translations: { en: { "prompt-store.admin.col.key": "Custom Key" } },
    });
    expect(def.translations?.["en"]?.["prompt-store.admin.col.key"]).toBe("Custom Key");
    expect(def.translations?.["en"]?.["prompt-store.admin.col.revision"]).toBe(
      defaultTranslations["en"]?.["prompt-store.admin.col.revision"],
    );
  });

  test("list and history revision columns carry distinct labels in every locale", () => {
    const translations = promptStoreClient().translations ?? {};
    for (const locale of ["en", "de", "es"] as const) {
      const bundle = translations[locale];
      const active = bundle?.["prompt-store.admin.col.activeRevision"];
      const history = bundle?.["prompt-store.admin.col.revision"];
      expect(active).toBeTruthy();
      expect(history).toBeTruthy();
      expect(active).not.toBe(history);
    }
  });
});
