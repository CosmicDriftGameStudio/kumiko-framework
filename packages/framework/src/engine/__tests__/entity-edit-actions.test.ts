import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { editScreen, stubWrite, textEntity, validateBoot } from "./boot-fixtures.ts";

function rentEntity() {
  return textEntity("rent", ["name"]);
}

describe("validateBoot — entityEdit actions", () => {
  test("navigate action with rowClick: true throws", () => {
    const feature = defineFeature("app", (r) => {
      r.entity(rentEntity());
      r.screen(
        editScreen("rent-edit", "rent", ["name"], {
          actions: [
            {
              kind: "navigate",
              id: "back",
              label: "actions.back",
              screen: "other",
              rowClick: true,
            },
          ],
        }),
      );
      r.screen({ id: "other", type: "custom", renderer: { react: "stub" } });
    });
    expect(() => validateBoot([feature])).toThrow(/action "back" sets rowClick: true/);
  });

  test("writeHandler action referencing an unregistered handler throws", () => {
    const feature = defineFeature("app", (r) => {
      r.entity(rentEntity());
      r.screen(
        editScreen("rent-edit", "rent", ["name"], {
          actions: [
            {
              kind: "writeHandler",
              id: "archive",
              label: "actions.archive",
              handler: "app:write:ghost",
            },
          ],
        }),
      );
    });
    expect(() => validateBoot([feature])).toThrow(/ghost/);
  });

  test("valid navigate + writeHandler actions boot cleanly", () => {
    const feature = defineFeature("app", (r) => {
      r.entity(rentEntity());
      r.writeHandler(stubWrite("archive", { schema: z.object({ id: z.string() }) }));
      r.screen(
        editScreen("rent-edit", "rent", ["name"], {
          actions: [
            { kind: "navigate", id: "back", label: "actions.back", screen: "other" },
            {
              kind: "writeHandler",
              id: "archive",
              label: "actions.archive",
              handler: "app:write:archive",
            },
          ],
        }),
      );
      r.screen({ id: "other", type: "custom", renderer: { react: "stub" } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});
