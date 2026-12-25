// @runtime client
import {
  type AiAvailabilityReason,
  CONNECTIONS_SCREEN_ID,
  PLATFORM_SCREEN_ID,
  PLATFORM_STANDARD_MODELS_SCREEN_ID,
  STANDARD_MODELS_SCREEN_ID,
} from "@cosmicdrift/kumiko-ai-foundation/web";

/** Only the platform screen fixes these, so a tenant admin is told the operator must; every other reason is a model choice. */
const PLATFORM_SCREEN_REASONS: readonly AiAvailabilityReason[] = ["noKey", "euZdrBlocked"];

/** Only an explicit false: an answer without the flag keeps the platform wording. */
function isOwnConnectionFault(
  reason: AiAvailabilityReason,
  isPlatform: boolean | undefined,
): boolean {
  return isPlatform === false && PLATFORM_SCREEN_REASONS.includes(reason);
}

/** No connection yet: the model screens would offer an empty list. */
function lacksConnection(
  reason: AiAvailabilityReason,
  hasConnection: boolean | undefined,
): boolean {
  return reason === "noModelSelected" && hasConnection === false;
}

export type SetupTarget = {
  readonly screenId: string;
  readonly labelKey: string;
};

export function setupTargetFor(
  roles: readonly string[] | undefined,
  reason: AiAvailabilityReason | undefined,
  isPlatform?: boolean,
  hasConnection?: boolean,
): SetupTarget | null {
  const isAdmin = roles?.includes("SystemAdmin") || roles?.includes("TenantAdmin");
  if (
    isAdmin &&
    reason !== undefined &&
    (isOwnConnectionFault(reason, isPlatform) || lacksConnection(reason, hasConnection))
  ) {
    return { screenId: CONNECTIONS_SCREEN_ID, labelKey: "ai-agent:ui.setupOpenConnections" };
  }
  if (roles?.includes("SystemAdmin")) {
    if (reason !== undefined && PLATFORM_SCREEN_REASONS.includes(reason)) {
      return { screenId: PLATFORM_SCREEN_ID, labelKey: "ai-agent:ui.setupOpenPlatform" };
    }
    return {
      screenId: PLATFORM_STANDARD_MODELS_SCREEN_ID,
      labelKey: "ai-agent:ui.setupOpenPlatformStandardModels",
    };
  }
  if (roles?.includes("TenantAdmin")) {
    return { screenId: STANDARD_MODELS_SCREEN_ID, labelKey: "ai-agent:ui.setupOpenStandardModels" };
  }
  return null;
}

export function setupReasonKey(
  reason: AiAvailabilityReason,
  isSystemAdmin: boolean,
  isPlatform?: boolean,
  hasConnection?: boolean,
): string {
  if (lacksConnection(reason, hasConnection)) return "ai-agent:ui.setupReason.noConnection";
  if (isOwnConnectionFault(reason, isPlatform)) return `ai-agent:ui.setupReasonOwn.${reason}`;
  return !isSystemAdmin && PLATFORM_SCREEN_REASONS.includes(reason)
    ? `ai-agent:ui.setupReasonOperator.${reason}`
    : `ai-agent:ui.setupReason.${reason}`;
}
