import { describe, expect, test } from "bun:test";
import {
  agoText,
  type CellEntry,
  groupByPreviousMode,
  isWeaker,
  type SettingsChannelState,
  strongerMode,
  viewOfCell,
} from "../notification-settings.ts";

function entry(tenantId: string, state: Partial<SettingsChannelState>): CellEntry {
  return {
    tenant: { tenantId, tenantName: tenantId },
    state: {
      channel: "email",
      own: null,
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
});

describe("agoText", () => {
  const now = Temporal.Instant.from("2026-12-17T12:00:00Z");
  const say = (key: string, params: { readonly count: number }): string => `${key}:${params.count}`;

  test("picks today, yesterday or the day count by whole days and never reads Intl", () => {
    const original = Intl.RelativeTimeFormat;
    Reflect.deleteProperty(Intl, "RelativeTimeFormat");
    try {
      expect(agoText("2026-12-17T08:00:00Z", now, say)).toBe("channel-push.devices.ago.today:0");
      expect(agoText("2026-12-16T11:00:00Z", now, say)).toBe(
        "channel-push.devices.ago.yesterday:1",
      );
      expect(agoText("2026-12-08T11:00:00Z", now, say)).toBe("channel-push.devices.ago.days:9");
      expect(agoText("2026-12-18T11:00:00Z", now, say)).toBe("channel-push.devices.ago.today:0");
    } finally {
      Reflect.set(Intl, "RelativeTimeFormat", original);
    }
  });

  test("is empty without a moment", () => {
    expect(agoText(null, now, say)).toBe("");
    expect(agoText("not a date", now, say)).toBe("");
  });
});
