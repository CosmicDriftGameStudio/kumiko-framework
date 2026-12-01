// buildServer boot-time guards + httpRoute verb wiring (PUT branch).

import { describe, expect, spyOn, test } from "bun:test";
import type { FileProviderResolver } from "@cosmicdrift/kumiko-types/file-provider-resolver-types";
import * as z from "zod";
import {
  createEntity,
  createFileField,
  createRegistry,
  createTextField,
  defineFeature,
  defineQueryHandler,
  EXT_PRINCIPAL_STATUS,
  EXT_TENANT_LIFECYCLE_STATUS,
} from "../../engine/index.ts";
import { SEED_MODE_ENV } from "../../event-store/seed-clock.ts";
import { createInMemorySearchAdapter } from "../../search/index.ts";
import { buildServer } from "../server.ts";
import { createSseBroker } from "../sse-broker.ts";

const JWT_SECRET = "server-boot-guards-test-secret-min-32-chars";

// Find the "[kumiko:boot] ... SearchAdapter" line among all console.warn calls
// so the unrelated instanceIdWasRandom warning (fires whenever
// KUMIKO_INSTANCE_ID is unset, as it is in this test run) can't false-fire
// or hide the assertion.
function searchAdapterWarning(calls: unknown[][]): string | undefined {
  const hit = calls.find(
    (args) => typeof args[0] === "string" && args[0].includes("SearchAdapter is wired"),
  );
  return hit ? String(hit[0]) : undefined;
}

describe("buildServer — cross-replica fanout warning", () => {
  function fanoutWarning(calls: unknown[][]): string | undefined {
    const hit = calls.find(
      (args) => typeof args[0] === "string" && args[0].includes("cross-replica fanout disabled"),
    );
    return hit ? String(hit[0]) : undefined;
  }

  test("warns loudly when no REDIS_URL selects the process-local SSE broker", () => {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "warn").mockImplementation((...args) => {
      calls.push(args);
    });
    const previousRedisUrl = process.env["REDIS_URL"];
    delete process.env["REDIS_URL"];
    try {
      buildServer({ registry: createRegistry([]), context: {}, jwtSecret: JWT_SECRET });
      expect(fanoutWarning(calls)).toContain("REDIS_URL is not set");
    } finally {
      if (previousRedisUrl !== undefined) process.env["REDIS_URL"] = previousRedisUrl;
      spy.mockRestore();
    }
  });

  test("stays silent when the caller injects its own SSE broker", () => {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "warn").mockImplementation((...args) => {
      calls.push(args);
    });
    const previousRedisUrl = process.env["REDIS_URL"];
    delete process.env["REDIS_URL"];
    try {
      buildServer({
        registry: createRegistry([]),
        context: {},
        jwtSecret: JWT_SECRET,
        sseBroker: createSseBroker(),
      });
      expect(fanoutWarning(calls)).toBeUndefined();
    } finally {
      if (previousRedisUrl !== undefined) process.env["REDIS_URL"] = previousRedisUrl;
      spy.mockRestore();
    }
  });
});

describe("buildServer — file-storage provider guard", () => {
  const fileFieldFeature = defineFeature("needs-files", (r) => {
    r.entity(
      createEntity({
        name: "doc",
        table: "boot_guard_docs",
        fields: {
          title: createTextField({ personal: false, reason: "test_fixture" }),
          attachment: createFileField(),
        },
      }),
    );
  });

  test("throws when registry declares file fields but no provider is mounted", () => {
    expect(() =>
      buildServer({
        registry: createRegistry([fileFieldFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
      }),
    ).toThrow(/no file-storage provider is mounted/);
  });
});

describe("buildServer — rateLimit resolver guard", () => {
  test("throws when L1 global middleware requested without resolver", () => {
    expect(() =>
      buildServer({
        registry: createRegistry([]),
        context: {},
        jwtSecret: JWT_SECRET,
        rateLimit: { global: { limit: 100, windowSeconds: 60 } },
      }),
    ).toThrow(/rateLimit middleware requested but no resolver available/);
  });
});

describe("buildServer — payload rate limits need a resolver", () => {
  const payloadLimitedFeature = defineFeature("payload-limited", (r) => {
    r.writeHandler({
      name: "request",
      schema: z.object({ email: z.string() }),
      handler: async () => ({ isSuccess: true as const, data: {} }),
      access: { roles: ["anonymous"] },
      rateLimit: { per: "ip", limit: 10, windowSeconds: 60 },
      additionalRateLimits: [{ per: { payloadField: "email" }, limit: 3, windowSeconds: 86400 }],
    });
  });

  test("throws at boot naming the handler when no resolver can be built", () => {
    expect(() =>
      buildServer({
        registry: createRegistry([payloadLimitedFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
      }),
    ).toThrow(/payload-limited:write:request/);
  });

  test("throws at boot naming a query handler with payload buckets when no resolver can be built", () => {
    const queryLimitedFeature = defineFeature("query-limited", (r) => {
      r.queryHandler({
        name: "lookup",
        schema: z.object({ caseId: z.string() }),
        handler: async () => ({}),
        access: { roles: ["anonymous"] },
        rateLimit: { per: "ip", limit: 10, windowSeconds: 60 },
        additionalRateLimits: [
          { per: { payloadField: "caseId" }, scope: "ip", limit: 3, windowSeconds: 86400 },
        ],
      });
    });
    expect(() =>
      buildServer({
        registry: createRegistry([queryLimitedFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
      }),
    ).toThrow(/query-limited:query:lookup/);
  });

  test("boots when the caller supplies a resolver", () => {
    const decision = {
      allowed: true,
      limit: 1,
      remaining: 1,
      retryAfterSeconds: 0,
      windowSeconds: 60,
      resetAt: Temporal.Now.instant(),
    };
    const resolver = {
      enforce: async () => decision,
      enforceAll: async (requests: readonly unknown[]) => requests.map(() => decision),
      check: async () => decision,
      peek: async () => decision,
    };
    expect(() =>
      buildServer({
        registry: createRegistry([payloadLimitedFeature]),
        context: { rateLimit: resolver },
        jwtSecret: JWT_SECRET,
      }),
    ).not.toThrow();
  });
});

describe("buildServer — tenant/user rate limits need a resolver", () => {
  function featureWith(per: "ip" | "tenant" | "user+handler", kind: "write" | "query") {
    return defineFeature("limited", (r) => {
      const rateLimit = { per, limit: 10, windowSeconds: 60 };
      if (kind === "write") {
        r.writeHandler({
          name: "act",
          schema: z.object({}),
          handler: async () => ({ isSuccess: true as const, data: {} }),
          access: { roles: ["anonymous"] },
          rateLimit,
        });
      } else {
        r.queryHandler({
          name: "look",
          schema: z.object({}),
          handler: async () => ({}),
          access: { roles: ["anonymous"] },
          rateLimit,
        });
      }
    });
  }

  function bootWarningTexts(feature: ReturnType<typeof featureWith>): string[] {
    const texts: string[] = [];
    const spy = spyOn(console, "warn").mockImplementation((...args) => {
      if (typeof args[0] === "string") texts.push(args[0]);
    });
    try {
      buildServer({ registry: createRegistry([feature]), context: {}, jwtSecret: JWT_SECRET });
    } finally {
      spy.mockRestore();
    }
    return texts.filter((text) => text.includes("non-ip") || text.includes("tenant/user"));
  }

  test("a tenant bucket on a write handler boots and warns naming the handler", () => {
    const [warning] = bootWarningTexts(featureWith("tenant", "write"));
    expect(warning).toContain("limited:write:act");
    expect(warning).toContain("500");
    expect(warning).toContain("context.rateLimit");
  });

  test("a user+handler bucket on a query handler warns naming the handler", () => {
    const [warning] = bootWarningTexts(featureWith("user+handler", "query"));
    expect(warning).toContain("limited:query:look");
  });

  test("an ip-only bucket boots silently without a resolver", () => {
    expect(bootWarningTexts(featureWith("ip", "write"))).toEqual([]);
  });
});

describe("buildServer — feature httpRoute PUT mounting", () => {
  const putFeature = defineFeature("put-route", (r) => {
    r.httpRoute({
      method: "PUT",
      path: "/resource/42",
      anonymous: true,
      handler: (c) => c.json({ method: "PUT", ok: true }),
    });
  });

  const { app } = buildServer({
    registry: createRegistry([putFeature]),
    context: {},
    jwtSecret: JWT_SECRET,
  });

  test("PUT /resource/42 reaches the declared handler", async () => {
    const res = await app.request("/resource/42", { method: "PUT" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ method: "PUT", ok: true });
  });
});

describe("buildServer — search-adapter boot warning", () => {
  const searchableFeature = defineFeature("has-search", (r) => {
    r.entity(
      createEntity({
        name: "note",
        table: "boot_guard_notes",
        fields: {
          title: createTextField({ personal: false, reason: "test_fixture", searchable: true }),
        },
      }),
    );
    r.screen({ id: "note-list", type: "entityList", entity: "note", columns: ["title"] });
  });

  const nonSearchableFeature = defineFeature("no-search", (r) => {
    r.entity(
      createEntity({
        name: "note",
        table: "boot_guard_plain_notes",
        fields: { title: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
    );
    r.screen({ id: "note-list", type: "entityList", entity: "note", columns: ["title"] });
  });

  // Pins the `screen.searchable === false` exclusion specifically: without
  // it, this would false-positive purely off the entity having a searchable
  // field, ignoring that the screen (whitelisted per entity-list-screens.ts
  // SEARCHABLE_FALSE_WHITELIST) never renders the search box.
  const explicitlyNonSearchableScreenFeature = defineFeature("opted-out-search", (r) => {
    r.entity(
      createEntity({
        name: "download-attempt",
        table: "boot_guard_download_attempts",
        fields: {
          title: createTextField({ personal: false, reason: "test_fixture", searchable: true }),
        },
      }),
    );
    r.screen({
      id: "download-attempt-list",
      type: "entityList",
      entity: "download-attempt",
      columns: ["title"],
      searchable: false,
    });
  });

  test("warns naming the entity when a searchable screen has no context.searchAdapter", () => {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "warn").mockImplementation((...args) => {
      calls.push(args);
    });
    try {
      buildServer({
        registry: createRegistry([searchableFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
      });
      const logged = searchAdapterWarning(calls);
      expect(logged).toBeDefined();
      expect(logged).toContain("note");
    } finally {
      spy.mockRestore();
    }
  });

  test("stays silent when context.searchAdapter is wired", () => {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "warn").mockImplementation((...args) => {
      calls.push(args);
    });
    try {
      buildServer({
        registry: createRegistry([searchableFeature]),
        context: { searchAdapter: createInMemorySearchAdapter() },
        jwtSecret: JWT_SECRET,
      });
      expect(searchAdapterWarning(calls)).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  test("stays silent when no screen has a searchable field", () => {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "warn").mockImplementation((...args) => {
      calls.push(args);
    });
    try {
      buildServer({
        registry: createRegistry([nonSearchableFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
      });
      expect(searchAdapterWarning(calls)).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  test("stays silent when the entity has a searchable field but the screen opts out (searchable: false)", () => {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "warn").mockImplementation((...args) => {
      calls.push(args);
    });
    try {
      buildServer({
        registry: createRegistry([explicitlyNonSearchableScreenFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
      });
      expect(searchAdapterWarning(calls)).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("buildServer — auth membershipQuery requires a principalStatus provider", () => {
  const MEMBERSHIP_QN = "tenant:query:memberships";

  // The registry auto-qualifies a SHORT handler name as `<feature>:query:<name>`,
  // so the feature must be named "tenant" for MEMBERSHIP_QN to come out right.
  const membershipQueryFeature = defineFeature("tenant", (r) => {
    r.queryHandler(
      defineQueryHandler({
        name: "memberships",
        schema: z.object({ userId: z.string() }),
        handler: async () => [],
        access: { roles: ["all"] },
      }),
    );
  });

  const principalStatusFeature = defineFeature("has-principal-status", (r) => {
    r.extendsRegistrar(EXT_PRINCIPAL_STATUS, {});
    r.applyExtension({
      name: EXT_PRINCIPAL_STATUS,
      entity: "has-principal-status",
      resolveStatus: async () => "active" as const,
      resolveProfile: async () => ({ globalRoles: [] }),
    });
  });

  test("throws when membershipQuery is registered but no feature provides principalStatus", () => {
    expect(() =>
      buildServer({
        registry: createRegistry([membershipQueryFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
        auth: { membershipQuery: MEMBERSHIP_QN },
      }),
    ).toThrow(/no feature provides the "principalStatus" contract/);
  });

  test("throws when more than one feature provides principalStatus", () => {
    const secondPrincipalStatusFeature = defineFeature("second-principal-status", (r) => {
      r.applyExtension({
        name: EXT_PRINCIPAL_STATUS,
        entity: "second-principal-status",
        resolveStatus: async () => "active" as const,
        resolveProfile: async () => ({ globalRoles: [] }),
      });
    });
    expect(() =>
      buildServer({
        registry: createRegistry([
          membershipQueryFeature,
          principalStatusFeature,
          secondPrincipalStatusFeature,
        ]),
        context: {},
        jwtSecret: JWT_SECRET,
        auth: { membershipQuery: MEMBERSHIP_QN },
      }),
    ).toThrow(/2 features provide the "principalStatus" contract/);
  });

  test("boots when a feature provides principalStatus", () => {
    expect(() =>
      buildServer({
        registry: createRegistry([membershipQueryFeature, principalStatusFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
        auth: { membershipQuery: MEMBERSHIP_QN },
      }),
    ).not.toThrow();
  });

  test("boots when the membershipQuery handler isn't registered at all (e.g. features:[] tests)", () => {
    expect(() =>
      buildServer({
        registry: createRegistry([]),
        context: {},
        jwtSecret: JWT_SECRET,
        auth: { membershipQuery: MEMBERSHIP_QN },
      }),
    ).not.toThrow();
  });
});

describe("buildServer — tenant-lifecycle gate derivation", () => {
  const lifecyclePlugin = { resolveStatus: async () => null };
  const providerFeature = defineFeature("lifecycle-provider", (r) => {
    r.extendsRegistrar(EXT_TENANT_LIFECYCLE_STATUS, {});
    r.applyExtension({
      name: EXT_TENANT_LIFECYCLE_STATUS,
      entity: "lifecycle-provider",
      ...lifecyclePlugin,
    });
  });
  const secondProviderFeature = defineFeature("lifecycle-provider-2", (r) => {
    r.applyExtension({
      name: EXT_TENANT_LIFECYCLE_STATUS,
      entity: "lifecycle-provider-2",
      ...lifecyclePlugin,
    });
  });

  test("throws when a lifecycle provider is mounted but context.db is missing", () => {
    expect(() =>
      buildServer({
        registry: createRegistry([providerFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
      }),
    ).toThrow(/tenantLifecycleStatus provider is mounted .* but context\.db is missing/);
  });

  test("throws when two lifecycle providers are registered", () => {
    expect(() =>
      buildServer({
        registry: createRegistry([providerFeature, secondProviderFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
      }),
    ).toThrow(/multiple "tenantLifecycleStatus" providers registered/);
  });

  test("no provider mounted leaves the gate unwired", () => {
    expect(() =>
      buildServer({
        registry: createRegistry([]),
        context: {},
        jwtSecret: JWT_SECRET,
      }),
    ).not.toThrow();
  });
});

describe("buildServer — systemScope without RateLimitResolver boot warning", () => {
  const systemScopedFeature = defineFeature("sys-scoped-probe", (r) => {
    r.systemScope();
    r.queryHandler(
      defineQueryHandler({
        name: "ping",
        schema: z.object({}),
        handler: async () => [],
        access: { roles: ["SystemAdmin"] },
      }),
    );
  });

  function bootWarnings(): { calls: unknown[][]; restore: () => void } {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "warn").mockImplementation((...args) => {
      calls.push(args);
    });
    return { calls, restore: () => spy.mockRestore() };
  }
  const hasWarning = (calls: unknown[][]) =>
    calls.some((a) => typeof a[0] === "string" && a[0].includes("r.systemScope() features"));

  test("warns naming the feature when no resolver is configured", () => {
    const { calls, restore } = bootWarnings();
    try {
      buildServer({
        registry: createRegistry([systemScopedFeature]),
        context: {},
        jwtSecret: JWT_SECRET,
      });
      const hit = calls.find((a) => String(a[0]).includes("r.systemScope() features"));
      expect(String(hit?.[0])).toContain("sys-scoped-probe");
    } finally {
      restore();
    }
  });

  test("stays silent without any systemScope feature", () => {
    const { calls, restore } = bootWarnings();
    try {
      buildServer({ registry: createRegistry([]), context: {}, jwtSecret: JWT_SECRET });
      expect(hasWarning(calls)).toBe(false);
    } finally {
      restore();
    }
  });
});

describe("buildServer — instance id fallback warning", () => {
  function randomUuidWarning(calls: unknown[][]): string | undefined {
    const hit = calls.find(
      (args) => typeof args[0] === "string" && args[0].includes("generated a random UUID"),
    );
    return hit ? String(hit[0]) : undefined;
  }

  function buildWithInstanceId(instanceId: string | undefined): unknown[][] {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "warn").mockImplementation((...args) => {
      calls.push(args);
    });
    const previousInstanceId = process.env["KUMIKO_INSTANCE_ID"];
    delete process.env["KUMIKO_INSTANCE_ID"];
    try {
      buildServer({
        registry: createRegistry([]),
        context: {},
        jwtSecret: JWT_SECRET,
        ...(instanceId !== undefined ? { instanceId } : {}),
      });
      return calls;
    } finally {
      if (previousInstanceId === undefined) delete process.env["KUMIKO_INSTANCE_ID"];
      else process.env["KUMIKO_INSTANCE_ID"] = previousInstanceId;
      spy.mockRestore();
    }
  }

  test("warns when neither ServerOptions.instanceId nor KUMIKO_INSTANCE_ID is set", () => {
    expect(randomUuidWarning(buildWithInstanceId(undefined))).toContain("generated a random UUID");
  });

  test("stays silent with an explicit instanceId", () => {
    expect(randomUuidWarning(buildWithInstanceId("pod-a"))).toBeUndefined();
  });
});

describe("buildServer — /metrics off warning in production", () => {
  function metricsOffWarning(calls: unknown[][]): string | undefined {
    const hit = calls.find(
      (args) => typeof args[0] === "string" && args[0].includes("/metrics is off"),
    );
    return hit ? String(hit[0]) : undefined;
  }

  function buildInProduction(metrics: { token: string } | undefined): unknown[][] {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "warn").mockImplementation((...args) => {
      calls.push(args);
    });
    const previousNodeEnv = process.env["NODE_ENV"];
    const previousSeedMode = process.env[SEED_MODE_ENV];
    process.env["NODE_ENV"] = "production";
    delete process.env[SEED_MODE_ENV];
    try {
      buildServer({
        registry: createRegistry([]),
        context: {},
        jwtSecret: JWT_SECRET,
        ...(metrics ? { metrics } : {}),
      });
      return calls;
    } finally {
      if (previousNodeEnv === undefined) delete process.env["NODE_ENV"];
      else process.env["NODE_ENV"] = previousNodeEnv;
      if (previousSeedMode === undefined) delete process.env[SEED_MODE_ENV];
      else process.env[SEED_MODE_ENV] = previousSeedMode;
      spy.mockRestore();
    }
  }

  test("warns in production when no metrics option is set", () => {
    expect(metricsOffWarning(buildInProduction(undefined))).toContain("/metrics is off");
  });

  test("stays silent in production when metrics are wired", () => {
    expect(metricsOffWarning(buildInProduction({ token: "m".repeat(32) }))).toBeUndefined();
  });
});

describe("buildServer — file routes without db", () => {
  test("throws at boot when a file provider resolver is wired but context has no db", () => {
    const resolveProvider: FileProviderResolver = async () => {
      throw new Error("provider resolution is not exercised at boot");
    };
    expect(() =>
      buildServer({
        registry: createRegistry([]),
        context: { _fileProviderResolver: resolveProvider },
        jwtSecret: JWT_SECRET,
      }),
    ).toThrow(/file routes require db in context/);
  });
});
