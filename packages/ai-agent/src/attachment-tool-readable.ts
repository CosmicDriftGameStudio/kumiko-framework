import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { TEMPLATE_IMPORT_FEATURE_NAME } from "./template-import/constants.ts";

// ponytail: extension point only once a second feature reads attachments through a tool.
export function listToolReadableMimeTypes(registry: Registry): readonly string[] {
  return registry.features.has(TEMPLATE_IMPORT_FEATURE_NAME) ? ["application/pdf"] : [];
}
