import { type ProbeContext, ProbeFailure } from "@cosmicdrift/kumiko-framework/engine";
import type { FetchedListing } from "../connections/catalog.ts";
import { connectionErrorReasonKey } from "../connections/screens.ts";

export type ReadListing = Exclude<FetchedListing, { readonly status: "error" }>;

// The provider's message can name hosts or paths, so it only reaches the server log; the run
// stores the fixed wording of the error reason.
export function throwOnListingError(ctx: ProbeContext, listing: FetchedListing): ReadListing {
  if (listing.status !== "error") return listing;
  ctx.obs.log.warn("ai connection probe failed", {
    reason: listing.errorReason,
    error: listing.error,
  });
  throw new ProbeFailure({ key: connectionErrorReasonKey(listing.errorReason) });
}
