// The AI system-check probes against the fake adapter: green and red per probe, nothing paid in a
// standard run, no event beyond the run itself, and the tenant/system split.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  CapCounterQueries,
  currentCalendarMonthStartIso,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { ReadinessWrites } from "@cosmicdrift/kumiko-bundled-features/readiness";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { TEST_INVOICE_PROMPT } from "../probes/test-invoice.ts";
import { ModelListingHttpError } from "../providers/model-listing-error.ts";
import { PLATFORM_TOKENS_CAP_NAME } from "../providers/platform-metering.ts";
import {
  adapter,
  connectTenant,
  LISTED_MODEL,
  markEvents,
  PLATFORM_ANTHROPIC,
  PLATFORM_ANTHROPIC_KEY_QN,
  type ProbeRow,
  resetAdapter,
  rowsOf,
  runProbes,
  setTenantConfig,
  setupProbeStack,
  TEXT_CONNECTION_QN,
  TEXT_MODEL_QN,
} from "./probe-test-stack.ts";

const PAID_NOT_REQUESTED = "readiness.probe.paid-not-requested";
const KEY_REJECTED = "ai-foundation:connection.errorReason.keyRejected";
const CORRECT_ANSWER = JSON.stringify({
  supplier: "Musterlieferant GmbH",
  date: "2026-03-14",
  total: 119,
});

const PLATFORM_MONTHLY_TOKENS_QN = "ai-foundation:config:platform-monthly-tokens";
// The fake adapter reports one input and one output token per call.
const FAKE_CALL_TOKENS = 2;

async function platformTokensBooked(user: SessionUser): Promise<number | null> {
  const row = await stack.http.queryOk<{ value: number } | null>(
    CapCounterQueries.getCounter,
    { capName: PLATFORM_TOKENS_CAP_NAME, periodStartIso: currentCalendarMonthStartIso() },
    user,
  );
  return row === null ? null : row.value;
}

const adminOf = (n: number) =>
  createTestUser({ id: 2000 + n, tenantId: testTenantId(n), roles: ["TenantAdmin"] });
const systemAdmin = TestUsers.systemAdmin;
// Paid probes start for a SystemAdmin only; the session keeps the tenant of the admin under test.
const asSystemAdmin = (admin: SessionUser): SessionUser => ({ ...admin, roles: ["SystemAdmin"] });

const adminWithModel = adminOf(61);
const adminOnPlatform = adminOf(62);
const adminWithoutText = adminOf(63);
const adminWithoutModel = adminOf(64);
const adminWithoutDefaultModel = adminOf(65);

let stack: TestStack;

beforeAll(async () => {
  stack = await setupProbeStack();
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: PLATFORM_ANTHROPIC_KEY_QN, value: "sk-platform-test", scope: "system" },
    systemAdmin,
  );
  await connectTenant(stack, adminWithModel, "sk-tenant-test");
  await setTenantConfig(stack, adminWithModel, TEXT_MODEL_QN, LISTED_MODEL);
  await setTenantConfig(stack, adminOnPlatform, TEXT_CONNECTION_QN, PLATFORM_ANTHROPIC);
  await connectTenant(stack, adminWithoutModel, "sk-tenant-test");
  await connectTenant(stack, adminWithoutDefaultModel, "sk-tenant-test", "openai");
});

afterAll(async () => {
  await stack?.cleanup();
});

beforeEach(resetAdapter);

const only = (rows: readonly ProbeRow[], probe: string): ProbeRow => {
  const found = rowsOf(rows, probe);
  expect(found).toHaveLength(1);
  return found[0] as ProbeRow;
};

describe("standard run", () => {
  test("lists the connection, finds the chosen model, skips the paid probe and writes only the run", async () => {
    const newEvents = await markEvents(stack);

    const { runId, rows } = await runProbes(stack, adminWithModel, false);

    expect(only(rows, "ai-connections").status).toBe("ok");
    expect(only(rows, "ai-standard-models").status).toBe("ok");
    expect(only(rows, "ai-extract-test-invoice")).toMatchObject({
      status: "skipped",
      message: { i18nKey: PAID_NOT_REQUESTED },
    });
    expect(adapter.chatCalls).toBe(0);
    const events = await newEvents();
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((event) => event.aggregateId === runId)).toBe(true);
  });

  test("a TenantAdmin run carries no platform probe", async () => {
    const { rows } = await runProbes(stack, adminWithModel, false);

    expect(rowsOf(rows, "ai-platform-connections")).toEqual([]);
  });
});

describe("connection and standard model probes", () => {
  test("a rejected key fails both with the wording of the reason and without the raw error", async () => {
    adapter.listing = async () => {
      throw new ModelListingHttpError(401);
    };

    const { rows } = await runProbes(stack, adminWithModel, false);

    const fixScreens = {
      "ai-connections": "ai-foundation:screen:connections",
      "ai-standard-models": "ai-foundation:screen:standard-models",
    };
    for (const [probe, fixScreen] of Object.entries(fixScreens)) {
      expect(only(rows, probe)).toMatchObject({
        fixScreen,
        status: "failed",
        message: { i18nKey: KEY_REJECTED },
      });
      expect(JSON.stringify(only(rows, probe).message)).not.toContain("401");
    }
  });

  test("a model the provider no longer lists fails the standard model row", async () => {
    adapter.listing = async () => [{ id: "another-model" }];

    const { rows } = await runProbes(stack, adminWithModel, false);

    expect(only(rows, "ai-connections").status).toBe("ok");
    expect(only(rows, "ai-standard-models")).toMatchObject({
      status: "failed",
      message: { i18nKey: "ai-foundation:probe.standard-models.gone" },
    });
  });

  test("a standard model without a chosen model uses the default model of the provider", async () => {
    const { rows } = await runProbes(stack, adminWithoutModel, false);

    expect(only(rows, "ai-standard-models").status).toBe("ok");
  });

  test("a standard model without a chosen model and without a default fails", async () => {
    const { rows } = await runProbes(stack, adminWithoutDefaultModel, false);

    expect(only(rows, "ai-standard-models")).toMatchObject({
      status: "failed",
      message: { i18nKey: "ai-foundation:probe.standard-models.not-chosen" },
    });
  });

  test("a model the plugin knows without the live listing still passes", async () => {
    adapter.listing = async () => [{ id: "another-model" }];
    adapter.fixedModels = [LISTED_MODEL];

    const { rows } = await runProbes(stack, adminWithModel, false);

    expect(only(rows, "ai-standard-models").status).toBe("ok");
  });

  test("a model on the platform key that the plan does not enable fails the row", async () => {
    adapter.allowedOnPlatform = ["another-model"];

    const { rows } = await runProbes(stack, adminOnPlatform, false);

    expect(only(rows, "ai-standard-models")).toMatchObject({
      status: "failed",
      message: { i18nKey: "ai-foundation:probe.standard-models.not-in-tier" },
    });
  });

  test("a model on the platform key that the plan enables passes", async () => {
    adapter.allowedOnPlatform = [LISTED_MODEL];

    const { rows } = await runProbes(stack, adminOnPlatform, false);

    expect(only(rows, "ai-standard-models").status).toBe("ok");
  });

  test("a tenant without connections has nothing to check", async () => {
    const { rows } = await runProbes(stack, adminWithoutText, false);

    expect(only(rows, "ai-connections")).toMatchObject({
      status: "skipped",
      message: { i18nKey: "readiness.probe.no-targets" },
    });
  });
});

describe("test invoice probe", () => {
  test("a correct reading passes, calls the model once and writes only the run", async () => {
    adapter.answer = async () => CORRECT_ANSWER;
    const newEvents = await markEvents(stack);

    const { runId, rows } = await runProbes(stack, asSystemAdmin(adminWithModel), true);

    expect(only(rows, "ai-extract-test-invoice").status).toBe("ok");
    expect(adapter.chatCalls).toBe(1);
    const events = await newEvents();
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((event) => event.aggregateId === runId)).toBe(true);
  });

  test("an answer that differs fails without echoing the answer", async () => {
    adapter.answer = async () =>
      JSON.stringify({ supplier: "Other GmbH", date: "2026-03-14", total: 119 });

    const { rows } = await runProbes(stack, asSystemAdmin(adminWithModel), true);

    expect(only(rows, "ai-extract-test-invoice")).toMatchObject({
      status: "failed",
      message: { i18nKey: "ai-foundation:probe.extract-test-invoice.mismatch" },
    });
    expect(JSON.stringify(rows)).not.toContain("Other GmbH");
  });

  test("a tenant without a chosen model is checked on the default model of the provider", async () => {
    adapter.answer = async () => CORRECT_ANSWER;

    const { rows } = await runProbes(stack, asSystemAdmin(adminWithoutModel), true);

    expect(only(rows, "ai-extract-test-invoice").status).toBe("ok");
    expect(adapter.chatCalls).toBe(1);
  });

  test("a tenant on the platform connection is checked on the metered path and books the tokens", async () => {
    adapter.answer = async () => CORRECT_ANSWER;
    // The platform route has no cached listing, so the model must be one the plugin knows.
    adapter.fixedModels = [LISTED_MODEL];
    const bookedBefore = (await platformTokensBooked(adminOnPlatform)) ?? 0;
    const newEvents = await markEvents(stack);

    const { runId, rows } = await runProbes(stack, asSystemAdmin(adminOnPlatform), true);

    expect(only(rows, "ai-extract-test-invoice").status).toBe("ok");
    expect(adapter.chatCalls).toBe(1);
    expect(await platformTokensBooked(adminOnPlatform)).toBe(bookedBefore + FAKE_CALL_TOKENS);
    const events = await newEvents();
    const aiCalls = events.filter((event) => event.aggregateType === "ai-call");
    expect(aiCalls).toHaveLength(1);
    expect(aiCalls[0]?.tenantId).toBe(adminOnPlatform.tenantId);
    const others = events.filter(
      (event) => event.aggregateId !== runId && event.aggregateType !== "ai-call",
    );
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((event) => event.aggregateType === "cap-counter")).toBe(true);
  });

  test("a used-up platform budget fails with the budget text and makes no call", async () => {
    adapter.answer = async () => CORRECT_ANSWER;
    adapter.fixedModels = [LISTED_MODEL];
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: PLATFORM_MONTHLY_TOKENS_QN, value: 1, scope: "system" },
      systemAdmin,
    );
    try {
      const { rows } = await runProbes(stack, asSystemAdmin(adminOnPlatform), true);

      expect(only(rows, "ai-extract-test-invoice")).toMatchObject({
        status: "failed",
        message: { i18nKey: "ai-foundation:errors.platform-budget-exceeded" },
      });
      expect(adapter.chatCalls).toBe(0);
    } finally {
      await stack.http.writeOk(
        ConfigHandlers.reset,
        { key: PLATFORM_MONTHLY_TOKENS_QN, scope: "system" },
        systemAdmin,
      );
    }
  });

  test("a platform model the provider does not know fails as no longer offered", async () => {
    adapter.answer = async () => CORRECT_ANSWER;

    const { rows } = await runProbes(stack, asSystemAdmin(adminOnPlatform), true);

    expect(only(rows, "ai-extract-test-invoice")).toMatchObject({
      status: "failed",
      message: { i18nKey: "ai-foundation:probe.standard-models.gone" },
    });
    expect(adapter.chatCalls).toBe(0);
  });

  test("a tenant on its own connection books nothing on the platform budget", async () => {
    adapter.answer = async () => CORRECT_ANSWER;

    const { rows } = await runProbes(stack, asSystemAdmin(adminWithModel), true);

    expect(only(rows, "ai-extract-test-invoice").status).toBe("ok");
    expect(await platformTokensBooked(adminWithModel)).toBeNull();
  });

  test("a tenant without a text connection is skipped as not set up", async () => {
    const { rows } = await runProbes(stack, asSystemAdmin(adminWithoutText), true);

    expect(only(rows, "ai-extract-test-invoice")).toMatchObject({
      status: "skipped",
      message: { i18nKey: "ai-foundation:probe.extract-test-invoice.not-configured" },
    });
    expect(adapter.chatCalls).toBe(0);
  });

  test("a TenantAdmin asking for the paid run is refused and starts no run", async () => {
    const newEvents = await markEvents(stack);

    const error = await stack.http.writeErr(
      ReadinessWrites.runProbes,
      { includePaid: true },
      adminWithModel,
    );

    expect(error.code).toBe("access_denied");
    expect(adapter.chatCalls).toBe(0);
    expect(await newEvents()).toEqual([]);
  });

  test("the prompt names every field the check compares", () => {
    for (const field of ["supplier", "date", "total"]) {
      expect(TEST_INVOICE_PROMPT).toContain(field);
    }
  });
});

describe("platform connection probe", () => {
  test("a SystemAdmin run lists the platform connection with a key and writes only the run", async () => {
    const newEvents = await markEvents(stack);

    const { runId, rows } = await runProbes(stack, systemAdmin, false);

    expect(only(rows, "ai-platform-connections").status).toBe("ok");
    const events = await newEvents();
    expect(events.every((event) => event.aggregateId === runId)).toBe(true);
  });

  test("a platform key the provider rejects fails the row", async () => {
    adapter.listing = async () => {
      throw new ModelListingHttpError(403);
    };

    const { rows } = await runProbes(stack, systemAdmin, false);

    expect(only(rows, "ai-platform-connections")).toMatchObject({
      fixScreen: "ai-foundation:screen:platform",
      status: "failed",
      message: { i18nKey: KEY_REJECTED },
    });
  });
});

describe("test invoice probe without cap-counter", () => {
  let unmeteredStack: TestStack;

  beforeAll(async () => {
    unmeteredStack = await setupProbeStack({ withCapCounter: false });
    await unmeteredStack.http.writeOk(
      ConfigHandlers.set,
      { key: PLATFORM_ANTHROPIC_KEY_QN, value: "sk-platform-test", scope: "system" },
      systemAdmin,
    );
    await setTenantConfig(unmeteredStack, adminOnPlatform, TEXT_CONNECTION_QN, PLATFORM_ANTHROPIC);
  });

  afterAll(async () => {
    await unmeteredStack?.cleanup();
  });

  test("a tenant on the platform connection is skipped, since the call could not be metered", async () => {
    adapter.answer = async () => CORRECT_ANSWER;

    const { rows } = await runProbes(unmeteredStack, asSystemAdmin(adminOnPlatform), true);

    expect(only(rows, "ai-extract-test-invoice")).toMatchObject({
      status: "skipped",
      message: { i18nKey: "ai-foundation:probe.extract-test-invoice.unmetered" },
    });
    expect(adapter.chatCalls).toBe(0);
  });
});
