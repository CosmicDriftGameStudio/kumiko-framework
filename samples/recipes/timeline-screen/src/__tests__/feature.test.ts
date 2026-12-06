import { describe, expect, test } from "bun:test";
import { defineFeature, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { broadcastFeature } from "../feature";
import { planRowsForLane } from "../plan-data";

describe("timeline-screen recipe", () => {
  test("the schedule screen passes boot validation", () => {
    expect(() => validateBoot(withBootValidatorFixture([broadcastFeature]))).not.toThrow();
  });

  test("a lane pointing at an unregistered query fails boot", () => {
    const broken = defineFeature("broadcast", (r) => {
      r.screen({
        id: "schedule",
        type: "timeline",
        nav: { label: "screen:schedule.title" },
        lanes: [{ id: "seasons", label: "x", query: "broadcast:query:plan:missing" }],
      });
    });
    expect(() => validateBoot(withBootValidatorFixture([broken]))).toThrow(
      /lane "seasons" query "broadcast:query:plan:missing" is not a registered query-handler/,
    );
  });

  test("a lane query returns only entries that touch the requested range", () => {
    const rows = planRowsForLane("seasons", { from: "2027-03-01", to: "2027-03-31" });
    expect(rows.map((row) => row.id)).toEqual(["s1-gap", "s2"]);
    expect(rows.find((row) => row.id === "s1-gap")?.kind).toBe("gap");
  });

  test("an entry opens a registered screen with its own entity id and search params", () => {
    const rows = planRowsForLane("seasons", { from: "2027-01-01", to: "2027-03-31" });
    const season = rows.find((row) => row.id === "s1");
    expect(season).toMatchObject({ entityId: "1", params: { tab: "episodes" } });
    expect(Object.keys(broadcastFeature.screens)).toContain(season?.screen ?? "");
  });

  test("the market filter keeps entries of that market and entries for all markets", () => {
    const range = { from: "2027-02-01", to: "2027-03-31" };
    const german = planRowsForLane("events", { ...range, market: "de" }).map((row) => row.id);
    expect(german).toEqual(["e1", "e3"]);
    expect(planRowsForLane("events", range)).toHaveLength(3);
  });

  test("an occasion has no end, so the screen draws it as a flag", () => {
    const [flag] = planRowsForLane("occasions", { from: "2027-02-01", to: "2027-02-28" });
    expect(flag?.end).toBeUndefined();
    expect(flag?.kind).toBe("flag");
  });
});
