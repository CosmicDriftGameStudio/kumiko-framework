import { aiAgentClient } from "@cosmicdrift/kumiko-ai-agent/web";
import { emailPasswordClient } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/web";
import { localeDeClient } from "@cosmicdrift/kumiko-locale-de/web";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";

export function fieldServiceClientFeatures(): readonly ClientFeatureDefinition[] {
  return [localeDeClient(), emailPasswordClient(), aiAgentClient()];
}
