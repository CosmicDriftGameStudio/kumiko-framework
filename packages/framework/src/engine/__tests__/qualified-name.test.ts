import { describe, expect, test } from "bun:test";
import {
  isKebabSegment,
  isValidQn,
  type ParsedQn,
  parseQn,
  QnTypes,
  qn,
  toKebab,
} from "../qualified-name.ts";
import type { CamelToKebab } from "../types/handlers.ts";

describe("qn()", () => {
  test.each([
    ["tasks", "write", "task:create", "tasks:write:task:create"],
    ["system", QnTypes.hook, "audit-trail", "system:hook:audit-trail"],
    ["billing", QnTypes.notify, "invoice-assigned", "billing:notify:invoice-assigned"],
    // colons give the name sub-structure; a name without colons works too
    ["hr", "write", "employee:promote", "hr:write:employee:promote"],
    ["admin", "write", "reset", "admin:write:reset"],
    // numbers and dashes are allowed in segments
    ["feature2", QnTypes.job, "sync-v2", "feature2:job:sync-v2"],
    ["my-app", QnTypes.event, "user:created", "my-app:event:user:created"],
    // Scope repeating in segment 0 AND a reserved type in segment 1 must both hold to reject;
    // either alone is legitimate sub-structure that regressed when the check fired on one signal.
    ["user", "write", "user:create", "user:write:user:create"],
    ["accounts", "write", "accounts:create", "accounts:write:accounts:create"],
    ["profile", "query", "profile:me", "profile:query:profile:me"],
    ["events", "write", "event:create", "events:write:event:create"],
    [
      "compliance-profiles",
      "query",
      "compliance:query:for-tenant",
      "compliance-profiles:query:compliance:query:for-tenant",
    ],
    // "invoice" != "invoices" — no false positive from a near-miss prefix
    ["invoices", "query", "invoice:mark-paid", "invoices:query:invoice:mark-paid"],
  ])("qn(%s, %s, %s) builds %s", (scope, type, name, expected) => {
    expect(qn(scope, type, name)).toBe(expected);
  });

  test.each([
    ["Tasks", "create", "Invalid QN scope"],
    ["", "create", "Invalid QN scope"],
    ["my.feature", "create", "Invalid QN scope"],
    ["tasks", "Create", "Invalid QN name"],
    ["tasks", "", "Invalid QN name"],
    ["tasks", "task_create", "Invalid QN name"],
  ])("rejects scope %p with name %p: %s", (scope, name, message) => {
    expect(() => qn(scope, QnTypes.write, name)).toThrow(message);
  });

  // An already-qualified string passed in as the short name of a handler.
  const qualifiedAgain = () =>
    qn("ai-orchestration", "query", "ai-orchestration:query:duplicate-candidates");

  test("rejects a name that starts with '<scope>:<reserved-type>:'", () => {
    expect(qualifiedAgain).toThrow(/double-qualification/);
  });

  test("error suggests the corrected short name", () => {
    expect(qualifiedAgain).toThrow(/Did you mean "duplicate-candidates"\?/);
  });

  test("omits the suggestion when stripping the prefix leaves nothing", () => {
    expect(() => qn("billing", "write", "billing:write")).toThrow(/double-qualification/);
    expect(() => qn("billing", "write", "billing:write")).not.toThrow(/Did you mean/);
  });
});

describe("parseQn()", () => {
  test("parses 3-segment QN (no sub-structure in name)", () => {
    const result: ParsedQn = parseQn("system:hook:audit-trail");
    expect(result).toEqual({ scope: "system", type: "hook", name: "audit-trail" });
  });

  test("parses 4-segment QN (entity:action in name)", () => {
    const result = parseQn("tasks:write:task:create");
    expect(result).toEqual({ scope: "tasks", type: "write", name: "task:create" });
  });

  test("parses all built-in QN types", () => {
    for (const type of Object.values(QnTypes)) {
      expect(parseQn(`scope:${type}:name`).type).toBe(type);
    }
  });

  test("accepts custom types (types are open)", () => {
    const result = parseQn("billing:workflow:invoice:approval");
    expect(result).toEqual({ scope: "billing", type: "workflow", name: "invoice:approval" });
  });

  test.each([
    ["tasks:write", "expected at least 3"],
    ["justonestring", "expected at least 3"],
    ["tasks:WRITE:name", "Invalid QN type"],
    ["tasks:my_type:name", "Invalid QN type"],
    ["Tasks:write:name", "Invalid QN scope"],
    ["tasks:write:Name", "Invalid QN name"],
  ])("rejects %s: %s", (input, message) => {
    expect(() => parseQn(input)).toThrow(message);
  });
});

describe("isValidQn()", () => {
  test.each([
    ["tasks:write:task:create", true],
    ["system:hook:audit-trail", true],
    ["a:write:b", true],
    ["billing:workflow:invoice:approval", true],
    ["auth:rule:must-be-admin", true],
    ["tasks.write.create", false],
    ["", false],
    ["tasks:write", false],
    ["Tasks:write:name", false],
  ])("isValidQn(%p) is %p", (input, expected) => {
    expect(isValidQn(input)).toBe(expected);
  });
});

describe("toKebab()", () => {
  test.each([
    // dot-separated
    ["task.create", "task-create"],
    ["billing-period.create", "billing-period-create"],
    // camelCase
    ["ticketAssigned", "ticket-assigned"],
    ["monthlyReport", "monthly-report"],
    // already kebab-case
    ["task-create", "task-create"],
    ["audit-trail", "audit-trail"],
    // colons are preserved
    ["task:create", "task:create"],
    ["invoice:markPaid", "invoice:mark-paid"],
    // mixed patterns and uppercase sequences
    ["invoice.markPaid", "invoice-mark-paid"],
    ["parseJSON", "parse-json"],
    ["SSEBroadcast", "sse-broadcast"],
    ["getHTTPResponse", "get-http-response"],
  ])("toKebab(%s) is %s", (input, expected) => {
    expect(toKebab(input)).toBe(expected);
  });
});

describe("CamelToKebab type === toKebab() runtime", () => {
  // Runtime and compile-time type must agree, otherwise apps with such names get inconsistent
  // augmentation keys. Equals uses the function-bivariance trick to catch `never` divergence
  // (a one-way `extends` check would silently pass `never extends X`).
  type Equals<A, B> =
    (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
  type Pins<Input extends string, Output> = Equals<CamelToKebab<Input>, Output>;

  test("plain camelCase", () => {
    expect(toKebab("orders")).toBe("orders");
    expect(toKebab("driverOrders")).toBe("driver-orders");
    expect(toKebab("monthlyReport")).toBe("monthly-report");
    const types: [
      Pins<"orders", "orders">,
      Pins<"driverOrders", "driver-orders">,
      Pins<"monthlyReport", "monthly-report">,
    ] = [true, true, true];
    void types;
  });

  test("consecutive uppercase before camel-hump (the SSEFoo case)", () => {
    expect(toKebab("SSEBroadcast")).toBe("sse-broadcast");
    expect(toKebab("XMLId")).toBe("xml-id");
    expect(toKebab("IOPort")).toBe("io-port");
    expect(toKebab("getHTTPResponse")).toBe("get-http-response");
    expect(toKebab("parseJSON")).toBe("parse-json");
    const types: [
      Pins<"SSEBroadcast", "sse-broadcast">,
      Pins<"XMLId", "xml-id">,
      Pins<"IOPort", "io-port">,
      Pins<"getHTTPResponse", "get-http-response">,
      Pins<"parseJSON", "parse-json">,
    ] = [true, true, true, true, true];
    void types;
  });

  test("trailing uppercase run (no camel-hump)", () => {
    expect(toKebab("IO")).toBe("io");
    expect(toKebab("URL")).toBe("url");
    expect(toKebab("userID")).toBe("user-id");
    const types: [Pins<"IO", "io">, Pins<"URL", "url">, Pins<"userID", "user-id">] = [
      true,
      true,
      true,
    ];
    void types;
  });

  test("dot-separated", () => {
    expect(toKebab("billing.period")).toBe("billing-period");
    expect(toKebab("billing.PeriodCreate")).toBe("billing-period-create");
    const types: [
      Pins<"billing.period", "billing-period">,
      Pins<"billing.PeriodCreate", "billing-period-create">,
    ] = [true, true];
    void types;
  });

  test("digits in name", () => {
    expect(toKebab("MD5Hash")).toBe("md5-hash");
    expect(toKebab("oauth2Provider")).toBe("oauth2-provider");
    const types: [Pins<"MD5Hash", "md5-hash">, Pins<"oauth2Provider", "oauth2-provider">] = [
      true,
      true,
    ];
    void types;
  });

  test("already kebab-case (idempotent)", () => {
    expect(toKebab("task-create")).toBe("task-create");
    expect(toKebab("audit-trail")).toBe("audit-trail");
    const types: [Pins<"task-create", "task-create">, Pins<"audit-trail", "audit-trail">] = [
      true,
      true,
    ];
    void types;
  });
});

describe("isKebabSegment()", () => {
  test.each([
    ["task", true],
    ["task-create", true],
    ["audit-trail-v2", true],
    ["a", true],
    ["x1", true],
    // camelCase and dots
    ["taskCreate", false],
    ["auditTrail", false],
    ["task.create", false],
    // underscores: toKebab leaves them through, the regex catches them
    ["task_create", false],
    ["my_projection", false],
    // uppercase and non-letter starts
    ["Task", false],
    ["TASK", false],
    ["1task", false],
    ["-task", false],
    ["", false],
    // single-segment check, not a full QN
    ["task:create", false],
  ])("isKebabSegment(%p) is %p", (input, expected) => {
    expect(isKebabSegment(input)).toBe(expected);
  });
});
