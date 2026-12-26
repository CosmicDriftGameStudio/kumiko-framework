import { describe, expect, test } from "bun:test";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import {
  groupByPreviousMode,
  type SettingsChannelState,
} from "@cosmicdrift/kumiko-types/notification-settings";
import type { NotificationPreferenceRow } from "../db/queries/preferences.ts";
import { effectiveCategoryMode, isPartlyOn } from "../notification-settings-view.ts";

const NAMES = ["app:notify:tips", "app:notify:plans"];
const registry = {
  getAllNotifications: () => new Map(),
  getAllConfigKeys: () => new Map(),
  getExtensionUsages: () => [],
} as unknown as Registry;

const entry = {
  kind: "marketing" as const,
  category: "offers",
  channels: { email: "off" as const },
  timeToLiveMinutes: 60,
};
const info = {
  category: "offers",
  kind: "marketing" as const,
  notifications: NAMES.map((name) => ({ name, entry })),
  channels: ["email"],
  whenUnreadChannels: [],
  collectedChannels: [],
  rings: false,
};

const row = (notificationType: string, enabled: boolean): NotificationPreferenceRow => ({
  userId: "u1",
  notificationType,
  channel: "email",
  enabled,
  onlyUnread: false,
  collected: false,
});

const view = (rows: readonly NotificationPreferenceRow[]) => ({
  registry,
  info,
  rows,
  policies: [],
  channel: "email",
});

describe("one marketing switch over several mails", () => {
  test("reads on while one mail still goes out", () => {
    const rows = [row("app:notify:tips", false), row("app:notify:plans", true)];
    expect(effectiveCategoryMode(view(rows))).toBe("immediate");
    expect(isPartlyOn(view(rows))).toBe(true);
  });

  test("reads off without consent", () => {
    expect(effectiveCategoryMode(view([]))).toBe("never");
    expect(isPartlyOn(view([]))).toBe(false);
  });

  test("reads off when the only choice is a refusal", () => {
    expect(effectiveCategoryMode(view([row("app:notify:tips", false)]))).toBe("never");
  });

  test("undo after switching a mix off does not switch the refused mail on again", () => {
    const state: SettingsChannelState = {
      channel: "email",
      own: null,
      hasOwnChoice: true,
      effective: "immediate",
      partlyOn: true,
      teamDefault: null,
      locked: false,
      lockedBy: null,
    };
    const tenant = { tenantId: "t1", tenantName: "Alpha" };
    expect([...groupByPreviousMode([{ tenant, state }], new Set(["t1"])).keys()]).toEqual([
      "never",
    ]);
  });
});
