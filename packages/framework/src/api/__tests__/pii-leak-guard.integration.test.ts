// A kumiko-pii: ciphertext in a JSON answer is always a bug: something read past the decryption.
// It fails loudly in dev and test, production hides the value. A KMS makes no difference, since
// ciphertexts can outlive its configuration.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  configuredPiiSubjectKms,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "../../crypto/index.ts";
import { defineFeature } from "../../engine/define-feature.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { dispatch, okBody, probeQueryHandler } from "./api-stage.ts";

const CIPHERTEXT =
  "kumiko-pii:v2:user:6b2f4a0e-1c9d-4f3a-9d2e-00000000000a:8e2Rkjj+wwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";
const HARMLESS = { email: "marc@example.com", note: "I wrote kumiko-pii:v1: in my note" };

const feature = defineFeature("leaky", (r) => {
  const leak = () => ({ email: CIPHERTEXT, note: "plain" });
  r.queryHandler(probeQueryHandler("leak", ["User"], leak));
  r.queryHandler(probeQueryHandler("harmless", ["User"], () => HARMLESS));
});

const stack = setupTestStackForSuite(() => ({ features: [feature] }));
const query = (name: string) =>
  dispatch(stack, "query", `leaky:query:${name}`, {}, { as: TestUsers.user });

beforeEach(resetPiiSubjectKmsForTests);
afterEach(resetPiiSubjectKmsForTests);

describe.each([
  ["without a KMS", undefined],
  ["with a KMS", new InMemoryKmsAdapter()],
])("a ciphertext in an answer, %s", (_case, kms) => {
  beforeEach(() => {
    if (kms) configurePiiSubjectKms(kms);
    expect(configuredPiiSubjectKms() !== undefined).toBe(kms !== undefined);
  });

  test("is a 500 that names the route in dev and test", async () => {
    const answer = await query("leak");
    expect(answer.status).toBe(500);
    const text = await answer.text();
    expect(JSON.parse(text)).toMatchObject({
      error: { code: "pii_ciphertext_leak", message: expect.stringContaining("/api/query") },
    });
    expect(text).not.toContain(CIPHERTEXT);
  });

  test("is replaced in production", async () => {
    const answer = await withEnv({ NODE_ENV: "production" }, () => query("leak"));
    expect(await okBody(answer)).toEqual({ data: { email: "[pii-redacted]", note: "plain" } });
  });

  test("is not seen in decrypted values and in text that only holds the marker", async () => {
    expect(await okBody(await query("harmless"))).toEqual({ data: HARMLESS });
  });
});
