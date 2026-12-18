// The "new request" mail goes out in the system tenant. An operator who is SystemAdmin by role
// but a member of another tenant only must still get it.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { mailsTo, postSubmit, seedRoamingAdmin, submitBody } from "./helpdesk-helpers.ts";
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
    await seedRoamingAdmin(ctx.stack, "operator@example.com");

    const res = await postSubmit(ctx.stack, await submitBody(ctx.stack));
    expect(res.status).toBe(200);
    await ctx.stack.drainJobs();

    expect(mailsTo("operator@example.com")).toHaveLength(1);
  });
});
