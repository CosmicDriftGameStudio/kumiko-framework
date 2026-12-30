import { describe, expect, test } from "bun:test";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  createTestMasterKeyProvider,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createExchangeRatesFeature, readinessFeature } from "../feature";

let reachable = true;

const stack = setupTestStackForSuite(() => {
  const configEncryption = createTestEnvelopeCipher();
  const configResolver = createConfigResolver({ cipher: configEncryption });
  const masterKeyProvider = createTestMasterKeyProvider();
  return {
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      readinessFeature,
      createExchangeRatesFeature(async () => reachable),
    ],
    jobs: { consumerLane: "worker" },
    extraContext: ({ db, registry }) => ({
      configResolver,
      configEncryption,
      configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
      secrets: createSecretsContext({ db, masterKeyProvider, registry }),
    }),
  };
});

const admin = createTestUser({ roles: ["TenantAdmin"] });

async function rateServiceResult() {
  await stack.http.writeOk("readiness:write:run-probes", {}, admin);
  await stack.drainJobs();
  const { rows } = await stack.http.queryOk<{
    rows: { probe: string; status: string; message: { i18nKey: string } }[];
  }>("readiness:query:probe-run:latest-results", {}, admin);
  return rows.find((row) => row.probe === "exchange-rates:probe:rate-service");
}

describe("system check recipe", () => {
  test("a run reports the service as working, then as broken", async () => {
    reachable = true;
    expect(await rateServiceResult()).toMatchObject({ status: "ok" });
    reachable = false;
    expect(await rateServiceResult()).toMatchObject({
      status: "failed",
      message: { i18nKey: "exchange-rates.probe.down" },
    });
  });
});
