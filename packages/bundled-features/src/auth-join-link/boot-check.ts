import { bootRuleError, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { AUTH_EMAIL_PASSWORD_FEATURE, inviteRolePolicyOf } from "../auth-email-password/index.ts";
import { AUTH_JOIN_LINK_BOOT_RULES } from "./boot-rules.ts";

export function assertInviteIsMounted(features: readonly FeatureDefinition[]): void {
  const auth = features.find((feature) => feature.name === AUTH_EMAIL_PASSWORD_FEATURE);
  if (!inviteRolePolicyOf(auth)) {
    throw bootRuleError(AUTH_JOIN_LINK_BOOT_RULES.inviteNotMounted, {
      message:
        '[auth-join-link] auth-email-password has no `invite` option, so "let in" could not send an invitation',
    });
  }
}
