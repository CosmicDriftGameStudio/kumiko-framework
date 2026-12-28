import { describe, expect, test } from "bun:test";
import {
  agoText,
  type CellEntry,
  categoriesReceivedIn,
  collectedTimesText,
  collectedWhenText,
  earliestCollectedAt,
  groupByPreviousMode,
  isInstantCategory,
  isWeaker,
  latestCollectedAt,
  type NotificationSettingsResult,
  neverMailHintKey,
  type SettingsChannelState,
  strongerMode,
  tenantsReceivingCategory,
  tenantsWithBlockedMail,
  viewOfCell,
  withOptimisticMode,
} from "../notification-settings.ts";

function entry(tenantId: string, state: Partial<SettingsChannelState>): CellEntry {
  return {
    tenant: { tenantId, tenantName: tenantId },
    state: {
      channel: "email",
      own: null,
      hasOwnChoice: (state.own ?? null) !== null,
      effective: "immediate",
      teamDefault: null,
      locked: false,
      lockedBy: null,
      ...state,
    },
  };
}

describe("delivery modes", () => {
  test("the stronger of two modes wins, in both orders", () => {
    expect(strongerMode("never", "when-unread")).toBe("when-unread");
    expect(strongerMode("immediate", "when-unread")).toBe("immediate");
    expect(isWeaker("never", "immediate")).toBe(true);
    expect(isWeaker("immediate", "immediate")).toBe(false);
  });

  test("collected sits between never and when-unread", () => {
    expect(isWeaker("never", "collected")).toBe(true);
    expect(isWeaker("collected", "when-unread")).toBe(true);
    expect(strongerMode("collected", "immediate")).toBe("immediate");
    expect(strongerMode("collected", "never")).toBe("collected");
  });
});

describe("cell of several workspaces", () => {
  test("differing workspaces have no shared value; a floor needs a fixed default in every one", () => {
    const differing = [entry("a", { effective: "never" }), entry("b", { effective: "immediate" })];
    expect(viewOfCell(differing)).toEqual({ mode: null, floor: null });

    const fixed = [
      entry("a", { teamDefault: "when-unread", locked: true, effective: "when-unread" }),
      entry("b", { teamDefault: "immediate", locked: true, effective: "immediate" }),
    ];
    expect(viewOfCell(fixed).floor).toBe("immediate");
    expect(viewOfCell([...fixed, entry("c", {})]).floor).toBeNull();
  });

  test("an own choice below a fixed default is undone to what was in force", () => {
    const below = entry("a", {
      own: "never",
      teamDefault: "immediate",
      locked: true,
      effective: "immediate",
    });
    const groups = groupByPreviousMode(
      [below, entry("b", { own: "never", effective: "never" })],
      new Set(["a", "b"]),
    );
    expect(groups.get("immediate")).toEqual(["a"]);
    expect(groups.get("never")).toEqual(["b"]);
  });

  test("without an own choice the undo goes back to following the default", () => {
    const groups = groupByPreviousMode(
      [
        entry("a", { teamDefault: "when-unread", effective: "when-unread" }),
        // A choice for a single notification from before the categories.
        entry("b", { hasOwnChoice: true, effective: "never" }),
      ],
      new Set(["a", "b"]),
    );
    expect(groups.get("default")).toEqual(["a"]);
    expect(groups.get("never")).toEqual(["b"]);
  });

  test("a written workspace that was partly on leaves nothing to undo", () => {
    const mixed = entry("a", { effective: "never", partlyOn: true });
    const plain = entry("b", { effective: "immediate" });
    expect(groupByPreviousMode([mixed, plain], new Set(["a", "b"])).size).toBe(0);
    expect(groupByPreviousMode([mixed, plain], new Set(["b"])).size).toBe(1);
  });
});

describe("agoText", () => {
  // Built in the zone the code reads, so the expectations hold wherever the test runs.
  const at = (local: string): string =>
    Temporal.PlainDateTime.from(local)
      .toZonedDateTime(Temporal.Now.timeZoneId())
      .toInstant()
      .toString();
  const now = Temporal.Instant.from(at("2026-12-17T08:00"));
  const say = (key: string, params: { readonly count: number }): string => `${key}:${params.count}`;
  const agoOf = (value: string | null): string => agoText(value, now, say, "en-GB");

  test("names today and yesterday with the time and never reads Intl.RelativeTimeFormat", () => {
    const original = Intl.RelativeTimeFormat;
    Reflect.deleteProperty(Intl, "RelativeTimeFormat");
    try {
      expect(agoOf(at("2026-12-17T07:12"))).toBe("channel-push.devices.ago.today:0, 07:12");
      expect(agoOf(at("2026-12-16T17:40"))).toBe("channel-push.devices.ago.yesterday:1, 17:40");
    } finally {
      Reflect.set(Intl, "RelativeTimeFormat", original);
    }
  });

  test("counts calendar days of the device: yesterday 23:00 is still yesterday at 08:00", () => {
    expect(agoOf(at("2026-12-16T23:00"))).toBe("channel-push.devices.ago.yesterday:1, 23:00");
  });

  test("from two days on it names the day count without a time", () => {
    expect(agoOf(at("2026-12-08T12:00"))).toBe("channel-push.devices.ago.days:9");
    expect(agoOf(at("2026-12-15T23:30"))).toBe("channel-push.devices.ago.days:2");
  });

  test("a moment in the future counts as today", () => {
    expect(agoOf(at("2026-12-18T12:00"))).toBe("channel-push.devices.ago.today:0, 12:00");
  });

  test("is empty without a moment", () => {
    expect(agoOf(null)).toBe("");
    expect(agoOf("not a date")).toBe("");
  });
});

describe("neverMailHintKey", () => {
  const hintOf = (channels: readonly string[], push: "on" | "off" | "none") =>
    neverMailHintKey(
      {
        category: "requests",
        kind: "notice",
        labelKey: "requests.label",
        hintKey: "requests.hint",
        channels,
        whenUnreadChannels: [],
        collectedChannels: [],
        rings: false,
        perTenant: [],
      },
      push,
    ).replace("delivery.settings.modeHint.", "");

  test("names the app only for a category that shows there", () => {
    expect(hintOf(["inApp", "email"], "none")).toBe("neverAppOnly");
    expect(hintOf(["inApp", "push", "email"], "off")).toBe("neverPushOff");
    expect(hintOf(["push", "email"], "off")).toBe("neverPushOffNoInbox");
    expect(hintOf(["email"], "none")).toBe("neverNowhere");
  });

  test("promises neither silence nor the app when a chat channel still delivers", () => {
    expect(hintOf(["email", "telegram"], "none")).toBe("neverMailOnly");
    expect(hintOf(["push", "email", "telegram"], "off")).toBe("neverMailOnly");
  });
});

describe("tenantsReceivingCategory", () => {
  const berger = { tenantId: "t1", tenantName: "Berger" };
  const nord = { tenantId: "t2", tenantName: "Nord" };
  const category = (tenantIds: readonly string[]) => ({
    category: "alarms",
    kind: "alarm" as const,
    labelKey: "alarms.label",
    hintKey: "alarms.hint",
    channels: ["email"],
    whenUnreadChannels: [],
    collectedChannels: [],
    rings: false,
    perTenant: tenantIds.map((tenantId) => ({ tenantId, channels: [], emailBlocked: false })),
  });

  test("names only the administrations the person receives the category in", () => {
    expect(tenantsReceivingCategory(category(["t1"]), [berger, nord])).toEqual([berger]);
    expect(tenantsReceivingCategory(category(["t1", "t2"]), [berger, nord])).toEqual([
      berger,
      nord,
    ]);
    expect(tenantsReceivingCategory(category(["t1"]), [nord])).toEqual([]);
  });
});

describe("tenantsWithBlockedMail", () => {
  const berger = { tenantId: "t1", tenantName: "Berger" };
  const nord = { tenantId: "t2", tenantName: "Nord" };
  const result = (over: Partial<NotificationSettingsResult>): NotificationSettingsResult => ({
    currentTenantId: "t1",
    tenants: [berger, nord],
    categories: [],
    always: [],
    collectedMail: { hours: [], lastAtByTenant: {}, nextAtByTenant: {}, timeZoneByTenant: {} },
    ...over,
  });

  test("reads the own list, so an administration without a row is still named", () => {
    expect(
      tenantsWithBlockedMail(result({ emailBlockedTenantIds: ["t2"] }), [berger, nord]),
    ).toEqual([nord]);
  });

  test("falls back to the rows for a server that does not send the list", () => {
    const category = {
      category: "alarms",
      kind: "alarm" as const,
      labelKey: "l",
      hintKey: "h",
      channels: ["email"],
      whenUnreadChannels: [],
      collectedChannels: [],
      rings: false,
      perTenant: [{ tenantId: "t1", channels: [], emailBlocked: true }],
    };
    expect(tenantsWithBlockedMail(result({ categories: [category] }), [berger, nord])).toEqual([
      berger,
    ]);
    expect(categoriesReceivedIn([category], [nord])).toEqual([]);
    expect(categoriesReceivedIn([category], [berger, nord])).toEqual([category]);
  });
});

describe("isInstantCategory", () => {
  const of = (
    kind: "marketing" | "notice",
    channels: readonly string[],
    collectedChannels: readonly string[] = [],
  ) => isInstantCategory({ kind, channels, collectedChannels });

  test("marketing without mail is a row of its channel, never a mail switch", () => {
    expect(of("marketing", ["push"])).toBe(true);
    expect(of("marketing", ["push", "email"])).toBe(false);
    expect(of("notice", ["push", "email"])).toBe(true);
    expect(of("notice", ["email"])).toBe(false);
  });

  test("a mail that can be collected keeps its choice when the app has no other channel", () => {
    expect(of("notice", ["email"], ["email"])).toBe(true);
    expect(of("marketing", ["email"], ["email"])).toBe(false);
  });
});

describe("withOptimisticMode", () => {
  test("a team default that is a floor keeps the stronger mode while the choice is saved", () => {
    const free = entry("alpha", { effective: "immediate" });
    const fixed = entry("beta", { effective: "immediate", teamDefault: "immediate", locked: true });
    const [alpha, beta] = withOptimisticMode([free, fixed], "never");
    expect(alpha?.state.effective).toBe("never");
    expect(beta?.state.effective).toBe("immediate");
  });

  test("a stronger choice lifts the locked entry too, and no choice changes nothing", () => {
    const fixed = entry("beta", {
      effective: "when-unread",
      teamDefault: "when-unread",
      locked: true,
    });
    expect(withOptimisticMode([fixed], "immediate")[0]?.state.effective).toBe("immediate");
    expect(withOptimisticMode([fixed], undefined)).toEqual([fixed]);
  });
});

const words: Record<string, string> = {
  "delivery.settings.timesAnd": "and",
  "delivery.settings.when.today": "today, {time}",
  "delivery.settings.when.tomorrow": "tomorrow, {time}",
  "delivery.settings.when.yesterday": "yesterday, {time}",
  "delivery.settings.when.other": "{date}, {time}",
};
const translate = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  (words[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ""));
const plain = (text: string): string => text.replace(/\s/g, " ");

describe("collectedTimesText", () => {
  test("one, two and three times read as a sentence part in the locale's clock style", () => {
    expect(collectedTimesText([9], "de", translate)).toBe("9:00");
    expect(collectedTimesText([9, 15], "de", translate)).toBe("9:00 and 15:00");
    expect(collectedTimesText([9, 12, 15], "de", translate)).toBe("9:00, 12:00 and 15:00");
    expect(plain(collectedTimesText([9, 15], "en-US", translate))).toBe("9:00 AM and 3:00 PM");
  });

  test("no times give an empty text", () => {
    expect(collectedTimesText([], "de", translate)).toBe("");
  });
});

describe("collectedWhenText", () => {
  const zone = "Europe/Berlin";
  const now = Temporal.Instant.from("2026-12-18T10:00:00Z");

  test("today and tomorrow name the day word and the clock time of the zone", () => {
    expect(collectedWhenText("2026-12-18T14:00:00Z", now, "de", translate, zone)).toBe(
      "today, 15:00",
    );
    expect(collectedWhenText("2026-12-19T08:00:00Z", now, "de", translate, zone)).toBe(
      "tomorrow, 9:00",
    );
  });

  test("the day counts in the zone, not in UTC", () => {
    const lateEvening = Temporal.Instant.from("2026-12-18T23:30:00Z");
    expect(collectedWhenText("2026-12-19T08:00:00Z", lateEvening, "de", translate, zone)).toBe(
      "today, 9:00",
    );
  });

  test("later days show the date, an invalid moment shows nothing", () => {
    expect(collectedWhenText("2026-12-22T08:00:00Z", now, "de", translate, zone)).toBe(
      "22. Dezember, 9:00",
    );
    expect(collectedWhenText(null, now, "de", translate, zone)).toBe("");
  });
});

function collectedSettings(
  effective: Record<string, "collected" | "immediate">,
  nextAtByTenant: Record<string, string> = {},
  lastAtByTenant: Record<string, string> = {},
): NotificationSettingsResult {
  return {
    currentTenantId: "a",
    tenants: [],
    always: [],
    collectedMail: {
      hours: [9, 15],
      lastAtByTenant,
      nextAtByTenant,
      timeZoneByTenant: { a: "Europe/Berlin", b: "America/New_York" },
    },
    categories: [
      {
        category: "tasks",
        kind: "notice",
        labelKey: "l",
        hintKey: "h",
        channels: ["email"],
        whenUnreadChannels: [],
        collectedChannels: ["email"],
        rings: false,
        perTenant: Object.entries(effective).map(([tenantId, mode]) => ({
          tenantId,
          emailBlocked: false,
          channels: [entry(tenantId, { effective: mode }).state],
        })),
      },
    ],
  };
}

describe("earliestCollectedAt", () => {
  const tenants = [
    { tenantId: "a", tenantName: "A" },
    { tenantId: "b", tenantName: "B" },
  ];
  const next = { a: "2026-12-18T14:00:00Z", b: "2026-12-18T08:00:00Z" };

  test("takes the soonest of the workspaces in which collected is chosen", () => {
    const data = collectedSettings({ a: "collected", b: "collected" }, next);
    expect(earliestCollectedAt(data, tenants)).toEqual({
      nextAt: "2026-12-18T08:00:00Z",
      timeZone: "America/New_York",
    });
    expect(earliestCollectedAt(data, tenants.slice(0, 1))).toEqual({
      nextAt: "2026-12-18T14:00:00Z",
      timeZone: "Europe/Berlin",
    });
  });

  test("the same instant reads differently in another zone, which is the zone of the workspace", () => {
    const now = Temporal.Instant.from("2026-12-18T10:00:00Z");
    const next = "2026-12-18T20:00:00Z";
    expect(collectedWhenText(next, now, "de", translate, "Europe/Berlin")).toBe("today, 21:00");
    expect(collectedWhenText(next, now, "de", translate, "Pacific/Auckland")).toBe(
      "tomorrow, 9:00",
    );
  });

  test("ignores workspaces without the choice, and is null when nobody chose it", () => {
    expect(
      earliestCollectedAt(collectedSettings({ a: "collected", b: "immediate" }, next), tenants)
        ?.nextAt,
    ).toBe("2026-12-18T14:00:00Z");
    expect(
      earliestCollectedAt(collectedSettings({ a: "immediate", b: "immediate" }, next), tenants),
    ).toBeNull();
  });
});

describe("collectedWhenText past", () => {
  const zone = "Europe/Berlin";
  const now = Temporal.Instant.from("2026-12-18T10:00:00Z");

  test("today, yesterday and older days name the clock time of the zone", () => {
    expect(collectedWhenText("2026-12-18T08:00:00Z", now, "de", translate, zone)).toBe(
      "today, 9:00",
    );
    expect(collectedWhenText("2026-12-17T14:00:00Z", now, "de", translate, zone)).toBe(
      "yesterday, 15:00",
    );
    expect(collectedWhenText("2026-12-10T08:00:00Z", now, "de", translate, zone)).toBe(
      "10. Dezember, 9:00",
    );
  });

  test("the day counts in the zone, not in UTC; no moment shows nothing", () => {
    const lateEvening = Temporal.Instant.from("2026-12-18T23:30:00Z");
    expect(collectedWhenText("2026-12-18T08:00:00Z", lateEvening, "de", translate, zone)).toBe(
      "yesterday, 9:00",
    );
    expect(collectedWhenText(null, now, "de", translate, zone)).toBe("");
  });
});

describe("latestCollectedAt", () => {
  const tenants = [
    { tenantId: "a", tenantName: "A" },
    { tenantId: "b", tenantName: "B" },
  ];
  const sent = "2026-12-18T08:00:00Z";

  test("returns the newest send among the chosen workspaces, in the zone of the one that sent it", () => {
    const base = collectedSettings(
      { a: "collected", b: "collected" },
      {},
      { a: "2026-12-18T08:00:00Z", b: "2026-12-18T20:00:00Z" },
    );
    expect(latestCollectedAt(base, tenants)).toEqual({
      lastAt: "2026-12-18T20:00:00Z",
      timeZone: "America/New_York",
    });
  });

  test("a workspace that is not chosen or not given does not count", () => {
    const base = collectedSettings(
      { a: "collected", b: "immediate" },
      {},
      { a: "2026-12-18T08:00:00Z", b: "2026-12-18T20:00:00Z" },
    );
    expect(latestCollectedAt(base, tenants)).toEqual({
      lastAt: "2026-12-18T08:00:00Z",
      timeZone: "Europe/Berlin",
    });
    const both = collectedSettings({ a: "collected", b: "collected" }, {}, { b: sent });
    expect(latestCollectedAt(both, tenants.slice(0, 1))).toBeNull();
  });

  test("is null without a send or without the choice", () => {
    expect(latestCollectedAt(collectedSettings({ a: "collected" }, {}), tenants)).toBeNull();
    expect(
      latestCollectedAt(
        collectedSettings({ a: "immediate", b: "immediate" }, {}, { a: sent, b: sent }),
        tenants,
      ),
    ).toBeNull();
  });
});
