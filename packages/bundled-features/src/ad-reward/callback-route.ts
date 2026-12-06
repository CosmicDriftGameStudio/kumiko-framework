import {
  type ExtraRouteDefinition,
  ExtraRouteRejection,
  signatureRoute,
} from "@cosmicdrift/kumiko-framework/api";
import { parseTenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import * as z from "zod";
import { createAdmobSsvVerifier } from "./admob-ssv.ts";
import { AdRewardHandlers } from "./constants.ts";
import { type AdRewardOptions, adUnitSuffix, resolveAdRewardOptions } from "./options.ts";

const log = createFallbackLogger("ad-reward");

const ROUTE_RATE_LIMIT = { per: "ip+handler", limit: 100, windowSeconds: 60 } as const;
const KEYS_UNAVAILABLE_RETRY_AFTER_SECONDS = 60;

const plainValue = z.string().regex(/^[^=&]+$/);

const callbackParamsSchema = z.object({
  transaction_id: plainValue,
  user_id: plainValue,
  ad_unit: plainValue,
  custom_data: z.string().min(1),
});

/**
 * Splits the signed content at `&` and the first `=` of each part. A repeated key or a part
 * without a name is ambiguous and yields undefined: the signature covers the decoded text, so
 * an encoded `&` inside a value would otherwise let two readers see different parameters.
 */
function parseSignedContent(signedContent: string): Map<string, string> | undefined {
  const params = new Map<string, string>();
  for (const part of signedContent.split("&")) {
    const separator = part.indexOf("=");
    if (separator < 1) return undefined;
    const name = part.slice(0, separator);
    if (params.has(name)) return undefined;
    params.set(name, part.slice(separator + 1));
  }
  return params;
}

const claimIdSchema = z.uuid();

type ClaimReference = { readonly tenantId: string; readonly claimId: string };

type VerifiedCallback =
  | { readonly kind: "ping" }
  | { readonly kind: "unusable" }
  | {
      readonly kind: "claim";
      readonly claim: ClaimReference;
      readonly userId: string;
      readonly transactionId: string;
    };

/** custom_data is `<tenantId>:<claimId>`, the string start-claim hands out. */
function parseCustomData(customData: string): ClaimReference | undefined {
  const separator = customData.indexOf(":");
  if (separator === -1) return undefined;
  const tenantId = parseTenantId(customData.slice(0, separator));
  const claimId = claimIdSchema.safeParse(customData.slice(separator + 1));
  if (tenantId === null || !claimId.success) return undefined;
  return { tenantId, claimId: claimId.data };
}

const emptyResponse = (status: 200 | 500) => new Response(null, { status });

/**
 * Mount with the app's `extraRoutes`. `verify()` checks Google's signature over the raw query
 * (`rawUrl`) and the ad unit before the handler can dispatch anything: a forged or foreign
 * callback ends in 403, unavailable verifier keys in 503 with Retry-After.
 */
export function createAdRewardCallbackRoute(options: AdRewardOptions): ExtraRouteDefinition {
  const resolved = resolveAdRewardOptions(options);
  const verifier = createAdmobSsvVerifier({
    keysUrl: resolved.verifierKeysUrl,
    fetchVerifierKeys: resolved.fetchVerifierKeys,
  });
  return signatureRoute<VerifiedCallback>({
    method: "GET",
    path: resolved.callbackPath,
    entry: "signature",
    rateLimit: ROUTE_RATE_LIMIT,
    verify: async ({ rawUrl }) => {
      const result = await verifier.verifyRequest(rawUrl);
      if (result.verdict === "invalid") {
        log.warn("AdMob SSV callback rejected: invalid signature");
        throw new ExtraRouteRejection(403, { error: { code: "ad_reward_signature_invalid" } });
      }
      if (result.verdict === "keys_unavailable") {
        throw new ExtraRouteRejection(
          503,
          { error: { code: "ad_reward_verifier_keys_unavailable" } },
          undefined,
          { retryAfterSeconds: KEYS_UNAVAILABLE_RETRY_AFTER_SECONDS },
        );
      }

      // Only the signed content is read: the raw URL may split parameters differently than it was signed.
      const search = parseSignedContent(result.signedContent);
      if (search === undefined) {
        log.warn("AdMob SSV callback with ambiguous parameters");
        throw new ExtraRouteRejection(403, { error: { code: "ad_reward_ambiguous_callback" } });
      }
      // The AdMob console's test ping carries neither; nothing to store.
      if (!search.has("user_id") && !search.has("custom_data")) return { kind: "ping" };

      // Any AdMob publisher can produce validly signed callbacks, so only our own ad units may credit users.
      if (!resolved.adUnitSuffixes.has(adUnitSuffix(search.get("ad_unit") ?? ""))) {
        log.warn("AdMob SSV callback for a foreign ad unit", { adUnit: search.get("ad_unit") });
        throw new ExtraRouteRejection(403, { error: { code: "ad_reward_foreign_ad_unit" } });
      }

      const params = callbackParamsSchema.safeParse(Object.fromEntries(search));
      const claim = params.success ? parseCustomData(params.data.custom_data) : undefined;
      if (!params.success || claim === undefined) return { kind: "unusable" };
      return {
        kind: "claim",
        claim,
        userId: params.data.user_id,
        transactionId: params.data.transaction_id,
      };
    },
    handler: async (_c, verified, deps) => {
      if (verified.kind === "ping") return emptyResponse(200);
      if (verified.kind === "unusable") {
        // Retrying cannot fix a callback we cannot read.
        log.warn("AdMob SSV callback with unusable user_id/custom_data");
        return emptyResponse(200);
      }
      const result = await deps.dispatchSystemWrite({
        handlerQn: AdRewardHandlers.confirmClaim,
        tenantId: verified.claim.tenantId,
        payload: {
          claimId: verified.claim.claimId,
          userId: verified.userId,
          transactionId: verified.transactionId,
        },
      });
      // Google retries on any non-2xx: only a real failure may ask for that.
      if (!result.isSuccess) {
        log.error("AdMob SSV callback failed to confirm", { code: result.error.code });
        return emptyResponse(500);
      }
      return emptyResponse(200);
    },
  });
}
