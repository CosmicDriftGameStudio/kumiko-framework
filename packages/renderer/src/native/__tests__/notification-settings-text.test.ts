import { describe, expect, test } from "bun:test";
import type { CellEntry } from "@cosmicdrift/kumiko-types/notification-settings";
import { lockNoteOf } from "../notifications/settings-text.ts";

const lockedEntry = (lockedByYou: boolean): CellEntry => ({
  tenant: { tenantId: "tenant-1", tenantName: "Berger" },
  state: {
    channel: "email",
    own: null,
    hasOwnChoice: false,
    effective: "immediate",
    teamDefault: "immediate",
    locked: true,
    lockedBy: { kind: "person", displayName: "Thomas Berger" },
    lockedByYou,
  },
});

const noteOf = (lockedByYou: boolean) =>
  lockNoteOf(
    [lockedEntry(lockedByYou)],
    (mode) => mode,
    (key) => key,
  );

describe("lockNoteOf", () => {
  test("tells the person who set the fixed default that it was them", () => {
    expect(noteOf(true)).toBe("delivery.settings.lockedByYou");
  });

  test("names the setter to everybody else", () => {
    expect(noteOf(false)).toBe("delivery.settings.lockedBy");
  });
});
