// A screen names its custom components by string; without the owning client plugin the
// generated app shows "... not registered" instead of e.g. the password form on /profile.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { scaffoldForDescribe } from "./_scaffolded-app";

const scaffolded = scaffoldForDescribe();

function componentsNamedIn(value: unknown): string[] {
  if (typeof value !== "object" || value === null) return [];
  const own =
    "__component" in value && typeof value.__component === "string" ? [value.__component] : [];
  return [...own, ...Object.values(value).flatMap(componentsNamedIn)];
}

async function componentsRegisteredBy(client: string): Promise<string[]> {
  const registered: string[] = [];
  for (const [, names = "", specifier = ""] of client.matchAll(
    /import \{([^}]+)\} from "(@cosmicdrift\/[^"]+\/web)"/g,
  )) {
    const plugins = (await import(specifier)) as Record<string, () => Record<string, object>>;
    for (const name of names.split(",").map((part) => part.trim())) {
      if (!name.endsWith("Client") || !client.includes(`${name}()`)) continue;
      const { components, columnRenderers, extensionSectionComponents } = plugins[name]?.() ?? {};
      registered.push(
        ...Object.keys({ ...components, ...columnRenderers, ...extensionSectionComponents }),
      );
    }
  }
  return registered;
}

test("a --yes app registers every component its screens name", async () => {
  const { APP_FEATURES } = (await import(join(scaffolded.appDir, "src/run-config.ts"))) as {
    APP_FEATURES: readonly FeatureDefinition[];
  };
  const features = composeFeatures([...APP_FEATURES], { includeBundled: true });
  const named = componentsNamedIn(features.map(({ screens }) => screens));
  expect(named).toContain("UserProfileChangePasswordSection");

  const client = readFileSync(join(scaffolded.appDir, "src/client.tsx"), "utf8");
  const registered = await componentsRegisteredBy(client);
  expect(named.filter((component) => !registered.includes(component))).toEqual([]);
});
