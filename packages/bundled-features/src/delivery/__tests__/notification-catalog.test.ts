import { describe, expect, test } from "bun:test";
import type { NotificationCatalogEntry } from "@cosmicdrift/kumiko-types/config";
import type { NotificationPreferenceRow } from "../db/queries/preferences.ts";
import {
  catalogPreferenceVerdict,
  categoryOfPreferenceType,
  categoryPreferenceType,
  isChannelAllowedByCatalog,
  isExpired,
  overridesOptOut,
  preferenceTypeNamesFor,
} from "../notification-catalog.ts";

const NAME = "app:notify:thing";
const FORMER = "app:notify:old-thing";

const entry = (
  kind: NotificationCatalogEntry["kind"],
  channels: NotificationCatalogEntry["channels"] = { inApp: "on", email: "on", push: "off" },
): NotificationCatalogEntry => ({ kind, category: "things", channels, timeToLiveMinutes: 60 });

const row = (
  notificationType: string,
  channel: string,
  enabled: boolean,
): NotificationPreferenceRow => ({ userId: "u1", notificationType, channel, enabled });

function verdict(
  kind: NotificationCatalogEntry["kind"],
  rows: readonly NotificationPreferenceRow[],
  channelName: string,
  names: readonly string[] = [NAME],
) {
  return catalogPreferenceVerdict({ entry: entry(kind), rows, names, channelName });
}

describe("category preference type", () => {
  test("round-trips and ignores qualified names and wildcards", () => {
    expect(categoryPreferenceType("things")).toBe("category:things");
    expect(categoryOfPreferenceType("category:things")).toBe("things");
    expect(categoryOfPreferenceType(NAME)).toBeUndefined();
    expect(categoryOfPreferenceType("*")).toBeUndefined();
  });

  test("category rows are loaded next to the name rows", () => {
    expect(preferenceTypeNamesFor([NAME, FORMER], entry("notice"))).toEqual([
      NAME,
      FORMER,
      "category:things",
    ]);
    expect(preferenceTypeNamesFor([NAME], undefined)).toEqual([NAME]);
  });
});

describe("channel list and override", () => {
  test("only listed channels are allowed", () => {
    expect(isChannelAllowedByCatalog(entry("notice"), "email")).toBe(true);
    expect(isChannelAllowedByCatalog(entry("notice"), "push")).toBe(true);
    expect(isChannelAllowedByCatalog(entry("notice"), "sms")).toBe(false);
  });

  test("only security overrides an opt-out", () => {
    expect(overridesOptOut(entry("security"))).toBe(true);
    for (const kind of ["alarm", "notice", "marketing"] as const) {
      expect(overridesOptOut(entry(kind))).toBe(false);
    }
  });
});

describe("catalogPreferenceVerdict", () => {
  test("security ignores every stored opt-out", () => {
    expect(verdict("security", [row(NAME, "email", false), row("*", "*", false)], "email")).toBe(
      "open",
    );
  });

  test("the catalog default decides without a stored setting", () => {
    expect(verdict("notice", [], "email")).toBe("open");
    expect(verdict("notice", [], "push")).toBe("preference_disabled");
  });

  test("a stored setting beats the default in both directions", () => {
    expect(verdict("notice", [row(NAME, "email", false)], "email")).toBe("preference_disabled");
    expect(verdict("notice", [row(NAME, "push", true)], "push")).toBe("open");
  });

  test("exact name beats category beats wildcard", () => {
    const category = "category:things";
    expect(
      verdict("notice", [row(category, "email", false), row(NAME, "email", true)], "email"),
    ).toBe("open");
    expect(
      verdict("notice", [row(category, "email", false), row("*", "email", true)], "email"),
    ).toBe("preference_disabled");
    expect(verdict("notice", [row("*", "email", false)], "email")).toBe("preference_disabled");
  });

  test("a former name counts as the exact name", () => {
    expect(verdict("notice", [row(FORMER, "email", false)], "email", [NAME, FORMER])).toBe(
      "preference_disabled",
    );
  });

  test("marketing needs the exact name or category, never a wildcard", () => {
    expect(verdict("marketing", [], "email")).toBe("preference_disabled");
    expect(verdict("marketing", [row("*", "email", true)], "email")).toBe("preference_disabled");
    expect(verdict("marketing", [row("category:things", "*", true)], "email")).toBe(
      "preference_disabled",
    );
    expect(verdict("marketing", [row(NAME, "email", true)], "email")).toBe("open");
    expect(verdict("marketing", [row("category:things", "email", true)], "email")).toBe("open");
    expect(verdict("marketing", [row(NAME, "push", true)], "email")).toBe("preference_disabled");
  });

  test("in-app of a notice ignores old opt-outs and wildcards", () => {
    const rows = [row(NAME, "inApp", false), row("*", "inApp", false), row("*", "*", false)];
    expect(verdict("notice", rows, "inApp")).toBe("open");
  });

  test("in-app of an alarm can still be switched off", () => {
    expect(verdict("alarm", [row(NAME, "inApp", false)], "inApp")).toBe("preference_disabled");
  });
});

describe("isExpired", () => {
  const ttlMs = 60 * 60_000;
  test("expires strictly after queuedAt plus the time to live", () => {
    expect(isExpired(entry("notice"), 1_000, 1_000 + ttlMs)).toBe(false);
    expect(isExpired(entry("notice"), 1_000, 1_000 + ttlMs + 1)).toBe(true);
  });
});
