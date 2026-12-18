// Free of imports from other features, so a feature that renderer-foundation itself builds on
// (delivery through template-resolver) can ask for a mail renderer without an import cycle.
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";

// Extension-point name for renderer plugins (@cosmicdrift/kumiko-bundled-features/renderer-mail-html, @cosmicdrift/kumiko-bundled-features/renderer-puppeteer-client, ...).
export const RENDERER_EXTENSION = "renderer" as const;

export function hasMailRenderer(registry: Registry): boolean {
  return registry.getExtensionUsages(RENDERER_EXTENSION).some(({ options }) => {
    const kinds = isPlainObject(options) ? options["kinds"] : undefined;
    return Array.isArray(kinds) && kinds.includes("mail");
  });
}
