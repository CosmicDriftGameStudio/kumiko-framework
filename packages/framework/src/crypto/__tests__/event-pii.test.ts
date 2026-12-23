// Event-PII catalog: defineEvent({ piiFields }) → createRegistry
// publishes the catalog → encryptEventPayloadPii encrypts under the owning
// user's DEK. append() applies this on every write path; the pure pieces
// are testable without a database.

import { afterEach, describe, expect, test } from "bun:test";
import {
  type EventPiiStance,
  type EventPiiSubject,
  normalizeEventPiiSubject,
} from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/identifiers.ts";
import {
  configuredEventPiiCatalog,
  configureEventPiiCatalog,
  encryptEventPayloadPii,
  resetEventPiiCatalogForTests,
} from "../event-pii.ts";
import { InMemoryKmsAdapter } from "../in-memory-kms-adapter.ts";
import {
  configurePiiSubjectKms,
  decryptPiiFieldValues,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
  resetPiiSubjectKmsForTests,
} from "../pii-field-encryption.ts";
import type { EventSubjectEnvelope } from "../subject-resolver.ts";

const attemptSchema = z.object({
  recipientId: z.string().nullable(),
  recipientAddress: z.string().nullable(),
  status: z.string(),
});

const requiredOwnerSchema = z.object({
  recipientId: z.string(),
  recipientAddress: z.string().nullable(),
  status: z.string(),
});

const EVENT_TYPE = "mailer:event:attempt";

const ENVELOPE: EventSubjectEnvelope = {
  tenantId: "6b2f4a0e-1c9d-4f3a-9d2e-0000000000e1" as TenantId,
  aggregateType: "mailer-attempt",
  aggregateId: "6b2f4a0e-1c9d-4f3a-9d2e-0000000000e2",
};

const OWNED_BY_RECIPIENT: EventPiiSubject = { personal: { of: "recipientId" } };
const TENANT_FALLBACK: EventPiiSubject = {
  personal: { of: "recipientId", whenAbsent: "tenant" },
};
const KMS_CTX = { requestId: "test" };

function catalogWithAttempt(subject: EventPiiSubject = OWNED_BY_RECIPIENT): void {
  configureEventPiiCatalog(new Map([[EVENT_TYPE, { recipientAddress: subject }]]));
}

function configureKms(): InMemoryKmsAdapter {
  const kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
  return kms;
}

const defineAttempt = <Payload>(schema: z.ZodType<Payload>, piiFields: EventPiiStance) =>
  defineFeature("mailer", (r) => {
    r.defineEvent("attempt", schema, { piiFields });
  });

afterEach(() => {
  resetEventPiiCatalogForTests();
  resetPiiSubjectKmsForTests();
});

describe("normalizeEventPiiSubject", () => {
  test("personal.of normalizes to a user subject", () => {
    expect(normalizeEventPiiSubject(OWNED_BY_RECIPIENT)).toEqual({
      kind: "user",
      ownerField: "recipientId",
      whenAbsent: undefined,
    });
  });

  test("whenAbsent rides along on the canonical form", () => {
    expect(normalizeEventPiiSubject(TENANT_FALLBACK)).toEqual({
      kind: "user",
      ownerField: "recipientId",
      whenAbsent: "tenant",
    });
  });
});

describe("defineEvent piiFields validation", () => {
  // Without a whenAbsent stance a field only registers against a schema whose owner is always set.
  test.each<[string, z.ZodType, EventPiiSubject]>([
    ["valid piiFields", requiredOwnerSchema, OWNED_BY_RECIPIENT],
    ["valid canonical personal.of piiFields", attemptSchema, TENANT_FALLBACK],
    // tenant and self need only the pii field itself on the schema, no owner field
    ['personal: "tenant"', attemptSchema, { personal: "tenant" }],
    ['personal: "self"', attemptSchema, { personal: "self" }],
  ])("%s land on the EventDef and in the registry catalog", (_name, schema, subject) => {
    createRegistry([defineAttempt(schema, { recipientAddress: subject })]);
    expect(configuredEventPiiCatalog().get(EVENT_TYPE)).toEqual({ recipientAddress: subject });
  });

  test.each<[string, EventPiiStance, RegExp]>([
    [
      "pii field not on the payload schema",
      { nope: OWNED_BY_RECIPIENT },
      /piiFields references "nope"/,
    ],
    [
      "unknown owner field (canonical form)",
      { recipientAddress: { personal: { of: "ownerId" } } },
      /piiFields references "ownerId"/,
    ],
    [
      "a field as its own owner field (canonical form)",
      { recipientAddress: { personal: { of: "recipientAddress" } } },
      /cannot use itself as the owner field/,
    ],
    // the entity record-owned vocabulary does not carry over
    ['owner field "id"', { recipientAddress: { personal: { of: "id" } } }, /owner field "id"/],
    ["piiFields: {} (recommends none)", {}, /use piiFields: "none"/],
    [
      'personal: "tenant" on a field not in the schema',
      { nope: { personal: "tenant" } },
      /piiFields references "nope"/,
    ],
    [
      'personal: "self" on a field not in the schema',
      { nope: { personal: "self" } },
      /piiFields references "nope"/,
    ],
    [
      "a nullable owner field without a whenAbsent stance",
      { recipientAddress: OWNED_BY_RECIPIENT },
      /allows to be null\/undefined/,
    ],
  ])("%s throws at definition time", (_name, piiFields, message) => {
    expect(() => defineAttempt(attemptSchema, piiFields)).toThrow(message);
  });

  test("omitting the options argument throws an explicit PII stance error", () => {
    expect(() =>
      defineFeature("mailer", (r) => {
        // @cast-boundary test-only — the type signature makes `options`
        // mandatory, but an untyped JS consumer can still omit it at
        // runtime; the registrar must fail closed for that caller too.
        (r.defineEvent as (name: string, schema: typeof attemptSchema) => unknown)(
          "attempt",
          attemptSchema,
        );
      }),
    ).toThrow(/explicit PII stance/);
  });

  test('piiFields: "none" registers successfully and stays out of the catalog', () => {
    createRegistry([defineAttempt(attemptSchema, "none")]);
    expect(configuredEventPiiCatalog().has(EVENT_TYPE)).toBe(false);
  });

  test("a nullable owner field with a declared whenAbsent registers", () => {
    const feature = defineAttempt(attemptSchema, { recipientAddress: TENANT_FALLBACK });
    expect(feature.events["attempt"]?.piiFields).toEqual({ recipientAddress: TENANT_FALLBACK });
  });

  test("a non-nullable owner field needs no whenAbsent", () => {
    const required = z.object({
      recipientId: z.string(),
      recipientAddress: z.string(),
    });
    expect(() => defineAttempt(required, { recipientAddress: OWNED_BY_RECIPIENT })).not.toThrow();
  });

  test("a non-string owner field without whenAbsent fails registration, with whenAbsent it registers", () => {
    const numeric = z.object({ ownerNo: z.number(), recipientAddress: z.string() });
    expect(() =>
      defineAttempt(numeric, { recipientAddress: { personal: { of: "ownerNo" } } }),
    ).toThrow(/is not a string/);
    expect(() =>
      defineAttempt(numeric, {
        recipientAddress: { personal: { of: "ownerNo", whenAbsent: "tenant" } },
      }),
    ).not.toThrow();
  });
});

describe("encryptEventPayloadPii", () => {
  const payload = { recipientId: "u-1", recipientAddress: "u1@example.com", status: "sent" };
  const systemPayload = { recipientId: null, recipientAddress: "ops@example.com", status: "sent" };
  const encrypt = <Payload extends Record<string, unknown>>(value: Payload) =>
    encryptEventPayloadPii(EVENT_TYPE, value, ENVELOPE);
  const NO_FALLBACK = /carries no id and the event declares no whenAbsent fallback/;

  test("uncatalogued event type returns the payload untouched (same reference)", async () => {
    configureKms();
    expect(await encryptEventPayloadPii("other:event:x", payload, ENVELOPE)).toBe(payload);
  });

  test("no KMS configured → plaintext passthrough (rollout mode)", async () => {
    catalogWithAttempt();
    expect(await encrypt(payload)).toBe(payload);
  });

  test("no KMS + null owner without whenAbsent still fails closed (dev/prod parity)", async () => {
    catalogWithAttempt();
    await expect(encrypt(systemPayload)).rejects.toThrow(NO_FALLBACK);
  });

  test("encrypts under the subject's DEK; subject fk stays plaintext", async () => {
    catalogWithAttempt();
    const kms = configureKms();

    const out = await encrypt(payload);
    expect(isPiiCiphertext(out["recipientAddress"])).toBe(true);
    expect(String(out["recipientAddress"])).toContain("user:u-1");
    expect(out["recipientId"]).toBe("u-1");
    expect(out["status"]).toBe("sent");

    const back = await decryptPiiFieldValues(out, ["recipientAddress"], kms, KMS_CTX);
    expect(back["recipientAddress"]).toBe("u1@example.com");
  });

  test("null subject field without a whenAbsent stance fails the append closed", async () => {
    catalogWithAttempt();
    configureKms();
    await expect(encrypt(systemPayload)).rejects.toThrow(NO_FALLBACK);
  });

  test('null subject field with whenAbsent: "tenant" encrypts under the envelope tenant key', async () => {
    catalogWithAttempt(TENANT_FALLBACK);
    const kms = configureKms();

    const out = await encrypt(systemPayload);
    expect(isPiiCiphertext(out["recipientAddress"])).toBe(true);
    expect(String(out["recipientAddress"])).toContain(`tenant:${ENVELOPE.tenantId}`);

    const back = await decryptPiiFieldValues(out, ["recipientAddress"], kms, KMS_CTX);
    expect(back["recipientAddress"]).toBe("ops@example.com");
  });

  test('null subject field with whenAbsent: "plaintext" is an acknowledged passthrough', async () => {
    catalogWithAttempt({ personal: { of: "recipientId", whenAbsent: "plaintext" } });
    configureKms();
    expect(await encrypt(systemPayload)).toBe(systemPayload);
  });

  test.each<[string, EventPiiSubject, string]>([
    [
      'whenAbsent: "tenant" still prefers the user key when the owner field is populated',
      TENANT_FALLBACK,
      "user:u-1",
    ],
    [
      'personal: "tenant" encrypts under the envelope tenantId, not a payload field',
      { personal: "tenant" },
      `tenant:${ENVELOPE.tenantId}`,
    ],
    [
      'personal: "self" encrypts under the envelope aggregateType:aggregateId',
      { personal: "self" },
      `record:${ENVELOPE.aggregateType}:${ENVELOPE.aggregateId}`,
    ],
  ])("%s", async (_name, subject, keyName) => {
    catalogWithAttempt(subject);
    configureKms();

    const out = await encrypt(payload);
    expect(isPiiCiphertext(out["recipientAddress"])).toBe(true);
    expect(String(out["recipientAddress"])).toContain(keyName);
  });

  test("null pii value passes through", async () => {
    catalogWithAttempt();
    configureKms();
    const skipped = { recipientId: "u-1", recipientAddress: null, status: "skipped" };
    expect(await encrypt(skipped)).toBe(skipped);
  });

  test("idempotent: ciphertext and erased sentinel stay as-is", async () => {
    catalogWithAttempt();
    configureKms();
    const once = await encrypt(payload);
    const twice = await encrypt(once);
    expect(twice["recipientAddress"]).toBe(once["recipientAddress"]);

    const out = await encrypt({ ...payload, recipientAddress: PII_ERASED_SENTINEL });
    expect(out["recipientAddress"]).toBe(PII_ERASED_SENTINEL);
  });

  test("non-string pii value is a loud error, not a silent skip", async () => {
    catalogWithAttempt();
    configureKms();
    const broken = { recipientId: "u-1", recipientAddress: 42, status: "sent" };
    await expect(encrypt(broken)).rejects.toThrow(/must be a string/);
  });

  test("an object payload field is encrypted as JSON ciphertext and decrypts to the object", async () => {
    catalogWithAttempt({ personal: "tenant" });
    const kms = configureKms();

    const structured = { street: "Main 1", tags: ["a", "b"] };
    const out = await encrypt({ ...payload, recipientAddress: structured });
    expect(isPiiCiphertext(out["recipientAddress"])).toBe(true);
    const read = await decryptPiiFieldValues(out, ["recipientAddress"], kms, KMS_CTX);
    expect(read["recipientAddress"]).toEqual(structured);
  });
});
