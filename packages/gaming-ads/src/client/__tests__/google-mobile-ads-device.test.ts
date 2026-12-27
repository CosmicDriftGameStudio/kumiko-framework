import { describe, expect, test } from "bun:test";
import {
  createGoogleMobileAdsDevice,
  GOOGLE_TEST_REWARDED_AD_UNITS,
} from "../google-mobile-ads-device.ts";
import { prepareAds } from "../prepare-ads.ts";
import { type Behavior, fakeLibrary } from "./fake-google-mobile-ads.ts";

function device(behavior: Behavior = {}, isTestBuild = false) {
  const fake = fakeLibrary(behavior);
  const ads = createGoogleMobileAdsDevice({
    load: async () => fake.library,
    loadTracking: async () => ({
      async requestTrackingPermissionsAsync() {
        fake.calls.push("tracking");
      },
    }),
    platform: "ios",
    isTestBuild,
    maxAdContentRating: "T",
  });
  return { ...fake, ads };
}

const request = {
  adUnitId: "ca-app-pub-1/10",
  userId: "user-1",
  customData: "data",
  isPersonalizedAllowed: false,
};

describe("google mobile ads device", () => {
  test("asks consent, then tracking, then starts with the content rating", async () => {
    const { ads, calls } = device();
    expect(await prepareAds(ads)).toEqual({ kind: "ready", isPersonalizedAllowed: true });
    expect(calls).toEqual(["gather", "tracking", "rating:t", "start"]);
  });

  test.each([
    ["GDPR applies and it was refused", { selectsPersonalised: false }, false],
    ["GDPR applies and it was chosen", { selectsPersonalised: true }, true],
    ["GDPR does not apply", { gdprApplies: false, selectsPersonalised: false }, true],
  ])("takes personalization from the consent: %s", async (_name, behavior, expected) => {
    const { ads } = device(behavior);
    expect((await ads.readConsent()).isPersonalizedAllowed).toBe(expected);
  });

  test("does not ask for tracking without consent to store on the device", async () => {
    const { ads } = device({ purposeConsents: "0111" });
    expect(await ads.mayAskTracking()).toBe(false);
  });

  test("a test build loads Google's demo unit and marks the video unverified", async () => {
    const { ads, requests } = device({}, true);
    const video = await ads.loadVideo(request);
    expect(video?.isUnverified).toBe(true);
    expect(requests).toEqual([
      { adUnitId: GOOGLE_TEST_REWARDED_AD_UNITS.ios, requestNonPersonalizedAdsOnly: true },
    ]);
  });

  test("a store build loads your unit and reports a completed video", async () => {
    const { ads, requests, listeners } = device();
    const video = await ads.loadVideo(request);
    expect(requests[0]?.adUnitId).toBe(request.adUnitId);
    expect(video?.isUnverified).toBe(false);
    expect(await video?.show()).toBe("completed");
    expect(listeners.size).toBe(0);
  });

  test("opens the privacy options only where they are required", async () => {
    const required = device();
    expect(await required.ads.openPrivacyOptions()).toBe("shown");
    expect(required.calls).toEqual(["form"]);
    const free = device({ privacyStatus: "NOT_REQUIRED" });
    expect(await free.ads.openPrivacyOptions()).toBe("not-required");
    expect(await free.ads.isPrivacyOptionsRequired()).toBe(false);
  });
});
