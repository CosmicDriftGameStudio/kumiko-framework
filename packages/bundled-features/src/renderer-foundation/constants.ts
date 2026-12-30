// Re-export from template-resolver — same RenderKind domain. Both
// bundles share the enum so plugins (@cosmicdrift/kumiko-bundled-features/renderer-mail-html etc.)
// do not have to import two sources. Taken from the contract, not the barrel:
// the barrel loads delivery, which loads this file, so importing delivery
// first failed on an uninitialized constant.
import type { RenderKind as RenderKindLocal } from "../template-resolver/contract.ts";

// Extension-point name for renderer plugins (@cosmicdrift/kumiko-bundled-features/renderer-mail-html, @cosmicdrift/kumiko-bundled-features/renderer-puppeteer-client, ...).
export const RENDERER_EXTENSION = "renderer" as const;

export {
  CONTENT_FORMATS,
  type ContentFormat,
  RENDER_KINDS,
  type RenderKind,
} from "../template-resolver/contract.ts";

// Preferred plugin per kind when several mounted plugins serve the same kind.
export const DEFAULT_PLUGIN_BY_KIND: Readonly<Record<RenderKindLocal, string>> = {
  mail: "mail-html",
  "document-pdf": "puppeteer",
  "image-snapshot": "puppeteer",
};
