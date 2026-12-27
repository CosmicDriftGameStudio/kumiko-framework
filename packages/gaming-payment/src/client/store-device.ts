// What the purchase flow needs from the phone. The app fills it with its store library.

export type DevicePurchase = {
  readonly productId: string;
  /** The store already has the acknowledgement (Play) or the finish (App Store). */
  readonly isAcknowledged?: boolean;
  /** What the server verifies: Apple's signed transaction, Google's purchase token. */
  readonly token: string | null;
  readonly state: "purchased" | "pending" | "unknown";
};

export type StoreProduct = {
  readonly productId: string;
  /** The price as the store writes it. */
  readonly displayPrice: string;
};

/** The store library's error codes that mean something to a player; every other code is a failure. */
export type StoreErrorCodes = {
  readonly cancelled: readonly string[];
  readonly pending: readonly string[];
  readonly alreadyOwned: readonly string[];
};

export type StoreListeners<Purchase extends DevicePurchase> = {
  onPurchase(purchase: Purchase): void;
  onError(error: unknown): void;
};

/**
 * `Purchase` may carry the library's own object, which `finishTransaction` needs back; `Product`
 * may carry whatever else the store says about a product, such as subscription offers.
 */
export type StoreDevice<
  Purchase extends DevicePurchase = DevicePurchase,
  Product extends StoreProduct = StoreProduct,
> = {
  /** Which catalog products this device sells: "subs" the subscriptions, "in-app" the rest. */
  readonly productType: "in-app" | "subs";
  /** The store this device talks to; required when the catalog names a `platform`. */
  readonly platform?: "ios" | "android" | undefined;
  readonly errorCodes: StoreErrorCodes;
  /** Connects and registers the listeners; false (registering nothing) without a store. */
  connect(listeners: StoreListeners<Purchase>): Promise<boolean>;
  /** Removes the listeners `connect` registered. */
  disconnect?(): Promise<void>;
  loadProducts(productIds: readonly string[]): Promise<readonly Product[]>;
  /** The answer arrives through the listeners; a refused request may throw an error with a `code`. */
  requestPurchase(request: {
    readonly productId: string;
    readonly accountId: string;
  }): Promise<void>;
  finishTransaction(purchase: Purchase, options: { readonly isConsumable: boolean }): Promise<void>;
  /** Unfinished purchases and owned non-consumables. */
  availablePurchases(): Promise<readonly Purchase[]>;
  /** Makes the store sync its history before `availablePurchases`. */
  restorePurchases(): Promise<void>;
};
