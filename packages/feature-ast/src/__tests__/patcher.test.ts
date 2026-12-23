// Each typed `add{Kind}` accepts the arg layout the AI/Designer provides and creates a valid
// pattern; exhaustive renderer/parser cases live in render-roundtrip and canonical-form.

import { describe, expect, test } from "bun:test";
import { parseSourceFile } from "../parse.ts";
import { createFeaturePatcher } from "../patcher.ts";
import { featureSource, findPattern, SAMPLE_LOC, sourceFile } from "./source-fixtures.ts";

type Patcher = ReturnType<typeof createFeaturePatcher>;

function patched(build: (patcher: Patcher) => void, featureName = "inventory") {
  const sf = sourceFile(featureSource("", { name: featureName }));
  build(createFeaturePatcher(sf));
  return { sf, result: parseSourceFile(sf) };
}

const SIGNED_IN = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const TITLE_FIELD = {
  type: "text",
  allowPlaintext: "test fixture value, not personal data",
  required: true,
} as const;

// [title, patcher calls, expected patterns in order]
type AddCase = [string, (p: Patcher) => void, object[]];

function itAdds(cases: AddCase[]): void {
  test.each(cases)("%s", (_title, build, expected) => {
    const { result } = patched(build);
    expect(result.errors).toEqual([]);
    expect(result.patterns).toMatchObject(expected);
  });
}

describe("FeaturePatcher — typed add helpers for static patterns", () => {
  itAdds([
    [
      "addEntity: typed args produce the expected pattern shape",
      (p) => p.addEntity({ name: "task", definition: { fields: { title: TITLE_FIELD } } }),
      [{ kind: "entity", entityName: "task" }],
    ],
    [
      "addRelation: entity + relation name routed correctly",
      (p) =>
        p.addRelation({
          entity: "task",
          name: "owner",
          definition: { type: "belongsTo", target: "user", foreignKey: "ownerId" },
        }),
      [{ kind: "relation", entityName: "task", relationName: "owner" }],
    ],
    [
      "addRequires + addToggleable + addSystemScope: singletons (object-form)",
      (p) => {
        p.addRequires({ features: ["auth", "tenant"] });
        p.addToggleable({ default: true });
        p.addSystemScope();
      },
      [{ kind: "requires" }, { kind: "toggleable" }, { kind: "systemScope" }],
    ],
    [
      "addMetric / addSecret / addClaimKey",
      (p) => {
        p.addMetric({ name: "created", options: { type: "counter" } });
        p.addSecret({
          name: "stripeKey",
          options: { label: { en: "Stripe API Key" }, scope: "tenant" } as never,
        });
        p.addClaimKey({ name: "teamId", type: "string" });
      },
      [
        { kind: "metric", shortName: "created" },
        { kind: "secret", shortName: "stripeKey" },
        { kind: "claimKey", shortName: "teamId" },
      ],
    ],
    [
      "addSecretNamespace appends a parseable r.secretNamespace call",
      (p) =>
        p.addSecretNamespace({
          name: "webhook-auth",
          options: { label: { en: "Webhook auth" }, scope: "tenant", writeRoles: ["TenantAdmin"] },
        }),
      [
        {
          kind: "secretNamespace",
          shortName: "webhook-auth",
          options: { writeRoles: ["TenantAdmin"] },
        },
      ],
    ],
    [
      "addReferenceData with optional upsertKey",
      (p) =>
        p.addReferenceData({
          entity: "category",
          data: [{ id: "a", label: "A" }],
          upsertKey: "id",
        }),
      [{ kind: "referenceData", entityName: "category", upsertKey: "id" }],
    ],
  ]);
});

describe("FeaturePatcher — typed add helpers for mixed (closure-bearing) patterns", () => {
  itAdds([
    [
      "addQueryHandler routes openToAll access",
      (p) =>
        p.addQueryHandler({
          name: "task:list",
          schemaSource: "z.object({})",
          handlerSource: "async (q, ctx) => []",
          access: SIGNED_IN,
        }),
      [{ kind: "queryHandler", handlerName: "task:list", access: SIGNED_IN }],
    ],
    [
      "addHook with target string",
      (p) =>
        p.addHook({
          type: "postSave",
          target: "task",
          handlerSource: 'async (event, ctx) => { console.log("saved"); }',
        }),
      [{ kind: "hook", hookType: "postSave", target: "task" }],
    ],
    [
      "addHook routes entity-wide { allOf } target correctly",
      (p) =>
        p.addHook({
          type: "postDelete",
          target: { allOf: "task" },
          handlerSource: "async (event, ctx) => { /* cleanup */ }",
        }),
      [{ kind: "hook", hookType: "postDelete", target: { allOf: "task" } }],
    ],
    [
      "addDefineEvent with migrations forms a complete event-versioning chain",
      (p) =>
        p.addDefineEvent({
          name: "stepCompleted",
          schemaSource: "z.object({ id: z.string() })",
          piiFieldsSource: '"none"',
          version: 2,
          migrations: { "1": '(old) => ({ id: old.id ?? "" })' },
        }),
      [
        {
          kind: "defineEvent",
          eventName: "stepCompleted",
          version: 2,
          migrations: { "1": expect.anything() },
        },
      ],
    ],
  ]);

  test("addWriteHandler with handler source string", () => {
    const { result } = patched((p) =>
      p.addWriteHandler({
        name: "task:create",
        schemaSource: "z.object({ title: z.string() })",
        handlerSource: 'async (event, ctx) => { return { isSuccess: true, data: { id: "x" } }; }',
        access: { roles: ["user"] },
      }),
    );
    expect(result.errors).toEqual([]);
    expect(result.patterns[0]?.kind).toBe("writeHandler");
    const handler = findPattern(result.patterns, "writeHandler");
    expect(handler.handlerName).toBe("task:create");
    expect(handler.handlerBody?.raw).toContain("isSuccess: true");
    expect(handler.access).toMatchObject({ roles: ["user"] });
  });

  test("addStreamHandler renders escapeHatch", () => {
    const hatch = { reason: "system read for stream fan-out", grants: ["systemIdentity" as const] };
    const { sf, result } = patched((p) =>
      p.addStreamHandler({
        name: "task:stream",
        schemaSource: "z.object({})",
        handlerSource: "async (q, ctx) => []",
        escapeHatch: hatch,
      }),
    );
    expect(sf.getFullText()).toContain("escapeHatch: { reason: ");
    expect(result.patterns[0]).toMatchObject({
      kind: "streamHandler",
      handlerName: "task:stream",
      escapeHatch: { reason: "system read for stream fan-out", grants: ["systemIdentity"] },
    });
  });
});

describe("FeaturePatcher — symmetric ops (replace / remove / apply)", () => {
  test("replace via PatternId on a previously added pattern", () => {
    const { result } = patched((p) => {
      p.addMetric({ name: "created", options: { type: "counter" } });
      p.replace(
        { kind: "metric", shortName: "created" },
        {
          kind: "metric",
          source: SAMPLE_LOC,
          shortName: "created",
          options: { type: "histogram" } as never,
        },
      );
    });
    expect(findPattern(result.patterns, "metric").options).toMatchObject({ type: "histogram" });
  });

  test("remove + apply work through the patcher facade", () => {
    const { result } = patched((p) => {
      p.addEntity({ name: "task", definition: { fields: {} } as never });
      p.addEntity({ name: "user", definition: { fields: {} } as never });
      p.remove({ kind: "entity", entityName: "task" });
    });
    expect(result.patterns).toMatchObject([{ kind: "entity", entityName: "user" }]);
  });

  test("apply (bulk) works as ergonomic wrapper around applyChanges", () => {
    const addSecret = (shortName: string, label: string) => ({
      op: "add" as const,
      pattern: {
        kind: "secret" as const,
        source: SAMPLE_LOC,
        shortName,
        options: { label: { en: label } } as never,
      },
    });
    const { result } = patched((p) =>
      p.apply([addSecret("k1", "First Key"), addSecret("k2", "Second Key")]),
    );
    expect(result.patterns.map((pp) => pp.kind)).toEqual(["secret", "secret"]);
  });
});

describe("FeaturePatcher — coverage for the remaining typed adds", () => {
  itAdds([
    [
      "addOptionalRequires + addReadsConfig: object-form like addRequires",
      (p) => {
        p.addOptionalRequires({ features: ["analytics"] });
        p.addReadsConfig({ keys: ["billing:plan"] });
      },
      [
        { kind: "optionalRequires", featureNames: ["analytics"] },
        { kind: "readsConfig", qualifiedKeys: ["billing:plan"] },
      ],
    ],
    [
      "addNav + addWorkspace + addScreen pass definition through",
      (p) => {
        p.addNav({ definition: { id: "tasks", label: "Tasks", screen: "feat:screen:list" } });
        p.addWorkspace({ definition: { id: "personal", label: "Personal" } });
        p.addScreen({
          definition: {
            id: "list",
            type: "entityList",
            entity: "task",
            columns: ["title"],
          } as never,
        });
      },
      [{ kind: "nav" }, { kind: "workspace" }, { kind: "screen" }],
    ],
    [
      "addConfig + addTranslations: keys-bearing objects",
      (p) => {
        p.addConfig({ keys: { maxItems: { type: "number", default: 100 } as never } });
        p.addTranslations({ keys: { en: { hello: "Hi" } } });
      },
      [{ kind: "config" }, { kind: "translations" }],
    ],
    [
      "addHttpRoute: method + path + handler",
      (p) =>
        p.addHttpRoute({
          method: "GET",
          path: "/health",
          handlerSource: "async (c) => c.json({ ok: true })",
          anonymous: true,
        }),
      [{ kind: "httpRoute", method: "GET", path: "/health" }],
    ],
    [
      "addProjection + addMultiStreamProjection: name + applyBodies-Map",
      (p) => {
        p.addProjection({
          name: "taskSummary",
          sourceEntity: "task",
          applySources: { "todo:event:created": "async (event, ctx) => {}" },
        });
        p.addMultiStreamProjection({
          name: "tenantTaskCount",
          applySources: { "todo:event:created": "async (event, ctx) => {}" },
        });
      },
      [{ kind: "projection" }, { kind: "multiStreamProjection" }],
    ],
    [
      "addJob: name + options + handler routed correctly",
      (p) =>
        p.addJob({
          name: "cleanupExpired",
          options: { schedule: { cron: "0 3 * * *" } } as never,
          handlerSource: 'async (ctx) => { console.log("cleanup"); }',
        }),
      [{ kind: "job", jobName: "cleanupExpired" }],
    ],
    [
      "addUseExtension: name + entity + optional options",
      (p) =>
        p.addUseExtension({
          extension: "auditLog",
          entity: "task",
          options: { level: "verbose" },
        }),
      [{ kind: "useExtension", extensionName: "auditLog", entityName: "task" }],
    ],
  ]);

  test("addAuthClaims wraps the handler-source as a closure", () => {
    const { result } = patched((p) =>
      p.addAuthClaims({ handlerSource: 'async (user, ctx) => ({ teamId: "t1" })' }),
    );
    expect(result.errors).toEqual([]);
    expect(findPattern(result.patterns, "authClaims").fnBody.raw).toContain("teamId");
  });

  test("addNotification: trigger + recipient + data + templates", () => {
    const { result } = patched((p) =>
      p.addNotification({
        name: "taskAssigned",
        trigger: { on: "task" },
        recipientSource: "async (event, ctx) => []",
        dataSource: 'async (event, ctx) => ({ title: "x" })',
        templates: { email: 'async (event, ctx, data) => ({ subject: "x", body: "y" })' },
      }),
    );
    expect(result.errors).toEqual([]);
    const notification = findPattern(result.patterns, "notification");
    expect(notification).toMatchObject({
      notificationName: "taskAssigned",
      trigger: { on: "task" },
    });
    expect(notification.templates?.["email"]?.raw).toContain("subject");
  });
});

describe("FeaturePatcher — AI workflow simulation", () => {
  // Mimics what the AI-Builder would emit for "Create a task feature with title + done field,
  // a list query, and a soft-delete hook": only natural args, no FeaturePattern internals.
  test("end-to-end: 4 patterns added, file parses clean, kinds + names match", () => {
    const { result } = patched((p) => {
      p.addEntity({
        name: "task",
        definition: {
          fields: { title: TITLE_FIELD, done: { type: "boolean", default: false } },
        },
      });
      p.addWriteHandler({
        name: "task:create",
        schemaSource: "z.object({ title: z.string() })",
        handlerSource: 'async (event, ctx) => ({ isSuccess: true, data: { id: "new" } })',
        access: { roles: ["user"] },
      });
      p.addQueryHandler({
        name: "task:list",
        schemaSource: "z.object({})",
        handlerSource: "async (q, ctx) => []",
        access: SIGNED_IN,
      });
      p.addStreamHandler({
        name: "task:stream",
        schemaSource: "z.object({ prompt: z.string() })",
        handlerSource: 'async function* (input, ctx) { yield "token"; }',
        access: { roles: ["user"] },
      });
      p.addHook({
        type: "postDelete",
        target: { allOf: "task" },
        handlerSource: "async (event, ctx) => { /* cascade-clean */ }",
      });
    }, "tasks");
    expect(result.errors).toEqual([]);
    expect(result.patterns.map((pp) => pp.kind)).toEqual([
      "entity",
      "writeHandler",
      "queryHandler",
      "streamHandler",
      "hook",
    ]);
  });
});
