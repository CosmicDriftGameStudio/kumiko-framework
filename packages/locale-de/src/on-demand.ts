// @runtime client
import { formalLocaleTag } from "@cosmicdrift/kumiko-framework/ui-types";
import type { GermanAddress } from "./formal";

const GERMAN = "de" as const;
const GERMAN_FORMAL = formalLocaleTag(GERMAN);

function germanLoader(address: GermanAddress) {
  return () =>
    import("./formal").then((m) => ({
      [GERMAN]: m.germanBundleFor(address),
      [GERMAN_FORMAL]: m.localeDeFormalOverrides,
    }));
}

// Module-level: the provider runs each loader once, keyed by its identity.
const LAZY_TRANSLATIONS = {
  informal: { [GERMAN]: germanLoader("informal") },
  formal: { [GERMAN]: germanLoader("formal") },
};

export function localeDeOnDemandClient(options?: { readonly address?: GermanAddress }): {
  readonly name: "locale-de";
  readonly lazyTranslations: (typeof LAZY_TRANSLATIONS)[GermanAddress];
} {
  return {
    name: "locale-de",
    lazyTranslations: LAZY_TRANSLATIONS[options?.address ?? "informal"],
  };
}
