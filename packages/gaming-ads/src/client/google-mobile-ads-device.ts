// An AdDevice over react-native-google-mobile-ads and expo-tracking-transparency. Typed
// structurally and handed in by the app, so this package imports no device library.

import type { AdPlatform } from "../contract.ts";
import type { AdDevice, AdLoadRequest, LoadedVideo, ShowResult } from "./ad-device.ts";
import type { ClientLog } from "./prepare-ads.ts";

/** Google's public demo units: a test build that requests real ones produces invalid traffic. */
export const GOOGLE_TEST_REWARDED_AD_UNITS: Readonly<Record<AdPlatform, string>> = {
  ios: "ca-app-pub-3940256099942544/1712485313",
  android: "ca-app-pub-3940256099942544/5224354917",
};

export type AdContentRating = "G" | "PG" | "T" | "MA";

type RewardedAd<Event> = {
  load(): void;
  show(): Promise<unknown>;
  addAdEventListener(type: Event, listener: () => void): () => void;
};

export interface GoogleMobileAdsModule<Rating = unknown, Event = unknown> {
  readonly AdsConsent: {
    gatherConsent(): Promise<unknown>;
    getConsentInfo(): Promise<{ readonly canRequestAds: boolean }>;
    getGdprApplies(): Promise<boolean>;
    getUserChoices(): Promise<{ readonly selectPersonalisedAds: boolean }>;
    getPurposeConsents(): Promise<string>;
    requestInfoUpdate(): Promise<{ readonly privacyOptionsRequirementStatus: string }>;
    showPrivacyOptionsForm(): Promise<unknown>;
  };
  readonly AdsConsentPrivacyOptionsRequirementStatus: { readonly REQUIRED: string };
  readonly MaxAdContentRating: Readonly<Record<AdContentRating, Rating>>;
  default(): {
    setRequestConfiguration(configuration: { maxAdContentRating: Rating }): Promise<unknown>;
    initialize(): Promise<unknown>;
  };
  readonly RewardedAd: {
    createForAdRequest(
      adUnitId: string,
      request: {
        requestNonPersonalizedAdsOnly: boolean;
        serverSideVerificationOptions: { userId: string; customData: string };
      },
    ): RewardedAd<Event>;
  };
  readonly AdEventType: { readonly CLOSED: Event; readonly ERROR: Event };
  readonly RewardedAdEventType: { readonly LOADED: Event; readonly EARNED_REWARD: Event };
}

export type TrackingModule = { requestTrackingPermissionsAsync(): Promise<unknown> };

export type GoogleMobileAdsDeviceOptions<Rating, Event> = {
  /** For example `() => import("react-native-google-mobile-ads")`: a build without it has no videos. */
  readonly load: () => Promise<GoogleMobileAdsModule<Rating, Event>>;
  /** For example `() => import("expo-tracking-transparency")`. */
  readonly loadTracking: () => Promise<TrackingModule>;
  readonly platform: AdPlatform;
  /** True loads Google's demo units instead of yours; their videos are marked unverified. */
  readonly isTestBuild: boolean;
  readonly maxAdContentRating: AdContentRating;
  readonly log?: ClientLog;
};

export type GoogleMobileAdsDevice = AdDevice & {
  /** True where the player must be able to reopen the ad privacy choices. */
  isPrivacyOptionsRequired(): Promise<boolean>;
};

export function createGoogleMobileAdsDevice<Rating, Event>(
  options: GoogleMobileAdsDeviceOptions<Rating, Event>,
): GoogleMobileAdsDevice {
  const { load, platform, isTestBuild } = options;

  async function privacyOptionsStatus() {
    const ads = await load();
    const info = await ads.AdsConsent.requestInfoUpdate();
    return {
      ads,
      isRequired:
        info.privacyOptionsRequirementStatus ===
        ads.AdsConsentPrivacyOptionsRequirementStatus.REQUIRED,
    };
  }

  async function loadVideo(request: AdLoadRequest): Promise<LoadedVideo | null> {
    const { RewardedAd, AdEventType, RewardedAdEventType } = await load();
    const ad = RewardedAd.createForAdRequest(
      isTestBuild ? GOOGLE_TEST_REWARDED_AD_UNITS[platform] : request.adUnitId,
      {
        requestNonPersonalizedAdsOnly: !request.isPersonalizedAllowed,
        serverSideVerificationOptions: {
          userId: request.userId,
          customData: request.customData,
        },
      },
    );
    return new Promise((resolve) => {
      let isEarned = false;
      let closed: ((result: ShowResult) => void) | undefined;
      const discard = () => {
        for (const stop of stops) stop();
      };
      const finish = (result: ShowResult) => {
        discard();
        closed?.(result);
      };
      const stops = [
        ad.addAdEventListener(RewardedAdEventType.LOADED, () =>
          resolve({
            isUnverified: isTestBuild,
            discard,
            show: () =>
              new Promise<ShowResult>((done) => {
                closed = done;
                ad.show().catch(() => finish("unavailable"));
              }),
          }),
        ),
        ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
          isEarned = true;
        }),
        ad.addAdEventListener(AdEventType.CLOSED, () =>
          finish(isEarned ? "completed" : "dismissed"),
        ),
        ad.addAdEventListener(AdEventType.ERROR, () => {
          resolve(null);
          finish("unavailable");
        }),
      ];
      ad.load();
    });
  }

  return {
    async gatherConsent() {
      const { AdsConsent } = await load();
      await AdsConsent.gatherConsent();
    },
    async readConsent() {
      const { AdsConsent } = await load();
      const { canRequestAds } = await AdsConsent.getConsentInfo();
      const isPersonalizedAllowed =
        canRequestAds &&
        (!(await AdsConsent.getGdprApplies()) ||
          (await AdsConsent.getUserChoices()).selectPersonalisedAds);
      return { canRequestAds, isPersonalizedAllowed };
    },
    // Only where GDPR does not apply or storing on the device (purpose 1) was allowed.
    async mayAskTracking() {
      if (platform !== "ios") return false;
      const { AdsConsent } = await load();
      return (
        !(await AdsConsent.getGdprApplies()) || (await AdsConsent.getPurposeConsents())[0] === "1"
      );
    },
    async askTracking() {
      const tracking = await options.loadTracking();
      await tracking.requestTrackingPermissionsAsync();
    },
    async startAds() {
      const ads = await load();
      await ads.default().setRequestConfiguration({
        maxAdContentRating: ads.MaxAdContentRating[options.maxAdContentRating],
      });
      await ads.default().initialize();
    },
    loadVideo,
    async isPrivacyOptionsRequired() {
      try {
        return (await privacyOptionsStatus()).isRequired;
      } catch (error) {
        options.log?.("Could not check the ad privacy options", error);
        return false;
      }
    },
    async openPrivacyOptions() {
      try {
        const { ads, isRequired } = await privacyOptionsStatus();
        if (!isRequired) return "not-required";
        await ads.AdsConsent.showPrivacyOptionsForm();
        return "shown";
      } catch (error) {
        options.log?.("Could not open the ad privacy options", error);
        return "failed";
      }
    },
  };
}
