// The built-in probes against a search service that fails and without Redis, and the empty texts of
// a tenant that has no probe of its own.

import { expect, test } from "bun:test";
import {
  createInMemorySearchAdapter,
  type SearchAdapter,
} from "@cosmicdrift/kumiko-framework/search";
import {
  type EditRelatedListSection,
  pickEmptyStateText,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { BuiltInProbeKeys } from "../built-in-probes.ts";
import { ProbeTextKeys } from "../constants.ts";
import { ScreenTextKeys, systemCheckScreen } from "../screens.ts";
import { readinessSuite } from "./readiness-test-stack.ts";

const unreachableSearch: SearchAdapter = {
  ...createInMemorySearchAdapter(),
  search: async () => {
    throw new Error("connect ECONNREFUSED meili.internal:7700");
  },
};

// Hides Redis from the probes: the stack builds it, the context override removes it.
const { checkedRows, checkedRow, summary } = readinessSuite({
  extraContext: { searchAdapter: unreachableSearch, redis: undefined },
});

function latestEmptyTitleFor(latestSummary: Readonly<Record<string, unknown>>): string | undefined {
  const latest = systemCheckScreen(false).layout.sections.find(
    (section): section is EditRelatedListSection =>
      section.kind === "relatedList" && section.id === "latest",
  );
  return pickEmptyStateText(latest?.emptyState, latestSummary)?.title;
}

test("an unreachable search service fails with its own text and keeps the raw error out", async () => {
  const search = await checkedRow(userOfNewTenant(["SystemAdmin"]), "readiness:probe:search");

  expect(search).toMatchObject({
    status: "failed",
    message: { i18nKey: BuiltInProbeKeys.searchUnavailable },
  });
  expect(JSON.stringify(search)).not.toContain("meili.internal");
});

test("the cache probe is skipped as not configured without Redis", async () => {
  const cache = await checkedRow(userOfNewTenant(["SystemAdmin"]), "readiness:probe:cache");

  expect(cache).toMatchObject({
    status: "skipped",
    message: { i18nKey: ProbeTextKeys.notConfigured },
  });
});

test("the screen asks for a first check, and after one without visible rows says there is nothing to check", async () => {
  const admin = userOfNewTenant();
  expect(latestEmptyTitleFor(await summary(admin))).toBe(ScreenTextKeys.latestEmpty);

  expect(await checkedRows(admin)).toEqual([]);

  expect(latestEmptyTitleFor(await summary(admin))).toBe(ScreenTextKeys.latestNothingToCheck);
});
