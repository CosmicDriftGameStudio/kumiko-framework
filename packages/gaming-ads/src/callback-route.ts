import { ExtraRouteRejection } from "@cosmicdrift/kumiko-framework/api";
import { parseTenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import type { SignatureRouteDefinition } from "@cosmicdrift/kumiko-types/signature-route";
import * as z from "zod";
import { createAdmobSsvVerifier } from "./admob-ssv.ts";
import { AdRewardFailureReasons, AdRewardHandlers } from "./constants.ts";
import { ConfirmOutcomes } from "./handlers/confirm-claim.write.ts";
import { adUnitSuffix, type ResolvedAdRewardOptions } from "./options.ts";

const log = createFallbackLogger("ad-reward");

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
export function readSignedCallbackParams(signedContent: string): Map<string, string> | undefined {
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

const confirmDataSchema = z.object({
  outcome: z.enum(ConfirmOutcomes),
  placement: z.string().optional(),
});

const rejectedWriteSchema = z.object({
  reason: z.literal(AdRewardFailureReasons.rewardWriteRejected),
  handler: z.string(),
  cause: z.string(),
});

/** Why a callback with a valid signature credited nothing; a repeat of a credited one is no loss. */
function logLostReward(reason: string, details: Record<string, unknown> = {}) {
  log.error("Verified AdMob SSV callback credited nothing", { reason, ...details });
}

type ClaimReference = { readonly tenantId: string; readonly claimId: string };

type VerifiedCallback =
  | { readonly kind: "ping" }
  | { readonly kind: "unusable" }
  | {
      readonly kind: "claim";
      readonly claim: ClaimReference;
      readonly userId: string;
      readonly transactionId: string;
      readonly adUnit: string;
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
 * `verify()` checks Google's signature over the raw query (`rawUrl`) and the ad unit before the
 * handler can dispatch anything: a forged or foreign callback ends in 403, unavailable verifier
 * keys in 503 with Retry-After.
 */
export function createCallbackRoute(
  resolved: ResolvedAdRewardOptions,
): SignatureRouteDefinition<VerifiedCallback> {
  const ownAdUnits = new Set(
    [...resolved.placements.values()].flatMap((placement) => [...placement.adUnitSuffixes]),
  );
  const verifier = createAdmobSsvVerifier({
    fetchVerifierKeys: resolved.fetchVerifierKeys,
  });
  return {
    method: "GET",
    path: resolved.callbackPath,
    systemDispatch: {
      reason: "a callback Google signed confirms the claim it names",
      allow: [AdRewardHandlers.confirmClaim],
    },
    rateLimit: {
      per: "ip+handler",
      limit: resolved.callbackRateLimitPerMinute,
      windowSeconds: 60,
    },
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
      const search = readSignedCallbackParams(result.signedContent);
      if (search === undefined) {
        logLostReward("ambiguous-parameters");
        throw new ExtraRouteRejection(403, { error: { code: "ad_reward_ambiguous_callback" } });
      }
      const adUnit = adUnitSuffix(search.get("ad_unit") ?? "");
      // The AdMob console's test ping carries neither; an own ad unit without them is a lost reward.
      const carriesNeither = !search.has("user_id") && !search.has("custom_data");
      if (carriesNeither && !ownAdUnits.has(adUnit)) return { kind: "ping" };

      // Any AdMob publisher can produce validly signed callbacks, so only our own ad units may credit users.
      if (!ownAdUnits.has(adUnit)) {
        logLostReward("foreign-ad-unit", { adUnit });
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
        adUnit,
      };
    },
    handler: async (_c, verified, deps) => {
      if (verified.kind === "ping") return emptyResponse(200);
      if (verified.kind === "unusable") {
        // Retrying cannot fix a callback we cannot read.
        logLostReward("unreadable-user-or-custom-data");
        return emptyResponse(200);
      }
      const result = await deps.dispatch.write(
        AdRewardHandlers.confirmClaim,
        {
          claimId: verified.claim.claimId,
          userId: verified.userId,
          transactionId: verified.transactionId,
          adUnit: verified.adUnit,
        },
        { as: "system", tenantId: verified.claim.tenantId },
      );
      // Google retries on any non-2xx: only a real failure may ask for that.
      if (!result.isSuccess) {
        const rejectedWrite = rejectedWriteSchema.safeParse(result.error.details);
        if (rejectedWrite.success) {
          const { handler, cause } = rejectedWrite.data;
          logLostReward("reward-write-rejected", {
            handler,
            cause,
            message: result.error.message,
            adUnit: verified.adUnit,
          });
        } else {
          logLostReward("confirm-failed", { code: result.error.code, adUnit: verified.adUnit });
        }
        return emptyResponse(500);
      }
      const { outcome, placement } = confirmDataSchema.parse(result.data);
      if (outcome !== ConfirmOutcomes.confirmed && outcome !== ConfirmOutcomes.duplicate) {
        logLostReward(outcome, { placement, adUnit: verified.adUnit });
      }
      return emptyResponse(200);
    },
  };
}
