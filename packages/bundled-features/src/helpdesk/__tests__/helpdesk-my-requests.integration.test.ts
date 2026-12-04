import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { MAX_LIST_LIMIT, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { HelpdeskHandlers, HelpdeskQueries } from "../web/constants.ts";
import { loadRequests, seedAdmin, seedReporter } from "./helpdesk-helpers.ts";
import {
  createHelpdeskTestStack,
  type HelpdeskTestStack,
  resetHelpdeskTestState,
} from "./helpdesk-test-stack.ts";

type MyRequestRow = {
  readonly id: string;
  readonly kind: string;
  readonly subject: string;
  readonly status: string;
  readonly createdAt: string;
  readonly answeredAt: string | null;
  readonly replyMessage: string | null;
};

let ctx: HelpdeskTestStack;
let admin: SessionUser;
let rita: SessionUser;
let otto: SessionUser;

beforeAll(async () => {
  resetPiiSubjectKmsForTests();
  ctx = await createHelpdeskTestStack();
});

afterAll(async () => {
  ctx.telegram.stop();
  await ctx.stack.cleanup();
});

beforeEach(async () => {
  await resetHelpdeskTestState(ctx);
  admin = await seedAdmin(ctx.stack, "admin1@example.com");
  rita = await seedReporter(ctx.stack, "rita@example.com", "Rita GmbH");
  otto = await seedReporter(ctx.stack, "otto@example.com", "Otto GmbH");
});

async function report(as: SessionUser, subject: string, extra: Record<string, unknown> = {}) {
  await ctx.stack.http.writeOk(
    HelpdeskHandlers.report,
    { kind: "bug", subject, message: `${subject} details`, ...extra },
    as,
  );
}

async function myRequests(as: SessionUser): Promise<readonly MyRequestRow[]> {
  const result = await ctx.stack.http.queryOk<{ rows: readonly MyRequestRow[] }>(
    HelpdeskQueries.myRequests,
    {},
    as,
  );
  return result.rows;
}

describe("helpdesk my-requests", () => {
  test("each reporter sees only their own reports, across tenants", async () => {
    await report(rita, "Rita export");
    await report(otto, "Otto login");

    expect((await myRequests(rita)).map((row) => row.subject)).toEqual(["Rita export"]);
    expect((await myRequests(otto)).map((row) => row.subject)).toEqual(["Otto login"]);
  });

  test("an admin reply shows as replyMessage without author, channels or contact data", async () => {
    await report(rita, "Export fails");
    const [stored] = await loadRequests(ctx.stack);
    await ctx.stack.http.writeOk(
      HelpdeskHandlers.reply,
      { requestId: String(stored?.["id"]), message: "Fixed in the next release." },
      admin,
    );

    const [row] = await myRequests(rita);
    expect(row?.status).toBe("answered");
    expect(row?.answeredAt).not.toBeNull();
    expect(row?.replyMessage).toBe("Fixed in the next release.");
    expect(Object.keys(row ?? {}).sort()).toEqual([
      "answeredAt",
      "createdAt",
      "id",
      "kind",
      "replyMessage",
      "status",
      "subject",
    ]);
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("Admin admin1@example.com");
    expect(serialized).not.toContain("rita@example.com");
  });

  test("a long answer is returned whole for the wrapping answer column", async () => {
    await report(rita, "Long answer");
    const [stored] = await loadRequests(ctx.stack);
    const longAnswer = "Please try again after the update. ".repeat(20).trim();
    await ctx.stack.http.writeOk(
      HelpdeskHandlers.reply,
      { requestId: String(stored?.["id"]), message: longAnswer },
      admin,
    );
    const [row] = await myRequests(rita);
    expect(row?.replyMessage).toBe(longAnswer);
  });

  test("a report without answer has no replyMessage", async () => {
    await report(rita, "Still open");
    const [row] = await myRequests(rita);
    expect(row?.status).toBe("open");
    expect(row?.replyMessage).toBeNull();
  });

  test("the page of the report is stored without query string", async () => {
    await report(rita, "Broken page", { page: "/invoices/42?token=secret#top" });
    const [stored] = await loadRequests(ctx.stack);
    expect(stored?.["page"]).toBe("/invoices/42");
  });

  test("the list payload of the projectionList screen is accepted and limit and sort direction apply", async () => {
    await report(rita, "First");
    await report(rita, "Second");
    const screenPayload = { limit: MAX_LIST_LIMIT, sort: "createdAt", sortDirection: "desc" };
    const newestFirst = await ctx.stack.http.queryOk<{ rows: readonly MyRequestRow[] }>(
      HelpdeskQueries.myRequests,
      screenPayload,
      rita,
    );
    expect(newestFirst.rows.map((row) => row.subject)).toEqual(["Second", "First"]);

    const oldestOnly = await ctx.stack.http.queryOk<{ rows: readonly MyRequestRow[] }>(
      HelpdeskQueries.myRequests,
      { ...screenPayload, sortDirection: "asc", limit: 1 },
      rita,
    );
    expect(oldestOnly.rows.map((row) => row.subject)).toEqual(["First"]);
  });

  test("a payload naming a user or tenant is rejected", async () => {
    const res = await ctx.stack.http.queryWithHeaders(
      HelpdeskQueries.myRequests,
      { userId: otto.id },
      rita,
      {},
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});
