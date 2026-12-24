// What a person reads about their own account, and what an admin reads about failed downloads.
import { describe, expect, test } from "bun:test";
import { SYSTEM_TENANT_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import {
  colleagueOf,
  outcomeOf,
  seedRows,
  userOfNewTenant,
  withoutAmbientTemporal,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { deleteMembershipViaEventStore } from "../../tenant/testing.ts";
import { listDownloadAttemptsQuery } from "../handlers/list-download-attempts.query.ts";
import { myAuditLogQuery } from "../handlers/my-audit-log.query.ts";
import { downloadAttemptEntity, downloadAttemptsTable } from "../schema/download-attempt.ts";
import { UserDataRightsQueries } from "../web/constants.ts";
import { dataRightsSuite, newTenantId } from "./data-rights-stage.ts";

const { stack, member } = dataRightsSuite();
const EVER = { limit: 50, from: "2020-01-01T00:00:00Z", to: "2100-01-01T00:00:00Z" };

describe("the log of one's own account", () => {
  type LogRow = {
    type: string;
    aggregateId: string | null;
    version: number | null;
    payload: unknown;
    createdAt: string | null;
  };
  async function record(
    by: { readonly id: string },
    tenantId: TenantId,
    type: string,
    payload: Record<string, unknown> = {},
    aggregateId: string = crypto.randomUUID(),
  ): Promise<string> {
    await append(stack.db, {
      tenantId,
      aggregateType: "test-aggregate",
      aggregateId,
      expectedVersion: 0,
      type,
      payload,
      metadata: { userId: by.id },
    });
    return aggregateId;
  }
  /** Oldest first. */
  async function logOf(user: Parameters<typeof stack.http.queryOk>[2], filter: object = {}) {
    const query = UserDataRightsQueries.myAuditLog;
    const { rows } = await stack.http.queryOk<{ rows: LogRow[] }>(query, filter, user);
    return rows
      .map(({ createdAt, type, aggregateId, version, payload }) => {
        expect(createdAt).toBeTruthy();
        return { type, aggregateId, version, payload };
      })
      .reverse();
  }
  const masked = (type: string) => ({ type, aggregateId: null, version: null, payload: null });

  test("has the events of all one's tenants and none of a colleague", async () => {
    const [tenantA, tenantB] = [newTenantId(), newTenantId()];
    const alice = await member({ tenants: [tenantA, tenantB] });
    const bob = await member({ tenants: [tenantA] });
    const inA = await record(alice, tenantA, "user.x", { of: "alice in A" });
    const bobs = await record(bob, tenantA, "user.x", { of: "bob in A" });
    const inB = await record(alice, tenantB, "user.y", { of: "alice in B" });
    const row = { type: "user.x", version: 1 };
    const aliceInB = { ...row, type: "user.y", aggregateId: inB, payload: { of: "alice in B" } };
    expect(await logOf(alice)).toEqual([
      { ...row, aggregateId: inA, payload: { of: "alice in A" } },
      aliceInB,
    ]);
    expect(await logOf(bob)).toEqual([{ ...row, aggregateId: bobs, payload: { of: "bob in A" } }]);
    expect(await logOf(alice, { eventType: "user.y" })).toEqual([aliceInB]);
  });

  test("shows only type and time for a tenant one never joined or has left", async () => {
    const [tenant, left, never] = [newTenantId(), newTenantId(), newTenantId()];
    const alice = await member({ tenants: [tenant, left] });
    await record(alice, tenant, "user.x", { of: "tenant" });
    const aggregateId = await record(alice, left, "user.y", { of: "left" });
    await record(alice, never, "user.z", { of: "never" });
    const kept = expect.objectContaining({ type: "user.x", payload: { of: "tenant" } });
    const readable = { type: "user.y", aggregateId, version: 1, payload: { of: "left" } };
    expect(await logOf(alice)).toEqual([kept, readable, masked("user.z")]);

    await deleteMembershipViaEventStore(stack.db, { userId: alice.id, tenantId: left });
    expect(await logOf(alice)).toEqual([kept, masked("user.y"), masked("user.z")]);
  });

  test("shows one's own global account, not that of somebody else one changed", async () => {
    const tenants = [newTenantId()];
    const [alice, bob] = [await member({ tenants }), await member({ tenants })];
    const type = "user.profile-updated";
    const own = { displayName: "Alice" };
    // The accounts' own streams already have their first event, so these get another type.
    const change = (id: string, payload: Record<string, unknown>) =>
      append(stack.db, {
        tenantId: SYSTEM_TENANT_ID,
        aggregateType: "user",
        aggregateId: id,
        expectedVersion: 1,
        type,
        payload,
        metadata: { userId: alice.id },
      });
    await change(alice.id, own);
    await change(bob.id, { displayName: "Bob secret" });
    expect(await logOf(alice)).toEqual([
      { type, aggregateId: alice.id, version: 2, payload: own },
      masked(type),
    ]);
  });

  test("filters by time where the runtime has no Temporal of its own", async () => {
    const alice = await member({ tenants: [newTenantId()] });
    await record(alice, alice.tenantId, "user.x");
    type Handler = typeof myAuditLogQuery.handler;
    const db = { unsafeRawAllTenants: () => stack.db };
    const { rows } = await withoutAmbientTemporal(() =>
      myAuditLogQuery.handler(
        { type: UserDataRightsQueries.myAuditLog, payload: EVER, user: alice },
        { db } as unknown as Parameters<Handler>[1],
      ),
    );
    expect(rows.map(({ type }) => type)).toEqual(["user.x"]);
  });
});

describe("failed downloads", () => {
  const LIST = UserDataRightsQueries.listDownloadAttempts;
  async function adminWithAttempts() {
    const admin = userOfNewTenant(["Admin"]);
    const attempt = {
      tenantId: admin.tenantId,
      via: "token",
      tokenHash: "abc",
      jobId: null,
      attemptedByUserId: null,
      ip: "1.2.3.4",
      userAgent: "test",
      attemptedAt: Temporal.Now.instant(),
    };
    const rows = ["notFound", "expired"].map((result) => ({
      ...attempt,
      id: crypto.randomUUID(),
      result,
    }));
    await seedRows(stack.db, downloadAttemptsTable, rows, {
      projectionOnly: "fixture plants a projection row without its event",
    });
    return admin;
  }

  test.each([
    ["Admin", "200"],
    ["TenantAdmin", "200"],
    ["Member", "403 access_denied"],
  ])("%s asking for them gets %s", async (role, outcome) => {
    const user = colleagueOf(await adminWithAttempts(), [role]);
    expect(await outcomeOf(await stack.http.query(LIST, {}, user))).toBe(outcome);
  });

  test("are filtered by result", async () => {
    const admin = await adminWithAttempts();
    const resultsFor = async (filter: object) => {
      const { rows } = await stack.http.queryOk<{ rows: { result: string }[] }>(
        LIST,
        filter,
        admin,
      );
      return rows.map(({ result }) => result).sort();
    };
    expect(await resultsFor({})).toEqual(["expired", "notFound"]);
    expect(await resultsFor({ result: "notFound" })).toEqual(["notFound"]);
  });

  test("are filtered by time where the runtime has no Temporal of its own", async () => {
    const user = await adminWithAttempts();
    type Handler = typeof listDownloadAttemptsQuery.handler;
    const { rows } = await withoutAmbientTemporal(() =>
      listDownloadAttemptsQuery.handler(
        { payload: EVER, user } as Parameters<Handler>[0],
        { db: stack.db } as unknown as Parameters<Handler>[1],
      ),
    );
    expect(rows).toHaveLength(2);
  });

  test("go for good after 90 days, so guessing cannot fill the disk", () => {
    expect(downloadAttemptEntity.retention).toEqual({
      keepFor: "90d",
      strategy: "hardDelete",
      reference: "attemptedAt",
    });
  });
});
