// A StoreDevice over any library with the OpenIAP function names (expo-iap, react-native-iap).
// Typed structurally and handed in by the app, so this package imports no device library.

import type { StoreDevice, StoreErrorCodes, StoreProduct } from "./store-device.ts";
import type { ClientLog } from "./store-purchases.ts";
import {
  chosenAndroidOffer,
  fieldOf,
  type IntroOffer,
  iosIntroOffer,
} from "./subscription-offers.ts";

export type OpenIapPurchase = {
  readonly id: string;
  readonly store: string;
  readonly productId: string;
  readonly purchaseToken?: string | null;
  readonly purchaseState: "purchased" | "pending" | "unknown";
  readonly isAcknowledgedAndroid?: boolean | null;
};

type OpenIapAccount = {
  apple: { sku: string; appAccountToken?: string };
  google: { skus: string[]; obfuscatedAccountId?: string };
};

export type OpenIapPurchaseRequest =
  | { type: "in-app"; request: OpenIapAccount }
  | {
      type: "subs";
      request: {
        apple: OpenIapAccount["apple"];
        google: OpenIapAccount["google"] & {
          subscriptionOffers?: { sku: string; offerToken: string }[];
        };
      };
    };

type Subscription = { remove(): void };

export interface OpenIapModule<Purchase extends OpenIapPurchase = OpenIapPurchase> {
  readonly ErrorCode: {
    readonly UserCancelled: string;
    readonly Pending: string;
    readonly DeferredPayment: string;
    readonly AlreadyOwned: string;
  };
  initConnection(): Promise<unknown>;
  purchaseUpdatedListener(
    listener: (purchase: Purchase) => void,
    options?: { dedupeTransactionIOS?: boolean },
  ): Subscription;
  purchaseErrorListener(listener: (error: unknown) => void): Subscription;
  fetchProducts(request: { skus: string[]; type: "in-app" | "subs" }): Promise<unknown>;
  requestPurchase(request: OpenIapPurchaseRequest): Promise<unknown>;
  finishTransaction(request: { purchase: Purchase; isConsumable: boolean }): Promise<unknown>;
  getAvailablePurchases(): Promise<readonly Purchase[]>;
  /** iOS only: what was never finished. */
  getPendingTransactionsIOS(): Promise<readonly { readonly id: string }[]>;
  restorePurchases(): Promise<unknown>;
  isEligibleForIntroOfferIOS(subscriptionGroupId: string): Promise<boolean>;
}

export type OpenIapDevicePurchase<Purchase extends OpenIapPurchase> = {
  readonly productId: string;
  readonly token: string | null;
  readonly state: OpenIapPurchase["purchaseState"];
  readonly isAcknowledged: boolean;
  /** The library's own object. */
  readonly raw: Purchase;
};

export type OpenIapProduct = StoreProduct & {
  /** Play only: the offer `requestPurchase` buys. */
  readonly offerToken: string | null;
  /** The free or reduced first phase this user can get; null for none. */
  readonly introOffer: IntroOffer | null;
};

export type OpenIapDeviceOptions<Purchase extends OpenIapPurchase> = {
  /** For example `() => import("expo-iap")`: a build without the native module has no store. */
  readonly load: () => Promise<OpenIapModule<Purchase>>;
  /** What the products of this device are. */
  readonly type: "in-app" | "subs";
  /** For a catalog that names platforms: `Platform.OS`. */
  readonly platform?: "ios" | "android";
  /** Receives the errors the device recovers from. */
  readonly log?: ClientLog;
};

const NO_CODES: StoreErrorCodes = { cancelled: [], pending: [], alreadyOwned: [] };

export function createOpenIapStoreDevice<Purchase extends OpenIapPurchase>(
  options: OpenIapDeviceOptions<Purchase>,
): StoreDevice<OpenIapDevicePurchase<Purchase>, OpenIapProduct> {
  let connected: OpenIapModule<Purchase> | null = null;
  let subscriptions: readonly Subscription[] = [];
  // a purchase needs the offer token of the listing the player saw
  const offerTokens = new Map<string, string>();

  function store(): OpenIapModule<Purchase> {
    if (!connected) throw new Error("The store is not connected");
    return connected;
  }

  const devicePurchase = (
    raw: Purchase,
    isFinishedOnIos = false,
  ): OpenIapDevicePurchase<Purchase> => ({
    productId: raw.productId,
    token: raw.purchaseToken ?? null,
    state: raw.purchaseState,
    isAcknowledged: isFinishedOnIos || raw.isAcknowledgedAndroid === true,
    raw,
  });

  // StoreKit flags no purchase as finished: a finished one is missing from the unfinished queue
  async function listPurchases(): Promise<OpenIapDevicePurchase<Purchase>[]> {
    const listed = await store().getAvailablePurchases();
    const unfinished = listed.some((raw) => raw.store === "apple") ? await unfinishedIds() : null;
    return listed.map((raw) => devicePurchase(raw, unfinished !== null && !unfinished.has(raw.id)));
  }

  // only extra knowledge: without it a purchase is finished again rather than never booked
  async function unfinishedIds(): Promise<ReadonlySet<string> | null> {
    try {
      return new Set((await store().getPendingTransactionsIOS()).map(({ id }) => id));
    } catch (error) {
      options.log?.("Could not read the unfinished transactions", error);
      return null;
    }
  }

  // a promised trial the store will not honour is worse than none, so a failed check hides it
  async function eligibleIntro(product: unknown): Promise<IntroOffer | null> {
    const intro = iosIntroOffer(product);
    const groupId = fieldOf(product, "subscriptionGroupIdIOS");
    if (intro === null || typeof groupId !== "string" || groupId === "") return null;
    const isEligible = await store()
      .isEligibleForIntroOfferIOS(groupId)
      .catch((error: unknown) => {
        options.log?.("Could not check the introductory offer", error);
        return false;
      });
    return isEligible ? intro : null;
  }

  async function productOf(raw: unknown): Promise<OpenIapProduct | null> {
    const productId = fieldOf(raw, "id");
    const listedPrice = fieldOf(raw, "displayPrice");
    if (typeof productId !== "string" || typeof listedPrice !== "string") return null;
    const plain = { productId, displayPrice: listedPrice, offerToken: null, introOffer: null };
    if (options.type !== "subs") return plain;
    const offer = chosenAndroidOffer(raw);
    if (!offer) return { ...plain, introOffer: await eligibleIntro(raw) };
    offerTokens.set(productId, offer.token);
    return {
      productId,
      displayPrice: offer.recurringPrice ?? listedPrice,
      offerToken: offer.token,
      introOffer: offer.introOffer,
    };
  }

  function purchaseRequest(productId: string, accountId: string): OpenIapPurchaseRequest {
    const apple = { sku: productId, appAccountToken: accountId };
    const google = { skus: [productId], obfuscatedAccountId: accountId };
    if (options.type === "in-app") return { type: "in-app", request: { apple, google } };
    const offerToken = offerTokens.get(productId);
    const subscriptionOffers =
      offerToken === undefined ? undefined : [{ sku: productId, offerToken }];
    return {
      type: "subs",
      request: {
        apple,
        google: { ...google, ...(subscriptionOffers && { subscriptionOffers }) },
      },
    };
  }

  function removeListeners() {
    for (const subscription of subscriptions) subscription.remove();
    subscriptions = [];
  }

  return {
    productType: options.type,
    platform: options.platform,
    get errorCodes() {
      if (!connected) return NO_CODES;
      const { ErrorCode } = connected;
      return {
        cancelled: [ErrorCode.UserCancelled],
        pending: [ErrorCode.Pending, ErrorCode.DeferredPayment],
        alreadyOwned: [ErrorCode.AlreadyOwned],
      };
    },
    async connect(listeners) {
      const loaded = await options.load();
      if (!(await loaded.initConnection())) return false;
      connected = loaded;
      removeListeners();
      subscriptions = [
        loaded.purchaseUpdatedListener((raw) => listeners.onPurchase(devicePurchase(raw)), {
          // a paid purchase the server could not book yet has to come again
          dedupeTransactionIOS: false,
        }),
        loaded.purchaseErrorListener((error) => listeners.onError(error)),
      ];
      return true;
    },
    async disconnect() {
      removeListeners();
    },
    async loadProducts(productIds) {
      const fetched = await store().fetchProducts({ skus: [...productIds], type: options.type });
      const list: readonly unknown[] = Array.isArray(fetched) ? fetched : [];
      const products = await Promise.all(list.map(productOf));
      return productIds.flatMap(
        (id) => products.find((product) => product?.productId === id) ?? [],
      );
    },
    async requestPurchase({ productId, accountId }) {
      await store().requestPurchase(purchaseRequest(productId, accountId));
    },
    async finishTransaction({ raw }, { isConsumable }) {
      await store().finishTransaction({ purchase: raw, isConsumable });
    },
    availablePurchases: listPurchases,
    async restorePurchases() {
      await store().restorePurchases();
    },
  };
}
