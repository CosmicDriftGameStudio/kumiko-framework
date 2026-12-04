import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";

type Lane = { id: string; label: string; query: string };

function makeFeature(
  lanes: readonly Lane[],
  filter?: { payloadKey: string; label: string; options: { value: string; label: string }[] },
) {
  return defineFeature("plan", (r) => {
    r.queryHandler({
      name: "seasons",
      schema: z.object({}),
      access: { roles: ["User"] },
      handler: async () => ({ rows: [] }),
    });
    r.screen({
      id: "schedule",
      type: "timeline",
      lanes: [...lanes],
      ...(filter !== undefined && { filter }),
    });
  });
}

const goodLane: Lane = { id: "seasons", label: "Seasons", query: "plan:query:seasons" };
const boot = (feature: ReturnType<typeof makeFeature>) => () =>
  validateBoot(withBootValidatorFixture([feature]));

describe("timeline screen boot validation", () => {
  test("a valid definition boots", () => {
    expect(boot(makeFeature([goodLane]))).not.toThrow();
  });

  test("empty lanes are rejected", () => {
    expect(boot(makeFeature([]))).toThrow(/\(timeline\)/);
  });

  test("duplicate lane ids are rejected", () => {
    expect(boot(makeFeature([goodLane, goodLane]))).toThrow(/lane/i);
  });

  test("a lane query that is not registered is rejected", () => {
    expect(boot(makeFeature([{ ...goodLane, query: "plan:query:missing" }]))).toThrow(
      /lane "seasons" query "plan:query:missing" is not a registered query-handler/,
    );
  });

  test("a filter without options is rejected", () => {
    expect(
      boot(makeFeature([goodLane], { payloadKey: "market", label: "m", options: [] })),
    ).toThrow(/filter/i);
  });

  test.each(["from", "to"])(
    "a filter payloadKey of %s is reserved for the window",
    (payloadKey) => {
      const options = [{ value: "de", label: "DE" }];
      expect(boot(makeFeature([goodLane], { payloadKey, label: "m", options }))).toThrow(
        /reserved for the visible window/,
      );
    },
  );
});
