import { ExtraRouteRejection } from "@cosmicdrift/kumiko-framework/api";
import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createSystemUser,
  defineFeature,
  type FeatureRegistrar,
  type HandlerContext,
  type SessionUser,
  SYSTEM_ROLE,
  type WriteEvent,
  type WriteHandlerDef,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";
import type { SignatureRouteDispatch } from "@cosmicdrift/kumiko-types/signature-route";
import * as z from "zod";
import { appleStoreKey } from "./apple.ts";
import type { AppleNotification } from "./apple-notifications.ts";
import { catalogProductOf } from "./catalog.ts";
import type { GoogleVoidedPurchase } from "./google.ts";
import { createGooglePushCheck, type GooglePushVerification } from "./google-push.ts";
import {
  type Credit,
  type CreditBy,
  type CreditResult,
  createStoreEngine,
  type RedeemOutcome as EngineOutcome,
  type RedeemedPurchase,
  type SentPurchase,
  type StoreEngineOptions,
} from "./payments.ts";
import { once, type StartSetting } from "./settings.ts";
import type { StoreEnvironment, StoreFailureReason, StorePlatform } from "./types.ts";

type ReportedChange = {
  readonly kind: "refunded" | "refund-reversed";
  readonly platform: StorePlatform;
  /** The `storeKey` the purchase was credited under. Google: the purchase token, never store it. */
  readonly storeKey: string;
  /** Apple: transaction id. Google: order id. */
  readonly transactionId: string | undefined;
  /** Google's refund list names neither product nor account. */
  readonly productId: string | undefined;
  readonly accountId: string | undefined;
  /** Apple only. */
  readonly environment: StoreEnvironment | undefined;
};

/** What the store says about a subscription at the time of the report. */
export type RefundedSubscription = {
  /** true: an earlier period was refunded and the subscription runs on, so keep the access. */
  readonly isActive: boolean;
  readonly expiresAtMs: number;
};

/** What the store keys a purchase with, for a game that keeps its own form of receipt. */
export type ReceiptParts = {
  readonly platform: StorePlatform;
  readonly storeKey: string;
  /** Apple: transaction id. Google: order id, undefined when Google names none. */
  readonly transactionId: string | undefined;
};

type ReceiptIds = {
  /** Book under this. It holds Google's purchase token: hand it to the grants, never store it. */
  readonly receipt: string;
  /** Hash of the receipt, as the game grants keep it; safe to store, show and log. */
  readonly purchaseId: string;
};

export type RefundChange = ReportedChange &
  ReceiptIds & {
    /** Set for a refund of a subscription, undefined for a one-time purchase. */
    readonly subscription: RefundedSubscription | undefined;
  };

/** `purchaseToken` and `storeKey` of an Android purchase are secrets as well: never store them. */
export type BookedPurchase = RedeemedPurchase & ReceiptIds;

type WithoutSecrets<Purchase> = Purchase extends unknown
  ? Omit<Purchase, "storeKey" | "purchaseToken">
  : never;

/** What a redeem answers with: safe to pass on to the app, nothing in it holds a purchase token. */
export type ShownPurchase = WithoutSecrets<RedeemedPurchase> & Pick<ReceiptIds, "purchaseId">;

export type RedeemOutcome = EngineOutcome<ShownPurchase>;

/** Runs one of the game's write handlers as the system of the tenant; throws when it fails. */
export type StoreWrite = (handlerQn: string, payload: unknown) => Promise<unknown>;

/**
 * Books the goods through `write`, so the game's own handler needs no system rights. Resolve only
 * once committed: the store is told right after. Book each `receipt` once, throw when it fails.
 */
export type CreditPurchase = (purchase: BookedPurchase, write: StoreWrite) => Promise<CreditResult>;

/** Redeems what the signed-in user's app sent. */
export type Redeem = (
  sent: SentPurchase,
  credit: CreditBy<CreditPurchase>,
) => Promise<RedeemOutcome>;

/** A write handler of the game; `transaction` is set by the store. */
export type RedeemHandlerDefinition<TName extends string, TSchema extends z.ZodType> = Pick<
  WriteHandlerDef,
  "access" | "description" | "agent" | "rateLimit"
> & {
  readonly name: TName;
  readonly schema: TSchema;
  readonly handler: (
    event: WriteEvent<z.output<TSchema>>,
    ctx: HandlerContext,
    redeem: Redeem,
  ) => Promise<WriteResult>;
};

export type StorePurchaseServerOptions = StoreEngineOptions & {
  /**
   * Takes goods back and gives them back. The same change arrives more than once, and may arrive
   * before the purchase was ever credited: remember that `receipt` so it is never credited.
   */
  readonly onRefund: (change: RefundChange, write: StoreWrite) => Promise<void>;
  /**
   * Books a one-time purchase the store reports, whether or not the app has sent it. The same
   * purchase also arrives through a redeem handler, so book each `receipt` once. Only called when
   * the store names an active member of the tenant; any other purchase is recorded as open in the
   * game grants.
   */
  readonly onPurchase: (
    purchase: BookedPurchase & { readonly accountId: string },
    write: StoreWrite,
  ) => Promise<CreditResult>;
  /**
   * Only for a game that already has receipts in another form; default `<platform>:<storeKey>`.
   * The same purchase must always give the same receipt.
   */
  readonly receiptOf?: ((parts: ReceiptParts) => string) | undefined;
  /**
   * How a Pub/Sub push proves it comes from Google; required when Google Play is configured. A
   * function is read at the server's start.
   */
  readonly googlePush?: StartSetting<GooglePushVerification | undefined> | undefined;
  readonly applePath?: string | undefined;
  readonly googlePath?: string | undefined;
};

export const APPLE_NOTIFICATIONS_PATH = "/api/purchases/apple/notifications";
export const GOOGLE_NOTIFICATIONS_PATH = "/api/purchases/google/notifications";
export const REFUND_JOB = "store-purchases:job:recheck";

const FEATURE = "store-purchases";
// the step between a game's redeem handler and the system rights of this feature
const REDEEM_HANDLER = "store-purchases:write:redeem";

// The one way to the game: notifications and the recheck both book through this handler.
const REPORT_HANDLER = "store-purchases:write:report";
const PURCHASE_HANDLER = "store-purchases:write:purchase";
// by name: this package does not depend on the one of the grants
const NOTE_OPEN_HANDLER = "game-grants:write:note-open";
const SETTLE_NOTE_HANDLER = "game-grants:write:settle-note";

// Google refuses a start older than 30 days.
const LOOKBACK_MS = 29 * 24 * 60 * 60 * 1000;

const log = createFallbackLogger("gaming-payment:store");

const refundChangeSchema = z.object({
  kind: z.enum(["refunded", "refund-reversed"]),
  platform: z.enum(["ios", "android"]),
  storeKey: z.string().min(1),
  transactionId: z.string().optional(),
  productId: z.string().optional(),
  accountId: z.string().optional(),
  environment: z.enum(["production", "sandbox"]).optional(),
});

const reportedSchema = z.object({
  platform: z.enum(["ios", "android"]),
  token: z.string().min(1),
  productId: z.string().optional(),
});

const appleBodySchema = z.object({ signedPayload: z.string().min(1) });
const pubSubSchema = z.object({ message: z.object({ data: z.string().min(1) }) });
const developerNotificationSchema = z.object({
  packageName: z.string(),
  voidedPurchaseNotification: z.object({ purchaseToken: z.string().min(1) }).optional(),
  oneTimeProductNotification: z
    .object({
      notificationType: z.number(),
      purchaseToken: z.string().min(1),
      sku: z.string().optional(),
    })
    .optional(),
});

// ONE_TIME_PRODUCT_PURCHASED; the other type reports a cancelled pending purchase.
const GOOGLE_PURCHASED = 1;

// undefined: a body that does not match
function parsedBody<T>(schema: z.ZodType<T>, raw: string): T | undefined {
  return schema.safeParse(parseJsonSafe<unknown>(raw, null)).data;
}

const unreadable = { error: { code: "store_notification_unreadable" } } as const;
const unverified = { error: { code: "store_notification_unverified" } } as const;
const FORGERY_REASONS: ReadonlySet<StoreFailureReason> = new Set([
  "apple_verification_failed",
  "apple_bundle_id_mismatch",
]);
// Both stores send a notification again until it is answered with success.
const notChecked = { error: { code: "store_notification_not_checked" } } as const;

async function throwUnlessWritten(
  result: Promise<WriteResult>,
  handlerQn: string,
): Promise<unknown> {
  const written = await result;
  if (!written.isSuccess) throw new Error(`${handlerQn} failed: ${written.error.code}`);
  return written.data;
}

// "later" means the store or the booking was not reachable: the report has to come again.
const isLater = (data: unknown) => z.object({ status: z.literal("later") }).safeParse(data).success;

function googleChange(voided: GoogleVoidedPurchase & { purchaseToken: string }): ReportedChange {
  return {
    kind: "refunded",
    platform: "android",
    storeKey: voided.purchaseToken,
    transactionId: voided.orderId,
    productId: undefined,
    accountId: undefined,
    environment: undefined,
  };
}

const hasToken = (
  voided: GoogleVoidedPurchase,
): voided is GoogleVoidedPurchase & { purchaseToken: string } => voided.purchaseToken !== undefined;

// Everything a game needs from the two stores: redeeming, their notifications, refunds and the
// purchases nobody could be credited with yet.
export function createStorePurchaseServer(options: StorePurchaseServerOptions) {
  const { tenantId, catalog, onRefund, onPurchase, googlePush } = options;
  const receiptOf =
    options.receiptOf ?? (({ platform, storeKey }: ReceiptParts) => `${platform}:${storeKey}`);
  const store = createStoreEngine(options);
  const isDeferred = typeof options.settings === "function";
  // Without Google Play there is no Google route to protect.
  const googlePushCheck = once(() =>
    store.googlePackageName === undefined
      ? undefined
      : createGooglePushCheck(typeof googlePush === "function" ? googlePush() : googlePush),
  );
  if (!isDeferred && typeof googlePush !== "function") googlePushCheck();
  // what a redeem handler left for REDEEM_HANDLER: nothing of it can come from a request body
  const redeems = new Map<string, (ctx: HandlerContext) => Promise<void>>();

  const receiptIds = (parts: ReceiptParts): ReceiptIds => {
    const receipt = receiptOf(parts);
    return { receipt, purchaseId: hashOpaqueTokenSync(receipt) };
  };

  const booked = (purchase: RedeemedPurchase): BookedPurchase => {
    const { platform, storeKey, transactionId } = purchase;
    return { ...purchase, ...receiptIds({ platform, storeKey, transactionId }) };
  };

  const shown = (outcome: EngineOutcome): RedeemOutcome => {
    if (outcome.status !== "credited") return outcome;
    const { receipt, storeKey, ...kept } = booked(outcome.purchase);
    if (kept.platform === "ios") return { ...outcome, purchase: kept };
    const { purchaseToken, ...purchase } = kept;
    return { ...outcome, purchase };
  };

  // what the game grants record of a purchase
  const recordOf = (purchase: BookedPurchase) => ({
    receipt: purchase.receipt,
    platform: purchase.platform,
    productId: purchase.productId,
    transactionId: purchase.transactionId,
    environment: purchase.environment,
    purchaseKind: purchase.purchaseKind,
    price: "price" in purchase ? purchase.price : undefined,
  });

  const writerOf =
    (ctx: { readonly dispatch: Pick<HandlerContext["dispatch"], "writeAs"> }): StoreWrite =>
    (handlerQn, payload) =>
      throwUnlessWritten(
        ctx.dispatch.writeAs(createSystemUser(tenantId), handlerQn, payload),
        handlerQn,
      );

  // The booking is committed by now: "later" would be said of goods the player already has.
  const logOpenRecord = (error: unknown) =>
    log.error("A credited purchase may still be recorded as open", {
      error: error instanceof Error ? error.message : String(error),
    });
  const rethrow = (error: unknown): never => {
    throw error;
  };

  // Also for a game that books in its own tables: no record may stay open once it is credited.
  const recording =
    (
      credit: CreditPurchase,
      accountId: string,
      write: StoreWrite,
      onRecordFailure: (error: unknown) => void = rethrow,
    ): Credit =>
    async (purchase) => {
      const known = booked(purchase);
      const result = await credit(known, write);
      // Where this throws, the store sends the purchase again; booking is once per receipt.
      if (result === "credited" && known.kind !== "subscription") {
        const record = { ...recordOf(known), change: "credited", userId: accountId };
        await write(SETTLE_NOTE_HANDLER, record).catch(onRecordFailure);
      }
      return result;
    };

  async function redeem(
    ctx: HandlerContext,
    user: SessionUser,
    sent: SentPurchase,
    { own, unbound, other, otherConsumable }: CreditBy<CreditPurchase>,
  ): Promise<RedeemOutcome> {
    let outcome: EngineOutcome | undefined;
    const ticket = crypto.randomUUID();
    redeems.set(ticket, async (system) => {
      const write = writerOf(system);
      const bind = (credit: CreditPurchase) => recording(credit, user.id, write, logOpenRecord);
      outcome = await store.redeem(sent, {
        user,
        nowMs: system.tz.now().epochMilliseconds,
        credit: {
          own: bind(own),
          unbound: bind(unbound),
          other: other && bind(other),
          otherConsumable: otherConsumable && bind(otherConsumable),
        },
      });
    });
    try {
      const written = await ctx.dispatch.write(REDEEM_HANDLER, { ticket });
      if (!written.isSuccess) throw reraiseAsKumikoError(written.error);
    } finally {
      redeems.delete(ticket);
    }
    if (!outcome) throw new Error(`${REDEEM_HANDLER} did not run the redeem`);
    return shown(outcome);
  }

  // undefined: a notification that is not about a refund
  function appleChange(notification: AppleNotification): ReportedChange | undefined {
    if (notification.kind === "other" || notification.kind === "one_time_charge") return undefined;
    const { transaction } = notification;
    const product = catalogProductOf(catalog, transaction.productId);
    // without the kind the key is a guess, and a wrong key takes nothing back
    if (!product) {
      throw new Error(`Refund of a product missing in the catalog: ${transaction.productId}`);
    }
    return {
      kind: notification.kind === "refund_reversed" ? "refund-reversed" : "refunded",
      platform: "ios",
      storeKey: appleStoreKey(transaction, product.kind),
      transactionId: transaction.transactionId,
      productId: transaction.productId,
      accountId: transaction.accountId,
      environment: transaction.environment,
    };
  }

  const sellsSubscriptions = Object.values(catalog).some(({ kind }) => kind === "subscription");

  // A store reports the refund of one period like the end of a subscription, so ask which it is.
  async function refundedSubscription(
    change: z.output<typeof refundChangeSchema>,
    nowMs: number,
  ): Promise<RefundedSubscription | undefined> {
    if (!sellsSubscriptions) return undefined;
    const { platform, storeKey, environment = "production" } = change;
    let { productId } = change;
    if (productId === undefined) {
      const found = await store.productIdOf({ platform, token: storeKey });
      if (!found.ok && found.status !== "refused") {
        throw new Error(`Product of a refunded purchase unknown: ${found.reason}`);
      }
      if (!found.ok) return undefined;
      productId = found.productId;
    }
    if (catalogProductOf(catalog, productId)?.kind !== "subscription") return undefined;
    const ref = { platform, productId, storeKey, environment };
    const outcome = await store.recheckSubscription(ref, nowMs);
    if (outcome.ok) {
      const { isActive, expiresAtMs } = outcome.subscription;
      return { isActive, expiresAtMs };
    }
    // the store no longer knows it
    if (outcome.status === "refused") return { isActive: false, expiresAtMs: nowMs };
    throw new Error(`State of a refunded subscription unknown: ${outcome.reason}`);
  }

  // what both notification routes share
  const notificationRoute = {
    method: "POST",
    systemDispatch: {
      reason: "a store notification books the refund or purchase it reports",
      allow: [REPORT_HANDLER, PURCHASE_HANDLER],
    },
  } as const;
  const rateLimited = (limit: number) => ({ per: "ip+handler", limit, windowSeconds: 60 }) as const;
  const send = (dispatch: SignatureRouteDispatch, handlerQn: string, payload: unknown) =>
    throwUnlessWritten(dispatch.write(handlerQn, payload, { as: "system", tenantId }), handlerQn);

  const feature = defineFeature(FEATURE, (r) => {
    // the account a store names is checked against the memberships and the account status
    // purchases nobody can be credited with are recorded in the game grants
    r.requires({ features: ["user", "tenant", "game-grants"] });
    // only a feature without a database scope of its own may write as the system
    r.systemScope();
    r.startCheck(() => {
      store.checkStartSettings();
      googlePushCheck();
    });

    r.writeHandler({
      name: "redeem",
      dispatchOnly: true,
      description: "Verifies and credits the purchase a redeem handler of the game received",
      schema: z.object({ ticket: z.string().min(1) }),
      access: {
        openToAll: { reason: "only runs what a redeem handler of the game prepared in-process" },
      },
      agent: { expose: false },
      // The game's booking is committed when `writeAs` returns, before the store is told.
      transaction: "perCommand",
      handler: async (event, ctx) => {
        await redeems.get(event.payload.ticket)?.(ctx);
        return { isSuccess: true as const, data: {} };
      },
    });

    r.writeHandler({
      name: "report",
      dispatchOnly: true,
      description: "Hands a refund or reversed refund a store reported to the game",
      schema: refundChangeSchema,
      access: { roles: [SYSTEM_ROLE] },
      agent: { expose: false },
      // Asks the store, so no database connection is held meanwhile.
      beforeTransaction: async ({ payload }, ctx) => ({
        isSuccess: true,
        data: {
          subscription: await refundedSubscription(payload, ctx.tz.now().epochMilliseconds),
        },
      }),
      handler: async (event, ctx) => {
        const { kind, platform, storeKey, transactionId, productId, accountId } = event.payload;
        const write = writerOf(ctx);
        const ids = receiptIds({ platform, storeKey, transactionId });
        const subscription = event.prepared?.subscription;
        const { environment } = event.payload;
        const reported = { kind, platform, storeKey, transactionId, productId, accountId };
        await onRefund({ ...reported, environment, ...ids, subscription }, write);
        // After the game's own booking, which may be a grant refund that records it already.
        // Never for a subscription: the store keeps its receipt for the next one the player takes
        // out, so a refunded receipt would swallow what he pays then.
        if (!subscription) {
          await write(SETTLE_NOTE_HANDLER, {
            receipt: ids.receipt,
            change: kind,
            platform,
            transactionId,
            productId,
          });
        }
        return { isSuccess: true as const, data: {} };
      },
    });

    r.writeHandler({
      name: "purchase",
      dispatchOnly: true,
      description: "Books a one-time purchase a store reported, whether or not the app sent it",
      schema: reportedSchema,
      access: { roles: [SYSTEM_ROLE] },
      agent: { expose: false },
      // The game's booking is committed when `writeAs` returns, before the store is told.
      transaction: "perCommand",
      handler: async (event, ctx) => {
        // The store only repeats what the app set when buying: that may be another tenant's
        // account, a deleted one or no account id of this server at all.
        const isPlayer = async (accountId: string) =>
          z.uuid().safeParse(accountId).success &&
          (await ctx.auth.resolveActiveMembership(accountId, tenantId)).kind === "active";
        const write = writerOf(ctx);
        const outcome = await store.redeemReported(event.payload, {
          nowMs: ctx.tz.now().epochMilliseconds,
          credit: async (purchase) => {
            const { accountId } = purchase;
            if (accountId !== undefined && (await isPlayer(accountId))) {
              const credit: CreditPurchase = (known) => onPurchase({ ...known, accountId }, write);
              return recording(credit, accountId, write)(purchase);
            }
            await write(NOTE_OPEN_HANDLER, recordOf(booked(purchase)));
            return "refused";
          },
        });
        // Booked, but the store was not told: it has to send the report again, or it refunds.
        const isUnsettled = outcome.status === "credited" && !outcome.isSettled;
        const status = isUnsettled ? "later" : outcome.status;
        return { isSuccess: true as const, data: { status } };
      },
    });

    r.signatureRoute({
      ...notificationRoute,
      path: options.applePath ?? APPLE_NOTIFICATIONS_PATH,
      rateLimit: rateLimited(600),
      verify: async ({ rawBody }) => {
        const body = parsedBody(appleBodySchema, rawBody);
        if (!body) throw new ExtraRouteRejection(400, unreadable);
        const outcome = await store.readAppleNotification(body.signedPayload);
        if (outcome.ok) return outcome.notification;
        if (outcome.status === "later") throw new ExtraRouteRejection(503, notChecked);
        throw FORGERY_REASONS.has(outcome.reason)
          ? new ExtraRouteRejection(403, unverified)
          : new ExtraRouteRejection(400, unreadable);
      },
      handler: async (c, notification, deps) => {
        const change = appleChange(notification);
        if (change) await send(deps.dispatch, REPORT_HANDLER, change);
        if (notification.kind === "one_time_charge") {
          const reported = { platform: "ios", token: notification.signedTransaction };
          if (isLater(await send(deps.dispatch, PURCHASE_HANDLER, reported))) {
            return c.json(notChecked, 503);
          }
        }
        return c.body(null, 200);
      },
    });

    // Deferred settings do not say yet whether there is Google Play: the route answers 404 then.
    if (isDeferred || store.googlePackageName !== undefined) {
      r.signatureRoute({
        ...notificationRoute,
        path: options.googlePath ?? GOOGLE_NOTIFICATIONS_PATH,
        rateLimit: rateLimited(60),
        verify: async ({ headers, rawBody }) => {
          const check = googlePushCheck();
          if (!check) throw new ExtraRouteRejection(404, unreadable);
          await check(headers["authorization"]);
          const push = parsedBody(pubSubSchema, rawBody);
          const notification =
            push &&
            parsedBody(
              developerNotificationSchema,
              Buffer.from(push.message.data, "base64").toString("utf8"),
            );
          if (!notification) throw new ExtraRouteRejection(400, unreadable);
          return notification;
        },
        // The body is only a hint: a refund is reported once Google's own list confirms it.
        handler: async (c, notification, deps) => {
          if (notification.packageName !== store.googlePackageName) return c.body(null, 200);
          const bought = notification.oneTimeProductNotification;
          if (bought?.notificationType === GOOGLE_PURCHASED) {
            // Only a hint as well: the purchase counts as far as Google's answer for the token says.
            const reported = {
              platform: "android",
              token: bought.purchaseToken,
              productId: bought.sku,
            };
            if (isLater(await send(deps.dispatch, PURCHASE_HANDLER, reported))) {
              return c.json(notChecked, 503);
            }
          }
          const voidedId = notification.voidedPurchaseNotification?.purchaseToken;
          if (!voidedId) return c.body(null, 200);
          if (!store.googleVoidedPurchases) return c.json(notChecked, 503);
          let voided: GoogleVoidedPurchase[];
          try {
            voided = await store.googleVoidedPurchases(
              getTemporal().Now.instant().epochMilliseconds - LOOKBACK_MS,
            );
          } catch (error) {
            log.warn("Google Play did not list the voided purchases", { error: String(error) });
            return c.json(notChecked, 503);
          }
          const confirmed = voided
            .filter(hasToken)
            .find((entry) => entry.purchaseToken === voidedId);
          // Google's list can lag behind its notification
          if (!confirmed) return c.json(notChecked, 503);
          await send(deps.dispatch, REPORT_HANDLER, googleChange(confirmed));
          return c.body(null, 200);
        },
      });
    }

    // Catches what no notification delivered. Google reports no reversed refunds, only Apple does.
    r.job({
      name: "recheck",
      trigger: { cron: "17 4 * * *", tz: "UTC" },
      irreversibleWithoutEntryHandler: "high-risk-or-cron-pipeline",
      handler: async (_payload, ctx) => {
        const now = ctx.tz.now().epochMilliseconds;
        const since = now - LOOKBACK_MS;
        const write = writerOf(ctx);
        const report = (change: ReportedChange) => write(REPORT_HANDLER, change);
        const { googleVoidedPurchases, appleNotificationHistories, readAppleNotification } = store;
        if (!googleVoidedPurchases || !appleNotificationHistories) {
          log.warn("Refunds of a store are not rechecked without its credentials", {
            isGoogleMissing: !googleVoidedPurchases,
            isAppleMissing: !appleNotificationHistories,
          });
        }
        // One store or purchase that fails must not keep the others waiting.
        const failures: unknown[] = [];
        const attempt = (step: () => Promise<void>) =>
          step().catch((error: unknown) => void failures.push(error));

        await attempt(async () => {
          for (const voided of ((await googleVoidedPurchases?.(since)) ?? []).filter(hasToken)) {
            await attempt(async () => void (await report(googleChange(voided))));
          }
        });
        // Only the last word on a purchase counts: a refund and its reversal would both be booked.
        const latest = new Map<string, ReportedChange>();
        const charges: string[] = [];
        for (const historyOf of appleNotificationHistories ?? []) {
          await attempt(async () => {
            for (const signedPayload of await historyOf(since, now)) {
              await attempt(async () => {
                const outcome = await readAppleNotification(signedPayload);
                if (!outcome.ok)
                  throw new Error(`Apple notification unreadable: ${outcome.reason}`);
                const { notification } = outcome;
                if (notification.kind === "one_time_charge") {
                  charges.push(notification.signedTransaction);
                }
                const change = appleChange(notification);
                if (change) latest.set(change.storeKey, change);
              });
            }
          });
        }
        for (const change of latest.values()) {
          await attempt(async () => void (await report(change)));
        }
        // After the refunds: an old signed charge does not say that it was refunded since.
        for (const token of charges) {
          await attempt(async () => {
            if (isLater(await write(PURCHASE_HANDLER, { platform: "ios", token }))) {
              throw new Error("A reported Apple purchase could not be booked yet");
            }
          });
        }
        if (failures.length > 0) {
          throw new AggregateError(failures, `store recheck: ${failures.map(String).join("; ")}`);
        }
      },
    });
  });

  return {
    /** Mount this; it brings its routes, jobs and rights. */
    feature,
    /**
     * Registers a write handler of the game that may redeem. The only way to redeem, so it always
     * runs outside a transaction and needs no system rights of its own.
     */
    registerRedeem<TName extends string, TSchema extends z.ZodType>(
      r: FeatureRegistrar<string>,
      { handler, ...definition }: RedeemHandlerDefinition<TName, TSchema>,
    ) {
      r.requires({ features: [FEATURE] });
      return r.writeHandler({
        ...definition,
        transaction: "perCommand",
        handler: (event, ctx) =>
          handler(event, ctx, (sent, credit) => redeem(ctx, event.user, sent, credit)),
      });
    },
    recheckPurchase: store.recheckPurchase,
    recheckSubscription: store.recheckSubscription,
  };
}

export type StorePurchaseServer = ReturnType<typeof createStorePurchaseServer>;
