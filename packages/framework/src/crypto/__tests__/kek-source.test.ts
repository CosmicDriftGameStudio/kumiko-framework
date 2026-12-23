import { describe, expect, spyOn, test } from "bun:test";
import { type KekSourceEnv, resolvePlatformKeks } from "../kek-source.ts";
import { buildPgKmsOptions, resolveKmsWiringAsync } from "../kms-wiring.ts";

const PLATFORM_SLOTS = ["PLATFORM_KEK", "PLATFORM_KEK_PREVIOUS", "KUMIKO_BLIND_INDEX_KEY"] as const;
const MASTER_SLOTS = ["KUMIKO_SECRETS_MASTER_KEY_V1", "KUMIKO_SECRETS_MASTER_KEY_V2"] as const;
const TOKEN = "scw-secret-token";
const CIPHERTEXT_A = Buffer.from("ciphertext-a").toString("base64");
const CIPHERTEXT_B = Buffer.from("ciphertext-b").toString("base64");
const PLAINTEXT_A = Buffer.alloc(32, 1).toString("base64");
const KEY_MANAGER = { PLATFORM_KEK_KMS_KEY_ID: "key-1", PLATFORM_KEK_KMS_TOKEN: TOKEN };
const ACTIVE = { PLATFORM_KEK_CIPHERTEXT: CIPHERTEXT_A, ...KEY_MANAGER };
const BLIND_INDEX_PLAINTEXT_WINS = {
  KUMIKO_BLIND_INDEX_KEY: "blind-index-plaintext",
  KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: CIPHERTEXT_A,
};
const IGNORED_KEK_LINE = "PLATFORM_KEK source=plaintext-env (ciphertext present and ignored)";

type FetchCall = { readonly url: string; readonly init: RequestInit };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const decrypted = (plaintext: string) => jsonResponse(200, { plaintext });
const networkError = () => new TypeError("fetch failed");

// An Error entry is thrown like a network failure, a Response entry is returned.
function trackedFetch(responses: ReadonlyArray<Response | Error>): {
  readonly fetch: typeof globalThis.fetch;
  readonly calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  let index = 0;
  const fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const response = responses[index];
    index++;
    if (!response) throw new Error("trackedFetch: no more responses queued");
    if (response instanceof Error) throw response;
    return response;
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

async function resolveWith(
  env: KekSourceEnv,
  responses: ReadonlyArray<Response | Error> = [],
  slots: readonly string[] = PLATFORM_SLOTS,
) {
  const { fetch, calls } = trackedFetch(responses);
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  const result = await resolvePlatformKeks(env, { fetch, slots, log });
  return { result, calls, lines };
}

describe("resolvePlatformKeks", () => {
  test.each([
    ["PLATFORM_KEK is set", { PLATFORM_KEK: PLAINTEXT_A }, PLATFORM_SLOTS],
    ["only unrelated vars are set", { SUBJECT_KEYS_DATABASE_URL: "x://y" }, PLATFORM_SLOTS],
    [
      "ciphertext outside the allowlist",
      { FOO_CIPHERTEXT: "Zm9v", ...KEY_MANAGER },
      PLATFORM_SLOTS,
    ],
    ["platform slot the caller did not name", ACTIVE, []],
  ])("returns env itself without fetch: %s", async (_case, env, slots) => {
    const { result, calls } = await resolveWith(env, [], slots);

    expect(result).toBe(env);
    expect(result["FOO"]).toBeUndefined();
    expect(calls.length).toBe(0);
  });

  test("says nothing when neither slot is configured", async () => {
    const { lines } = await resolveWith({});

    expect(lines).toEqual([]);
  });

  test("decrypts a lone ciphertext, key id in the path, token in X-Auth-Token", async () => {
    const { result, calls } = await resolveWith(ACTIVE, [decrypted(PLAINTEXT_A)]);

    expect(result.PLATFORM_KEK).toBe(PLAINTEXT_A);
    expect(calls.length).toBe(1);
    expect(calls[0]?.url).toContain("/keys/key-1/decrypt");
    expect(new Headers(calls[0]?.init.headers).get("X-Auth-Token")).toBe(TOKEN);
  });

  test("decrypts both ciphertexts with two distinct requests", async () => {
    const env: KekSourceEnv = {
      ...ACTIVE,
      PLATFORM_KEK_PREVIOUS_CIPHERTEXT: CIPHERTEXT_B,
      PLATFORM_KEK_PREVIOUS_VERSION: "1",
    };

    const { result, calls } = await resolveWith(env, [
      decrypted("active-plaintext"),
      decrypted("previous-plaintext"),
    ]);

    expect(result.PLATFORM_KEK).toBe("active-plaintext");
    expect(result.PLATFORM_KEK_PREVIOUS).toBe("previous-plaintext");
    expect(calls.length).toBe(2);
    const bodies = calls.map((call) => JSON.parse(String(call.init.body)).ciphertext);
    expect(bodies).toEqual([CIPHERTEXT_A, CIPHERTEXT_B]);
  });

  test.each([
    [
      "KUMIKO_BLIND_INDEX_KEY alone",
      { KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: CIPHERTEXT_A, ...KEY_MANAGER },
      PLATFORM_SLOTS,
      { KUMIKO_BLIND_INDEX_KEY: PLAINTEXT_A },
    ],
    [
      "PLATFORM_KEK and KUMIKO_BLIND_INDEX_KEY together",
      { ...ACTIVE, KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: CIPHERTEXT_B },
      PLATFORM_SLOTS,
      { PLATFORM_KEK: "active-plaintext", KUMIKO_BLIND_INDEX_KEY: "blind-index-plaintext" },
    ],
    [
      "a versioned master-key family the framework knows nothing about",
      {
        KUMIKO_SECRETS_MASTER_KEY_V1_CIPHERTEXT: CIPHERTEXT_A,
        KUMIKO_SECRETS_MASTER_KEY_V2_CIPHERTEXT: CIPHERTEXT_B,
        ...KEY_MANAGER,
      },
      MASTER_SLOTS,
      {
        KUMIKO_SECRETS_MASTER_KEY_V1: "v1-plaintext",
        KUMIKO_SECRETS_MASTER_KEY_V2: "v2-plaintext",
      },
    ],
  ])("decrypts %s", async (_case, env, slots, expected) => {
    const plaintexts = Object.values(expected);

    const { result, calls } = await resolveWith(env, plaintexts.map(decrypted), slots);

    expect(result).toMatchObject(expected);
    expect(calls.length).toBe(plaintexts.length);
  });

  test.each([
    [
      "ciphertext without key id",
      { PLATFORM_KEK_CIPHERTEXT: CIPHERTEXT_A, PLATFORM_KEK_KMS_TOKEN: TOKEN },
      /PLATFORM_KEK_CIPHERTEXT is set but/,
    ],
    [
      "ciphertext without token",
      { ...ACTIVE, PLATFORM_KEK_KMS_TOKEN: undefined },
      /PLATFORM_KEK_CIPHERTEXT is set but/,
    ],
    [
      "previous ciphertext without previous version",
      { PLATFORM_KEK_PREVIOUS_CIPHERTEXT: CIPHERTEXT_B, ...KEY_MANAGER },
      /PLATFORM_KEK_PREVIOUS_VERSION must be set/,
    ],
    [
      "blind-index ciphertext without Key Manager credentials aborts boot",
      { KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: CIPHERTEXT_A },
      /KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT is set but/,
    ],
  ])("rejects before any fetch, never naming the token: %s", async (_case, env, pattern) => {
    const { fetch, calls } = trackedFetch([]);

    const error = await resolvePlatformKeks(env, { fetch, slots: PLATFORM_SLOTS }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(Error);
    const message = error instanceof Error ? error.message : "";
    expect(message).toMatch(pattern);
    expect(message).not.toContain(TOKEN);
    expect(calls.length).toBe(0);
  });

  test.each([
    ["a network failure", networkError()],
    ["HTTP 500", jsonResponse(500, {})],
  ])("retries once on %s and succeeds on the second attempt", async (_case, failure) => {
    const { result, calls } = await resolveWith(ACTIVE, [failure, decrypted(PLAINTEXT_A)]);

    expect(result.PLATFORM_KEK).toBe(PLAINTEXT_A);
    expect(calls.length).toBe(2);
  });

  test.each([
    [
      "every call fails at the network level (after the last attempt)",
      [networkError(), networkError(), networkError()],
      /network error or timeout/,
      3,
    ],
    ["HTTP 403 (no retry)", [jsonResponse(403, {})], /HTTP 403/, 1],
    [
      "a 2xx without plaintext field",
      [jsonResponse(200, { notPlaintext: "x" })],
      /no plaintext field/,
      1,
    ],
  ])("gives up when %s", async (_case, responses, pattern, attempts) => {
    const { fetch, calls } = trackedFetch(responses);

    await expect(resolvePlatformKeks(ACTIVE, { fetch, slots: PLATFORM_SLOTS })).rejects.toThrow(
      pattern,
    );
    expect(calls.length).toBe(attempts);
  });

  test("keeps the original fetch failure as the error cause", async () => {
    const rootCause = new TypeError("getaddrinfo ENOTFOUND api.scaleway.com");
    const { fetch } = trackedFetch([rootCause, rootCause, rootCause]);

    const error = await resolvePlatformKeks(ACTIVE, { fetch, slots: PLATFORM_SLOTS }).catch(
      (caught: unknown) => caught,
    );

    expect(error instanceof Error ? error.cause : undefined).toBe(rootCause);
  });

  test("a second pass does not report its own decrypt as a plaintext leftover", async () => {
    const slots = ["PLATFORM_KEK"];
    const first = await resolveWith(ACTIVE, [decrypted(PLAINTEXT_A)], slots);

    const second = await resolveWith(first.result, [], slots);

    expect(first.result.PLATFORM_KEK_CIPHERTEXT).toBe(CIPHERTEXT_A);
    expect(second.lines).toEqual([]);
  });

  test("a second pass still reports a real leftover beside another slot's decrypt", async () => {
    const env: KekSourceEnv = {
      ...ACTIVE,
      PLATFORM_KEK: PLAINTEXT_A,
      KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: CIPHERTEXT_B,
    };
    const first = await resolveWith(env, [decrypted(PLAINTEXT_A)]);

    const second = await resolveWith(first.result);

    expect(second.lines).toEqual([IGNORED_KEK_LINE]);
  });

  test("a copied env loses the origin of its slots and reports plaintext-env again", async () => {
    const slots = ["PLATFORM_KEK"];
    const first = await resolveWith(ACTIVE, [decrypted(PLAINTEXT_A)], slots);

    const second = await resolveWith({ ...first.result }, [], slots);

    expect(second.lines).toEqual([IGNORED_KEK_LINE]);
  });

  // The slot-to-version mapping is the part that "silently corrupts data when
  // it is wrong" (kms-wiring.ts) — this is the one test that would catch a
  // swapped active/previous assignment all the way through the adapter options.
  test("maps decrypted active + plaintext previous into the buildPgKmsOptions fields", async () => {
    const env: KekSourceEnv = {
      ...ACTIVE,
      PLATFORM_KEK_VERSION: "2",
      PLATFORM_KEK_PREVIOUS: "plaintext-previous",
      PLATFORM_KEK_PREVIOUS_VERSION: "1",
      SUBJECT_KEYS_DATABASE_URL: "postgres://localhost/x",
    };

    const { result } = await resolveWith(env, [decrypted("decrypted-active")]);
    const options = buildPgKmsOptions({
      ...result,
      PLATFORM_KEK: result.PLATFORM_KEK ?? "",
      SUBJECT_KEYS_DATABASE_URL: result["SUBJECT_KEYS_DATABASE_URL"] ?? "",
    });

    expect(options.platformKek).toBe("decrypted-active");
    expect(options.previousKeks).toEqual({ 1: "plaintext-previous" });
  });

  test("rollback state: both plaintexts win over a leftover ciphertext, no fetch", async () => {
    const env: KekSourceEnv = {
      PLATFORM_KEK: "current-plaintext",
      PLATFORM_KEK_CIPHERTEXT: CIPHERTEXT_A,
      PLATFORM_KEK_PREVIOUS: "rolled-back-plaintext",
      PLATFORM_KEK_PREVIOUS_CIPHERTEXT: CIPHERTEXT_B,
      PLATFORM_KEK_PREVIOUS_VERSION: "1",
    };

    const { result, calls } = await resolveWith(env);

    expect(result.PLATFORM_KEK).toBe("current-plaintext");
    expect(result.PLATFORM_KEK_PREVIOUS).toBe("rolled-back-plaintext");
    expect(calls.length).toBe(0);
  });

  test("writes the source line to the console when the caller passes no log", async () => {
    const info = spyOn(console, "info").mockImplementation(() => {});
    try {
      await resolvePlatformKeks(
        { PLATFORM_KEK: PLAINTEXT_A, ...ACTIVE },
        { fetch: trackedFetch([]).fetch, slots: PLATFORM_SLOTS },
      );
      expect(info.mock.calls.flat().join(" ")).toContain(IGNORED_KEK_LINE);
    } finally {
      info.mockRestore();
    }
  });

  test("names the ignored ciphertext, with prefix, when a leftover plaintext wins", async () => {
    const { fetch } = trackedFetch([]);
    const lines: string[] = [];

    await resolvePlatformKeks(
      { ...ACTIVE, PLATFORM_KEK: PLAINTEXT_A },
      { fetch, slots: PLATFORM_SLOTS, log: (line) => lines.push(line), logPrefix: "[ps]" },
    );

    expect(lines).toEqual([`[ps] ${IGNORED_KEK_LINE}`]);
  });

  test.each([
    ["PLATFORM_KEK", PLATFORM_SLOTS, PLAINTEXT_A],
    ["KUMIKO_BLIND_INDEX_KEY", PLATFORM_SLOTS, PLAINTEXT_A],
    ["KUMIKO_SECRETS_MASTER_KEY_V1", ["KUMIKO_SECRETS_MASTER_KEY_V1"], "v1-plaintext"],
  ])("logs the %s source once, without token or plaintext", async (slot, slots, plaintext) => {
    const env = { [`${slot}_CIPHERTEXT`]: CIPHERTEXT_A, ...KEY_MANAGER };

    const { lines } = await resolveWith(env, [decrypted(plaintext)], slots);

    expect(lines).toEqual([`${slot} source=key-manager keyId=key-1 region=fr-par`]);
    expect(lines.join("\n")).not.toContain(TOKEN);
    expect(lines.join("\n")).not.toContain(plaintext);
  });

  test("a plaintext KUMIKO_BLIND_INDEX_KEY wins over its ciphertext, no fetch", async () => {
    const { result, calls, lines } = await resolveWith(BLIND_INDEX_PLAINTEXT_WINS);

    expect(result.KUMIKO_BLIND_INDEX_KEY).toBe("blind-index-plaintext");
    expect(calls.length).toBe(0);
    expect(lines).toEqual([
      "KUMIKO_BLIND_INDEX_KEY source=plaintext-env (ciphertext present and ignored)",
    ]);
  });

  describe("with schema-declared slots", () => {
    test("a plaintext beats its ciphertext per slot, the other slot still resolves", async () => {
      const env: KekSourceEnv = {
        KUMIKO_SECRETS_MASTER_KEY_V1: "v1-plaintext",
        KUMIKO_SECRETS_MASTER_KEY_V1_CIPHERTEXT: CIPHERTEXT_A,
        KUMIKO_SECRETS_MASTER_KEY_V2_CIPHERTEXT: CIPHERTEXT_B,
        ...KEY_MANAGER,
      };

      const responses = [decrypted("v2-plaintext")];
      const { result, calls } = await resolveWith(env, responses, MASTER_SLOTS);

      expect(result["KUMIKO_SECRETS_MASTER_KEY_V1"]).toBe("v1-plaintext");
      expect(result["KUMIKO_SECRETS_MASTER_KEY_V2"]).toBe("v2-plaintext");
      expect(calls.length).toBe(1);
    });

    test("leaves an undeclared previous KEK without version to the wiring check", async () => {
      const env: KekSourceEnv = {
        PLATFORM_KEK: "current-plaintext",
        SUBJECT_KEYS_DATABASE_URL: "postgresql://unused",
        KUMIKO_BLIND_INDEX_KEY: "blind-index-plaintext",
        PLATFORM_KEK_PREVIOUS: "old",
      };

      expect(await resolvePlatformKeks(env, { slots: [] })).toBe(env);
      await expect(resolveKmsWiringAsync(env, { slots: [] })).rejects.toThrow(
        /PLATFORM_KEK_PREVIOUS and PLATFORM_KEK_PREVIOUS_VERSION must be set together/,
      );
    });

    test("still rejects a previous KEK without its version when that slot is declared", async () => {
      const env: KekSourceEnv = {
        PLATFORM_KEK_PREVIOUS_CIPHERTEXT: CIPHERTEXT_B,
        ...KEY_MANAGER,
      };
      const { fetch } = trackedFetch([decrypted("previous-plaintext")]);

      await expect(
        resolvePlatformKeks(env, { fetch, slots: ["PLATFORM_KEK_PREVIOUS"] }),
      ).rejects.toThrow(/PLATFORM_KEK_PREVIOUS_VERSION must be set/);
    });
  });
});
