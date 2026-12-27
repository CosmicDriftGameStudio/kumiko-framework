// What the rewarded-video flow needs from the phone. The app fills it with its ad library.

export type AdConsent = {
  /** Whether ads may be requested at all. */
  readonly canRequestAds: boolean;
  /** False still allows videos, only non-personalized ones. */
  readonly isPersonalizedAllowed: boolean;
};

export type ShowResult = "completed" | "dismissed" | "unavailable";

export type LoadedVideo = {
  show(): Promise<ShowResult>;
  discard(): void;
  /** The ad network sends no reliable server-side verification for it, as for a test ad. */
  readonly isUnverified?: boolean;
};

export type AdLoadRequest = {
  readonly adUnitId: string;
  /** Passed to the ad network as server-side verification options. */
  readonly userId: string;
  readonly customData: string;
  readonly isPersonalizedAllowed: boolean;
};

export type PrivacyOptionsResult = "shown" | "not-required" | "failed";

export type AdDevice = {
  /** Shows the consent form where the law asks for one. */
  gatherConsent(): Promise<void>;
  readConsent(): Promise<AdConsent>;
  /** Shows the form for changing the consent. */
  openPrivacyOptions(): Promise<PrivacyOptionsResult>;
  /** Whether the system tracking question may follow; false on platforms without one. */
  mayAskTracking(): Promise<boolean>;
  askTracking(): Promise<void>;
  startAds(): Promise<void>;
  /** Null when there is no video to be had. */
  loadVideo(request: AdLoadRequest): Promise<LoadedVideo | null>;
};
