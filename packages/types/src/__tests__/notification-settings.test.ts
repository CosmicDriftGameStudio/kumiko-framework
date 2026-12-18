import { describe, expect, test } from "bun:test";
import {
  agoText,
  type CellEntry,
  groupByPreviousMode,
  isInstantCategory,
  isWeaker,
  type SettingsChannelState,
  strongerMode,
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

describe("isInstantCategory", () => {
  const of = (kind: "marketing" | "notice", channels: readonly string[]) =>
    isInstantCategory({
      category: "offers",
      kind,
      labelKey: "offers.label",
      hintKey: "offers.hint",
      channels,
      whenUnreadChannels: [],
      rings: false,
      perTenant: [],
    });

  test("marketing without mail is a row of its channel, never a mail switch", () => {
    expect(of("marketing", ["push"])).toBe(true);
    expect(of("marketing", ["push", "email"])).toBe(false);
    expect(of("notice", ["push", "email"])).toBe(true);
    expect(of("notice", ["email"])).toBe(false);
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
