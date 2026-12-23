// Every r.* call in the inline shape AI-generated features use and the Designer edits: the AI
// Builder must never produce code with ParseErrors, this test pins that contract.

import { describe, expect, test } from "bun:test";
import { findPattern, parseSource } from "./source-fixtures.ts";

const INLINE_FEATURE = `
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

defineFeature("todoList", (r) => {
  r.requires({ features: ["auth", "tenant"] });
  r.toggleable({ default: true });

  r.entity({ name: "task", fields: {
      title: { type: "text", required: true, searchable: true },
      done: { type: "boolean", default: false },
      priority: { type: "select", options: ["low", "medium", "high"], default: "medium" },
    } });

  r.relation("task", "owner", { kind: "belongsTo", to: "user" });

  r.config({
    keys: {
      maxItems: { type: "number", default: 100 },
    },
  });

  r.translations({
    keys: {
      en: { title: "Tasks", create: "Create task" },
      de: { title: "Aufgaben", create: "Aufgabe anlegen" },
    },
  });

  r.defineEvent("taskCompleted", z.object({ id: z.string() }), { piiFields: "none", version: 1 });

  r.writeHandler({ name: "task:create", schema: z.object({ title: z.string(), priority: z.string().optional() }), handler: async (event, ctx) => {
      return { isSuccess: true, data: { id: "x" } };
    }, access: { roles: ["user"] } });

  r.writeHandler({
    name: "task:complete",
    schema: z.object({ id: z.string() }),
    handler: async (event, ctx) => ({ isSuccess: true, data: {} }),
    access: { roles: ["user"] },
  });

  r.queryHandler({ name: "task:list", schema: z.object({}), handler: async (q, ctx) => [], access: { openToAll: { reason: "test handler callable by any signed-in test user" } } });

  r.hook({ type: "postSave", target: "task", handler: async (event, ctx) => {
    console.log("task saved");
  } });

  r.hook({ type: "postDelete", target: { allOf: "task" }, handler: async (event, ctx) => {
    console.log("task deleted");
  } });

  r.metric({ name: "requests", type: "counter" });
  r.secret({ name: "apiKey", description: "Stripe API key" });
  r.secretNamespace({ name: "webhook-auth", label: { en: "Webhook auth" }, scope: "tenant" });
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
});
`;

describe("parseSourceFile against a complete inline-form feature", () => {
  const result = parseSource(INLINE_FEATURE);
  const writeCreate = () =>
    result.patterns.find((p) => p.kind === "writeHandler" && p.handlerName === "task:create");

  test("featureName is read correctly", () => {
    expect(result.featureName).toBe("todoList");
  });

  test("zero ParseErrors — the inline contract is fully extractable", () => {
    expect(result.errors).toEqual([]);
  });

  test("zero UnknownPatterns — every r.* call dispatched to a real extractor", () => {
    expect(result.patterns.filter((p) => p.kind === "unknown")).toEqual([]);
  });

  test("all expected pattern-kinds are present", () => {
    const expected = [
      ...["requires", "toggleable", "entity", "relation", "config", "translations"],
      ...["defineEvent", "writeHandler", "queryHandler", "hook", "metric", "secret"],
      ...["secretNamespace", "claimKey", "referenceData", "nav", "workspace", "screen"],
    ];
    const kinds: string[] = result.patterns.map((p) => p.kind);
    expect(kinds).toEqual(expect.arrayContaining(expected));
  });

  test("both writeHandler authoring forms (inline + object) produce separate patterns", () => {
    const writeHandlers = result.patterns.filter((p) => p.kind === "writeHandler");
    expect(writeHandlers).toHaveLength(2);
    const handlerNames = writeHandlers.map((p) => p.handlerName);
    expect(handlerNames).toContain("task:create");
    expect(handlerNames).toContain("task:complete");
  });

  test("AccessRule is extracted into the typed shape (roles vs openToAll)", () => {
    expect(writeCreate()).toMatchObject({ access: { roles: ["user"] } });
    expect(findPattern(result.patterns, "queryHandler")).toMatchObject({
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    });
  });

  test("SourceLocation roundtrips raw text for opaque bodies", () => {
    expect(findPattern(result.patterns, "hook").fnBody.raw).toContain("task saved");
    const handler = writeCreate() as
      | { handlerBody: { raw: string }; schemaSource: { raw: string } }
      | undefined;
    expect(handler?.handlerBody.raw).toContain("isSuccess: true");
    expect(handler?.schemaSource.raw).toContain("z.object");
  });

  test("source order matches authoring order", () => {
    const orderedKinds = result.patterns.map((p) => p.kind);
    expect(orderedKinds.slice(0, 4)).toEqual(["requires", "toggleable", "entity", "relation"]);
  });
});
