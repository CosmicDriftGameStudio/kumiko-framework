import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { ticketingFeature } from "../feature";

let stack: TestStack;
const admin = createTestUser({ roles: ["Admin"] });

beforeAll(async () => {
  stack = await setupTestStack({ features: [ticketingFeature] });
});
afterAll(async () => {
  await stack.cleanup();
});

// #region first-test
test("a new ticket starts open", async () => {
  const { id } = await stack.http.writeOk<{ id: string }>(
    "ticketing:write:ticket:create",
    { title: "Printer is on fire" },
    admin,
  );
  const ticket = await stack.http.queryOk("ticketing:query:ticket:detail", { id }, admin);
  expect(ticket).toMatchObject({ title: "Printer is on fire", isClosed: false });
});
// #endregion first-test
