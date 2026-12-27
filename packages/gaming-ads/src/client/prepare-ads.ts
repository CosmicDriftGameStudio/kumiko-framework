import type { AdDevice } from "./ad-device.ts";

export type AdPreparation =
  | { readonly kind: "ready"; readonly isPersonalizedAllowed: boolean }
  | { readonly kind: "refused" };

/** Receives the errors the flows recover from; without it nothing is printed. */
export type ClientLog = (message: string, error: unknown) => void;

/** The order the stores and Google expect: consent first, then the tracking question, then the SDK. */
export async function prepareAds(device: AdDevice, log?: ClientLog): Promise<AdPreparation> {
  try {
    await device.gatherConsent();
  } catch (error) {
    // the consent of an earlier session still holds
    log?.("Could not update the ad consent", error);
  }
  const consent = await device.readConsent();
  if (!consent.canRequestAds) return { kind: "refused" };
  try {
    if (await device.mayAskTracking()) await device.askTracking();
  } catch (error) {
    // without an answer the store forbids tracking; the ads still run
    log?.("Could not ask for tracking", error);
  }
  await device.startAds();
  return { kind: "ready", isPersonalizedAllowed: consent.isPersonalizedAllowed };
}
