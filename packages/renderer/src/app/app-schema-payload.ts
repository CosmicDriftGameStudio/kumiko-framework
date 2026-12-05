import type { AppSchema } from "./feature-schema.ts";

// Mirrors framework's api-constants Routes.schema, same pattern as
// dispatcher-live's PATH_* constants — the one place that spells out the
// wire path both sides agree on.
export const APP_SCHEMA_API_PATH = "/api/schema";

function isFeatureSchemaPayload(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  if (!("featureName" in value) || typeof value.featureName !== "string") return false;
  return "screens" in value && Array.isArray(value.screens);
}

export function isAppSchemaPayload(value: unknown): value is AppSchema {
  if (typeof value !== "object" || value === null) return false;
  if (!("features" in value) || !Array.isArray(value.features)) return false;
  return value.features.every((feature: unknown) => isFeatureSchemaPayload(feature));
}
