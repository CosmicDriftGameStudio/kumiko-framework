import {
  type ExtraRouteDefinition,
  type SignatureExtraRouteDeps,
  signatureRoute,
} from "@cosmicdrift/kumiko-framework/api";
import { egress } from "@cosmicdrift/kumiko-framework/http";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-types/identifiers";
import type { Context } from "hono";
import { DeliveryHandlers } from "../delivery/index.ts";
import {
  RATE_LIMIT,
  SCALEWAY_MAIL_FEEDBACK_DEFAULT_PATH,
  SNS_FETCH_TIMEOUT_MS,
} from "./constants.ts";
import { attemptIdOf, mapScalewayEvent, parseScalewayEvent } from "./event-mapping.ts";
import {
  createSnsVerifier,
  isAllowedSubscribeUrl,
  type SnsEnvelope,
  type SnsVerifierOptions,
} from "./sns-verify.ts";

export type ScalewayMailFeedbackRouteOptions = Pick<
  SnsVerifierOptions,
  "topicArns" | "trustedCaPems" | "fetchCertificate" | "now"
> & {
  readonly path?: string;
  /** Requests one sender address may make per minute; defaults to 6000. */
  readonly requestsPerMinutePerIp?: number;
  /** Resolves true when the subscription was confirmed; defaults to a guarded GET. */
  readonly confirmSubscription?: (subscribeUrl: string) => Promise<boolean>;
};

type Verified =
  | { readonly kind: "confirm"; readonly subscribeUrl: string }
  | { readonly kind: "notification"; readonly message: string }
  | { readonly kind: "ignore" };

const log = createFallbackLogger("mail-feedback-scaleway");
const sendExternal = egress({ kind: "external" });

async function confirmViaGet(subscribeUrl: string): Promise<boolean> {
  const response = await sendExternal(subscribeUrl, {
    signal: AbortSignal.timeout(SNS_FETCH_TIMEOUT_MS),
  });
  await response.body?.cancel();
  return response.ok;
}

function toVerified(envelope: SnsEnvelope): Verified {
  if (envelope.Type === "Notification") return { kind: "notification", message: envelope.Message };
  if (envelope.Type === "SubscriptionConfirmation") {
    // Part of the signed string, so verify() has already rejected a missing one.
    const subscribeUrl = envelope.SubscribeURL ?? "";
    if (!isAllowedSubscribeUrl(subscribeUrl)) throw new Error("sns rejected: subscribe url");
    return { kind: "confirm", subscribeUrl };
  }
  return { kind: "ignore" };
}

function failure(c: Context, status: 500 | 503, code: string): Response {
  return c.json({ error: { code, message: "temporarily unavailable" } }, status);
}

/**
 * Takes the delivery events Scaleway Transactional Email publishes through "Topics and Events".
 * Mount via `extraRoutes: createScalewayMailFeedbackRoutes({ topicArns: [...] })`.
 */
export function createScalewayMailFeedbackRoutes(
  options: ScalewayMailFeedbackRouteOptions,
): readonly ExtraRouteDefinition[] {
  if (options.topicArns.length === 0) {
    throw new Error("mail-feedback-scaleway: topicArns must list at least one topic");
  }
  const verifyEnvelope = createSnsVerifier(options);
  const confirm = options.confirmSubscription ?? confirmViaGet;
  let withoutAttemptId = 0;

  async function handleNotification(
    c: Context,
    message: string,
    deps: SignatureExtraRouteDeps,
  ): Promise<Response> {
    const parse = parseScalewayEvent(message);
    if (parse.kind === "unreadable") {
      log.warn("mail feedback event unreadable", { problems: parse.problems });
      return c.json({ status: "ignored" }, 200);
    }
    const event = parse.event;
    const mapping = mapScalewayEvent(event);
    if (mapping === undefined) return c.json({ status: "ignored" }, 200);
    const deliveryAttemptId = attemptIdOf(event);
    if (deliveryAttemptId === undefined) {
      withoutAttemptId += 1;
      log.info("mail feedback without attempt id", { count: withoutAttemptId });
      return c.json({ status: "ignored" }, 200);
    }
    const result = await deps.dispatchSystemWrite({
      handlerQn: DeliveryHandlers.recordMailFeedback,
      tenantId: SYSTEM_TENANT_ID,
      payload: {
        deliveryAttemptId,
        outcome: mapping.outcome,
        blocksAddress: mapping.blocksAddress,
        providerEventId: event.id,
      },
    });
    if (!result.isSuccess) return failure(c, 500, "mail_feedback_processing_failed");
    return c.json({ status: "recorded" }, 200);
  }

  return [
    signatureRoute<Verified>({
      method: "POST",
      path: options.path ?? SCALEWAY_MAIL_FEEDBACK_DEFAULT_PATH,
      entry: "signature",
      rateLimit: { ...RATE_LIMIT, limit: options.requestsPerMinutePerIp ?? RATE_LIMIT.limit },
      verify: async ({ rawBody }) => toVerified(await verifyEnvelope(rawBody)),
      handler: async (c, verified, deps) => {
        if (verified.kind === "ignore") return c.json({ status: "ignored" }, 200);
        if (verified.kind === "notification") {
          return handleNotification(c, verified.message, deps);
        }
        try {
          if (await confirm(verified.subscribeUrl)) return c.json({ status: "confirmed" }, 200);
        } catch {
          // Falls through to the 503: Scaleway repeats the confirmation.
        }
        return failure(c, 503, "mail_feedback_confirmation_failed");
      },
    }),
  ];
}
