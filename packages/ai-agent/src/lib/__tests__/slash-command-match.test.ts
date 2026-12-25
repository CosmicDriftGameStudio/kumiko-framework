import { describe, expect, test } from "bun:test";
import type { AvailableSlashCommand } from "../../slash-command-types.ts";
import {
  isComposingArgument,
  matchingSlashCommands,
  slashCommandQuery,
} from "../slash-command-match.ts";
import type { Translate } from "../translate.ts";

const LABELS: Readonly<Record<string, string>> = {
  "app:cmd.handover": "Übergabe planen",
  "app:cmd.openVisits": "Offene Besuche",
};

const t: Translate = (key) => LABELS[key] ?? key;

const COMMANDS: readonly AvailableSlashCommand[] = [
  {
    id: "handover",
    label: "app:cmd.handover",
    target: { kind: "open_form", screenId: "visits:screen:handover-form" },
  },
  {
    id: "open-visits",
    label: "app:cmd.openVisits",
    target: { kind: "navigate", screenId: "visits:screen:visit-list" },
  },
];

function matchedIds(query: string): readonly string[] {
  return matchingSlashCommands(COMMANDS, query, t).map((command) => command.id);
}

describe("slashCommandQuery", () => {
  test("returns the text after a leading slash", () => {
    expect(slashCommandQuery("/über")).toBe("über");
    expect(slashCommandQuery("/")).toBe("");
  });

  test("is undefined for drafts that are no slash command", () => {
    expect(slashCommandQuery("")).toBeUndefined();
    expect(slashCommandQuery("plan /handover")).toBeUndefined();
    expect(slashCommandQuery("/handover\nmore text")).toBeUndefined();
  });
});

describe("matchingSlashCommands", () => {
  test("an empty query lists every command", () => {
    expect(matchedIds("")).toEqual(["handover", "open-visits"]);
  });

  test("matches a prefix of the translated label, ignoring case and diacritics", () => {
    expect(matchedIds("UEB")).toEqual([]);
    expect(matchedIds("ÜBER")).toEqual(["handover"]);
    expect(matchedIds("uber")).toEqual(["handover"]);
  });

  test("matches inside the label and on the command id", () => {
    expect(matchedIds("besuche")).toEqual(["open-visits"]);
    expect(matchedIds("open-vis")).toEqual(["open-visits"]);
  });

  test("returns nothing when no label or id contains the query", () => {
    expect(matchedIds("rechnung")).toEqual([]);
  });
});

describe("isComposingArgument", () => {
  const composeCommands: readonly AvailableSlashCommand[] = [
    ...COMMANDS,
    {
      id: "plan",
      label: "app:cmd.plan",
      target: { kind: "compose" },
    },
  ];
  const tt: Translate = (key) => (key === "app:cmd.plan" ? "Übergabe planen" : t(key));

  test("is true once a compose command's name is complete and followed by a space", () => {
    expect(isComposingArgument(composeCommands, "ubergabe planen ", tt)).toBe(true);
    expect(isComposingArgument(composeCommands, "Übergabe planen 01.12. 10 Uhr", tt)).toBe(true);
  });

  test("is false while the name is still being typed, and for other command kinds", () => {
    expect(isComposingArgument(composeCommands, "ubergabe plan", tt)).toBe(false);
    expect(isComposingArgument(composeCommands, "Offene Besuche ", tt)).toBe(false);
  });

  test("stays open while a longer command still matches the query", () => {
    const longer: AvailableSlashCommand = {
      id: "plan-visit",
      label: "app:cmd.planVisit",
      target: { kind: "compose" },
    };
    const both = [
      { id: "plan", label: "app:cmd.short", target: { kind: "compose" } } as const,
      { ...longer, label: "app:cmd.long" },
    ];
    const names: Translate = (key) => (key === "app:cmd.short" ? "plan" : "plan visit");
    expect(isComposingArgument(both, "plan ", names)).toBe(false);
    expect(isComposingArgument(both, "plan v", names)).toBe(false);
    expect(isComposingArgument(both, "plan tomorrow", names)).toBe(true);
    expect(isComposingArgument(both, "plan visit tomorrow", names)).toBe(true);
  });
});
