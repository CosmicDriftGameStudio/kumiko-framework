// `schema apply` in the bundled CLI takes its KMS decision from the app's kmsMode (kumiko.config.ts)
// through productionKmsMode, the same decision bin/main.ts boots with.

import { expect, test } from "bun:test";
import type { KmsMode } from "@cosmicdrift/kumiko-framework/crypto";
import { tableExists } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { runStandaloneCli } from "../standalone-cli.ts";
import { bootSuite } from "./boot-stage.ts";

const KMS_ENV_ABSENT = {
  SUBJECT_KEYS_DATABASE_URL: undefined,
  PLATFORM_KEK: undefined,
  PLATFORM_KEK_CIPHERTEXT: undefined,
  PLATFORM_KEK_PREVIOUS: undefined,
  PLATFORM_KEK_PREVIOUS_CIPHERTEXT: undefined,
  PLATFORM_KEK_PREVIOUS_VERSION: undefined,
  KUMIKO_BLIND_INDEX_KEY: undefined,
  KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: undefined,
} as const;

const suite = bootSuite();
const features = [defineFeature("standaloneclikms", () => {})];
const plaintext = { plaintextReason: "demo app without customer data" };
const applied = { code: 0, err: "", tableCreated: true };
const refused = { code: 1, err: expect.stringMatching(/./), tableCreated: false };

type Outcome = { code: number; err: string; tableCreated: boolean };

test.each<[string, string | undefined, { kmsMode?: KmsMode }, Outcome, string]>([
  ["production", "production", { kmsMode: plaintext }, applied, plaintext.plaintextReason],
  ["production", "production", {}, refused, ""],
  ["development", undefined, { kmsMode: "required" }, applied, ""],
])("schema apply in %s (NODE_ENV %p) with %j", async (_case, NODE_ENV, kms, outcome, logged) => {
  const table = `standalone_kms_probe_${crypto.randomUUID().slice(0, 8)}`;
  const appCwd = await suite.tempDir({
    [`kumiko/migrations/0001_${table}.sql`]: `CREATE TABLE ${table} (id integer);\n`,
  });
  const log: string[] = [];
  const err: string[] = [];
  const out = {
    log: (line: string) => void log.push(line),
    err: (line: string) => void err.push(line),
  };
  const { DATABASE_URL } = suite.baseEnv();
  const code = await withEnv({ ...KMS_ENV_ABSENT, DATABASE_URL, NODE_ENV }, () =>
    runStandaloneCli(["schema", "apply"], appCwd, out, {
      features,
      envSchema: composeEnvSchema({ features }),
      ...kms,
    }),
  );

  const tableCreated = await tableExists(suite.db, table);
  expect({ code, err: err.join("\n"), tableCreated }).toEqual(outcome);
  expect(log.join("\n")).toContain(logged);
});
