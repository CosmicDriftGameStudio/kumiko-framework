// Canonical-form specification: every `r.*` call uses the designer/AI canonical
// object form. Each pattern takes exactly one argument: an object literal with
// every field represented as a property. This provides one JSON Schema per
// pattern for LLMs, one renderer template for all 30 patterns, and stable
// diffs when properties are added or removed.
//
// **Coexistence**: The parser still accepts the positional-argument form
// (see parse-happy-path.test.ts). Bundled features and PublicStatus retain the
// old form as designer exemptions. Renderer output is always in canonical
// object form.
//
// **Schema-version header**: Renderer output starts with
// `// kumiko-feature-version: 1` so future format changes can be migrated
// deliberately with a separate migrator for each version.

import { describe, expect, test } from "bun:test";
import type { FeaturePattern } from "../patterns.ts";
import { findPattern, parseSource } from "./source-fixtures.ts";

const CANONICAL_FEATURE = `
// kumiko-feature-version: 1
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";
defineFeature("todoList", (r) => {
  r.requires({ features: ["auth", "tenant"] });
  r.toggleable({ default: true });
  r.entity({
    name: "task",
    fields: {
      title: { type: "text", required: true, searchable: true },
      done: { type: "boolean", default: false },
      priority: { type: "select", options: ["low", "medium", "high"], default: "medium" },
    },
  });
  r.relation({ entity: "task", name: "owner", kind: "belongsTo", to: "user" });
  r.config({ keys: { maxItems: { type: "number", default: 100 } } });
  r.translations({
    keys: {
      en: { title: "Tasks", create: "Create task" },
      de: { title: "Aufgaben", create: "Aufgabe anlegen" },
    },
  });
  r.defineEvent({
    name: "taskCompleted",
    schema: z.object({ id: z.string() }),
    piiFields: "none",
    version: 2,
    migrations: {
      "1": (old) => ({ ...old, done: true }),
    },
  });
  r.writeHandler({
    name: "task:create",
    schema: z.object({ title: z.string(), priority: z.string().optional() }),
    handler: async (event, ctx) => {
      return { isSuccess: true, data: { id: "x" } };
    },
    access: { roles: ["user"] },
    escapeHatch: { reason: "seeds default priority labels via db.global()", grants: ["systemIdentity"] },
  });
  r.queryHandler({
    name: "task:list",
    schema: z.object({}),
    handler: async (q, ctx) => [],
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });
  r.streamHandler({
    name: "task:stream",
    schema: z.object({ prompt: z.string() }),
    handler: async function* (input, ctx) {
      yield "token";
    },
    access: { roles: ["user"] },
  });
  r.hook({
    type: "postSave",
    target: "task",
    handler: async (event, ctx) => {
      console.log("task saved");
    },
    escapeHatch: { reason: "reindexes the task search doc via SYSTEM identity", grants: ["systemIdentity"] },
  });
  r.hook({
    type: "postDelete",
    target: { allOf: "task" },
    handler: async (event, ctx) => {
      console.log("task deleted");
    },
  });
  r.metric({ name: "requests", type: "counter" });
  r.secret({ name: "apiKey", description: "Stripe API key" });
  r.claimKey({ name: "teamId", type: "string" });
  r.referenceData({
    entity: "priorityLabel",
    data: [
      { id: "low", label: "Low" },
      { id: "high", label: "High" },
    ],
    upsertKey: "id",
  });
  r.nav({ id: "tasks", label: "Tasks", screen: "todoList:screen:task-list" });
  r.workspace({ id: "personal", label: "Personal" });
  r.screen({
    id: "task-list",
    type: "entityList",
    entity: "task",
    columns: ["title", "priority", "done"],
  });
  // --- The remaining 12 pattern-kinds — ensures full canonical-form coverage. ---
  r.optionalRequires({ features: ["analytics"] });
  r.readsConfig({ keys: ["billing:plan"] });
  r.systemScope();
  r.applyExtension({ name: "auditLog", entity: "task" });
  r.job({
    name: "cleanupExpired",
    schedule: { cron: "0 3 * * *" },
    handler: async (ctx) => {
      console.log("cleanup");
    },
  });
  r.notification({
    name: "taskAssigned",
    trigger: { on: "task" },
    recipient: async (event, ctx) => [],
    data: async (event, ctx) => ({ title: "x" }),
    templates: {
      email: async (event, ctx, data) => ({ subject: "x", body: "y" }),
    },
  });
  r.authClaims(async (user, ctx) => ({ teamId: "t1" }));
  r.httpRoute({
    method: "GET",
    path: "/health",
    handler: async (c) => c.json({ ok: true }),
  });
  r.projection({
    name: "taskSummary",
    source: "task",
    apply: {
      "todo:event:created": async (event, ctx) => {},
    },
  });
  r.multiStreamProjection({
    name: "tenantTaskCount",
    apply: {
      "todo:event:created": async (event, ctx) => {},
    },
  });
});
`;

describe("Canonical Object Form — parser accepts and extracts", () => {
  const result = parseSource(CANONICAL_FEATURE);

  test("featureName is read", () => {
    expect(result.featureName).toBe("todoList");
  });

  test("all r.* calls are extracted without errors", () => {
    expect(result.errors).toEqual([]);
  });

  test("no UnknownPattern — every r.* method is recognized", () => {
    expect(result.patterns.filter((p) => p.kind === "unknown")).toEqual([]);
  });

  test("all pattern kinds are covered", () => {
    const kinds: ReadonlySet<string> = new Set(result.patterns.map((p) => p.kind));
    const expected = [
      // Static
      ..."requires optionalRequires readsConfig systemScope toggleable entity relation".split(" "),
      ..."config translations metric secret claimKey referenceData useExtension nav".split(" "),
      "workspace",
      // Mixed
      ..."screen writeHandler queryHandler streamHandler hook job notification".split(" "),
      ..."authClaims httpRoute projection multiStreamProjection defineEvent".split(" "),
    ];
    expect(expected.filter((kind) => !kinds.has(kind))).toEqual([]);
  });

  test.each<[string, FeaturePattern["kind"], object]>([
    ["entity pattern: name + fields from object form", "entity", { entityName: "task" }],
    [
      "relation pattern: entity + name from object form",
      "relation",
      { entityName: "task", relationName: "owner" },
    ],
    [
      "hook pattern: type + target from object form",
      "hook",
      { hookType: "postSave", target: "task" },
    ],
    [
      "defineEvent: name + version + migrations from object form",
      "defineEvent",
      { eventName: "taskCompleted", version: 2, migrations: { "1": expect.anything() } },
    ],
    [
      "referenceData: entity + upsertKey from object form",
      "referenceData",
      { entityName: "priorityLabel", upsertKey: "id" },
    ],
    [
      "requires: featureNames from features array",
      "requires",
      { featureNames: ["auth", "tenant"] },
    ],
    [
      "optionalRequires: featureNames from features array",
      "optionalRequires",
      { featureNames: ["analytics"] },
    ],
    [
      "readsConfig: qualifiedKeys from keys array",
      "readsConfig",
      { qualifiedKeys: ["billing:plan"] },
    ],
    [
      "useExtension: name + entity from object form",
      "useExtension",
      { extensionName: "auditLog", entityName: "task" },
    ],
    ["systemScope: kind-only marker", "systemScope", {}],
  ])("%s", (_title, kind, expected) => {
    expect(findPattern(result.patterns, kind)).toMatchObject({ kind, ...expected });
  });

  test("hook pattern: entity-wide { allOf } target from object form", () => {
    const entityHook = result.patterns.find(
      (p) => p.kind === "hook" && p.hookType === "postDelete",
    );
    expect(entityHook).toMatchObject({
      kind: "hook",
      hookType: "postDelete",
      target: { allOf: "task" },
    });
  });

  test("metric / secret / claimKey: name from object form", () => {
    expect(findPattern(result.patterns, "metric").shortName).toBe("requests");
    expect(findPattern(result.patterns, "secret").shortName).toBe("apiKey");
    expect(findPattern(result.patterns, "claimKey").shortName).toBe("teamId");
  });

  test("job: name + handlerBody.raw contains the closure body", () => {
    const job = findPattern(result.patterns, "job");
    expect(job.jobName).toBe("cleanupExpired");
    expect(job.handlerBody.raw).toContain("cleanup");
  });

  test("notification: name + trigger.on + body-spans", () => {
    const notification = findPattern(result.patterns, "notification");
    expect(notification).toMatchObject({
      notificationName: "taskAssigned",
      trigger: { on: "task" },
    });
    expect(notification.recipientBody?.raw).toContain("event");
    expect(notification.dataBody?.raw).toContain("title");
    expect(notification.templates?.["email"]?.raw).toContain("subject");
  });

  test("authClaims: fnBody.raw contains the handler body", () => {
    expect(findPattern(result.patterns, "authClaims").fnBody.raw).toContain("teamId");
  });

  test("httpRoute: method + path + handlerBody-Span", () => {
    const route = findPattern(result.patterns, "httpRoute");
    expect(route).toMatchObject({ method: "GET", path: "/health" });
    expect(route.handlerBody.raw).toContain("ok: true");
  });

  test("projection: name + sourceEntity + applyBodies-Map", () => {
    const projection = findPattern(result.patterns, "projection");
    expect(projection).toMatchObject({ name: "taskSummary", sourceEntity: "task" });
    expect(Object.keys(projection.applyBodies)).toContain("todo:event:created");
  });

  test("multiStreamProjection: name + applyBodies", () => {
    const projection = findPattern(result.patterns, "multiStreamProjection");
    expect(projection.name).toBe("tenantTaskCount");
    expect(Object.keys(projection.applyBodies)).toContain("todo:event:created");
  });
});

describe("notification without trigger", () => {
  const source = `
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
export const feature = defineFeature("mailer", (r) => {
  r.notification("welcome-mail", {
    variables: {},
    localizedTemplate: () => ({}),
  });
});
`;
  const parsed = parseSource(source);

  test("is extracted with its name and no trigger or bodies", () => {
    const notification = findPattern(parsed.patterns, "notification");
    expect(notification.notificationName).toBe("welcome-mail");
    expect(notification.trigger).toBeUndefined();
    expect(notification.recipientBody).toBeUndefined();
    expect(notification.dataBody).toBeUndefined();
  });
});
