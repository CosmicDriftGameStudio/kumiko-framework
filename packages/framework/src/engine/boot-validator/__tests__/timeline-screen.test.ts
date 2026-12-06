import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import type { TimelineScreenDefinition } from "../../types/screen.ts";

type Lane = { id: string; label: string; query: string };

function makeFeature(
  lanes: readonly Lane[],
  filter?: { payloadKey: string; label: string; options: { value: string; label: string }[] },
  extra: Partial<Pick<TimelineScreenDefinition, "panels" | "actions" | "actionsRecordQuery">> = {},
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
      ...extra,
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

  const statPanel = (query: string) =>
    ({
      kind: "stat-group",
      id: "kpis",
      stats: [{ kind: "stat", id: "gaps", label: "Gaps", query, valueField: "count" }],
    }) as const;

  test("a panel with a registered query boots", () => {
    expect(
      boot(makeFeature([goodLane], undefined, { panels: [statPanel("plan:query:seasons")] })),
    ).not.toThrow();
  });

  test("a panel stat query that is not registered is rejected", () => {
    expect(
      boot(makeFeature([goodLane], undefined, { panels: [statPanel("plan:query:missing")] })),
    ).toThrow(/\(timeline\) stat-group "kpis" child "gaps".*plan:query:missing/);
  });

  const someAction = {
    kind: "clientAction",
    id: "go",
    icon: "check",
    label: "Go",
    action: "plan:go",
  } as const;

  test("an actionsRecordQuery that is not registered is rejected", () => {
    expect(
      boot(
        makeFeature([goodLane], undefined, {
          actions: [someAction],
          actionsRecordQuery: "plan:query:missing",
        }),
      ),
    ).toThrow(/actionsRecordQuery.*plan:query:missing/);
  });

  test("an actionsRecordQuery without actions is rejected", () => {
    expect(
      boot(makeFeature([goodLane], undefined, { actionsRecordQuery: "plan:query:seasons" })),
    ).toThrow(/actionsRecordQuery without actions/);
  });

  test("a navigate action to an unknown screen is rejected", () => {
    expect(
      boot(
        makeFeature([goodLane], undefined, {
          actions: [
            { kind: "navigate", id: "go", icon: false, label: "Go", screen: "plan:screen:nowhere" },
          ],
        }),
      ),
    ).toThrow(/nowhere/);
  });

  test("a drawer action is rejected", () => {
    expect(
      boot(
        makeFeature([goodLane], undefined, {
          actions: [
            {
              kind: "drawer",
              id: "d",
              icon: "calendar",
              label: "D",
              screen: "plan:screen:schedule",
            },
          ],
        }),
      ),
    ).toThrow(/no drawer host/);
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
