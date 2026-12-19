import { describe, expect, test } from "bun:test";
import type { NotificationCatalogEntry } from "@cosmicdrift/kumiko-types/config";
import { DELIVERY_MODES, type DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { DEFAULT_COLLECTED_MAIL_HOURS, DEFAULT_PROOF_KEEP_DAYS } from "../constants.ts";
import type { NotificationPolicyRow } from "../db/queries/policies.ts";
import type { NotificationPreferenceRow } from "../db/queries/preferences.ts";
import { effectiveDeliveryMode } from "../effective-delivery-mode.ts";
import {
  catalogDeliveryMode,
  catalogPreferenceVerdict,
  categoryOfPreferenceType,
  categoryPreferenceType,
  isChannelAllowedByCatalog,
  isExpired,
  overridesOptOut,
  preferenceTypeNamesFor,
  proofKeepDaysOf,
  teamDefaultFor,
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
  onlyUnread = false,
): NotificationPreferenceRow => ({
  userId: "u1",
  notificationType,
  channel,
  enabled,
  onlyUnread,
  collected: false,
});

const policy = (mode: DeliveryMode, locked: boolean, channel = "email"): NotificationPolicyRow => ({
  category: "things",
  channel,
  mode,
  locked,
  setByUserId: "owner",
});

function verdict(
  kind: NotificationCatalogEntry["kind"],
  rows: readonly NotificationPreferenceRow[],
  channelName: string,
  names: readonly string[] = [NAME],
) {
  return catalogPreferenceVerdict({
    entry: entry(kind),
    rows,
    policies: [],
    names,
    channelName,
    collectedHours: DEFAULT_COLLECTED_MAIL_HOURS,
    hasInbox: true,
  });
}

function modeOf(
  kind: NotificationCatalogEntry["kind"],
  rows: readonly NotificationPreferenceRow[],
  policies: readonly NotificationPolicyRow[] = [],
  channelName = "email",
) {
  return catalogDeliveryMode({
    entry: entry(kind),
    rows,
    policies,
    names: [NAME],
    channelName,
    collectedHours: DEFAULT_COLLECTED_MAIL_HOURS,
    hasInbox: true,
  });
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

describe("teamDefaultFor", () => {
  test("a stored default acts on mails to members only, nobody could lift it for the others", () => {
    const stored = [policy("never", true)];
    expect(teamDefaultFor(entry("notice"), "email", stored)).toEqual({
      mode: "never",
      locked: true,
    });
    for (const audience of ["address", "operator"] as const) {
      expect(teamDefaultFor({ ...entry("notice"), audience }, "email", stored)).toBeUndefined();
    }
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

describe("switched-off rows beat the category (not the exact row)", () => {
  const category = "category:things";
  test("a switched-off (name, *) row beats an enabled (category, channel) row", () => {
    expect(verdict("notice", [row(NAME, "*", false), row(category, "email", true)], "email")).toBe(
      "preference_disabled",
    );
  });

  test("a switched-off (former name, *) row beats an enabled category row", () => {
    expect(
      verdict("notice", [row(FORMER, "*", false), row(category, "email", true)], "email", [
        NAME,
        FORMER,
      ]),
    ).toBe("preference_disabled");
  });

  test("an exact (name, channel) row is stronger than a switched-off (name, *) row", () => {
    expect(verdict("notice", [row(NAME, "*", false), row(NAME, "email", true)], "email")).toBe(
      "open",
    );
  });

  test("an enabled (name, *) row does not beat a switched-off category row", () => {
    expect(verdict("notice", [row(NAME, "*", true), row(category, "email", false)], "email")).toBe(
      "preference_disabled",
    );
  });
});

describe("marketing consent on the category", () => {
  const category = "category:things";
  const consent = row(category, "email", true);

  test.each([
    ["(name, *)", row(NAME, "*", false)],
    ["(category, *)", row(category, "*", false)],
    ["(*, channel)", row("*", "email", false)],
  ])("is void while %s is switched off", (_label, off) => {
    expect(verdict("marketing", [consent, off], "email")).toBe("preference_disabled");
  });

  test("an exact name consent survives a switched-off wildcard", () => {
    expect(
      verdict("marketing", [row(NAME, "email", true), row("*", "email", false)], "email"),
    ).toBe("open");
  });

  test("enabled wildcards never consent", () => {
    for (const wildcard of [
      row(NAME, "*", true),
      row(category, "*", true),
      row("*", "email", true),
    ]) {
      expect(verdict("marketing", [wildcard], "email")).toBe("preference_disabled");
    }
  });

  test("a switched-off wildcard for another channel does not void it", () => {
    expect(verdict("marketing", [consent, row("*", "push", false)], "email")).toBe("open");
  });
});

describe("effectiveDeliveryMode", () => {
  const own = [undefined, ...DELIVERY_MODES] as const;
  const defaults = [undefined, ...DELIVERY_MODES] as const;
  const strength = { never: 0, collected: 1, "when-unread": 2, immediate: 3 } as const;

  test("every combination of own choice, team default, lock and catalog", () => {
    for (const ownMode of own) {
      for (const defaultMode of defaults) {
        for (const locked of [false, true]) {
          for (const catalog of DELIVERY_MODES) {
            const teamDefault =
              defaultMode === undefined ? undefined : { mode: defaultMode, locked };
            const actual = effectiveDeliveryMode({ own: ownMode, teamDefault, catalog });
            let expected: DeliveryMode;
            if (teamDefault?.locked && ownMode !== undefined) {
              expected =
                strength[ownMode] >= strength[teamDefault.mode] ? ownMode : teamDefault.mode;
            } else {
              expected = ownMode ?? teamDefault?.mode ?? catalog;
            }
            expect(actual).toBe(expected);
          }
        }
      }
    }
  });
});

describe("catalogDeliveryMode with a team default and stored choices", () => {
  test("a locked when-unread default lifts everyone without own choice", () => {
    expect(modeOf("notice", [], [policy("when-unread", true)])).toBe("when-unread");
  });

  test("a person who chose immediate keeps it under a locked when-unread default", () => {
    expect(modeOf("notice", [row(NAME, "email", true)], [policy("when-unread", true)])).toBe(
      "immediate",
    );
  });

  test("a lower own choice does not go below a locked default", () => {
    expect(modeOf("notice", [row(NAME, "email", false)], [policy("when-unread", true)])).toBe(
      "when-unread",
    );
  });

  test("an unlocked default only replaces the catalog, never the own choice", () => {
    expect(modeOf("notice", [], [policy("when-unread", false)])).toBe("when-unread");
    expect(modeOf("notice", [row(NAME, "email", false)], [policy("when-unread", false)])).toBe(
      "never",
    );
  });

  test("the old own choice applies again once the default is gone", () => {
    const own = [row(NAME, "email", true, true)];
    expect(modeOf("notice", own, [policy("immediate", true)])).toBe("immediate");
    expect(modeOf("notice", own, [])).toBe("when-unread");
  });

  test("a message that expires within the wait is sent at once instead of expiring unsent", () => {
    const deliver = (timeToLiveMinutes: number) =>
      catalogDeliveryMode({
        entry: { ...entry("alarm"), timeToLiveMinutes },
        rows: [],
        policies: [policy("when-unread", true)],
        names: [NAME],
        channelName: "email",
        collectedHours: DEFAULT_COLLECTED_MAIL_HOURS,
        hasInbox: true,
      });
    expect(deliver(15)).toBe("immediate");
    expect(deliver(16)).toBe("when-unread");
  });

  test("a stored only-unread row means when-unread on email", () => {
    expect(modeOf("notice", [row(NAME, "email", true, true)])).toBe("when-unread");
  });

  test("only-unread is ignored where it cannot work", () => {
    expect(modeOf("notice", [row(NAME, "push", true, true)], [], "push")).toBe("immediate");
    expect(
      catalogDeliveryMode({
        entry: entry("notice", { email: "on" }),
        rows: [row(NAME, "email", true, true)],
        policies: [],
        names: [NAME],
        channelName: "email",
        collectedHours: DEFAULT_COLLECTED_MAIL_HOURS,
        hasInbox: true,
      }),
    ).toBe("immediate");
  });

  test("only-unread stored earlier sends at once when the app has no list to read in", () => {
    expect(
      catalogDeliveryMode({
        entry: entry("notice"),
        rows: [row(NAME, "email", true, true)],
        policies: [],
        names: [NAME],
        channelName: "email",
        collectedHours: DEFAULT_COLLECTED_MAIL_HOURS,
        hasInbox: false,
      }),
    ).toBe("immediate");
  });

  test("security and marketing ignore a team default", () => {
    expect(modeOf("security", [], [policy("never", true)])).toBe("immediate");
    expect(modeOf("marketing", [], [policy("immediate", true)])).toBe("never");
  });

  test("a default for another channel or category does not apply", () => {
    expect(modeOf("notice", [], [policy("never", true, "push")], "email")).toBe("immediate");
  });

  test("a locked never default sets no floor", () => {
    expect(modeOf("notice", [row(NAME, "email", true)], [policy("never", true)])).toBe("immediate");
  });
});

describe("isExpired", () => {
  const ttlMs = 60 * 60_000;
  test("expires strictly after queuedAt plus the time to live", () => {
    expect(isExpired(entry("notice"), 1_000, 1_000 + ttlMs)).toBe(false);
    expect(isExpired(entry("notice"), 1_000, 1_000 + ttlMs + 1)).toBe(true);
  });
});

describe("catalogDeliveryMode with the app's own collection hours", () => {
  const storedCollected = { ...row(NAME, "email", true), collected: true };
  const nineteenHours = { ...entry("notice"), timeToLiveMinutes: 19 * 60 };
  const modeFor = (collectedHours: readonly number[], notice = nineteenHours) =>
    catalogDeliveryMode({
      entry: notice,
      rows: [storedCollected],
      policies: [],
      names: [NAME],
      channelName: "email",
      collectedHours,
      hasInbox: true,
    });

  test("a notice that lives 19 h waits when the largest gap is 8 h, not when it is 9 h", () => {
    expect(modeFor([8, 12, 16])).toBe("collected");
    expect(modeFor([9, 15])).toBe("immediate");
  });

  test("a stored choice stops working when fewer hours make the wait too long", () => {
    const twentyTwo = { ...entry("notice"), timeToLiveMinutes: 22 * 60 };
    expect(modeFor([9, 15], twentyTwo)).toBe("collected");
    expect(modeFor([9], twentyTwo)).toBe("immediate");
  });
});

describe("proofKeepDaysOf", () => {
  test("is undefined without proof, 3 years by default and the entry's own keepDays otherwise", () => {
    expect(proofKeepDaysOf(entry("notice"))).toBeUndefined();
    expect(proofKeepDaysOf({ ...entry("notice"), proof: {} })).toBe(DEFAULT_PROOF_KEEP_DAYS);
    expect(DEFAULT_PROOF_KEEP_DAYS).toBe(1096);
    expect(proofKeepDaysOf({ ...entry("notice"), proof: { keepDays: 400 } })).toBe(400);
  });
});
