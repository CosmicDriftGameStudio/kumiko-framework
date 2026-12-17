import { expect, test } from "bun:test";
import { CAPS_USAGE_QUERY } from "@cosmicdrift/kumiko-renderer";
import { CapOverviewQueries } from "../web/constants.ts";

test("the renderer's copy of the usage query name follows a rename", () => {
  expect(CAPS_USAGE_QUERY).toBe(CapOverviewQueries.capsUsage);
});
