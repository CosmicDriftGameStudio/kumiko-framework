// `selfService: false` takes away the member's own start of an export or a deletion. What an admin
// starts, and cancelling and downloading, keep working.
import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import type { Account } from "../../__tests__/account-stage.ts";
import { USER_STATUS } from "../../user/index.ts";
import { createUserDataRightsFeature } from "../feature.ts";
import { exportJobsTable } from "../schema/export-job.ts";
import { UserDataRightsHandlers, UserDataRightsQueries } from "../web/constants.ts";
import { dataRightsSuite } from "./data-rights-stage.ts";

const { admin } = TestUsers;
const { stack, deletionRequested, exportReady, member, statusOf } = dataRightsSuite({
  collectCallbacks: true,
  rights: { selfService: false, appExportDownloadUrl: "https://app.example.test/export" },
  fileStore: createInMemoryFileProvider(),
  jobs: { consumerLane: "worker" },
});
let alice: Account;
beforeEach(async () => {
  alice = await member({ tenants: [admin.tenantId] });
});

test("only the member's own ways to start are not registered", () => {
  const { screens, writeHandlers } = createUserDataRightsFeature({ selfService: false });
  const full = createUserDataRightsFeature();
  const missing = (own: object, all: object) =>
    Object.keys(all)
      .filter((name) => !(name in own))
      .sort();
  expect(missing(screens, full.screens)).toEqual(["privacy-center"]);
  expect(missing(writeHandlers, full.writeHandlers)).toEqual([
    "confirm-deletion-by-token",
    "request-deletion",
    "request-deletion-by-email",
    "request-export",
  ]);
});

test.each([
  [UserDataRightsHandlers.requestExport, () => ({})],
  [UserDataRightsHandlers.requestDeletion, () => ({})],
  [UserDataRightsHandlers.requestDeletionByEmail, () => ({ email: alice.email })],
  [UserDataRightsHandlers.confirmDeletionByToken, () => ({ token: "some-token" })],
])("%s is refused and starts nothing", async (command, payload) => {
  const { httpStatus } = await stack.http.writeErr(command, payload(), alice);
  expect(httpStatus).toBeGreaterThanOrEqual(400);
  expect(await selectMany(stack.db, exportJobsTable, {})).toHaveLength(0);
  expect(await statusOf(alice)).toBe(USER_STATUS.Active);
});

describe("started by an admin", () => {
  const start = (command: string) => stack.http.writeOk(command, { userId: alice.id }, admin);

  test("an export still reaches the member, who sees its status", async () => {
    await start(UserDataRightsHandlers.requestExportForUser);
    await stack.drainJobs();
    expect(exportReady).toHaveLength(1);
    const status = await stack.http.queryOk(UserDataRightsQueries.exportStatus, {}, alice);
    expect(status).toMatchObject({ hasJob: true });
  });

  test("a deletion starts the grace period and the member can cancel it", async () => {
    await start(UserDataRightsHandlers.requestDeletionForUser);
    expect(await statusOf(alice)).toBe(USER_STATUS.DeletionRequested);
    expect(deletionRequested).toHaveLength(1);
    await stack.http.writeOk(UserDataRightsHandlers.cancelDeletion, {}, alice);
    expect(await statusOf(alice)).toBe(USER_STATUS.Active);
  });
});
