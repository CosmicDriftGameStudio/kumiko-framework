// Maps whatever stopped a connection (resolution or live listing) to one of the fixed reasons the
// screens explain in plain language, so no raw message, and never a key, reaches the list.

import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { BlockedHostError, HostResolutionError } from "@cosmicdrift/kumiko-framework/http";
import { ProviderKeyMissingError, unprocessableReasonOf } from "../providers/availability.ts";
import { ModelListingHttpError } from "../providers/model-listing-error.ts";
import { AiFoundationReasons } from "../reasons.ts";
import type { ConnectionErrorReason } from "../web.ts";

const REJECTED_KEY_STATUSES: readonly number[] = [401, 403];

function isNetworkFailure(err: unknown): boolean {
  if (err instanceof BlockedHostError || err instanceof HostResolutionError) return true;
  // fetch rejects with a TypeError on connection failures; the timeout signal with a TimeoutError.
  return err instanceof TypeError || (err instanceof Error && isAbortName(err.name));
}

function isAbortName(name: string): boolean {
  return name === "TimeoutError" || name === "AbortError";
}

export function connectionErrorReasonOf(err: unknown): ConnectionErrorReason {
  if (err instanceof UnprocessableError) {
    switch (unprocessableReasonOf(err)) {
      case AiFoundationReasons.euZdrEndpointNotAllowed:
      case AiFoundationReasons.euZdrRequestNotRoutable:
        return "euZdrEndpointNotAllowed";
      case AiFoundationReasons.unknownProvider:
        return "keyMissing";
      case AiFoundationReasons.endpointInvalid:
      case AiFoundationReasons.endpointNotPublic:
        return "endpointInvalid";
      default:
        return "listingFailed";
    }
  }
  if (err instanceof ProviderKeyMissingError) return "keyMissing";
  if (err instanceof ModelListingHttpError) {
    return REJECTED_KEY_STATUSES.includes(err.status) ? "keyRejected" : "listingFailed";
  }
  return isNetworkFailure(err) ? "unreachable" : "listingFailed";
}
