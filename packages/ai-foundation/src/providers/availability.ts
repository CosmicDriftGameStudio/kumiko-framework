// Why a capability (text, transcription, speech) cannot be used for a tenant,
// and the error types that carry the reason from the build path to the
// availability query, so both run the same steps and cannot disagree.

import { UnconfiguredError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { platformSlotById } from "../connections/platform.ts";
import { AiFoundationReasons } from "../reasons.ts";
import { AI_AVAILABILITY_REASONS, type AiAvailabilityReason } from "../web.ts";

export { AI_AVAILABILITY_REASONS, type AiAvailabilityReason };

/** The provider selector or the chosen provider's model is empty. */
export class ModelNotSelectedError extends UnconfiguredError {}
/** The route has neither a tenant key nor a platform key, and the provider needs one. */
export class ProviderKeyMissingError extends UnconfiguredError {}
/** The selected provider id names no mounted plugin, or none is mounted at all. */
export class ProviderNotMountedError extends UnconfiguredError {}

type UnconfiguredDetails = ConstructorParameters<typeof UnconfiguredError>[0];

function unconfiguredDetailsOf(err: UnconfiguredError, fallback: UnconfiguredDetails) {
  const { details } = err;
  if (
    typeof details === "object" &&
    details !== null &&
    "feature" in details &&
    typeof details.feature === "string" &&
    "key" in details &&
    typeof details.key === "string"
  ) {
    const hint = "hint" in details && typeof details.hint === "string" ? details.hint : undefined;
    return { feature: details.feature, key: details.key, ...(hint !== undefined && { hint }) };
  }
  return fallback;
}

/** Keeps the plugin's own feature and key, so the tenant still sees which setting is empty. */
export function asModelNotSelected(
  err: UnconfiguredError,
  fallback: UnconfiguredDetails,
): ModelNotSelectedError {
  return new ModelNotSelectedError(unconfiguredDetailsOf(err, fallback), { cause: err });
}

export function unprocessableReasonOf(err: UnprocessableError): unknown {
  const { details } = err;
  return typeof details === "object" && details !== null && "reason" in details
    ? details.reason
    : undefined;
}

/** undefined = not a tenant gap, the caller must rethrow. */
export function availabilityReasonOf(err: unknown): AiAvailabilityReason | undefined {
  if (err instanceof ModelNotSelectedError) return "noModelSelected";
  if (err instanceof ProviderKeyMissingError) return "noKey";
  if (err instanceof ProviderNotMountedError) return "noProviderCapable";
  if (!(err instanceof UnprocessableError)) return undefined;
  switch (unprocessableReasonOf(err)) {
    case AiFoundationReasons.modelNotAllowedOnPlatformKey:
      return "modelNotAllowed";
    case AiFoundationReasons.euZdrEndpointNotAllowed:
    case AiFoundationReasons.euZdrRequestNotRoutable:
      return "euZdrBlocked";
    case AiFoundationReasons.unknownProvider:
      return isKnownPlatformSlot(err) ? "noKey" : "notConfigured";
    default:
      return "notConfigured";
  }
}

// A typo or removed slot also resolves to unknownProvider; only an existing slot is missing its key.
function isKnownPlatformSlot(err: UnprocessableError): boolean {
  const { details } = err;
  return (
    typeof details === "object" &&
    details !== null &&
    "providerId" in details &&
    typeof details.providerId === "string" &&
    platformSlotById(details.providerId) !== undefined
  );
}
