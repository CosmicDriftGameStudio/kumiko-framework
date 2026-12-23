import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  configuredPiiSubjectKms,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_CIPHERTEXT_PREFIX,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemConfig,
  createTenantConfig,
  createUserConfig,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { colleagueOf, resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createSecretsContext } from "../../secrets/secrets-context.ts";
import { tenantSecretsTable } from "../../secrets/table.ts";
import { createConfigResolver } from "../resolver.ts";
import { ConfigHandlers, ConfigQueries } from "../web/constants.ts";
import { configStackForSuite, MASK, newAdmin, newSystemAdmin, rungsOf } from "./config-stage.ts";

const API_SECRET = "vault:config:api-secret";
const ADDRESS = "vault:config:billing-address";
const PHONE = "vault:config:phone-number";
const API_KEY = "vault:config:api-key";
const HOOK_TOKEN = "vault:config:hook-token";
const HOOK_PATH = "vault:config:hook-path";

const personal = { piiEncrypted: true, read: access.all, write: access.all };
const platformOwned = { write: access.systemAdmin, read: access.admin };
const inSecretsStore = { ...platformOwned, backing: "secrets" } as const;

const vault = defineFeature("vault", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      apiSecret: createTenantConfig("text", {
        write: access.systemAdmin,
        read: access.systemAdmin,
        encrypted: true,
      }),
      billingAddress: createTenantConfig("text", personal),
      phoneNumber: createUserConfig("text", personal),
      apiKey: createSystemConfig("text", inSecretsStore),
      hookToken: createSystemConfig("text", {
        ...inSecretsStore,
        pattern: { regex: "^tok_[a-z0-9]{8}$" },
      }),
      hookPath: createSystemConfig("text", { ...platformOwned, default: "/hooks" }),
    },
  });
  r.queryHandler({
    name: "peek-api-key",
    schema: z.object({}),
    handler: async (_query, { config }) => ({ value: await config?.(API_KEY) }),
    access: { roles: ["SystemAdmin"] },
  });
});

const masterKeyProvider = createEnvMasterKeyProvider({
  env: {
    KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
    KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
  },
});

const wired = configStackForSuite([vault], {
  context: ({ db, registry }) => ({
    secrets: createSecretsContext({ db, masterKeyProvider, registry }),
  }),
});
const withoutSecretsStore = configStackForSuite([vault]);
const { stack, set, setOutcome, reset, values, cascades, read, storedRows } = wired;

const operator = newSystemAdmin();
// One for the whole file: a second one could not decrypt the values stored so far.
const kms = new InMemoryKmsAdapter();

beforeAll(async () => {
  await unsafePushTables(stack.db, { tenantSecretsTable });
  await unsafePushTables(withoutSecretsStore.stack.db, { tenantSecretsTable });
  configurePiiSubjectKms(kms);
});

afterAll(resetPiiSubjectKmsForTests);

describe("an encrypted key", () => {
  const SECRET = "sk-super-secret-key-12345";

  test("is stored encrypted and read back decrypted by its feature", async () => {
    const user = newSystemAdmin();
    await set(user, API_SECRET, SECRET);
    expect(await read(user, API_SECRET)).toBe(SECRET);
    const rows = await storedRows({ tenantId: user.tenantId });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.value).not.toContain("sk-super-secret");
  });

  test("is masked for its readers and absent for everyone else", async () => {
    const user = newSystemAdmin();
    await set(user, API_SECRET, SECRET);
    expect((await values(user))[API_SECRET]?.value).toBe(MASK);
    expect(await values(colleagueOf(user, ["Admin"]))).not.toHaveProperty([API_SECRET]);
  });

  test("throws without a cipher instead of leaking the ciphertext", async () => {
    const user = newSystemAdmin();
    await set(user, API_SECRET, SECRET);
    const reading = read(user, API_SECRET, createConfigResolver({}));
    await expect(reading).rejects.toThrow(/encrypted but no cipher/);
  });
});

// Unlike `encrypted`, readers get the plaintext: only the stored value is protected.
describe("a piiEncrypted key", () => {
  async function withoutKms<Result>(run: () => Promise<Result>): Promise<Result> {
    resetPiiSubjectKmsForTests();
    try {
      expect(configuredPiiSubjectKms()).toBeUndefined();
      return await run();
    } finally {
      configurePiiSubjectKms(kms);
    }
  }

  test.each([
    ["tenant", ADDRESS, "Musterstrasse 1, 12345 Berlin"],
    ["user", PHONE, "+49 151 00000000"],
  ])("is stored under the key of its %s and read as plaintext", async (subject, key, value) => {
    const admin = newAdmin();
    await set(admin, key, value);
    const [row] = await storedRows({ tenantId: admin.tenantId, key });
    const subjectId = subject === "user" ? admin.id : admin.tenantId;
    expect(isPiiCiphertext(row?.value)).toBe(true);
    expect(row?.value).toStartWith(`${PII_CIPHERTEXT_PREFIX}${subject}:${subjectId}:`);
    expect((await values(admin))[key]?.value).toBe(value);
  });

  test("has no system value, since no subject would own it", async () => {
    expect(await setOutcome(operator, ADDRESS, "irrelevant", "system")).toBe("422 invalid_scope");
  });

  test("is refused without a KMS instead of stored as plaintext", async () => {
    const admin = newAdmin();
    const outcome = await withoutKms(() => setOutcome(admin, ADDRESS, "no-kms-value"));
    expect(outcome).toBe("500 internal_error");
    expect(await storedRows({ tenantId: admin.tenantId })).toEqual([]);
  });

  test("cannot be read without a KMS", async () => {
    const admin = newAdmin();
    await set(admin, ADDRESS, "planted-for-read");
    const response = await withoutKms(() => stack.http.query(ConfigQueries.values, {}, admin));
    expect(response.status).toBe(500);
  });
});

describe('a key with backing: "secrets"', () => {
  const SECRET = "fake key for this test";
  const storedSecrets = () =>
    selectMany(stack.db, tenantSecretsTable, { tenantId: SYSTEM_TENANT_ID, key: API_KEY });
  const peek = async () => {
    const { value } = await stack.http.queryOk<{ value?: string }>(
      "vault:query:peek-api-key",
      {},
      operator,
    );
    return value;
  };

  test("is stored in the secrets store as an envelope, not as a config value", async () => {
    await set(operator, API_KEY, SECRET, "system");
    const secrets = await storedSecrets();
    expect(secrets).toHaveLength(1);
    expect(JSON.stringify(secrets)).not.toContain(SECRET);
    expect(await storedRows({ key: API_KEY })).toEqual([]);
  });

  test("is revealed to its feature and masked in every query", async () => {
    await set(operator, API_KEY, SECRET, "system");
    expect(await peek()).toBe(SECRET);

    const cascade = (await cascades(operator, { keys: [API_KEY] }))[API_KEY];
    expect(cascade).toMatchObject({ value: MASK, source: "system-row" });
    expect(rungsOf(cascade)).toBe(`*system-row=${MASK}, app-override, computed, missing`);
    expect(JSON.stringify(cascade)).not.toContain(SECRET);

    expect(await values(operator, { keys: [API_KEY, HOOK_PATH] })).toEqual({
      [API_KEY]: { value: MASK, scope: "system", source: "system-row" },
      [HOOK_PATH]: { value: "/hooks", scope: "system", source: "default" },
    });
  });

  test("a set answers with the mask", async () => {
    const answer = await set(operator, HOOK_TOKEN, "tok_testtest", "system");
    expect(answer).toMatchObject({ key: HOOK_TOKEN, value: MASK, scope: "system" });
    expect(JSON.stringify(answer)).not.toContain("tok_testtest");
  });

  test("a pattern violation reports the pattern, not the value", async () => {
    const payload = { key: HOOK_TOKEN, value: "sk-live-WRONG-shape", scope: "system" };
    const error = await stack.http.writeErr(ConfigHandlers.set, payload, operator);
    expect(error.code).toBe("validation_error");
    expect(JSON.stringify(error)).toContain("^tok_[a-z0-9]{8}$");
    expect(JSON.stringify(error)).not.toContain("sk-live-WRONG-shape");
  });

  test("a reset clears the secret", async () => {
    await set(operator, API_KEY, SECRET, "system");
    await reset(operator, API_KEY, "system");
    expect(await storedSecrets()).toEqual([]);
    expect(await peek()).toBeUndefined();
  });

  test("without a secrets store a set fails instead of storing a config value", async () => {
    const outcome = await withoutSecretsStore.setOutcome(operator, API_KEY, SECRET, "system");
    expect(outcome).toBe("500 internal_error");
    expect(await withoutSecretsStore.storedRows({ key: API_KEY })).toEqual([]);
  });

  // Direct call: every resolver behind HTTP has a secrets reader.
  test("a cascade without a secrets reader throws", async () => {
    await set(operator, API_KEY, SECRET, "system");
    const { tenantId, id } = operator;
    const reading = createConfigResolver().getCascade(
      API_KEY,
      wired.keyDefOf(API_KEY),
      tenantId,
      id,
      stack.db,
    );
    await expect(reading).rejects.toThrow(/backing="secrets".*without a secrets/);
  });
});
