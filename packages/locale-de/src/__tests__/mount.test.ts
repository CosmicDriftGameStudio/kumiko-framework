import { describe, expect, test } from "bun:test";
import { localeDe } from "../index";
import { localeDeOnDemandClient } from "../on-demand";
import { localeDeBundle } from "../strings";
import { localeDeClient } from "../web";

describe("localeDe mount", () => {
  test("client plugin exposes German Save", () => {
    expect(localeDeClient().translations["de"]["kumiko.actions.save"]).toBe("Speichern");
  });

  test("server feature registers de translations without throwing", () => {
    const feature = localeDe();
    expect(feature.name).toBe("locale-de");
    expect(feature.translations?.["kumiko.actions.save"]?.["de"]).toBe("Speichern");
    expect(localeDeBundle["auth.mail.reset.button"]).toBe("Neues Passwort festlegen");
  });

  test("the on-demand client loads the same texts as the eager client", async () => {
    for (const address of ["informal", "formal"] as const) {
      const loaded = await localeDeOnDemandClient({ address }).lazyTranslations.de();
      expect(loaded).toEqual(localeDeClient({ address }).translations);
    }
  });
});
