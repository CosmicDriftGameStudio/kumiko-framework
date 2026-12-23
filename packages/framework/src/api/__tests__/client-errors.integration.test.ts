import { describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  type ApiCall,
  inTurn,
  newClientIp,
  processLogOfEachTest,
  RATE_LIMITED,
  refusalOf,
  send,
} from "./api-stage.ts";

const stack = setupTestStackForSuite(() => ({ features: [], trustedProxyHops: 1 }));
const log = processLogOfEachTest();
const loggedErrors = () => log.linesSaying("client error");

const validReport = (overrides: object = {}) => ({
  errorId: crypto.randomUUID(),
  kind: "render",
  message: "Cannot read properties of undefined",
  ...overrides,
});

const report = (body: string | object, call: ApiCall = {}) =>
  send(stack, "POST /api/client-errors", { forwardedFor: newClientIp(), ...call, body });

describe("POST /api/client-errors", () => {
  test("takes a visitor's report, answers without a body and logs a warning", async () => {
    const response = await report(
      validReport({ screen: "orders:screen:list", buildVersion: "1.2.3" }),
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(loggedErrors()).toHaveLength(1);
    expect(loggedErrors()[0]).toMatchObject({
      level: 40,
      kind: "render",
      screen: "orders:screen:list",
      buildVersion: "1.2.3",
      component: "client-errors",
    });
    expect(loggedErrors()[0]).not.toHaveProperty("userId");
  });

  test("a session adds tenant and user, an invalid token does not stop the report", async () => {
    const { id: userId, tenantId } = TestUsers.admin;
    expect((await report(validReport(), { as: TestUsers.admin })).status).toBe(204);
    expect((await report(validReport(), { token: "not-a-jwt" })).status).toBe(204);
    expect(loggedErrors()).toHaveLength(2);
    expect(loggedErrors()[0]).toMatchObject({ tenantId, userId });
    expect(loggedErrors()[1]).not.toHaveProperty("userId");
  });

  test("logs the path without query and fragment, and mail addresses only masked", async () => {
    await report(
      validReport({
        path: "/invoices/42?token=abc123&mail=x@y.de#section",
        message: "failed for anna.meier@example.com",
        stack: "Error: anna.meier@example.com\n  at render",
      }),
    );
    const [line] = loggedErrors();
    expect(line).toMatchObject({ path: "/invoices/42" });
    const written = JSON.stringify(line);
    expect(written).not.toContain("abc123");
    expect(written).not.toContain("anna.meier@example.com");
    expect(written).toContain("a***@example.com");
  });

  test.each<[string, string | object]>([
    ["an unknown key", validReport({ extra: "x" })],
    ["an unknown kind", validReport({ kind: "other" })],
    ["an errorId that is no uuid", validReport({ errorId: "nope" })],
    ["a message that is too long", validReport({ message: "m".repeat(501) })],
    ["a stack that is too long", validReport({ stack: "s".repeat(4001) })],
    ["a path that is too long", validReport({ path: "/".repeat(301) })],
    ["unsafe characters in buildVersion", validReport({ buildVersion: "1.0 <script>" })],
    ["malformed JSON", "{not json"],
  ])("refuses %s, repeats none of it and logs nothing", async (_name, body) => {
    const response = await report(body);
    expect(await response.clone().text()).not.toMatch(/nope|mmmm|ssss|script|not json/);
    expect(await refusalOf(response)).toBe("400 invalid_client_error_report");
    expect(loggedErrors()).toEqual([]);
  });

  test("refuses more than 8 KB and logs nothing", async () => {
    const response = await report(validReport({ stack: "x".repeat(9000) }));
    expect(await refusalOf(response)).toBe("413 payload_too_large");
    expect(loggedErrors()).toEqual([]);
  });

  test("takes ten reports per minute from one address", async () => {
    const forwardedFor = newClientIp();
    expect(await inTurn(11, () => report(validReport(), { forwardedFor }))).toEqual([
      ...Array<string>(10).fill("204"),
      RATE_LIMITED,
    ]);
    expect((await report(validReport())).status).toBe(204);
  });
});
