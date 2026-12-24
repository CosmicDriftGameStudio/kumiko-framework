// The delivery log as an admin reads it: pages and order, names instead of column names, what a row
// says about its recipient and record, and what belongs to other tenants.

import { beforeEach, describe, expect, test } from "bun:test";
import { encodeCursor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  seedRows,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { logAttempt } from "../attempt-log.ts";
import { DeliveryQueries } from "../constants.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import { deliverySuite } from "./delivery-stage.ts";

type LogRow = {
  readonly id: string;
  readonly tenantId: TenantId;
  readonly type: string;
  readonly recipientLabel: string | null;
  readonly canOpenProof: boolean;
  readonly notes: readonly unknown[] | null;
};
type Page = { readonly rows: readonly LogRow[]; readonly nextCursor: string | null };

const page = (stack: TestStack, user: SessionUser, query: Record<string, unknown> = {}) =>
  stack.http.queryOk<Page>(DeliveryQueries.log, { limit: 50, ...query }, user);
const typesOf = ({ rows }: Page) => rows.map(({ type }) => type);

subjectKeysForEachTest();

describe("the log", () => {
  let lookups: { entityId: string | undefined; tenantId: TenantId }[] = [];
  beforeEach(() => {
    lookups = [];
  });
  const { stack, member } = deliverySuite({
    delivery: {
      notificationSubjectFor: ({ entityId }, { tenantId }) => {
        lookups.push({ entityId, tenantId });
        if (entityId === "8") throw new Error("the loan list is down");
        return `Loan ${entityId}`;
      },
    },
  });

  const seedAttempts = ({ tenantId }: SessionUser, attempts: readonly Record<string, unknown>[]) =>
    seedRows(
      stack.db,
      deliveryAttemptsTable,
      attempts.map((attempt) => ({ id: crypto.randomUUID(), tenantId, ...attempt })),
    );

  /** Mail and push about loan 7, a waiting in-app message about loan 8, and another tenant. */
  async function twoTenants() {
    const admin = userOfNewTenant();
    const foreign = userOfNewTenant();
    const loan = { targetScreenId: "loan", targetEntityId: "7" };
    const mail = { ...loan, channel: "email", status: "sent" };
    await seedAttempts(admin, [
      { ...mail, notificationType: "alpha", recipientAddress: "alpha@example.com" },
      { ...loan, notificationType: "beta", channel: "push", status: "failed" },
      {
        ...loan,
        notificationType: "gamma",
        targetEntityId: "8",
        channel: "inApp",
        status: "queued",
      },
    ]);
    await seedAttempts(foreign, [{ ...mail, notificationType: "foreign" }]);
    return { admin, foreign, operator: colleagueOf(admin, ["SystemAdmin"]) };
  }

  test("a cursor without a sort value is refused", async () => {
    const query = { limit: 2, cursor: encodeCursor(crypto.randomUUID()) };
    const refused = await stack.http.queryErr(DeliveryQueries.log, query, userOfNewTenant());
    expect(refused.httpStatus).toBe(400);
  });

  test("a full page leads to the next one, the last page to none", async () => {
    const { admin } = await twoTenants();
    const query = { limit: 2, sort: "type", sortDirection: "asc" };
    const first = await page(stack, admin, query);
    expect(typesOf(first)).toEqual(["alpha", "beta"]);
    expect(first.nextCursor).not.toBeNull();
    const second = await page(stack, admin, { ...query, cursor: first.nextCursor });
    expect(typesOf(second)).toEqual(["gamma"]);
    expect(second.nextCursor).toBeNull();
  });

  test.each([["asc"], ["desc"]])(
    "equal values across a page border are neither skipped nor repeated, %s",
    async (sortDirection) => {
      const admin = userOfNewTenant();
      const mail = { notificationType: "tie", channel: "email" };
      // A page of two ends between two sent mails in both directions.
      const statuses = ["sent", "failed", "sent", "sent"];
      await seedAttempts(
        admin,
        statuses.map((status) => ({ ...mail, status })),
      );
      const query = { sort: "status", sortDirection };
      const everyRow = await page(stack, admin, query);
      expect(everyRow.rows).toHaveLength(4);

      const seen: string[] = [];
      let cursor: string | null | undefined;
      while (cursor !== null) {
        const part = await page(stack, admin, { ...query, limit: 2, ...(cursor && { cursor }) });
        seen.push(...part.rows.map(({ id }) => id));
        cursor = part.nextCursor;
      }
      expect(seen).toEqual(everyRow.rows.map(({ id }) => id));
    },
  );

  test("it sorts by a listed column both ways and ignores any other", async () => {
    const { admin } = await twoTenants();
    const byType = async (sortDirection: string) =>
      typesOf(await page(stack, admin, { sort: "type", sortDirection }));
    expect(await byType("asc")).toEqual(["alpha", "beta", "gamma"]);
    expect(await byType("desc")).toEqual(["gamma", "beta", "alpha"]);
    const unknown = typesOf(await page(stack, admin, { sort: "recipient" }));
    expect(unknown).toEqual(typesOf(await page(stack, admin)));
  });

  test("an operator sorts by tenant", async () => {
    const { admin, foreign, operator } = await twoTenants();
    const tenants = async (sortDirection: string) => {
      const { rows } = await page(stack, operator, { sort: "tenantId", sortDirection });
      return [...new Set(rows.map(({ tenantId }) => tenantId))];
    };
    const ascending = await tenants("asc");
    expect(ascending).toEqual(expect.arrayContaining([admin.tenantId, foreign.tenantId]));
    expect(await tenants("desc")).toEqual(ascending.toReversed());
  });

  test("a row names type and recipient, not the columns", async () => {
    const { admin } = await twoTenants();
    const [alpha] = (await page(stack, admin, { sort: "type", sortDirection: "asc" })).rows;
    expect(alpha).toMatchObject({ type: "alpha", recipient: "alpha@example.com" });
    expect(alpha).not.toHaveProperty("notificationType");
    expect(alpha).not.toHaveProperty("recipientAddress");
  });

  test("an old error text becomes a code, a code stays", async () => {
    const admin = userOfNewTenant();
    const old = "send: POST https://hooks.example.com/services/SECRET123 failed";
    const failed = { channel: "email", status: "failed" };
    await seedAttempts(admin, [
      { ...failed, notificationType: "coded", error: "http_500" },
      { ...failed, notificationType: "text", error: old },
    ]);
    const answer = await page(stack, admin, { sort: "type", sortDirection: "asc" });
    expect(answer.rows).toMatchObject([{ error: "http_500" }, { error: "channel_error" }]);
    expect(JSON.stringify(answer)).not.toContain("SECRET123");
  });

  test("only a mail of the own tenant opens its proof", async () => {
    const { admin, foreign, operator } = await twoTenants();
    const provable = async (user: SessionUser) =>
      (await page(stack, user)).rows.filter((row) => row.canOpenProof).map(({ id }) => id);
    const { rows } = await page(stack, admin);
    const alpha = rows.find(({ type }) => type === "alpha")?.id ?? "";
    expect(rows).toHaveLength(3);
    expect(await provable(admin)).toEqual([alpha]);

    const [foreignMail] = (await page(stack, foreign)).rows;
    expect((await page(stack, operator)).rows.map(({ id }) => id)).toContain(foreignMail?.id ?? "");
    const forOperator = await provable(operator);
    expect(forOperator).toContain(alpha);
    expect(forOperator).not.toContain(foreignMail?.id ?? "");
  });

  describe("the record a row is about", () => {
    const notesOf = async (user: SessionUser, tenants = [user.tenantId]) => {
      const listed = await page(stack, user);
      const rows = listed.rows.filter(({ tenantId }) => tenants.includes(tenantId));
      return Object.fromEntries(rows.map(({ type, notes }) => [type, notes]));
    };
    const loan7 = [{ key: "delivery.log.subject", params: { subject: "Loan 7" }, muted: true }];

    test("is looked up once, and a failing lookup costs only its row", async () => {
      const { admin } = await twoTenants();
      expect(await notesOf(admin)).toEqual({ alpha: loan7, beta: loan7, gamma: null });
      expect(lookups.map(({ entityId }) => entityId).sort()).toStrictEqual(["7", "8"]);
    });

    test("is never looked up for another tenant, not even by an operator", async () => {
      const { admin, foreign, operator } = await twoTenants();
      const notes = await notesOf(operator, [admin.tenantId, foreign.tenantId]);
      expect(notes).toEqual({ alpha: loan7, beta: loan7, gamma: null, foreign: null });
      expect(new Set(lookups.map(({ tenantId }) => tenantId))).toEqual(new Set([admin.tenantId]));
    });
  });

  describe("attempts by idempotency key", () => {
    /** One attempt under the same key in each of two tenants. */
    async function keyedAttempts() {
      const key = crypto.randomUUID();
      const attempt = { notificationType: "keyed", channel: "inApp", idempotencyKey: key };
      const admin = userOfNewTenant();
      await seedAttempts(admin, [{ ...attempt, status: "skipped" }]);
      await seedAttempts(userOfNewTenant(), [{ ...attempt, status: "sent" }]);
      return { admin, query: { keys: [key] } };
    }

    test("a job reads those of its tenant, also skipped ones, an operator all", async () => {
      const { admin, query } = await keyedAttempts();
      // In process: a request cannot carry the system role of a job.
      const ofJob = createSystemUser(admin.tenantId);
      const answer = await stack.dispatcher.query(DeliveryQueries.attemptsByKeys, query, ofJob);
      expect(answer).toMatchObject({ rows: [{ status: "skipped" }] });

      type Statuses = { rows: { status: string }[] };
      const operator = colleagueOf(admin, ["SystemAdmin"]);
      const all = await stack.http.queryOk<Statuses>(
        DeliveryQueries.attemptsByKeys,
        query,
        operator,
      );
      expect(all.rows.map(({ status }) => status).sort()).toEqual(["sent", "skipped"]);
    });

    test("a tenant admin is refused", async () => {
      const { admin, query } = await keyedAttempts();
      const refused = await stack.http.queryErr(DeliveryQueries.attemptsByKeys, query, admin);
      expect(refused.httpStatus).toBe(403);
    });
  });

  test("a row names the person, else the masked address, else the id", async () => {
    const person = await member(undefined, { displayName: "Ada Lovelace" });
    const unknown = crypto.randomUUID();
    expect(
      await labelsOf(stack, [
        [person.id, "ada@example.com"],
        [person.id, null],
        [null, "direct@example.com"],
        [unknown, null],
        ["not-a-uuid", null],
      ]),
    ).toEqual(["Ada Lovelace", "Ada Lovelace", "d***@example.com", unknown, "not-a-uuid"]);
  });
});

/** The label of each recipient in the log, written like a real attempt with a masked address. */
async function labelsOf(
  stack: TestStack,
  recipients: readonly (readonly [id: string | null, address: string | null])[],
) {
  const admin = userOfNewTenant();
  for (const [position, [recipientId, recipientAddress]] of recipients.entries()) {
    await logAttempt(stack.db, stack.registry, {
      tenantId: admin.tenantId,
      notificationType: `label-${position}`,
      channel: "email",
      recipientId,
      recipientAddress,
      status: "sent",
      error: null,
      priority: "normal",
    });
  }
  const { rows } = await page(stack, admin, { sort: "type", sortDirection: "asc" });
  return rows.map(({ recipientLabel }) => recipientLabel);
}

describe("the log of an app without accounts", () => {
  const { stack } = deliverySuite({ withUsers: false });

  test("a row names the masked address, else the id", async () => {
    const unknown = crypto.randomUUID();
    const labels = await labelsOf(stack, [
      [crypto.randomUUID(), "someone@example.com"],
      [unknown, null],
    ]);
    expect(labels).toEqual(["s***@example.com", unknown]);
  });
});
