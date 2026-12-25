import { AiFoundationReasons, unprocessableReasonOf } from "@cosmicdrift/kumiko-ai-foundation";
import { UnconfiguredError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";

// Reasons that mean "this tenant's AI wiring points at nothing usable yet". Any other 422 is a real failure.
const TENANT_SETUP_GAP_REASONS: ReadonlySet<string> = new Set([
  AiFoundationReasons.unknownProvider,
  AiFoundationReasons.unknownModel,
  AiFoundationReasons.modelNotAllowedOnPlatformKey,
  AiFoundationReasons.euZdrEndpointNotAllowed,
  AiFoundationReasons.euZdrRequestNotRoutable,
  AiFoundationReasons.endpointInvalid,
]);

export function isTenantSetupGap(error: unknown): boolean {
  if (error instanceof UnconfiguredError) return true;
  if (!(error instanceof UnprocessableError)) return false;
  const reason = unprocessableReasonOf(error);
  return typeof reason === "string" && TENANT_SETUP_GAP_REASONS.has(reason);
}

export function isStreamingNotSupported(error: unknown): boolean {
  return (
    error instanceof UnprocessableError &&
    unprocessableReasonOf(error) === AiFoundationReasons.streamingNotSupported
  );
}
