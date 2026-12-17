import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { TOKEN_WRITE, tokensFeature } from "../feature";

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({ features: [tokensFeature] });
});

afterAll(async () => {
  await stack?.cleanup();
});

describe("http route with systemDispatch", () => {
  test("the route mints a token through a listed handler", async () => {
    const res = await stack.app.request("/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subject: "alice" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isSuccess: true, data: { token: "token-for-alice" } });
  });

  test("a handler outside allow is refused although it is open to every caller", async () => {
    const res = await stack.app.request("/token-other", { method: "POST" });
    expect(res.status).toBe(500);
  });

  test("the dispatch-only handler stays closed over /api/write", async () => {
    const err = await stack.http.writeErr(TOKEN_WRITE, { subject: "bob" }, TestUsers.admin);
    expect(err.httpStatus).toBe(404);
  });
});
