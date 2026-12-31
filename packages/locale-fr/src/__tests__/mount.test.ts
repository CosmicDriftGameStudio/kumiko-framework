import { describe, expect, test } from "bun:test";
import { localeFr } from "../index";
import { localeFrOnDemandClient } from "../on-demand";
import { localeFrBundle } from "../strings";
import { localeFrClient } from "../web";

describe("localeFr mount", () => {
  test("client plugin exposes French Save", () => {
    expect(localeFrClient().translations["fr"]["kumiko.actions.save"]).toBe("Enregistrer");
  });

  test("server feature registers fr translations without throwing", () => {
    const feature = localeFr();
    expect(feature.name).toBe("locale-fr");
    expect(feature.translations?.["kumiko.actions.save"]?.["fr"]).toBe("Enregistrer");
    expect(localeFrBundle["auth.mail.reset.button"]).toBe("Définir le mot de passe");
  });

  test("the on-demand client loads the same texts as the eager client", async () => {
    const loaded = await localeFrOnDemandClient().lazyTranslations.fr();
    expect(loaded).toEqual(localeFrClient().translations);
  });
});
