// What the dev server derives from the environment: persistent or throwaway database, Redis
// namespaces and the encryption of personal data.

import { afterEach, describe, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  configuredBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { redisNamespaceFromEnv } from "@cosmicdrift/kumiko-framework/redis";
import { resolveDevDbMode } from "../create-kumiko-server-stack.ts";
import { isPersistentDevDb } from "../is-persistent-dev-db.ts";
import { captureEphemeralDevPiiKms, resolveDevPiiKms } from "../resolve-dev-pii-kms.ts";

const EPHEMERAL_ENV = {};
const PERSISTENT_ENV = { KUMIKO_DEV_DB_NAME: "my_dev_db" };

test("only a non-empty KUMIKO_DEV_DB_NAME means a persistent database", () => {
  expect(isPersistentDevDb({})).toBe(false);
  expect(isPersistentDevDb({ KUMIKO_DEV_DB_NAME: "" })).toBe(false);
  expect(isPersistentDevDb(PERSISTENT_ENV)).toBe(true);
});

describe("resolveDevDbMode sseChannelPrefix", () => {
  test("an ephemeral database gets the per-boot job queue prefix", () => {
    const mode = resolveDevDbMode({});
    expect(mode.persistentDb).toBe(false);
    expect(mode.sseChannelPrefix).toStartWith("kumiko-dev-");
    expect(mode.sseChannelPrefix).toBe(mode.jobQueueNamePrefix);
  });

  test("a persistent database gets the stable job queue prefix", () => {
    const mode = resolveDevDbMode({ KUMIKO_DEV_DB_NAME: "devdb" });
    expect(mode.persistentDb).toBe(true);
    expect(mode.sseChannelPrefix).toBe("kumiko-dev-devdb");
    expect(mode.sseChannelPrefix).toBe(mode.jobQueueNamePrefix);
  });

  test.each([
    ["is used", { KUMIKO_REDIS_CHANNEL_PREFIX: "worker-a" }],
    ["is trimmed", { KUMIKO_REDIS_CHANNEL_PREFIX: "  worker-a " }],
    [
      "wins over KUMIKO_REDIS_PREFIX",
      { KUMIKO_REDIS_CHANNEL_PREFIX: "worker-a", KUMIKO_REDIS_PREFIX: "myapp" },
    ],
  ])("an explicit channel prefix %s", (_case, environment) => {
    expect(resolveDevDbMode(environment).sseChannelPrefix).toBe("worker-a");
  });

  test("a blank channel prefix is ignored", () => {
    expect(resolveDevDbMode({ KUMIKO_REDIS_CHANNEL_PREFIX: "   " }).sseChannelPrefix).toStartWith(
      "kumiko-dev-",
    );
  });

  test("follows KUMIKO_REDIS_PREFIX so the namespace check accepts the dev boot", () => {
    const processEnv = { KUMIKO_REDIS_PREFIX: "myapp" };
    const { sseChannelPrefix } = resolveDevDbMode(processEnv);
    expect(sseChannelPrefix).toBe("myapp");
    expect(() =>
      redisNamespaceFromEnv({ ...processEnv, KUMIKO_REDIS_CHANNEL_PREFIX: sseChannelPrefix }),
    ).not.toThrow();
  });
});

describe("resolveDevPiiKms", () => {
  const PLAINTEXT = {
    kms: undefined,
    blindIndexKey: undefined,
    generatedBlindIndexKey: false,
    mode: "plaintext",
  } as const;

  test("an ephemeral DB gets an in-memory KMS and a throwaway blind-index key", () => {
    const resolved = resolveDevPiiKms({}, EPHEMERAL_ENV);
    expect(resolved.mode).toBe("ephemeral-default");
    expect(resolved.kms).toBeInstanceOf(InMemoryKmsAdapter);
    expect(Buffer.from(resolved.blindIndexKey ?? "", "base64")).toHaveLength(32);
  });

  test("an explicit blindIndexKey wins over the throwaway key", () => {
    const key = Buffer.alloc(32, 3).toString("base64");
    expect(resolveDevPiiKms({ blindIndexKey: key }, EPHEMERAL_ENV).blindIndexKey).toBe(key);
  });

  test("a persistent DB without options keeps plaintext", () => {
    expect(resolveDevPiiKms({}, PERSISTENT_ENV)).toEqual(PLAINTEXT);
  });

  test("kms: false keeps plaintext even on an ephemeral DB", () => {
    expect(resolveDevPiiKms({ kms: false }, EPHEMERAL_ENV)).toEqual(PLAINTEXT);
  });

  test("an app adapter is used as-is, with no throwaway blind-index key", () => {
    const kms = new InMemoryKmsAdapter();
    const resolved = resolveDevPiiKms({ kms }, EPHEMERAL_ENV);
    expect(resolved).toEqual({ ...PLAINTEXT, kms, mode: "app-kms" });
    expect(resolveDevPiiKms({ kms }, PERSISTENT_ENV).kms).toBe(kms);
  });
});

describe("captureEphemeralDevPiiKms", () => {
  afterEach(() => {
    configurePiiSubjectKms(undefined);
    configureBlindIndexKey(undefined);
  });

  function configureAndCapture(options: { blindIndexKey?: string }): () => void {
    const resolved = resolveDevPiiKms(options, EPHEMERAL_ENV);
    configurePiiSubjectKms(resolved.kms);
    configureBlindIndexKey(resolved.blindIndexKey);
    return captureEphemeralDevPiiKms(resolved);
  }

  test("restore unsets a throwaway blind-index key it generated", () => {
    const restore = configureAndCapture({});
    expect(configuredBlindIndexKey()).toBeDefined();
    restore();
    expect(configuredBlindIndexKey()).toBeUndefined();
  });

  test("restore keeps a blind-index key the app passed explicitly", () => {
    const key = Buffer.alloc(32, 7).toString("base64");
    const restore = configureAndCapture({ blindIndexKey: key });
    restore();
    expect(configuredBlindIndexKey()).toEqual(Buffer.from(key, "base64"));
  });
});
