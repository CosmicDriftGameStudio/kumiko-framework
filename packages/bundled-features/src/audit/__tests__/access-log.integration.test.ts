import { describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { colleagueOf, outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { recordAccess } from "../access-log.ts";
import { auditSuite } from "./audit-stage.ts";

const probe = {
  schema: z.object({ docId: z.string() }),
  access: { roles: ["User", "TenantAdmin"] },
};
const entryOf = (subjectId: string, action: string) => ({
  subjectType: "probe-doc",
  subjectId,
  action,
});

const accessProbeFeature = defineFeature("accessprobe", (r) => {
  r.queryHandler({
    name: "open",
    ...probe,
    handler: async ({ payload }, ctx) => {
      const details = { source: "probe" };
      await recordAccess(ctx, { ...entryOf(payload.docId, "opened"), details });
      return { ok: true };
    },
  });
  r.writeHandler({
    name: "open-then-fail",
    ...probe,
    handler: async ({ payload }, ctx) => {
      await recordAccess(ctx, entryOf(payload.docId, "action-failed"));
      throw new UnprocessableError("probe_failed_after_recording");
    },
  });
});

const accessProbeSystemFeature = defineFeature("accessprobesys", (r) => {
  r.systemScope();
  r.queryHandler({
    name: "open",
    ...probe,
    handler: async ({ payload }, ctx) => {
      await recordAccess(ctx, entryOf(payload.docId, "opened-system"));
      return { ok: true };
    },
  });
});

const { stack, as } = auditSuite({ features: [accessProbeFeature, accessProbeSystemFeature] });

const OPEN = "accessprobe:query:open";
const FAIL = "accessprobe:write:open-then-fail";

describe("access log", () => {
  test.each([
    ["a query handler", OPEN, "200", { action: "opened", details: { source: "probe" } }],
    [
      "a handler that fails after recording",
      FAIL,
      "422 probe_failed_after_recording",
      { action: "action-failed" },
    ],
    [
      "a systemScope handler, in the tenant of the user",
      "accessprobesys:query:open",
      "200",
      { action: "opened-system" },
    ],
  ])("%s leaves an entry only its own tenant sees", async (_case, handler, outcome, entry) => {
    const admin = as();
    const { user } = as(colleagueOf(admin.user, ["User"]));
    const docId = generateId();

    const call = handler.includes(":write:") ? stack.http.write : stack.http.query;
    expect(await outcomeOf(await call(handler, { docId }, user))).toBe(outcome);

    const recorded = { actorId: user.id, ...entryOf(docId, entry.action), ...entry };
    expect((await admin.accessLog({ subjectId: docId })).rows).toMatchObject([recorded]);
    expect((await as().accessLog({ subjectId: docId })).rows).toEqual([]);
  });

  test("pages newest first with a cursor", async () => {
    const admin = as();
    const docId = generateId();
    for (let i = 0; i < 3; i++) await admin.read(OPEN, { docId });

    const page = { subjectId: docId, limit: 2 };
    const first = await admin.accessLog(page);
    expect(first.rows).toHaveLength(2);
    expect(first.nextBefore).toBe(first.rows[1]?.id ?? null);

    const second = await admin.accessLog({ ...page, before: first.nextBefore ?? undefined });
    expect(second.rows).toHaveLength(1);
    const ids = [...first.rows, ...second.rows].map(({ id }) => id);
    expect(ids).toEqual([...new Set(ids)].sort().reverse());
  });
});
