// The nightly job that deletes drafts nobody has touched for the retention window. It sweeps the
// drafts of every tenant, so each test starts on an empty stack.

import { describe, expect, test } from "bun:test";
import { qn, type SessionUser, toKebab } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { emptyStackBeforeEachTest, runJob } from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { selectStaleDraftsBatch } from "../db/queries/cleanup.ts";
import { createFormDraftFeature } from "../feature.ts";
import {
  deleteStaleDraftsBatch,
  FORM_DRAFT_RETENTION_DAYS_CONFIG_KEY,
} from "../handlers/cleanup.job.ts";
import { FORM_DRAFT_FEATURE_NAME } from "../web/constants.ts";
import { CLEANUP_JOB, daysAgo, formDraftStage, newOwner } from "./form-draft-stage.ts";

const configResolver = createConfigResolver();
const jobs = { consumerLane: "worker" } as const;

function cleanupStage(options: Parameters<typeof formDraftStage>[0]) {
  const stage = formDraftStage({ jobs, ...options });
  const { stack, save, storedKeys } = stage;
  emptyStackBeforeEachTest(stack);
  return {
    ...stage,
    /** One draft per age in days, "wizard:<age>"; returns the ages the job leaves. */
    async keptAges(ages: readonly number[]): Promise<number[]> {
      const owner = newOwner();
      for (const age of ages) await daysAgo(age, () => save(owner, `wizard:${age}`));
      await runJob(stack, CLEANUP_JOB);
      const kept = (await storedKeys(owner)).map((key) => Number(key.replace("wizard:", "")));
      return kept.sort((a, b) => a - b);
    },
  };
}

const AROUND_THE_DEFAULT = [0, 3, 29, 31];

describe("with the config feature", () => {
  const stage = cleanupStage({
    features: [createFormDraftFeature(), createConfigFeature()],
    extraContext: ({ registry }) => ({
      configResolver,
      configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
    }),
  });
  const { stack, save, storedKeys, keptAges } = stage;

  test("the retention setting is one the feature registers", () => {
    const registered = Object.keys(createFormDraftFeature().configKeys ?? {}).map((key) =>
      qn(toKebab(FORM_DRAFT_FEATURE_NAME), "config", toKebab(key)),
    );
    expect(registered).toContain(FORM_DRAFT_RETENTION_DAYS_CONFIG_KEY);
  });

  test("drafts go after 30 days unless configured otherwise", async () => {
    expect(await keptAges(AROUND_THE_DEFAULT)).toEqual([0, 3, 29]);
  });

  test("drafts go after the configured number of days", async () => {
    const setting = { key: FORM_DRAFT_RETENTION_DAYS_CONFIG_KEY, value: 2 };
    await stack.http.writeOk(ConfigHandlers.set, setting, TestUsers.systemAdmin);
    expect(await keptAges([1, 3])).toEqual([1]);
  });

  test("the last save counts, not the first", async () => {
    const owner = newOwner();
    for (const draftKey of ["wizard:abandoned", "wizard:resumed"]) {
      await daysAgo(60, () => save(owner, draftKey));
    }
    await daysAgo(31, () => save(owner, "wizard:abandoned"));
    await daysAgo(29, () => save(owner, "wizard:resumed"));

    await runJob(stack, CLEANUP_JOB);
    expect(await storedKeys(owner)).toEqual(["wizard:resumed"]);
  });

  describe("one batch", () => {
    const staleForADay = (without: string[] = []) =>
      selectStaleDraftsBatch(stack.db, 1, 10, without);

    async function staleDraft() {
      const owner: SessionUser = newOwner();
      await daysAgo(5, () => save(owner, "wizard:stale"));
      const [row, ...others] = await staleForADay();
      if (!row || others.length > 0) throw new Error("expected exactly one stale draft");
      return { owner, row };
    }

    test("deletes a draft that is still stale", async () => {
      const { owner, row } = await staleDraft();
      const outcome = await deleteStaleDraftsBatch([row], stack.db, 1, undefined);
      expect(outcome).toEqual({ deletedRows: [row], skippedCount: 0, deferredIds: [] });
      expect(await storedKeys(owner)).toEqual([]);
    });

    // The sweep goes on as long as a batch deletes or skips, so skips are counted apart.
    test("skips a draft that was saved again after it was selected", async () => {
      const { owner, row } = await staleDraft();
      await save(owner, "wizard:stale");
      const outcome = await deleteStaleDraftsBatch([row], stack.db, 1, undefined);
      expect(outcome).toEqual({ deletedRows: [], skippedCount: 1, deferredIds: [] });
      expect(await storedKeys(owner)).toEqual(["wizard:stale"]);
    });

    test("defers a draft it cannot decrypt, whose files would be orphaned", async () => {
      const { owner, row } = await staleDraft();
      const unreadable = { ...row, draft: null, draftUnreadable: true } as const;
      const outcome = await deleteStaleDraftsBatch([unreadable], stack.db, 1, undefined);
      expect(outcome).toEqual({ deletedRows: [], skippedCount: 0, deferredIds: [row.id] });
      expect(await storedKeys(owner)).toEqual(["wizard:stale"]);
      expect(await staleForADay([row.id])).toEqual([]);
    });
  });
});

describe("without the config feature", () => {
  const { keptAges } = cleanupStage({ features: [createFormDraftFeature()] });

  test("the app starts, and drafts go after 30 days", async () => {
    expect(await keptAges(AROUND_THE_DEFAULT)).toEqual([0, 3, 29]);
  });
});
