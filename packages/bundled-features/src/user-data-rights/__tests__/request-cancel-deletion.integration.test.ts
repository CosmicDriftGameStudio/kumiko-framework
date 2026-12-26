// A signed-in member asks for the deletion of the account and takes it back.
import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { seedComplianceProfile } from "../../compliance-profiles/seeding.ts";
import { USER_STATUS } from "../../user/index.ts";
import { UserDataRightsHandlers } from "../web/constants.ts";
import { aMinuteAgo, dataRightsSuite, daysUntil, newTenantId } from "./data-rights-stage.ts";

const { requestDeletion, cancelDeletion } = UserDataRightsHandlers;
const { Active, DeletionRequested, Restricted, Deleted } = USER_STATUS;

const suite = dataRightsSuite({
  collectCallbacks: true,
  // With a secret but no page to cancel on, so the mail must not carry a link.
  rights: { deletionTokenSecret: "test-deletion-secret-0123456789abcdef" }, // gitleaks:allow fake
  dbPoolMax: 10,
});
const { stack, deletionRequested, failing, member, rowOf, statusOf } = suite;

type Answer = { userId: string; status: string; gracePeriodEnd: string };
const request = (as: SessionUser) => stack.http.writeOk<Answer>(requestDeletion, {}, as);
const cancel = (as: SessionUser) => stack.http.writeOk<Answer>(cancelDeletion, {}, as);
const refused = (reason: string, currentStatus?: string) => ({
  httpStatus: 422,
  code: "unprocessable",
  details: { reason, ...(currentStatus && { currentStatus }) },
});

describe("requesting the deletion", () => {
  test("starts the grace period of this account only and tells the app", async () => {
    const [alice, bob] = [await member(), await member()];
    const bobBefore = await rowOf(bob);
    const answer = await request(alice);
    const { gracePeriodEnd } = await rowOf(alice);
    expect(await statusOf(alice)).toBe(DeletionRequested);
    expect(answer).toMatchObject({ userId: alice.id, status: DeletionRequested });
    expect(answer.gracePeriodEnd).toBe(String(gracePeriodEnd));
    expect(await rowOf(bob)).toEqual(bobBefore);
    expect(deletionRequested).toEqual([
      {
        userId: alice.id,
        userEmail: alice.email,
        userLocale: "de",
        userTimeZone: "Europe/Berlin",
        tenantId: alice.tenantId,
        gracePeriodEnd: answer.gracePeriodEnd,
      },
    ]);
  });

  test.each([
    ["the default without a profile", [], 30],
    ["the profile of a joined tenant", [{ days: 14 }], 14],
    ["the longest of all tenants", [{ days: 14 }, { days: 30 }], 30],
    ["never less than the platform's 7 days", [{ days: 0 }], 7],
    ["never more than the platform's 90 days", [{ days: 3650 }], 90],
  ])("the grace period is %s", async (_case, periods, days) => {
    const tenants = periods.map(newTenantId);
    for (const [index, tenantId] of tenants.entries()) {
      const override = { userRights: { gracePeriod: periods[index] } };
      await seedComplianceProfile(stack.db, { tenantId, profileKey: "eu-dsgvo", override });
    }
    const { gracePeriodEnd } = await request(await member({ tenants }));
    expect(daysUntil(gracePeriodEnd)).toBeCloseTo(days, 2);
  });

  test.each([
    ["the profile as it is", undefined, 30],
    ["an override in hours", { userRights: { gracePeriod: { hours: 240 } } }, 10],
  ])("without a membership the tenant signed in to counts: %s", async (_case, override, days) => {
    const alice = await member();
    const profile = { tenantId: alice.tenantId, profileKey: "eu-dsgvo", override } as const;
    await seedComplianceProfile(stack.db, profile);
    expect(daysUntil((await request(alice)).gracePeriodEnd)).toBeCloseTo(days, 2);
  });

  test.each([DeletionRequested, Restricted, Deleted])("is refused when %s", async (status) => {
    const alice = await member({ status });
    const error = await stack.http.writeErr(requestDeletion, {}, alice);
    expect(error).toMatchObject(refused("user_not_in_active_state", status));
    expect(await statusOf(alice)).toBe(status);
    expect(deletionRequested).toHaveLength(0);
  });

  test("the status holds in every tenant: a second one refuses the request too", async () => {
    const alice = await member();
    await request(alice);
    const elsewhere = { ...alice, tenantId: newTenantId() };
    const error = await stack.http.writeErr(requestDeletion, {}, elsewhere);
    expect(error).toMatchObject(refused("user_not_in_active_state", DeletionRequested));
  });

  test("of parallel requests one wins; the others report the status it wrote", async () => {
    const alice = await member();
    const attempts = Array.from({ length: 5 }, () => stack.http.write(requestDeletion, {}, alice));
    const answers = await Promise.all((await Promise.all(attempts)).map((it) => it.json()));
    const losers = answers.filter(({ isSuccess }) => isSuccess !== true);
    expect(losers).toHaveLength(4);
    for (const { error } of losers) {
      const { reason, currentStatus } = error.details;
      expect([reason, currentStatus]).toEqual(["user_not_in_active_state", DeletionRequested]);
    }
  });

  test("a failing mail does not undo the request", async () => {
    failing.add("deletionRequested");
    const alice = await member();
    await request(alice);
    expect(deletionRequested).toHaveLength(1);
    expect(await statusOf(alice)).toBe(DeletionRequested);
  });

  test("an account without an address is deleted without a mail", async () => {
    const alice = await member({ email: "" });
    await request(alice);
    expect(await statusOf(alice)).toBe(DeletionRequested);
    expect(deletionRequested).toHaveLength(0);
  });
});

describe("cancelling the deletion", () => {
  test("within the grace period the account is as before", async () => {
    const alice = await member();
    const before = await rowOf(alice);
    await request(alice);
    expect(await rowOf(alice)).not.toEqual(before);
    expect(await cancel(alice)).toMatchObject({ status: Active, gracePeriodEnd: null });
    expect(await rowOf(alice)).toEqual(before);
  });

  test.each([
    ["without a pending deletion", Active, null, "no_pending_deletion"],
    ["when restricted", Restricted, null, "no_pending_deletion"],
    // The cleanup may already run, so taking it back would lose data.
    ["after the grace period", DeletionRequested, aMinuteAgo(), "grace_period_expired"],
  ])("is refused %s", async (_case, status, gracePeriodEnd, reason) => {
    const alice = await member({ status, gracePeriodEnd });
    const error = await stack.http.writeErr(cancelDeletion, {}, alice);
    expect(error).toMatchObject(refused(reason));
    expect(await statusOf(alice)).toBe(status);
  });

  test("the refusal names the status that stands in the way", async () => {
    const error = await stack.http.writeErr(cancelDeletion, {}, await member());
    expect(error).toMatchObject(refused("no_pending_deletion", Active));
  });
});

test.each([requestDeletion, cancelDeletion])("%s needs an account", async (command) => {
  const error = await stack.http.writeErr(command, {}, userOfNewTenant(["Member"]));
  expect(error).toMatchObject(refused("user_not_found"));
  expect(deletionRequested).toHaveLength(0);
});
