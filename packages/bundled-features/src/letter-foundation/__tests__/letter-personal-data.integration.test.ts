// What a letter leaves behind about people: events without plaintext, the staff member's own
// export, and nothing after the retention period or the end of the tenant.

import { describe, expect, test } from "bun:test";
import { createFileContext } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import { runRetentionCleanup } from "../../data-retention/run-retention-cleanup.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { letterDeleteHook, letterExportHook } from "../user-data-hooks.ts";
import { APPROVER, CLERK, letterStage, SENT, SYSTEM_ADMIN, TENANT } from "./letter-harness.ts";

const {
  advance,
  approve,
  boundFiles,
  claims,
  clock,
  fileProvider,
  handOver,
  letter,
  letterRow,
  outcome,
  plaintextInEvents,
  poll,
  stack,
  stateOf,
} = letterStage({ handoverHoldMs: 300, limitCents: 100_000 });

test("no event carries the address or the name, from sending to delivery", async () => {
  const letterId = await handOver();
  advance({ minutes: 11 });
  await poll();
  expect(await outcome(letterId)).toEqual(SENT);
  const recipient = ["Erika", "Mustermann", "Musterstraße", "Musterstadt", "12345"];
  expect(await plaintextInEvents(recipient)).toEqual([]);
});

describe("the user-data export of a staff member", () => {
  const hookCtx = (userId: typeof CLERK.id) => ({
    db: createTenantDb({ db: stack().db, tenantId: TENANT, mode: "tenant" }),
    registry: stack().registry,
    tenantId: TENANT,
    userId,
  });
  const exportOf = async (userId: typeof CLERK.id) => {
    const snippet = await letterExportHook(hookCtx(userId));
    return snippet && { entity: snippet.entity, rows: snippet.rows };
  };

  test("lists the user's letters without recipient, also after the delete hook", async () => {
    const id = await letter();
    const ownPart = {
      entity: "letter",
      rows: [expect.objectContaining({ id, createdBy: CLERK.id })],
    };
    const exported = await exportOf(CLERK.id);
    expect(exported).toEqual(ownPart);
    const recipientFields = [
      "recipientName",
      "recipientStreet",
      "recipientHouseNumber",
      "recipientPostalCode",
      "recipientCity",
      "recognizedAddress",
      "failureDetail",
      "resolutionNote",
    ];
    const fields = Object.keys(exported?.rows[0] ?? {});
    expect(fields.filter((field) => recipientFields.includes(field))).toEqual([]);

    expect(await letterDeleteHook(hookCtx(CLERK.id), "delete")).toBeUndefined();
    expect(await exportOf(CLERK.id)).toEqual(ownPart);
  });

  test("lists a letter once for a user who created and approved it", async () => {
    const id = await letter({}, APPROVER);
    await approve(id);
    expect(await exportOf(APPROVER.id)).toEqual({
      entity: "letter",
      rows: [expect.objectContaining({ id, approvedBy: APPROVER.id })],
    });
  });

  test("is empty for a user who touched no letter", async () => {
    await letter();
    expect(await exportOf(SYSTEM_ADMIN.id)).toBeNull();
  });
});

test("after the retention period letter, PDF and proofs are gone; sources stay", async () => {
  const letterId = await handOver({ shippingMode: "einwurf" });
  advance({ minutes: 11 });
  await poll();
  expect(await stateOf(letterId)).toBe("sent");
  expect(await claims()).toEqual([]);

  const generatedFiles = async () => [
    await boundFiles(letterId, "mergedFileRefId"),
    await boundFiles(letterId, "proofFileRefIds"),
  ];
  const generated = await generatedFiles();
  expect(generated.map((files) => files.length)).toEqual([1, 1]);
  expect(fileProvider.keys()).toEqual(expect.arrayContaining(generated.flat()));
  const sources = fileProvider.keys().filter((key) => !generated.flat().includes(key));
  expect(sources).toEqual([expect.stringContaining("/letters/doc-")]);

  const { db, registry } = stack();
  const { hardDeleted } = await runRetentionCleanup({
    db,
    registry,
    tenantId: TENANT,
    preloadedTenantPreset: null,
    now: clock()
      .now()
      .add({ hours: 24 * 365 * 8 }),
    files: createFileContext(() => Promise.resolve(fileProvider)),
  });
  expect(hardDeleted).toBeGreaterThanOrEqual(1);
  expect(await letterRow(letterId)).toBeUndefined();
  expect(await generatedFiles()).toEqual([[], []]);
  expect(fileProvider.keys()).toEqual(sources);
});

test("deleting the tenant removes its letters and claims", async () => {
  const tenant = { id: TENANT, key: `t-${TENANT}`, name: "Tenant" };
  await stack().http.writeOk(TenantHandlers.create, tenant, SYSTEM_ADMIN);
  const profile = { profileKey: "eu-dsgvo" };
  await stack().http.writeOk("compliance-profiles:write:set-profile", profile, CLERK);
  const letterId = await handOver();
  expect(await claims()).toEqual(["submitted"]);

  await seedDestroyingTenant(stack(), TENANT);
  expect(await driveDestructionToCompletion(stack(), stack().db, TENANT)).toBe("destroyed");
  // Table reads only: a request of a destroyed tenant is refused and leaves that status in a cache
  // that the other test files of the process share.
  expect(await letterRow(letterId)).toBeUndefined();
  expect(await claims()).toEqual([]);
});
