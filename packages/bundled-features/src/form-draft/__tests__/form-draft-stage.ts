// Shared stage of the form-draft tests: users save drafts over HTTP, if need be on an earlier day.

import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  outcomeOf,
  setupTestStackForSuite,
  userOfNewTenant,
  writtenAt,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack, TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { formDraftTable } from "../executor.ts";
import { createFormDraftFeature } from "../feature.ts";
import type { GetDraftResult } from "../handlers/get.query.ts";
import type { ListDraftsResult } from "../handlers/list.query.ts";
import { FormDraftHandlers, FormDraftQueries } from "../web/constants.ts";

export const CLEANUP_JOB = "form-draft:job:cleanup";

export const newOwner = (): SessionUser => userOfNewTenant(["TenantMember"]);

/** Runs `write` as if it happened that many days ago. */
export const daysAgo = <T>(days: number, write: () => Promise<T>): Promise<T> =>
  writtenAt(Temporal.Now.instant().subtract({ hours: 24 * days }), write);

export function draftSteps(stack: TestStack) {
  const { save, discard } = FormDraftHandlers;
  return {
    save: (user: SessionUser, draftKey: string, values: object = {}, stepIndex = 0) =>
      stack.http.writeOk(save, { draftKey, values, stepIndex }, user),
    saveOutcome: async (user: SessionUser, draftKey: string, values: object = {}) =>
      outcomeOf(await stack.http.write(save, { draftKey, values, stepIndex: 0 }, user)),
    discard: (user: SessionUser, draftKey: string, releaseFiles?: boolean) =>
      stack.http.writeOk(discard, { draftKey, releaseFiles }, user),

    async draft(user: SessionUser, draftKey: string) {
      const { get } = FormDraftQueries;
      return (await stack.http.queryOk<GetDraftResult>(get, { draftKey }, user)).draft;
    },
    async listed(user: SessionUser, screenId: string) {
      const { list } = FormDraftQueries;
      return (await stack.http.queryOk<ListDraftsResult>(list, { screenId }, user)).drafts;
    },

    /** The keys of all drafts stored for this user in this tenant. */
    async storedKeys({ tenantId, id: ownerId }: SessionUser): Promise<string[]> {
      const rows = await selectMany<{ draftKey: string }>(stack.db, formDraftTable, {
        tenantId,
        ownerId,
      });
      return rows.map(({ draftKey }) => draftKey).sort();
    },
  };
}

export function formDraftStage(options: Partial<TestStackOptions> = {}) {
  const stack = setupTestStackForSuite(() => ({
    features: [createFormDraftFeature(), createConfigFeature()],
    ...options,
  }));
  return { stack, ...draftSteps(stack) };
}
