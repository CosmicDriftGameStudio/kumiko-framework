import {
  type JWSTransactionDecodedPayload,
  type ResponseBodyV2DecodedPayload,
  type Status,
  VerificationException,
  type VerificationStatus,
} from "@apple/app-store-server-library";
import type { AppleVerifier } from "../apple.ts";
import { defineProductCatalog } from "../catalog.ts";
import type { GooglePlayApi } from "../google.ts";
import type { StoreSettings } from "../settings.ts";

export const NOW_MS = 1_000_000;

export const SETTINGS: StoreSettings = {
  apple: { bundleId: "com.example.game", appAppleId: 123 },
  google: {
    packageName: "com.example.game",
    serviceAccountJson: JSON.stringify({ client_email: "a@example.com", private_key: "k" }),
  },
  acceptSandbox: false,
};

export const CATALOG = defineProductCatalog({
  coins_100: { kind: "consumable" },
  coin_stack: { kind: "consumable", multiQuantity: true },
  starter_pack: { kind: "durable" },
  season_pass: { kind: "subscription" },
});

export const ACCOUNT_ID = "aaaaaaaa-0000-4000-8000-000000000000";

export const TRANSACTION: JWSTransactionDecodedPayload = {
  bundleId: "com.example.game",
  productId: "coins_100",
  transactionId: "tx-1",
  originalTransactionId: "tx-1",
  purchaseDate: NOW_MS,
  appAccountToken: "AAAAAAAA-0000-4000-8000-000000000000",
};

export function appleVerifier(
  transaction: JWSTransactionDecodedPayload = TRANSACTION,
  notification: ResponseBodyV2DecodedPayload = {},
  gracePeriodExpiresDate?: number,
): AppleVerifier {
  return {
    verifyAndDecodeTransaction: async () => transaction,
    verifyAndDecodeNotification: async () => notification,
    verifyAndDecodeRenewalInfo: async () => ({ gracePeriodExpiresDate }),
  };
}

export function rejectingVerifier(status: VerificationStatus): AppleVerifier {
  const reject = async (): Promise<never> => {
    throw new VerificationException(status);
  };
  return {
    verifyAndDecodeTransaction: reject,
    verifyAndDecodeNotification: reject,
    verifyAndDecodeRenewalInfo: reject,
  };
}

export function googleApi(overrides: Partial<GooglePlayApi> = {}): GooglePlayApi {
  return {
    getProductPurchase: async () => ({
      productLineItem: [{ productId: "coins_100" }],
      purchaseStateContext: { purchaseState: "PURCHASED" },
      orderId: "order-1",
      purchaseCompletionTime: "2030-01-01T00:00:00Z",
      obfuscatedExternalAccountId: "player-1",
    }),
    getLegacyProductPurchase: async () => ({}),
    getSubscription: async () => ({}),
    acknowledgeProduct: async () => {},
    consumeProduct: async () => {},
    acknowledgeSubscription: async () => {},
    listVoidedPurchases: async () => ({}),
    ...overrides,
  };
}

export function subscriptionStatusApi(status: Status) {
  return {
    getAllSubscriptionStatuses: async () => ({
      data: [
        {
          lastTransactions: [
            {
              originalTransactionId: "tx-1",
              status,
              signedTransactionInfo: "signed",
              signedRenewalInfo: "renewal",
            },
          ],
        },
      ],
    }),
    getTransactionInfo: async () => ({}),
    getNotificationHistory: async () => ({}),
  };
}
