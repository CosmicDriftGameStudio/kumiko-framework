import {
  createOpenIapStoreDevice,
  type OpenIapModule,
  type OpenIapPurchase,
  type OpenIapPurchaseRequest,
} from "../openiap-store-device.ts";

const phase = (micros: string, price: string, period: string) => ({
  priceAmountMicros: micros,
  formattedPrice: price,
  billingPeriod: period,
  billingCycleCount: 1,
});

export const androidPlan = {
  id: "plan",
  displayPrice: "0.00",
  subscriptionOffers: [
    {
      id: "monthly",
      basePlanIdAndroid: "monthly",
      offerTokenAndroid: "base-token",
      pricingPhasesAndroid: { pricingPhaseList: [phase("5000000", "5.00", "P1M")] },
    },
    {
      id: "trial",
      basePlanIdAndroid: "monthly",
      offerTokenAndroid: "trial-token",
      pricingPhasesAndroid: {
        pricingPhaseList: [phase("0", "Free", "P7D"), phase("5000000", "5.00", "P1M")],
      },
    },
  ],
};

export const iosPlan = {
  id: "plan",
  displayPrice: "5.00",
  subscriptionGroupIdIOS: "group",
  introductoryPricePaymentModeIOS: "pay-up-front",
  introductoryPriceIOS: "1.00",
  introductoryPriceSubscriptionPeriodIOS: "month",
  introductoryPriceNumberOfPeriodsIOS: "1",
};

export const owned: OpenIapPurchase = {
  id: "transaction-1",
  store: "apple",
  productId: "plan",
  purchaseToken: "token-1",
  purchaseState: "purchased",
};

export function setup(
  products: readonly unknown[],
  isEligible: () => Promise<boolean> = async () => true,
  log?: (message: string, error: unknown) => void,
  // what the store lists and what of it was never finished
  shelf: { listed: OpenIapPurchase[]; unfinished: Set<string>; queueError?: Error } = {
    listed: [owned],
    unfinished: new Set(),
  },
  type: "in-app" | "subs" = "subs",
) {
  const requests: OpenIapPurchaseRequest[] = [];
  const listening = new Set<string>();
  const dedupe: (boolean | undefined)[] = [];
  const finished: OpenIapPurchase[] = [];
  const subscribe = (name: string) => {
    listening.add(name);
    return { remove: () => listening.delete(name) };
  };
  const iap: OpenIapModule = {
    ErrorCode: {
      UserCancelled: "cancel",
      Pending: "pending",
      DeferredPayment: "deferred",
      AlreadyOwned: "owned",
    },
    initConnection: async () => true,
    purchaseUpdatedListener: (_listener, options) => {
      dedupe.push(options?.dedupeTransactionIOS);
      return subscribe("purchase");
    },
    purchaseErrorListener: () => subscribe("error"),
    fetchProducts: async () => products,
    requestPurchase: async (request) => {
      requests.push(request);
    },
    finishTransaction: async ({ purchase, isConsumable }) => {
      finished.push(purchase);
      shelf.unfinished.delete(purchase.id);
      if (isConsumable) shelf.listed = shelf.listed.filter(({ id }) => id !== purchase.id);
    },
    getAvailablePurchases: async () => shelf.listed,
    getPendingTransactionsIOS: async () => {
      if (shelf.queueError) throw shelf.queueError;
      return shelf.listed.filter(({ id }) => shelf.unfinished.has(id));
    },
    restorePurchases: async () => {},
    isEligibleForIntroOfferIOS: isEligible,
  };
  const device = createOpenIapStoreDevice({ load: async () => iap, type, log });
  const connect = () => device.connect({ onPurchase() {}, onError() {} });
  return { device, connect, requests, listening, dedupe, finished };
}
