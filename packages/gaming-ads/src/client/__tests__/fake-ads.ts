import { DEFAULT_CLAIM_RENEW_SECONDS } from "../../constants.ts";
import { type ClaimStatus, ClaimStatuses, defineAdPlacements } from "../../contract.ts";
import type { AdDevice, ShowResult } from "../ad-device.ts";
import { createRewardedVideos, type VideoClaimStore } from "../rewarded-videos.ts";

type DeviceBehavior = {
  readonly shown?: ShowResult;
  readonly canRequestAds?: boolean;
  readonly isPersonalizedAllowed?: boolean;
  /** What the player chooses in the privacy options. */
  readonly isPersonalizedAfterOptions?: boolean;
  /** What `start-claim` answers; "limit" refuses it. */
  readonly start?: ClaimStatus | "limit" | "closed";
  /** Claim starts that get no answer before one does. */
  readonly offlineStarts?: number;
  /** The first start of the ad library fails. */
  readonly isStartFailingOnce?: boolean;
  readonly mayAskTracking?: boolean;
  readonly isUnverified?: boolean;
  /** Loads that find no video before one does. */
  readonly emptyLoads?: number;
  /** Runs while the video plays. */
  readonly onShow?: () => void;
};

const UNIT = {
  limit: { max: 3, per: "day" as const },
  cooldownSeconds: 0,
  adUnitIds: { ios: "ca-app-pub-1/10", android: "ca-app-pub-1/20" },
};

export const placements = defineAdPlacements({
  "double-reward": UNIT,
  "no-unit": { ...UNIT, adUnitIds: { ios: null, android: null } },
});

export function fakeDevice(behavior: DeviceBehavior = {}) {
  const calls: string[] = [];
  const personalized: boolean[] = [];
  const loads: { adUnitId: string; userId: string; customData: string }[] = [];
  let isStartFailing = behavior.isStartFailingOnce ?? false;
  let emptyLoads = behavior.emptyLoads ?? 0;
  let isPersonalizedAllowed = behavior.isPersonalizedAllowed ?? true;
  const device: AdDevice = {
    async gatherConsent() {
      calls.push("gather");
    },
    async readConsent() {
      return {
        canRequestAds: behavior.canRequestAds ?? true,
        isPersonalizedAllowed,
      };
    },
    async openPrivacyOptions() {
      isPersonalizedAllowed = behavior.isPersonalizedAfterOptions ?? isPersonalizedAllowed;
      return "shown";
    },
    async mayAskTracking() {
      return behavior.mayAskTracking ?? true;
    },
    async askTracking() {
      calls.push("tracking");
    },
    async startAds() {
      calls.push("start");
      if (isStartFailing) {
        isStartFailing = false;
        throw new Error("ad library did not start");
      }
    },
    async loadVideo(request) {
      calls.push("load");
      personalized.push(request.isPersonalizedAllowed);
      loads.push({
        adUnitId: request.adUnitId,
        userId: request.userId,
        customData: request.customData,
      });
      if (emptyLoads > 0) {
        emptyLoads -= 1;
        return null;
      }
      return {
        isUnverified: behavior.isUnverified ?? false,
        async show() {
          calls.push("show");
          behavior.onShow?.();
          return behavior.shown ?? "completed";
        },
        discard() {
          calls.push("discard");
        },
      };
    },
  };
  return { device, calls, personalized, loads };
}

export function fakeTimers() {
  let now = 0;
  const pending = new Set<{ readonly dueAt: number; readonly run: () => void }>();
  return {
    now: () => now,
    pending: () => pending.size,
    schedule(ms: number, run: () => void) {
      const timer = { dueAt: now + ms, run };
      pending.add(timer);
      return () => {
        pending.delete(timer);
      };
    },
    /** Moves the clock and runs what came due. */
    async advance(ms: number) {
      now += ms;
      for (const timer of [...pending]) {
        if (timer.dueAt > now) continue;
        pending.delete(timer);
        timer.run();
      }
      await new Promise((done) => setImmediate(done));
    },
  };
}

type ServerBehavior = {
  readonly confirmUnverified?: (claimId: string) => Promise<void>;
  readonly claims?: VideoClaimStore;
  readonly onChange?: () => void;
};

/** `answers` are the claim states of the polls in order; the last one repeats. */
export function setup(
  answers: readonly ClaimStatus[],
  behavior: DeviceBehavior = {},
  extras: ServerBehavior = {},
) {
  const fake = fakeDevice(behavior);
  const waits: number[] = [];
  let reads = 0;
  let starts = 0;
  let offlineStarts = behavior.offlineStarts ?? 0;
  let changes = 0;
  let account: string | null = "user-1";
  const released: string[] = [];
  const timers = fakeTimers();
  // as the server does: an open claim is handed out again until it is settled, released or expired
  const open = new Map<string, { claimId: string; expiresAt: number }>();
  const settle = (claimId: string) => {
    for (const [key, claim] of open) if (claim.claimId === claimId) open.delete(key);
  };
  const videos = createRewardedVideos({
    placements,
    platform: "android",
    account: () => account,
    ...(extras.claims && { claims: extras.claims }),
    device: fake.device,
    onChange: () => {
      changes += 1;
      extras.onChange?.();
    },
    clock: {
      now: timers.now,
      schedule: timers.schedule,
      async wait(ms) {
        waits.push(ms);
      },
    },
    server: {
      ...(extras.confirmUnverified && { confirmUnverified: extras.confirmUnverified }),
      async releaseClaim(claimId) {
        released.push(claimId);
        settle(claimId);
      },
      async startClaim(request) {
        fake.calls.push("claim");
        if (offlineStarts > 0) {
          offlineStarts -= 1;
          throw new Error("offline");
        }
        if (behavior.start === "limit") throw new Error("limit_reached");
        if (behavior.start === "closed") throw new Error("closed");
        const status = behavior.start ?? ClaimStatuses.open;
        const key = `${account}|${request.placement}|${request.subject ?? ""}`;
        let claim = open.get(key);
        if (!claim || claim.expiresAt - timers.now() <= DEFAULT_CLAIM_RENEW_SECONDS * 1000) {
          starts += 1;
          claim = { claimId: `claim-${starts}`, expiresAt: timers.now() + 15 * 60_000 };
          open.set(key, claim);
        }
        const { claimId, expiresAt } = claim;
        return { claimId, status, customData: claimId, expiresInMs: expiresAt - timers.now() };
      },
      async readClaim(claimId) {
        const status = answers[Math.min(reads, answers.length - 1)] ?? ClaimStatuses.open;
        reads += 1;
        if (status !== ClaimStatuses.open) settle(claimId);
        return { status };
      },
      isLimitReached: () => behavior.start === "limit",
      isTransient: (error) => error instanceof Error && error.message === "offline",
    },
  });
  const counts = { reads: () => reads, starts: () => starts, changes: () => changes };
  const signIn = (next: string | null) => {
    account = next;
  };
  return { ...fake, ...counts, videos, waits, timers, released, signIn };
}
