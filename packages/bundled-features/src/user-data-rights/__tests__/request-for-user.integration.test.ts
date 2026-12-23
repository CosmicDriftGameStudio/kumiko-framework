// An admin asks for the export or the deletion of a member: whom they may ask for, what the
// member gets, and who is recorded as the one who asked.
import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { Account } from "../../__tests__/account-stage.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { USER_STATUS } from "../../user/index.ts";
import { DELETION_REQUESTED_FOR_USER_EVENT_QN } from "../events.ts";
import { EXPORT_JOB_STATUS, exportJobsTable } from "../schema/export-job.ts";
import { UserDataRightsHandlers } from "../web/constants.ts";
import { dataRightsSuite, newTenantId } from "./data-rights-stage.ts";

const { Active, DeletionRequested, Restricted } = USER_STATUS;
const { requestExportForUser, requestDeletionForUser, cancelDeletion } = UserDataRightsHandlers;
const { restrictAccount, liftRestriction } = UserDataRightsHandlers;
const DOWNLOAD_PAGE = "https://app.example.test/export";

const suite = dataRightsSuite({
  collectCallbacks: true,
  rights: { appExportDownloadUrl: DOWNLOAD_PAGE },
  fileStore: createInMemoryFileProvider(),
  jobs: { consumerLane: "worker" },
});
const { stack, member, outcome, statusOf, jobOf, deletionRequested, exportReady } = suite;

const of = ({ id }: { readonly id: string }) => ({ userId: id });
const aliceIn = (...more: Account["tenantId"][]) => member({ tenants: [newTenantId(), ...more] });
const adminOf = ({ tenantId }: Account): Account => ({
  ...userOfNewTenant(["Admin"]),
  tenantId,
  email: "admin@example.com",
});
const outsider = () => adminOf({ ...userOfNewTenant(), email: "" });
const eventsOf = (type: string) =>
  selectMany<{ createdBy: string; payload: unknown }>(stack.db, eventsTable, { type });
async function expectNothingAskedFor() {
  expect(await selectMany(stack.db, exportJobsTable)).toEqual([]);
  expect(await eventsOf(DELETION_REQUESTED_FOR_USER_EVENT_QN)).toEqual([]);
  expect(deletionRequested).toEqual([]);
}

test("the export goes to the member, the admin is the one who asked", async () => {
  const alice = await aliceIn();
  const admin = adminOf(alice);
  const answer = await stack.http.writeOk<{ jobId: string; status: string; isExisting: boolean }>(
    requestExportForUser,
    of(alice),
    admin,
  );
  const { jobId } = answer;
  expect(answer).toEqual({ jobId, status: expect.any(String), isExisting: false });
  const [created, ...others] = await eventsOf("export-job.created");
  expect(others).toEqual([]);
  expect(created?.createdBy).toBe(admin.id);
  expect(JSON.stringify(created?.payload)).not.toContain("token");

  await stack.drainJobs();
  expect(await jobOf(jobId)).toMatchObject({
    userId: alice.id,
    requestedFromTenantId: alice.tenantId,
    status: EXPORT_JOB_STATUS.Done,
  });
  expect(exportReady).toMatchObject([{ ...of(alice), userEmail: alice.email }]);
  expect(exportReady[0]?.downloadUrl).toStartWith(DOWNLOAD_PAGE);
});

test("the deletion is mailed to the member, who can cancel it", async () => {
  const alice = await aliceIn();
  const admin = adminOf(alice);
  const { gracePeriodEnd, ...answer } = await stack.http.writeOk<{ gracePeriodEnd: string }>(
    requestDeletionForUser,
    of(alice),
    admin,
  );
  expect(answer).toMatchObject({ ...of(alice), status: DeletionRequested });
  expect(await statusOf(alice)).toBe(DeletionRequested);
  const mail = { ...of(alice), userEmail: alice.email, gracePeriodEnd };
  expect(deletionRequested).toMatchObject([mail]);
  // Exactly these fields: the address of the member stays out of the log.
  expect(await eventsOf(DELETION_REQUESTED_FOR_USER_EVENT_QN)).toMatchObject([
    { createdBy: admin.id },
  ]);
  const [audit] = await eventsOf(DELETION_REQUESTED_FOR_USER_EVENT_QN);
  const { tenantId } = alice;
  expect(audit?.payload).toEqual({
    ...of(alice),
    requestedBy: admin.id,
    tenantId,
    gracePeriodEnd,
  });
  await stack.http.writeOk(cancelDeletion, {}, alice);
  expect(await statusOf(alice)).toBe(Active);
});

describe.each([
  ["export", requestExportForUser],
  ["deletion", requestDeletionForUser],
])("the %s is refused", (_what, handler) => {
  test("to a member, and to the admin of another tenant", async () => {
    const alice = await aliceIn();
    expect(await outcome(handler, of(alice), alice)).toBe("403 access_denied");
    const notTheirs = "403 target_user_not_in_admin_tenant";
    expect(await outcome(handler, of(alice), outsider())).toBe(notTheirs);
    expect(await statusOf(alice)).toBe(Active);
    await expectNothingAskedFor();
  });
});

describe("the deletion is refused", () => {
  test("for a member of several tenants, which an outsider does not learn", async () => {
    const alice = await aliceIn(newTenantId());
    const admin = adminOf(alice);
    const asked = (as: Account) => outcome(requestDeletionForUser, of(alice), as);
    expect(await asked(admin)).toBe("422 member_of_other_tenants");
    expect(await asked({ ...admin, roles: ["SystemAdmin"] })).toBe("422 member_of_other_tenants");
    expect(await asked(outsider())).toBe("403 target_user_not_in_admin_tenant");
    expect(await statusOf(alice)).toBe(Active);
    await expectNothingAskedFor();
  });

  test("for someone above the admin, before their other tenants are mentioned", async () => {
    const owner = await member();
    for (const [tenantId, role] of [
      [owner.tenantId, "TenantAdmin"],
      [newTenantId(), "Member"],
    ] as const) {
      await seedTenantMembership(stack.db, { userId: owner.id, tenantId, roles: [role] });
    }
    expect(await outcome(requestDeletionForUser, of(owner), adminOf(owner))).toBe(
      "403 target_user_outranks_actor",
    );
    await expectNothingAskedFor();
  });

  test("while the member is restricted, and works once that is lifted", async () => {
    const alice = await aliceIn();
    const admin = adminOf(alice);
    const asked = () => outcome(requestDeletionForUser, of(alice), admin);
    expect(await outcome(liftRestriction, of(alice), admin)).toBe("422 not_restricted");
    expect(await outcome(restrictAccount, of(alice), admin)).toBe("200");
    expect(await asked()).toBe("422 restricted_member");
    expect(await statusOf(alice)).toBe(Restricted);
    await expectNothingAskedFor();

    expect(await outcome(liftRestriction, of(alice), admin)).toBe("200");
    expect(await statusOf(alice)).toBe(Active);
    expect(await asked()).toBe("200");
    expect(await statusOf(alice)).toBe(DeletionRequested);
    expect(deletionRequested).toHaveLength(1);
  });
});
