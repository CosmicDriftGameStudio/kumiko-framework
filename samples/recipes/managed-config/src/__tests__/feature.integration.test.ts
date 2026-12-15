// End-to-end over real HTTP: one declarative config surface, two backings.
//
//   payment-api-key (backing:"secrets") → set routes into the secrets envelope,
//   masked in queries, revealed only for the owning feature's ctx.config read.
//
//   smtp-host (config, tenant scope) → platform default → system-row → tenant
//   override; cascade proves a tenant override does not leak across tenants.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type ConfigCascade,
  createRegistry,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  integrationsFeature,
  paymentApiKeyHandle,
  smtpHostHandle,
  smtpHostsSeen,
} from "../feature";

const TENANT_A = testTenantId(1);
const TENANT_B = testTenantId(2);

const systemAdmin = TestUsers.systemAdmin;
const acmeAdmin = { ...TestUsers.admin, tenantId: TENANT_A, id: "acme-admin" };
const globexAdmin = { ...TestUsers.admin, tenantId: TENANT_B, id: "globex-admin" };

type Cascades = Record<string, ConfigCascade>;

let stack: TestStack;

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });

  stack = await setupTestStack({
    features: [createConfigFeature(), createSecretsFeature(), integrationsFeature],
    jobs: { consumerLane: "worker" },
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, masterKeyProvider, registry }),
      };
    },
  });
  await unsafePushTables(stack.db, { configValuesTable, tenantSecretsTable });
});

afterAll(async () => stack?.cleanup());

describe("managed config — backing:secrets system key", () => {
  test("set routes the value into the secrets store, not config_values", async () => {
    await stack.http.writeOk(
      "config:write:set",
      { key: paymentApiKeyHandle.name, value: "sk-live-acme-99", scope: "system" },
      systemAdmin,
    );

    const secretRows = await selectMany(stack.db, tenantSecretsTable, {
      tenantId: SYSTEM_TENANT_ID,
      key: paymentApiKeyHandle.name,
    });
    expect(secretRows).toHaveLength(1);
    // The plaintext never touches config_values, and the stored secret is an
    // envelope — no column carries the cleartext.
    const configRows = await selectMany(stack.db, configValuesTable, {
      key: paymentApiKeyHandle.name,
    });
    expect(configRows).toHaveLength(0);
    expect(JSON.stringify(secretRows[0])).not.toContain("sk-live-acme-99");
  });

  test("the owning feature reads the revealed plaintext via ctx.config", async () => {
    const res = await stack.http.queryOk<{ value: unknown }>(
      "integrations:query:peek-payment-key",
      {},
      systemAdmin,
    );
    expect(res.value).toBe("sk-live-acme-99");
  });

  test("config:query:cascade masks the value and every level", async () => {
    const res = await stack.http.queryOk<Cascades>(
      "config:query:cascade",
      { keys: [paymentApiKeyHandle.name] },
      systemAdmin,
    );
    const cascade = res[paymentApiKeyHandle.name];
    expect(cascade?.value).toBe("••••••");
    expect(cascade?.source).toBe("system-row");
    expect(JSON.stringify(cascade)).not.toContain("sk-live-acme-99");
  });
});

describe("managed config — tenant cascade override", () => {
  test("with no rows the tenant sees the platform default", async () => {
    const res = await stack.http.queryOk<Cascades>(
      "config:query:cascade",
      { keys: [smtpHostHandle.name] },
      globexAdmin,
    );
    const cascade = res[smtpHostHandle.name];
    expect(cascade?.value).toBe("smtp.platform.example");
    expect(cascade?.source).toBe("default");
  });

  test("a system-row default cascades to every tenant", async () => {
    await stack.http.writeOk(
      "config:write:set",
      { key: smtpHostHandle.name, value: "smtp.system.example", scope: "system" },
      systemAdmin,
    );
    const res = await stack.http.queryOk<Cascades>(
      "config:query:cascade",
      { keys: [smtpHostHandle.name] },
      globexAdmin,
    );
    const cascade = res[smtpHostHandle.name];
    expect(cascade?.value).toBe("smtp.system.example");
    expect(cascade?.source).toBe("system-row");
  });

  test("a tenant override wins for its tenant and never leaks to another", async () => {
    await stack.http.writeOk(
      "config:write:set",
      { key: smtpHostHandle.name, value: "smtp.acme.example", scope: "tenant" },
      acmeAdmin,
    );

    const acme = (
      await stack.http.queryOk<Cascades>(
        "config:query:cascade",
        { keys: [smtpHostHandle.name] },
        acmeAdmin,
      )
    )[smtpHostHandle.name];
    expect(acme?.value).toBe("smtp.acme.example");
    expect(acme?.source).toBe("tenant-row");

    // Tenant B never set an override → still resolves the system-row default.
    const globex = (
      await stack.http.queryOk<Cascades>(
        "config:query:cascade",
        { keys: [smtpHostHandle.name] },
        globexAdmin,
      )
    )[smtpHostHandle.name];
    expect(globex?.value).toBe("smtp.system.example");
    expect(globex?.source).toBe("system-row");
  });
});

describe("ctx.tenants.config in a system-scope job", () => {
  test("one run reads the effective smtp-host of several tenants", async () => {
    await stack.http.writeOk(
      "config:write:set",
      { key: smtpHostHandle.name, value: "smtp.acme.example", scope: "tenant" },
      acmeAdmin,
    );
    await stack.jobRunner?.dispatch("integrations:job:smtp-host-sweep", {
      tenantId: TENANT_A,
      tenantIds: [TENANT_A, TENANT_B],
    });
    await stack.drainJobs();
    expect(Object.fromEntries(smtpHostsSeen)).toEqual({
      [TENANT_A]: "smtp.acme.example",
      [TENANT_B]: "smtp.system.example",
    });
  });
});

describe("feature contract — backing:secrets declares the secrets dependency", () => {
  test("registry build rejects integrationsFeature without the secrets feature", () => {
    // r.requires({ features: ["secrets"] }) is what makes this throw: without the dependency a
    // consumer would only discover the missing tenant_secrets table at runtime.
    // config is registered so the failure isolates the secrets requirement.
    expect(() => createRegistry([createConfigFeature(), integrationsFeature])).toThrow(/secrets/);
  });
});
