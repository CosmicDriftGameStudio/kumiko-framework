import { describe, expect, test } from "bun:test";
import { ClaimStatuses } from "../../contract.ts";
import { prepareAds } from "../prepare-ads.ts";
import { CONFIRM_ATTEMPTS, type VideoClaimStore } from "../rewarded-videos.ts";
import { fakeDevice, setup } from "./fake-ads.ts";

const request = { placement: "double-reward" } as const;

describe("prepareAds", () => {
  test("asks for consent before the tracking question and starts last", async () => {
    const { device, calls } = fakeDevice();
    await prepareAds(device);
    expect(calls).toEqual(["gather", "tracking", "start"]);
  });

  test("skips the tracking question where it may not be asked", async () => {
    const { device, calls } = fakeDevice({ mayAskTracking: false });
    expect((await prepareAds(device)).kind).toBe("ready");
    expect(calls).toEqual(["gather", "start"]);
  });

  test("starts the ads although the tracking question fails", async () => {
    const { device, calls } = fakeDevice();
    const askTracking = () => Promise.reject(new Error("no tracking dialog"));
    expect((await prepareAds({ ...device, askTracking })).kind).toBe("ready");
    expect(calls).toEqual(["gather", "start"]);
  });

  test("asks nothing further when no ads may be requested", async () => {
    const { device, calls } = fakeDevice({ canRequestAds: false });
    expect(await prepareAds(device)).toEqual({ kind: "refused" });
    expect(calls).toEqual(["gather"]);
  });
});

describe("watch", () => {
  test("starts the claim before it asks the player, then shows the video", async () => {
    const { videos, calls } = setup([ClaimStatuses.confirmed]);
    await videos.watch(request);
    expect(calls).toEqual(["claim", "gather", "tracking", "start", "load", "show"]);
  });

  test("asks the player nothing when the server grants without a video", async () => {
    const { videos, calls } = setup([ClaimStatuses.confirmed], { start: ClaimStatuses.confirmed });
    await videos.preload(request);
    expect(await videos.watch(request)).toEqual({ kind: "rewarded", claimId: "claim-1" });
    expect(calls).toEqual(["claim"]);
  });

  test("asks the player nothing when the limit is used up", async () => {
    const { videos, calls } = setup([ClaimStatuses.open], { start: "limit" });
    await videos.preload(request);
    expect(await videos.watch(request)).toEqual({ kind: "limit" });
    expect(calls).toEqual(["claim", "claim"]);
  });

  test("uses the claim again after preparing the ads failed", async () => {
    const { videos, starts } = setup([ClaimStatuses.confirmed], { isStartFailingOnce: true });
    expect((await videos.watch(request)).kind).toBe("failed");
    expect(await videos.watch(request)).toEqual({ kind: "rewarded", claimId: "claim-1" });
    expect(starts()).toBe(1);
  });

  test("shows a non-personalized video when personalization was refused", async () => {
    const { videos, personalized } = setup([ClaimStatuses.confirmed], {
      isPersonalizedAllowed: false,
    });
    expect((await videos.watch(request)).kind).toBe("rewarded");
    expect(personalized).toEqual([false]);
  });

  test("asks non-personalized after the player deselected it in the privacy options", async () => {
    const { videos, personalized } = setup([ClaimStatuses.confirmed], {
      isPersonalizedAfterOptions: false,
    });
    await videos.preload(request);
    expect(await videos.openPrivacyOptions()).toBe("shown");
    expect(videos.isReady(request)).toBe(false);
    expect((await videos.watch(request)).kind).toBe("rewarded");
    expect(personalized).toEqual([true, false]);
  });

  test("gives no reward for a dismissed video and keeps the claim for the next one", async () => {
    const { videos, reads, starts } = setup([ClaimStatuses.confirmed], { shown: "dismissed" });
    expect(await videos.watch(request)).toEqual({ kind: "dismissed" });
    await videos.watch(request);
    expect(reads()).toBe(0);
    expect(starts()).toBe(1);
  });

  test("is rewarded when the confirmation comes on the third try", async () => {
    const { videos, reads, waits } = setup([
      ClaimStatuses.open,
      ClaimStatuses.open,
      ClaimStatuses.confirmed,
    ]);
    expect(await videos.watch(request)).toEqual({ kind: "rewarded", claimId: "claim-1" });
    expect(reads()).toBe(3);
    expect(waits).toEqual([1000, 1000]);
  });

  test("stays unconfirmed and shows no second video while the claim is open", async () => {
    const { videos, calls, reads } = setup([ClaimStatuses.open]);
    expect(await videos.watch(request)).toEqual({ kind: "unconfirmed", claimId: "claim-1" });
    expect(reads()).toBe(CONFIRM_ATTEMPTS);
    expect(await videos.watch(request)).toEqual({ kind: "unconfirmed", claimId: "claim-1" });
    expect(calls.filter((call) => call === "show")).toHaveLength(1);
  });
});

const MINUTE = 60_000;
const count = (calls: readonly string[], call: string) =>
  calls.filter((entry) => entry === call).length;

describe("keeping a video ready", () => {
  test("tries a failed preload again after a minute and tells the UI", async () => {
    const { videos, calls, timers, changes, starts } = setup([ClaimStatuses.open], {
      emptyLoads: 1,
    });
    await videos.preload(request);
    expect(videos.isReady(request)).toBe(false);
    await timers.advance(MINUTE - 1);
    expect(count(calls, "load")).toBe(1);
    const changesBefore = changes();
    await timers.advance(1);
    expect(videos.isReady(request)).toBe(true);
    expect(changes()).toBeGreaterThan(changesBefore);
    expect(starts()).toBe(1);
  });

  test.each(["closed", "limit"] as const)(
    "does not ask again by itself after %s",
    async (start) => {
      const { videos, calls, timers } = setup([ClaimStatuses.open], { start });
      await videos.preload(request);
      await timers.advance(60 * MINUTE);
      expect(calls).toEqual(["claim"]);
      expect(timers.pending()).toBe(0);
      await videos.preload(request);
      expect(calls).toEqual(["claim", "claim"]);
    },
  );

  test("reports a refusal as unavailable and lost contact as failed", async () => {
    const refused = setup([ClaimStatuses.open], { start: "closed" });
    expect(await refused.videos.watch(request)).toEqual({ kind: "unavailable" });
    const offline = setup([ClaimStatuses.open], { offlineStarts: 1 });
    expect((await offline.videos.watch(request)).kind).toBe("failed");
  });

  test("tries once per wait while the server cannot be reached", async () => {
    const { videos, calls, timers } = setup([ClaimStatuses.open], { offlineStarts: 2 });
    await videos.preload(request);
    for (const expected of [2, 3]) {
      await timers.advance(MINUTE - 1);
      expect(count(calls, "claim")).toBe(expected - 1);
      await timers.advance(1);
      expect(count(calls, "claim")).toBe(expected);
    }
    expect(videos.isReady(request)).toBe(true);
  });

  test("replaces an expired video with a new claim", async () => {
    const { videos, calls, timers, starts } = setup([ClaimStatuses.open]);
    await videos.preload(request);
    await timers.advance(13 * MINUTE);
    expect(count(calls, "discard")).toBe(1);
    expect(videos.isReady(request)).toBe(true);
    expect(starts()).toBe(2);
  });

  test("asks the server once for a claim about to run out and takes what it gets", async () => {
    const { videos, calls, timers, released } = setup([ClaimStatuses.confirmed]);
    await videos.preload(request);
    await timers.advance(13 * MINUTE);
    expect(count(calls, "claim")).toBe(2);
    expect(released).toEqual([]);
    expect(await videos.watch(request)).toEqual({ kind: "rewarded", claimId: "claim-2" });
  });

  test("dispose stops every timer", async () => {
    const { videos, calls, timers } = setup([ClaimStatuses.open]);
    await videos.preload(request);
    videos.dispose();
    expect(timers.pending()).toBe(0);
    await timers.advance(60 * MINUTE);
    expect(count(calls, "load")).toBe(1);
  });

  test("loads preloaded placements again after the privacy options", async () => {
    const { videos, calls, timers } = setup([ClaimStatuses.open]);
    await videos.preload(request);
    await videos.openPrivacyOptions();
    await timers.advance(0);
    expect(count(calls, "load")).toBe(2);
    expect(videos.isReady(request)).toBe(true);
  });

  test("leaves no timer behind for a watched video", async () => {
    const { videos, timers } = setup([ClaimStatuses.confirmed]);
    await videos.watch(request);
    expect(timers.pending()).toBe(0);
  });
});

// an app that calls preload again whenever something changed, as an effect on `onChange` does
describe("a caller that preloads on every change", () => {
  async function run(behavior: Parameters<typeof setup>[1]) {
    let preload = () => {};
    // bounded, so that a loop fails the count instead of hanging the run
    let left = 100;
    const onChange = () => left-- > 0 && setImmediate(() => preload());
    const app = setup([ClaimStatuses.open], behavior, { onChange });
    preload = () => void app.videos.preload(request);
    const passSeconds = async (seconds: number) => {
      for (let second = 0; second < seconds; second += 1) await app.timers.advance(1000);
    };
    const claims = () => app.calls.filter((call) => call === "claim").length;
    return { ...app, preload, passSeconds, claims };
  }
  const startFails = () => Promise.reject(new Error("blocked"));

  test.each([
    { name: "the consent allows no ads", behavior: { canRequestAds: false }, asked: 1 },
    { name: "the ad library does not start", behavior: {}, isStartFailing: true, asked: 1 },
    // the first try and one after each of five minutes
    { name: "no video can be loaded", behavior: { emptyLoads: 99 }, asked: 6 },
  ])("asks the server $asked times in five minutes when $name", async (scenario) => {
    const app = await run(scenario.behavior);
    if (scenario.isStartFailing) app.device.startAds = startFails;
    app.preload();
    await app.passSeconds(310);
    expect(app.claims()).toBe(scenario.asked);
    app.videos.dispose();
  });

  test("claims and loads again once the ads can be prepared", async () => {
    const app = await run({});
    const { startAds } = app.device;
    app.device.startAds = startFails;
    app.preload();
    await app.passSeconds(150);
    app.device.startAds = startAds;
    await app.passSeconds(60);
    expect(app.claims()).toBe(2);
    expect(app.videos.isReady(request)).toBe(true);
    app.videos.dispose();
  });

  test("a tap asks the server at once although the ads could not be prepared", async () => {
    const app = await run({ canRequestAds: false });
    app.preload();
    await app.passSeconds(90);
    expect(await app.videos.watch(request)).toEqual({ kind: "unavailable" });
    expect(app.claims()).toBe(2);
    app.videos.dispose();
  });

  test("hears of no change for a placement without a unit", async () => {
    const { videos, changes } = setup([ClaimStatuses.open]);
    await videos.preload({ placement: "no-unit" });
    expect(changes()).toBe(0);
  });
});

describe("unverified videos", () => {
  const hook = () => {
    const confirmed: string[] = [];
    const confirmUnverified = async (claimId: string) => {
      confirmed.push(claimId);
    };
    return { confirmed, confirmUnverified };
  };

  test("hands a watched one to the server exactly once", async () => {
    const { confirmed, confirmUnverified } = hook();
    const { videos } = setup([ClaimStatuses.open], { isUnverified: true }, { confirmUnverified });
    await videos.watch(request);
    await videos.watch(request);
    expect(confirmed).toEqual(["claim-1"]);
  });

  test("asks again when the server call failed", async () => {
    let attempts = 0;
    const confirmUnverified = async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("offline");
    };
    const { videos } = setup([ClaimStatuses.open], { isUnverified: true }, { confirmUnverified });
    expect((await videos.watch(request)).kind).toBe("unconfirmed");
    await videos.watch(request);
    await videos.watch(request);
    expect(attempts).toBe(2);
  });

  test("drops the claim at once when the server refuses it", async () => {
    let attempts = 0;
    const confirmUnverified = async () => {
      attempts += 1;
      throw new Error("forbidden");
    };
    const { videos, starts, released } = setup(
      [ClaimStatuses.open],
      { isUnverified: true },
      { confirmUnverified },
    );
    expect((await videos.watch(request)).kind).toBe("rejected");
    expect(videos.claimOf(request)).toBeUndefined();
    expect(released).toEqual(["claim-1"]);
    expect(attempts).toBe(1);
    await videos.watch(request);
    expect(starts()).toBe(2);
  });

  test("leaves a verified video to the ad network", async () => {
    const { confirmed, confirmUnverified } = hook();
    const { videos } = setup([ClaimStatuses.confirmed], {}, { confirmUnverified });
    await videos.watch(request);
    expect(confirmed).toEqual([]);
  });

  test("without the hook it waits for the confirmation as usual", async () => {
    const { videos } = setup([ClaimStatuses.open], { isUnverified: true });
    expect((await videos.watch(request)).kind).toBe("unconfirmed");
  });
});

describe("without preload", () => {
  test.each([
    ["a load without a video", { emptyLoads: 1 }],
    ["an unreachable server", { offlineStarts: 1 }],
    ["a dismissed video", { shown: "dismissed" as const }],
  ])("%s starts no timer and no further call", async (_name, behavior) => {
    const { videos, calls, timers } = setup([ClaimStatuses.open], behavior);
    await videos.watch(request);
    const made = [...calls];
    expect(timers.pending()).toBe(0);
    await timers.advance(2 * 60 * 60_000);
    expect(calls).toEqual(made);
  });

  test("a preload after a failed watch tries again a minute after the failure", async () => {
    const { videos, timers } = setup([ClaimStatuses.open], { emptyLoads: 1 });
    await videos.watch(request);
    await videos.preload(request);
    await timers.advance(60_000);
    expect(videos.isReady(request)).toBe(true);
  });
});

describe("placements", () => {
  test("asks the server again for a stored claim that was never reported as watched", async () => {
    // the app ended during the video, and the store's callback confirmed that claim meanwhile
    const stored = { claimId: "used", customData: "used", isAwaitingConfirmation: false };
    let claims: Record<string, ReturnType<VideoClaimStore["read"]>[string]> = {
      "user-1|double-reward|": { ...stored, usableUntil: Number.MAX_SAFE_INTEGER },
    };
    const store = {
      read: () => claims,
      write: (next: typeof claims) => {
        claims = next;
      },
    };
    const { videos, loads } = setup([ClaimStatuses.confirmed], {}, { claims: store });

    await videos.watch(request);

    expect(loads.map((load) => load.customData)).toEqual(["claim-1"]);
  });

  test("loads the unit of this platform for the signed-in account", async () => {
    const { videos, loads } = setup([ClaimStatuses.confirmed]);
    await videos.watch(request);
    expect(loads).toEqual([
      { adUnitId: "ca-app-pub-1/20", userId: "user-1", customData: "claim-1" },
    ]);
  });

  test("a placement without a unit has no video and opens no claim", async () => {
    const { videos, calls } = setup([ClaimStatuses.open]);
    expect(await videos.watch({ placement: "no-unit" })).toEqual({ kind: "unavailable" });
    expect(calls).toEqual([]);
  });

  test("an unknown placement is a type error and fails without opening a claim", async () => {
    const { videos, calls } = setup([ClaimStatuses.open]);
    // @ts-expect-error -- not a declared placement
    expect(await videos.watch({ placement: "typo" })).toMatchObject({ kind: "failed" });
    expect(calls).toEqual([]);
  });
});

describe("another account", () => {
  test("never sees the video that was prepared for the one before", async () => {
    const { videos, calls, loads, signIn, starts } = setup([ClaimStatuses.confirmed]);
    await videos.preload(request);
    signIn("user-2");

    expect(videos.isReady(request)).toBe(false);
    expect(count(calls, "discard")).toBe(1);
    await videos.watch(request);

    expect(loads.map((load) => load.userId)).toEqual(["user-1", "user-2"]);
    // nor the claim of the one before, which would get the reward for this video
    expect(new Set(loads.map((load) => load.customData)).size).toBe(2);
    expect(count(calls, "show")).toBe(1);
    expect(starts()).toBe(2);
  });

  test("stops the timers and signed out nothing is shown", async () => {
    const { videos, timers, signIn } = setup([ClaimStatuses.open]);
    await videos.preload(request);
    signIn(null);

    expect(await videos.watch(request)).toEqual({ kind: "unavailable" });
    expect(timers.pending()).toBe(0);
  });

  test("leaves the watched claim of the first account alone, which finds it again", async () => {
    const { videos, signIn, calls } = setup([ClaimStatuses.open]);
    await videos.watch(request);
    signIn("user-2");
    expect(videos.claimOf(request)).toBeUndefined();

    signIn("user-1");

    expect(videos.claimOf(request)?.claimId).toBe("claim-1");
    await videos.watch(request);
    expect(count(calls, "show")).toBe(1);
  });

  test("after a switch during the video the claim is neither confirmed nor released", async () => {
    let attempts = 0;
    const { videos, signIn, released } = setup(
      [ClaimStatuses.open],
      { isUnverified: true, onShow: () => signIn("user-2") },
      {
        confirmUnverified: async () => {
          attempts += 1;
          throw new Error("forbidden");
        },
      },
    );

    expect((await videos.watch(request)).kind).toBe("unconfirmed");

    expect(attempts).toBe(0);
    expect(released).toEqual([]);
    signIn("user-1");
    expect(videos.claimOf(request)?.isAwaitingConfirmation).toBe(true);
  });
});
