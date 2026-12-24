import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { FeatureDefinition, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable, type StoredEvent } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createTestEnvelopeCipher,
  createTestMasterKeyProvider,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createSecretsContext, createSecretsFeature } from "../../secrets/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { ReadinessQueries, ReadinessWrites } from "../constants.ts";
import { createReadinessFeature } from "../feature.ts";

export type StartedRun = { runId: string; isExisting: boolean };
export type ProbeRow = {
  probe: string;
  status: "ok" | "failed" | "skipped";
  durationMs: number | null;
  targetId?: string;
  fixScreen?: string;
  label: { i18nKey: string; i18nParams?: { name: string } };
  message: { i18nKey: string };
};
type HistoryRow = { id: string; status: string; triggeredByName: string; outcome: string };

/** Config, tenant, secrets and readiness; the worker lane runs the probe job on drainJobs(). */
export function readinessSuite(options: {
  readonly features?: readonly FeatureDefinition[];
  readonly extraContext?: Readonly<Record<string, unknown>>;
}) {
  const stack = setupTestStackForSuite(() => {
    const configEncryption = createTestEnvelopeCipher();
    const configResolver = createConfigResolver({ cipher: configEncryption });
    const masterKeyProvider = createTestMasterKeyProvider();
    return {
      features: [
        createConfigFeature(),
        createTenantFeature(),
        createSecretsFeature(),
        createReadinessFeature(),
        ...(options.features ?? []),
      ],
      jobs: { consumerLane: "worker" },
      extraContext: ({ db, registry }) => ({
        configResolver,
        configEncryption,
        configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
        secrets: createSecretsContext({ db, masterKeyProvider, registry }),
        ...options.extraContext,
      }),
    };
  });

  async function runChecks(user: SessionUser, payload = {}): Promise<StartedRun> {
    const started = await stack.http.writeOk<StartedRun>(ReadinessWrites.runProbes, payload, user);
    await stack.drainJobs();
    return started;
  }
  const latestRows = async (user: SessionUser) =>
    (await stack.http.queryOk<{ rows: ProbeRow[] }>(ReadinessQueries.latestResults, {}, user)).rows;
  /** The rows of a run started now. */
  const checkedRows = async (user: SessionUser) => {
    await runChecks(user);
    return latestRows(user);
  };

  return {
    stack,
    runChecks,
    latestRows,
    checkedRows,
    checkedRow: async (user: SessionUser, probe: string) =>
      (await checkedRows(user)).find((row) => row.probe === probe),
    summary: <T extends Record<string, unknown>>(user: SessionUser) =>
      stack.http.queryOk<T>(ReadinessQueries.latestSummary, {}, user),
    rowsOfRun: async (user: SessionUser, runId: string) =>
      (await stack.http.queryOk<{ rows: ProbeRow[] }>(ReadinessQueries.runResults, { runId }, user))
        .rows,
    history: async (user: SessionUser) =>
      (await stack.http.queryOk<{ rows: HistoryRow[] }>(ReadinessQueries.runList, {}, user)).rows,
    setConfig: (user: SessionUser, key: string, value: string) =>
      stack.http.writeOk("config:write:set", { key, value }, user),
    setSecret: (user: SessionUser, key: string, value: string) =>
      stack.http.writeOk("secrets:write:set", { key, value }, user),
  };
}

// Marks the current end of the event log; the returned reader lists only events appended after it.
export async function markEvents(stack: TestStack) {
  const known = new Set(
    (await selectMany<StoredEvent>(stack.db, eventsTable, {})).map((event) => event.id),
  );
  return async () =>
    (await selectMany<StoredEvent>(stack.db, eventsTable, {}))
      .filter((event) => !known.has(event.id))
      .sort((left, right) => (left.id < right.id ? -1 : 1));
}
