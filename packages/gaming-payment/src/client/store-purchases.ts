import { catalogProductOf, type ProductCatalog } from "../catalog.ts";
import type { DevicePurchase, StoreDevice, StoreProduct } from "./store-device.ts";

/**
 * The server's answer to a purchase it was asked to book; the server's `RedeemOutcome` fits.
 * "later": try again. "waiting": the payment is still open. "refused": this purchase will not work.
 */
export type PurchaseConfirmation =
  | { readonly status: "credited" | "later" | "waiting" }
  | { readonly status: "refused"; readonly reason?: string | undefined };

/** "cancelled": the player closed the store sheet. */
export type PurchaseOutcome = PurchaseConfirmation | { readonly status: "cancelled" };

export type RestoreOutcome = PurchaseConfirmation | { readonly status: "restored" | "nothing" };

/** "later" (no store, no account or an unreadable store) says nothing about what the player owns. */
export type SyncOutcome<Result> =
  { readonly status: "synced"; readonly result: Result } | { readonly status: "later" };

/**
 * What `buy` does while another buy runs: answer "later", or hand out the running buy's outcome,
 * whichever product that one is for.
 */
export type SecondBuy = "later" | "join";

/** Receives the errors the flow recovers from; without it nothing is printed. */
export type ClientLog = (message: string, error: unknown) => void;

export type StorePurchasesOptions<
  Purchase extends DevicePurchase,
  Product extends StoreProduct = StoreProduct,
> = {
  readonly device: StoreDevice<Purchase, Product>;
  /** The same catalog the server uses; the device's product type picks its part of it. */
  readonly catalog: ProductCatalog;
  /**
   * Has the server verify and book the purchase for this account. A purchase may be reported more
   * than once, so the server books each once. Everything but "credited", and a thrown error, leaves
   * it unfinished, so the next `connect` reports it again.
   */
  readonly confirm: (
    purchase: Purchase,
    account: { readonly accountId: string },
  ) => Promise<PurchaseConfirmation>;
  /**
   * Hears the outcome of a purchase no `buy` waits for: recovered on `connect`, approved later or
   * redeemed outside the app. `connect` reports "credited" only for what was not completed before: the
   * store lists an owned product on every start. Where the device cannot tell (iOS, unfinished
   * transactions unreadable), an owned product is reported again.
   */
  readonly onUnattendedPurchase: (outcome: PurchaseOutcome, purchase: Purchase) => void;
  /** Default "later". */
  readonly secondBuy?: SecondBuy;
  readonly log?: ClientLog;
};

type Waiting = {
  readonly productId: string;
  readonly resolve: (outcome: PurchaseOutcome) => void;
};

const LATER = { status: "later" } as const;
const WAITING = { status: "waiting" } as const;

// which of several answers about one product says the most
const BY_WEIGHT = ["credited", "waiting", "refused", "later"] as const;

function weightiest(outcomes: readonly PurchaseConfirmation[]): PurchaseConfirmation | undefined {
  return BY_WEIGHT.map((status) => outcomes.find((outcome) => outcome.status === status)).find(
    (outcome) => outcome !== undefined,
  );
}

function codeOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

export function createStorePurchases<
  Purchase extends DevicePurchase,
  Product extends StoreProduct = StoreProduct,
>(options: StorePurchasesOptions<Purchase, Product>) {
  const { device, catalog } = options;
  const entries = Object.entries(catalog);
  if (device.platform === undefined && entries.some(([, product]) => product.platform)) {
    throw new Error("Store purchases: the catalog names platforms, the device has to name its own");
  }
  const productIds = entries
    .filter(
      ([, product]) =>
        (product.kind === "subscription") === (device.productType === "subs") &&
        (product.platform === undefined || product.platform === device.platform),
    )
    .map(([productId]) => productId);
  let connection: Promise<boolean> | null = null;
  let account: string | null = null;
  // listeners cannot always be removed, so those of an ended session have to stay silent
  let session = 0;
  // the store answers through listeners only, which need to know whom to tell
  let waiting: Waiting | null = null;
  let buying: Promise<PurchaseOutcome> | null = null;
  const settling = new Map<string, Promise<PurchaseConfirmation>>();
  const finished = new Set<string>();
  // the listener and `connect` can share one booking run; it is announced once
  const announced = new WeakSet<Promise<PurchaseConfirmation>>();
  // a later run can book the same purchase again
  const announcedCredits = new Set<string>();

  const isOurs = (purchase: DevicePurchase) => productIds.includes(purchase.productId);

  function answer(outcome: PurchaseOutcome, productId?: string): boolean {
    if (!waiting || (productId !== undefined && waiting.productId !== productId)) return false;
    waiting.resolve(outcome);
    waiting = null;
    return true;
  }

  const bookingKey = (accountId: string, token: string) => JSON.stringify([accountId, token]);

  function report(
    outcome: PurchaseOutcome,
    purchase: Purchase,
    accountId: string,
    run: Promise<PurchaseConfirmation>,
  ): void {
    let isAnnounced = announced.has(run);
    announced.add(run);
    if (outcome.status === "credited" && purchase.token !== null) {
      const key = bookingKey(accountId, purchase.token);
      isAnnounced ||= announcedCredits.has(key);
      announcedCredits.add(key);
    }
    if (answer(outcome, purchase.productId) || isAnnounced) return;
    try {
      options.onUnattendedPurchase(outcome, purchase);
    } catch (error) {
      options.log?.("Could not report the unattended purchase", error);
    }
  }

  async function book(
    purchase: Purchase,
    token: string,
    accountId: string,
  ): Promise<PurchaseConfirmation> {
    let confirmation: PurchaseConfirmation;
    try {
      confirmation = await options.confirm(purchase, { accountId });
    } catch (error) {
      options.log?.("Could not book the purchase", error);
      return LATER;
    }
    // left unfinished: the store pays back what is never acknowledged
    if (confirmation.status !== "credited") return confirmation;
    // a restored non-consumable is confirmed again, but never finished twice
    if (finished.has(token)) return confirmation;
    const isConsumable = catalogProductOf(catalog, purchase.productId)?.kind === "consumable";
    // a consumable has to be consumed even when it is already acknowledged
    if (!isConsumable && purchase.isAcknowledged) return confirmation;
    try {
      await device.finishTransaction(purchase, { isConsumable });
      finished.add(token);
    } catch (error) {
      // booked already; the next start confirms again and finishes
      options.log?.("Could not finish the transaction", error);
    }
    return confirmation;
  }

  function settle(purchase: Purchase, accountId: string): Promise<PurchaseConfirmation> {
    if (purchase.state === "pending") return Promise.resolve(WAITING);
    const { token } = purchase;
    if (purchase.state !== "purchased" || token === null) return Promise.resolve(LATER);
    const key = bookingKey(accountId, token);
    const running = settling.get(key);
    if (running !== undefined) return running;
    const run = book(purchase, token, accountId).finally(() => settling.delete(key));
    settling.set(key, run);
    return run;
  }

  async function settleOpen(accountId: string, only?: string) {
    const settled = [];
    for (const purchase of await device.availablePurchases()) {
      if (!isOurs(purchase)) continue;
      if (only !== undefined && purchase.productId !== only) continue;
      const run = settle(purchase, accountId);
      settled.push({ purchase, run, outcome: await run });
    }
    return settled;
  }

  async function answerFromOwned(productId: string): Promise<void> {
    let outcome: PurchaseConfirmation | undefined;
    try {
      if (account !== null) {
        outcome = weightiest((await settleOpen(account, productId)).map((each) => each.outcome));
      }
    } catch (error) {
      options.log?.("Could not restore the owned purchase", error);
    }
    answer(outcome ?? LATER, productId);
  }

  // thrown by the request or reported to the listener, depending on the store
  async function answerError(error: unknown): Promise<void> {
    const code = codeOf(error);
    const isAmong = (codes: readonly string[]) => code !== undefined && codes.includes(code);
    if (isAmong(device.errorCodes.alreadyOwned)) {
      if (waiting) await answerFromOwned(waiting.productId);
    } else if (isAmong(device.errorCodes.cancelled)) answer({ status: "cancelled" });
    else if (isAmong(device.errorCodes.pending)) answer(WAITING);
    else {
      options.log?.("The store did not take the purchase", error);
      answer(LATER);
    }
  }

  async function hear(purchase: Purchase): Promise<void> {
    // without an account it stays unfinished until `connect` names one
    const accountId = account;
    if (accountId === null) return;
    const run = settle(purchase, accountId);
    report(await run, purchase, accountId, run);
  }

  async function connectStore(): Promise<boolean> {
    const ownSession = session;
    try {
      return await device.connect({
        onPurchase(purchase) {
          if (ownSession !== session || !isOurs(purchase)) return;
          void hear(purchase);
        },
        onError(error) {
          if (ownSession === session) void answerError(error);
        },
      });
    } catch (error) {
      options.log?.("In-app purchases are unavailable", error);
      return false;
    }
  }

  async function isConnected(): Promise<boolean> {
    connection ??= connectStore();
    const connected = await connection;
    if (!connected) connection = null;
    return connected;
  }

  async function request(productId: string): Promise<PurchaseOutcome> {
    const ownSession = session;
    const accountId = account;
    // disconnected meanwhile: nobody would hear the store's answer
    if (accountId === null || !(await isConnected()) || ownSession !== session) return LATER;
    const outcome = new Promise<PurchaseOutcome>((resolve) => {
      waiting = { productId, resolve };
    });
    try {
      await device.requestPurchase({ productId, accountId });
    } catch (error) {
      await answerError(error);
    }
    return outcome;
  }

  return {
    /**
     * Call on app start once the player is signed in, again after an account change, and to retry.
     * Books every purchase that was paid and never finished and reports it to
     * `onUnattendedPurchase`. False without a store.
     */
    async connect(accountId: string): Promise<boolean> {
      account = accountId;
      if (!(await isConnected())) return false;
      try {
        for (const { purchase, run, outcome } of await settleOpen(accountId)) {
          const isConsumable = catalogProductOf(catalog, purchase.productId)?.kind === "consumable";
          // a consumable still listed was never consumed, acknowledged or not
          const wasCompleted = !isConsumable && purchase.isAcknowledged;
          if (outcome.status !== "credited" || !wasCompleted)
            report(outcome, purchase, accountId, run);
        }
      } catch (error) {
        options.log?.("Could not recover open purchases", error);
      }
      return true;
    },

    /** Stops listening and forgets the account, as on sign-out; a waiting `buy` ends as "later". */
    async disconnect(): Promise<void> {
      account = null;
      const open = connection;
      if (!open) return;
      connection = null;
      session += 1;
      answer(LATER);
      if (!(await open)) return;
      try {
        await device.disconnect?.();
      } catch (error) {
        options.log?.("Could not disconnect from the store", error);
      }
    },

    /** The products as the store sells them; empty without a store. */
    async products(): Promise<readonly Product[]> {
      if (!(await isConnected())) return [];
      try {
        return await device.loadProducts(productIds);
      } catch (error) {
        options.log?.("Could not read the store products", error);
        return [];
      }
    },

    /** Binds the purchase to the connected account; "later" before `connect`. */
    buy(productId: string): Promise<PurchaseOutcome> {
      if (buying !== null) {
        return options.secondBuy === "join" ? buying : Promise.resolve(LATER);
      }
      buying = request(productId).finally(() => {
        buying = null;
        waiting = null;
      });
      return buying;
    },

    /**
     * Shows the server every purchase of these products the store currently knows, in one call, also
     * when there is none: that is how it learns of lapsed subscriptions. Finishes nothing; `connect`
     * does that. `transfer` only reaches `present`, for a server that can move a purchase to this
     * account; this package moves nothing itself.
     */
    async syncAll<Result>(
      present: (
        purchases: readonly Purchase[],
        request: { readonly accountId: string; readonly transfer: boolean },
      ) => Promise<Result>,
      { transfer = false }: { readonly transfer?: boolean } = {},
    ): Promise<SyncOutcome<Result>> {
      const accountId = account;
      if (accountId === null || !(await isConnected())) return LATER;
      try {
        const purchases = (await device.availablePurchases()).filter(isOurs);
        return { status: "synced", result: await present(purchases, { accountId, transfer }) };
      } catch (error) {
        // an unreadable store must never reach the server as "owns nothing"
        options.log?.("Could not sync the purchases", error);
        return LATER;
      }
    },

    async restore(): Promise<RestoreOutcome> {
      const accountId = account;
      if (accountId === null || !(await isConnected())) return LATER;
      try {
        await device.restorePurchases();
        const outcomes = (await settleOpen(accountId)).map((each) => each.outcome);
        const found = weightiest(outcomes);
        if (!found) return { status: "nothing" };
        return found.status === "credited" ? { status: "restored" } : found;
      } catch (error) {
        options.log?.("Could not restore purchases", error);
        return LATER;
      }
    },

    /** Products whose payment the store is still waiting for. */
    async pendingProductIds(): Promise<readonly string[]> {
      if (!(await isConnected())) return [];
      try {
        return (await device.availablePurchases())
          .filter((purchase) => purchase.state === "pending" && isOurs(purchase))
          .map((purchase) => purchase.productId);
      } catch (error) {
        options.log?.("Could not read the open purchases", error);
        return [];
      }
    },
  };
}
