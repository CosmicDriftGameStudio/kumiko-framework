import { describe, expect, test } from "bun:test";
import { defineProductCatalog } from "../../catalog.ts";
import type { DevicePurchase, StoreDevice, StoreListeners, StoreProduct } from "../store-device.ts";
import {
  createStorePurchases,
  type PurchaseConfirmation,
  type PurchaseOutcome,
  type SecondBuy,
} from "../store-purchases.ts";

const bought: DevicePurchase = { productId: "gems", token: "token-1", state: "purchased" };

type Behavior = {
  readonly confirmation?: PurchaseConfirmation["status"];
  readonly open?: readonly DevicePurchase[];
  readonly requestError?: { readonly code: string };
  /** The store never answers the request by itself. */
  readonly silent?: boolean;
  readonly secondBuy?: SecondBuy;
  readonly unreadable?: boolean;
  readonly unavailable?: boolean;
  /** Holds every confirmation open until it resolves. */
  readonly gate?: Promise<void>;
  /** The one token `gate` holds; all of them without it. */
  readonly gatedToken?: string;
};

type OfferedProduct = StoreProduct & { readonly offers: readonly { readonly freeDays: number }[] };

const catalog = defineProductCatalog({
  gems: { kind: "consumable" },
  pack: { kind: "durable" },
  plan: { kind: "subscription" },
});

const listed: OfferedProduct = {
  productId: "gems",
  displayPrice: "1.00",
  offers: [{ freeDays: 7 }],
};

function setup(behavior: Behavior = {}) {
  const calls: string[] = [];
  const registered: StoreListeners<DevicePurchase>[] = [];
  const unattended: PurchaseOutcome[] = [];
  const finishedAs: boolean[] = [];
  const asked: string[][] = [];
  const device: StoreDevice<DevicePurchase, OfferedProduct> = {
    productType: "in-app",
    errorCodes: { cancelled: ["cancel"], pending: ["wait"], alreadyOwned: ["owned"] },
    async connect(given) {
      if (behavior.unavailable) return false;
      calls.push("connect");
      registered.push(given);
      return true;
    },
    async disconnect() {
      calls.push("disconnect");
    },
    async loadProducts(productIds) {
      asked.push([...productIds]);
      return [listed];
    },
    async requestPurchase(request) {
      calls.push(`request:${request.accountId}`);
      if (behavior.requestError) throw behavior.requestError;
      if (!behavior.silent) registered.at(-1)?.onPurchase(bought);
    },
    async finishTransaction(_purchase, { isConsumable }) {
      finishedAs.push(isConsumable);
      calls.push("finish");
    },
    async availablePurchases() {
      if (behavior.unreadable) throw new Error("store read failed");
      return behavior.open ?? [];
    },
    async restorePurchases() {},
  };
  const store = createStorePurchases({
    device,
    catalog,
    secondBuy: behavior.secondBuy,
    onUnattendedPurchase: (outcome) => unattended.push(outcome),
    async confirm(purchase, { accountId }) {
      calls.push(`confirm:${accountId}`);
      if (behavior.gatedToken === undefined || behavior.gatedToken === purchase.token) {
        await behavior.gate;
      }
      return { status: behavior.confirmation ?? "credited" };
    },
  });
  return { store, calls, registered, unattended, finishedAs, asked };
}

function storeThatRefuses(error: unknown): { device: StoreDevice } {
  return {
    device: {
      productType: "in-app",
      errorCodes: { cancelled: [], pending: [], alreadyOwned: [] },
      connect: async () => true,
      loadProducts: async () => [],
      requestPurchase: async () => {
        throw error;
      },
      finishTransaction: async () => {},
      availablePurchases: async () => [],
      restorePurchases: async () => {},
    },
  };
}

// the listener books asynchronously; a macrotask lets every queued step run
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

const credited = { status: "credited" } as const;
const later = { status: "later" } as const;
const waiting = { status: "waiting" } as const;

/** Connects with nothing to recover, so that a test sees only what it does itself. */
async function connected(behavior: Behavior = {}) {
  const open: DevicePurchase[] = [];
  const flow = setup({ ...behavior, open });
  await flow.store.connect("player-1");
  open.push(...(behavior.open ?? []));
  return flow;
}

describe("createStorePurchases", () => {
  test("finishes only after the server said yes", async () => {
    const { store, calls } = await connected();
    expect(await store.buy("gems")).toEqual(credited);
    expect(calls).toEqual(["connect", "request:player-1", "confirm:player-1", "finish"]);
  });

  test.each(["refused", "later", "waiting"] as const)(
    "leaves a purchase the server calls %s unfinished",
    async (status) => {
      const { store, calls } = await connected({ confirmation: status });
      expect(await store.buy("gems")).toEqual({ status });
      expect(calls).not.toContain("finish");
    },
  );

  test.each([
    ["gems", true],
    ["pack", false],
  ])("finishes %s by the kind in the catalog", async (productId, isConsumable) => {
    const { store, finishedAs } = setup({ open: [{ ...bought, productId }] });
    await store.connect("player-1");
    expect(finishedAs).toEqual([isConsumable]);
  });

  test("sells what the catalog lists for the device's product type", async () => {
    const { store, asked } = setup();
    await store.products();
    expect(asked).toEqual([["gems", "pack"]]);
  });

  test("recovers what was paid as soon as the account is known", async () => {
    const { store, calls, unattended } = setup({ open: [bought] });
    await store.connect("player-1");
    expect(calls).toEqual(["connect", "confirm:player-1", "finish"]);
    expect(unattended).toEqual([credited]);
  });

  test("does not announce an owned product again on every start", async () => {
    const owned = { ...bought, productId: "pack", isAcknowledged: true };
    const { store, calls, unattended } = setup({ open: [owned] });
    await store.connect("player-1");
    expect(calls).toEqual(["connect", "confirm:player-1"]);
    expect(unattended).toEqual([]);
  });

  test("recovers again for another account", async () => {
    const { store, calls } = setup({ open: [bought], confirmation: "refused" });
    await store.connect("player-1");
    await store.connect("player-2");
    expect(calls).toEqual(["connect", "confirm:player-1", "confirm:player-2"]);
  });

  test("books nothing and sells nothing before an account is known", async () => {
    const { store, calls, registered } = setup({ open: [bought] });
    await store.products();
    registered[0]?.onPurchase(bought);
    expect(await store.buy("gems")).toEqual(later);
    expect(await store.restore()).toEqual(later);
    await settled();
    expect(calls).toEqual(["connect"]);
  });

  test("never finishes the same purchase twice", async () => {
    const { store, calls } = await connected({ open: [bought] });
    await store.buy("gems");
    await store.connect("player-1");
    expect(await store.restore()).toEqual({ status: "restored" });
    expect(calls.filter((call) => call === "finish")).toHaveLength(1);
  });

  test("books an already owned product instead of failing", async () => {
    const { store, calls } = await connected({ open: [bought], requestError: { code: "owned" } });
    expect(await store.buy("gems")).toEqual(credited);
    expect(calls).toEqual(["connect", "request:player-1", "confirm:player-1", "finish"]);
  });

  test.each<[string, PurchaseOutcome]>([
    ["cancel", { status: "cancelled" }],
    ["wait", waiting],
    ["network", later],
  ])("names the store error %s", async (code, expected) => {
    const { store } = await connected({ requestError: { code } });
    expect(await store.buy("gems")).toEqual(expected);
  });

  test.each(["device", "server"] as const)(
    "keeps a purchase the %s calls pending open and presents it again",
    async (source) => {
      const open: DevicePurchase = source === "device" ? { ...bought, state: "pending" } : bought;
      const { store, calls, unattended } = setup({
        open: [open],
        ...(source === "server" && { confirmation: "waiting" }),
      });
      await store.connect("player-1");
      await store.connect("player-1");
      expect(unattended).toEqual([waiting, waiting]);
      expect(await store.restore()).toEqual(waiting);
      expect(calls).not.toContain("finish");
      expect(calls.filter((call) => call.startsWith("confirm"))).toHaveLength(
        source === "server" ? 3 : 0,
      );
    },
  );

  test("presents every purchase of its products at once and finishes none", async () => {
    const foreign: DevicePurchase = { ...bought, productId: "other" };
    const waitingOne: DevicePurchase = { ...bought, token: "token-2", state: "pending" };
    const { store, calls } = await connected({ open: [bought, foreign, waitingOne] });
    const outcome = await store.syncAll(async (purchases, request) => ({
      tokens: purchases.map(({ token }) => token),
      ...request,
    }));
    expect(outcome).toEqual({
      status: "synced",
      result: { tokens: ["token-1", "token-2"], accountId: "player-1", transfer: false },
    });
    expect(calls).toEqual(["connect"]);
  });

  test("presents an empty list and passes the transfer flag on", async () => {
    const { store } = await connected();
    const outcome = await store.syncAll(async (purchases, request) => [purchases, request], {
      transfer: true,
    });
    expect(outcome).toEqual({
      status: "synced",
      result: [[], { accountId: "player-1", transfer: true }],
    });
  });

  test.each(["unreadable", "unavailable"] as const)(
    "never presents a list when the store is %s",
    async (trouble) => {
      const { store } = setup({ [trouble]: true });
      await store.connect("player-1");
      let presented = false;
      const outcome = await store.syncAll(async () => {
        presented = true;
      });
      expect(outcome).toEqual(later);
      expect(presented).toBe(false);
      expect(await store.restore()).toEqual(later);
    },
  );

  test("reports a purchase nobody waits for", async () => {
    const { calls, registered, unattended } = await connected();
    registered[0]?.onPurchase(bought);
    await settled();
    expect(unattended).toEqual([credited]);
    expect(calls).toEqual(["connect", "confirm:player-1", "finish"]);
  });

  test("announces a purchase once when the listener and connect book it together", async () => {
    const gate = Promise.withResolvers<void>();
    const { store, calls, registered, unattended } = setup({ open: [bought], gate: gate.promise });
    const connecting = store.connect("a");
    await settled();
    registered.at(-1)?.onPurchase(bought);
    gate.resolve();
    await connecting;
    await settled();

    expect(unattended).toEqual([credited]);
    expect(calls.filter((call) => call === "confirm:a")).toHaveLength(1);
  });

  test("announces a purchase once when connect books it again after the listener", async () => {
    const gate = Promise.withResolvers<void>();
    const second = { ...bought, token: "token-2" };
    const { store, calls, registered, unattended } = setup({
      open: [bought, second],
      gate: gate.promise,
      gatedToken: "token-1",
    });
    const connecting = store.connect("a");
    await settled();
    registered.at(-1)?.onPurchase(second);
    await settled();
    gate.resolve();
    await connecting;

    expect(calls.filter((call) => call === "confirm:a")).toHaveLength(3);
    expect(unattended).toEqual([credited, credited]);
  });

  test("keeps the outcome of a waiting buy away from the unattended callback", async () => {
    const { store, unattended } = await connected();
    await store.buy("gems");
    await settled();
    expect(unattended).toEqual([]);
  });

  test("ignores the listeners after disconnect", async () => {
    const { store, calls, registered } = await connected();
    await store.disconnect();
    registered[0]?.onPurchase(bought);
    await settled();
    expect(calls).toEqual(["connect", "disconnect"]);
    await store.connect("player-1");
    registered[1]?.onPurchase(bought);
    await settled();
    expect(calls).toEqual(["connect", "disconnect", "connect", "confirm:player-1", "finish"]);
  });

  test("ends a waiting buy on disconnect", async () => {
    const { store } = await connected({ silent: true });
    const running = store.buy("gems");
    await settled();
    await store.disconnect();
    expect(await running).toEqual(later);
  });

  test.each([
    [undefined, later],
    ["join", credited],
  ] as const)("answers a second buy (%s)", async (secondBuy, expected) => {
    const { store, calls, registered } = await connected({ silent: true, secondBuy });
    const first = store.buy("gems");
    const second = store.buy("gems");
    await settled();
    registered[0]?.onPurchase(bought);
    expect(await first).toEqual(credited);
    expect(await second).toEqual(expected);
    expect(calls.filter((call) => call.startsWith("request"))).toHaveLength(1);
  });

  test("hands out what else the store says about a product", async () => {
    const { store } = setup();
    const [product] = await store.products();
    expect(product?.offers).toEqual([{ freeDays: 7 }]);
  });

  test("an acknowledged purchase is confirmed but not finished again, a consumable is", async () => {
    const pack = { productId: "pack", token: "token-2", state: "purchased" } as const;
    const { store, calls } = setup({
      open: [
        { ...pack, isAcknowledged: true },
        { ...bought, isAcknowledged: true },
      ],
    });
    await store.connect("player-1");
    expect(calls).toEqual(["connect", "confirm:player-1", "confirm:player-1", "finish"]);
  });

  test("asks only for the ids of the device's own store", async () => {
    const asked: string[][] = [];
    const device: StoreDevice = {
      productType: "in-app",
      platform: "ios",
      errorCodes: { cancelled: [], pending: [], alreadyOwned: [] },
      connect: async () => true,
      loadProducts: async (ids) => {
        asked.push([...ids]);
        return [];
      },
      requestPurchase: async () => {},
      finishTransaction: async () => {},
      availablePurchases: async () => [],
      restorePurchases: async () => {},
    };
    const split = defineProductCatalog({
      both: { kind: "durable" },
      apple: { kind: "durable", platform: "ios" },
      play: { kind: "durable", platform: "android" },
    });
    const options = { catalog: split, confirm: async () => credited, onUnattendedPurchase() {} };
    await createStorePurchases({ ...options, device }).products();
    expect(asked).toEqual([["both", "apple"]]);
    const unnamed = { ...device, platform: undefined };
    expect(() => createStorePurchases({ ...options, device: unnamed })).toThrow("platforms");
  });

  test("logs a store error it cannot name", async () => {
    const logged: unknown[] = [];
    const { device } = storeThatRefuses({ code: "billing-unavailable" });
    const store = createStorePurchases({
      device,
      catalog,
      confirm: async () => credited,
      onUnattendedPurchase() {},
      log: (_message, error) => logged.push(error),
    });
    await store.connect("player-1");
    expect(await store.buy("gems")).toEqual(later);
    expect(logged).toEqual([{ code: "billing-unavailable" }]);
  });
});
