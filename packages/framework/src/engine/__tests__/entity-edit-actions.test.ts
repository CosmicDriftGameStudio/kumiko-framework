import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { editScreen, stubWrite, textEntity, validateBoot } from "./boot-fixtures.ts";

const back = { kind: "navigate", id: "back", label: "actions.back", screen: "other" } as const;
const archive = {
  kind: "writeHandler",
  id: "archive",
  label: "actions.archive",
  handler: "app:write:archive",
} as const;

const app = (actions: Parameters<typeof editScreen>[3]) =>
  defineFeature("app", (r) => {
    r.entity(textEntity("rent", ["name"]));
    r.writeHandler(stubWrite("archive", { schema: z.object({ id: z.string() }) }));
    r.screen(editScreen("rent-edit", "rent", ["name"], actions));
    r.screen({ id: "other", type: "custom", renderer: { react: "stub" } });
  });

describe("validateBoot — entityEdit actions", () => {
  test.each<[string, Parameters<typeof editScreen>[3], RegExp]>([
    [
      "a navigate action with rowClick: true",
      { actions: [{ ...back, rowClick: true }] },
      /action "back" sets rowClick: true/,
    ],
    [
      "a writeHandler action referencing an unregistered handler",
      { actions: [{ ...archive, handler: "app:write:ghost" }] },
      /ghost/,
    ],
  ])("%s throws", (_name, screen, message) => {
    expect(() => validateBoot([app(screen)])).toThrow(message);
  });

  test("valid navigate + writeHandler actions boot cleanly", () => {
    expect(() => validateBoot([app({ actions: [back, archive] })])).not.toThrow();
  });
});
