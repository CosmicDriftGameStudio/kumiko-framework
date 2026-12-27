import type { GoogleMobileAdsModule } from "../google-mobile-ads-device.ts";

export type Behavior = {
  readonly gdprApplies?: boolean;
  readonly selectsPersonalised?: boolean;
  readonly purposeConsents?: string;
  readonly privacyStatus?: string;
};

export function fakeLibrary(behavior: Behavior = {}) {
  const calls: string[] = [];
  const requests: { adUnitId: string; requestNonPersonalizedAdsOnly: boolean }[] = [];
  const listeners = new Map<string, () => void>();
  const emit = (event: string) => listeners.get(event)?.();
  const library: GoogleMobileAdsModule<string, string> = {
    AdsConsent: {
      async gatherConsent() {
        calls.push("gather");
      },
      getConsentInfo: async () => ({ canRequestAds: true }),
      getGdprApplies: async () => behavior.gdprApplies ?? true,
      getUserChoices: async () => ({
        selectPersonalisedAds: behavior.selectsPersonalised ?? true,
      }),
      getPurposeConsents: async () => behavior.purposeConsents ?? "1111",
      requestInfoUpdate: async () => ({
        privacyOptionsRequirementStatus: behavior.privacyStatus ?? "REQUIRED",
      }),
      async showPrivacyOptionsForm() {
        calls.push("form");
      },
    },
    AdsConsentPrivacyOptionsRequirementStatus: { REQUIRED: "REQUIRED" },
    MaxAdContentRating: { G: "g", PG: "pg", T: "t", MA: "ma" },
    default: () => ({
      async setRequestConfiguration({ maxAdContentRating }) {
        calls.push(`rating:${maxAdContentRating}`);
      },
      async initialize() {
        calls.push("start");
      },
    }),
    RewardedAd: {
      createForAdRequest(adUnitId, request) {
        requests.push({
          adUnitId,
          requestNonPersonalizedAdsOnly: request.requestNonPersonalizedAdsOnly,
        });
        return {
          load: () => emit("loaded"),
          async show() {
            emit("earned");
            emit("closed");
          },
          addAdEventListener(type, listener) {
            listeners.set(type, listener);
            return () => {
              listeners.delete(type);
            };
          },
        };
      },
    },
    AdEventType: { CLOSED: "closed", ERROR: "error" },
    RewardedAdEventType: { LOADED: "loaded", EARNED_REWARD: "earned" },
  };
  return { library, calls, requests, listeners };
}
