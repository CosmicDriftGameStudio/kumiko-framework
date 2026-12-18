// The "new request" mail goes out in the system tenant. An operator who is SystemAdmin by role
// but a member of another tenant only must still get it.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { mailsTo, postSubmit, seedAdmin, submitBody } from "./helpdesk-helpers.ts";
import {
  createHelpdeskTestStack,
  type HelpdeskTestStack,
  resetHelpdeskTestState,
} from "./helpdesk-test-stack.ts";

let ctx: HelpdeskTestStack;

beforeAll(async () => {
  resetPiiSubjectKmsForTests();
  ctx = await createHelpdeskTestStack({}, { jobConsumer: true, queuedMail: true });
});

afterAll(async () => {
  ctx.telegram.stop();
  await ctx.stack.cleanup();
});

beforeEach(async () => {
  await resetHelpdeskTestState(ctx);
});

describe("helpdesk :: new request mail to operators", () => {
  test("a SystemAdmin who is only a member of another tenant gets the mail", async () => {
    const operator = await seedAdmin(ctx.stack, "operator@example.com");
    const operatorTenant = crypto.randomUUID() as TenantId;
    await seedTenant(ctx.stack.db, {
      id: operatorTenant,
      key: "operator-ops",
      name: "Operator Ops",
    });
    await seedTenantMembership(ctx.stack.db, {
      userId: operator.id,
      tenantId: operatorTenant,
      roles: ["TenantAdmin"],
    });

    const res = await postSubmit(ctx.stack, await submitBody(ctx.stack));
    expect(res.status).toBe(200);
    await ctx.stack.drainJobs();

    expect(mailsTo("operator@example.com")).toHaveLength(1);
  });
});
