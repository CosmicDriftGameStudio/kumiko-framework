// What happens to the drafts of a user who exports their data or is forgotten. That a failed delete
// stops the forget run is covered in user-data-rights: failing here would need an optimistic-lock
// race.

import { describe, expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import {
  dataRightsSuite,
  encryptedAccounts,
} from "../../user-data-rights/__tests__/data-rights-stage.ts";
import { readStoredDraft } from "../decrypt-draft.ts";
import { createFormDraftFeature } from "../feature.ts";
import { formDraftDeleteHook, formDraftExportHook } from "../user-data-hooks.ts";
import { draftSteps, newOwner } from "./form-draft-stage.ts";

const { stack, dueMember, runForget, storedText } = dataRightsSuite({
  features: [createFormDraftFeature()],
});
const { save, storedKeys } = draftSteps(stack);

const hookContext = ({ tenantId, id: userId }: SessionUser) => ({
  db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId,
  userId,
});

/** The owner, a colleague and the owner's id in another tenant, each with a draft. */
async function threeOwners() {
  const owner = newOwner();
  const colleague = colleagueOf(owner);
  const elsewhere = { ...owner, tenantId: userOfNewTenant().tenantId };
  await save(owner, "wizard:owner", { name: "owner's" });
  await save(colleague, "wizard:colleague", { name: "colleague's" });
  await save(elsewhere, "wizard:elsewhere", { name: "elsewhere" });
  return { owner, colleague, elsewhere };
}

test("the export holds the user's own drafts in this tenant, or nothing", async () => {
  const { owner } = await threeOwners();
  expect(await formDraftExportHook(hookContext(owner))).toEqual({
    entity: "form-draft",
    rows: [
      {
        draftKey: "wizard:owner",
        draft: { values: { name: "owner's" }, stepIndex: 0, savedAt: expect.any(String) },
        insertedAt: expect.anything(),
      },
    ],
  });
  expect(await formDraftExportHook(hookContext(newOwner()))).toBeNull();
});

test("the delete hook removes all of the user's own drafts, and may run again", async () => {
  const { owner, colleague, elsewhere } = await threeOwners();
  await save(owner, "wizard:second");

  await formDraftDeleteHook(hookContext(owner), "delete");
  await formDraftDeleteHook(hookContext(owner), "delete");

  expect(await storedKeys(owner)).toEqual([]);
  expect(await storedKeys(colleague)).toEqual(["wizard:colleague"]);
  expect(await storedKeys(elsewhere)).toEqual(["wizard:elsewhere"]);
});

describe("with encrypted accounts", () => {
  const { keyState } = encryptedAccounts();

  test("forgetting the user leaves no readable draft, not even in the events", async () => {
    const owner = await dueMember();
    const colleague = colleagueOf(owner);
    await save(owner, "wizard:owner", { name: "Van of the owner" });
    await save(owner, "wizard:owner", { name: "Bus of the owner" });
    await save(colleague, "wizard:colleague", { name: "Van of the colleague" });

    /** Every draft of the user the events hold, decrypted; null when that is impossible. */
    const draftNames = async ({ id }: SessionUser) => {
      const text = await storedText({ aggregateType: "form-draft" });
      expect(text).not.toContain("Van of");
      const stored = (text.match(/kumiko-pii:v\d+:[^"]+/g) ?? []).filter((it) => it.includes(id));
      const drafts = await Promise.all(stored.map(readStoredDraft));
      return [...new Set(drafts.map((draft) => draft?.values["name"] ?? null))];
    };
    expect(await draftNames(owner)).toEqual(["Van of the owner", "Bus of the owner"]);

    const run = await runForget();
    expect(run).toMatchObject({ errors: [], incomplete: [], processedUserIds: [owner.id] });

    expect(await storedKeys(owner)).toEqual([]);
    expect(await draftNames(owner)).toEqual([null]);
    expect(await keyState({ kind: "user", userId: owner.id })).toBe("erased");
    expect(await draftNames(colleague)).toEqual(["Van of the colleague"]);
    expect(await storedKeys(colleague)).toEqual(["wizard:colleague"]);
  });
});
