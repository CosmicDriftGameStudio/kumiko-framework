// A payload field under the tenant's key is readable in the audit log for that tenant only.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { resetPiiSubjectKmsForTests, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { REDACTED_PII_PLACEHOLDER } from "../../shared/index.ts";
import { AuditQueries } from "../web/constants.ts";
import { auditSuite } from "./audit-stage.ts";

const EVENT = "shredder:event:shredded";
const REASON = "wrong upload for Mrs. Example";

const shredderFeature = defineFeature("shredder", (r) => {
  r.defineEvent("shredded", z.object({ reason: z.string() }), {
    piiFields: { reason: { personal: "tenant" } },
  });
  r.writeHandler({
    name: "shred",
    schema: z.object({ id: z.uuid(), reason: z.string() }),
    access: { roles: ["TenantAdmin", "Admin"] },
    handler: async ({ payload: { id, reason } }, ctx) => {
      await ctx.events.unsafeAppend({
        aggregateId: id,
        aggregateType: "shredding",
        type: EVENT,
        payload: { reason },
        expectedVersion: 0,
      });
      return { isSuccess: true as const, data: { id } };
    },
  });
});

beforeAll(() => configurePiiSubjectKms(new InMemoryKmsAdapter()));
afterAll(resetPiiSubjectKmsForTests);

const { stack, as } = auditSuite({ features: [shredderFeature] });

describe("audit log and tenant-keyed payload fields", () => {
  test("shows the clear text to the tenant's admin, stores none, and hides it from others", async () => {
    const admin = as();
    const id = crypto.randomUUID();
    await stack.http.writeOk("shredder:write:shred", { id, reason: REASON }, admin.user);

    const stored = await selectMany<{ payload: unknown }>(stack.db, eventsTable, { type: EVENT });
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored[0]?.payload)).not.toContain(REASON);

    const [row] = (await admin.list({ aggregateId: id })).rows;
    expect(row?.payload).toEqual({ reason: REASON });
    const details = await admin.read<{ payload: unknown }>(AuditQueries.details, { id: row?.id });
    expect(details.payload).toEqual({ reason: REASON });

    const operator = as(userOfNewTenant(["SystemAdmin"]));
    const [foreign] = (await operator.listAllTenants({ aggregateId: id })).rows;
    expect(foreign?.payload).toEqual({ reason: REDACTED_PII_PLACEHOLDER });
  });
});
