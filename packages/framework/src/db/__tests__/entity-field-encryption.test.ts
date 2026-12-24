import { describe, expect, test } from "bun:test";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  decryptPiiFieldValues,
  encryptPiiFieldValues,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  type KmsContext,
} from "../../crypto/index.ts";
import {
  createEntity,
  createFileField,
  createTextField,
  type EntityDefinition,
} from "../../engine/index.ts";
import type { Logger } from "../../logging/index.ts";
import { createTestUser, testUserId } from "../../seeding/seed-users.ts";
import {
  collectEncryptedFieldNames,
  decryptEntityFieldValues,
  encryptEntityFieldValues,
  logUndecryptableField,
  validateEntityFieldEncryptionAvailable,
} from "../entity-field-encryption.ts";
import { buildExecutorContext, type Table } from "../event-store-executor-context.ts";
import { encryptedText, requiredText } from "./unit-stage.ts";

const TEST_KEY = Buffer.from("a]bJm#kP9xQ2@wN!vL$hR5yT8eU0iO3f").toString("base64");
const encryption = createTestEnvelopeCipher(TEST_KEY);

describe("encrypted entity fields", () => {
  const entity = createEntity({
    name: "entity",
    table: "read_enc_test",
    fields: { email: requiredText, secretNote: encryptedText },
  });
  const encryptedFields = collectEncryptedFieldNames(entity);
  const plain = { email: "a@b.de", secretNote: "top secret" };

  test("collectEncryptedFieldNames finds encrypted text fields only", () => {
    expect([...encryptedFields]).toEqual(["secretNote"]);
  });

  test("encrypt on write / decrypt on read round-trip", async () => {
    const stored = await encryptEntityFieldValues(plain, encryptedFields, encryption);
    expect(stored["email"]).toBe(plain.email);
    expect(stored["secretNote"]).not.toBe(plain.secretNote);

    const read = await decryptEntityFieldValues(stored, encryptedFields, encryption);
    expect(read).toEqual(plain);
  });

  test("onlyKeys limits encryption to changed fields", async () => {
    const stored = await encryptEntityFieldValues(plain, encryptedFields, encryption, {
      onlyKeys: ["secretNote"],
    });
    expect(stored["email"]).toBe(plain.email);
    expect(stored["secretNote"]).not.toBe(plain.secretNote);
  });

  test("without onFieldError a broken envelope throws", async () => {
    await expect(
      decryptEntityFieldValues({ secretNote: "broken" }, encryptedFields, encryption),
    ).rejects.toThrow();
  });

  test("with onFieldError the field reads null and is reported", async () => {
    const failed: string[] = [];
    const broken = { secretNote: "broken" };
    const read = await decryptEntityFieldValues(broken, encryptedFields, encryption, {
      onFieldError: (field) => failed.push(field),
    });
    expect(read["secretNote"]).toBeNull();
    expect(failed).toEqual(["secretNote"]);
  });

  test("the error log carries entity, row id, field and error class but no ciphertext", () => {
    const calls: { msg: string; data: Record<string, unknown> | undefined }[] = [];
    const logger: Logger = {
      info: () => {},
      warn: () => {},
      debug: () => {},
      child: () => logger,
      error: (msg, data) => calls.push({ msg, data }),
    };
    const location = { entityName: "note", rowId: "row-1", field: "secretNote" };
    const error = new SyntaxError("leaky ciphertext echo");
    logUndecryptableField({ ...location, error }, logger);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.data).toEqual({
      entity: "note",
      rowId: "row-1",
      field: "secretNote",
      errorName: "SyntaxError",
    });
  });
});

describe("validateEntityFieldEncryptionAvailable", () => {
  test("accepts a keyring made only of the env it is handed", () => {
    expect(() =>
      validateEntityFieldEncryptionAvailable({ KUMIKO_SECRETS_MASTER_KEY_V1: TEST_KEY }),
    ).not.toThrow();
  });

  test("rejects a handed env without any master key, whatever process.env holds", () => {
    const previous = process.env["KUMIKO_SECRETS_MASTER_KEY_V1"];
    process.env["KUMIKO_SECRETS_MASTER_KEY_V1"] = TEST_KEY;
    try {
      expect(() => validateEntityFieldEncryptionAvailable({})).toThrow(/no usable master key/);
    } finally {
      if (previous === undefined) delete process.env["KUMIKO_SECRETS_MASTER_KEY_V1"];
      else process.env["KUMIKO_SECRETS_MASTER_KEY_V1"] = previous;
    }
  });

  test("a pinned CURRENT_VERSION without that version's key still fails", () => {
    expect(() =>
      validateEntityFieldEncryptionAvailable({
        KUMIKO_SECRETS_MASTER_KEY_V1: TEST_KEY,
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "2",
      }),
    ).toThrow(/no usable master key/);
  });
});

describe("executor storage layers for personal fields", () => {
  const kms = new InMemoryKmsAdapter();
  const kmsContext: KmsContext = { requestId: "test" };
  const contextFor = (entity: EntityDefinition, entityName: string) =>
    buildExecutorContext({} as Table, entity, { entityName, encryption, kms });

  describe("a field that is both encrypted and personal", () => {
    const entity = createEntity({
      name: "entity",
      table: "pii_roundtrip_test",
      fields: {
        userId: requiredText,
        secretNote: createTextField({ encrypted: true, personal: { of: "userId" }, find: "none" }),
      },
    });
    const context = contextFor(entity, "piiRoundtripTest");
    const user = createTestUser({ id: testUserId(1) });
    const row = { userId: user.id, secretNote: "the actual secret" };

    test("round-trips through both layers", async () => {
      const stored = await context.encryptForStorage(row, user);
      expect(stored["secretNote"]).not.toBe("the actual secret");

      const read = await context.decryptForRead(stored);
      expect(read["secretNote"]).toBe("the actual secret");
    });

    test("stores PII(envelope(plaintext)): PII is the outer layer, not the envelope", async () => {
      const stored = await context.encryptForStorage(row, user);
      const storedNote = stored["secretNote"];
      expect(isPiiCiphertext(storedNote)).toBe(true);

      const piiPeeled = await decryptPiiFieldValues(stored, ["secretNote"], kms, kmsContext);
      const innerValue = piiPeeled["secretNote"];
      expect(innerValue).not.toBe("the actual secret");
      expect(isPiiCiphertext(innerValue)).toBe(false);
      await expect(encryption.decrypt(innerValue as string)).resolves.toBe("the actual secret");

      // Skipping the PII layer has to fail; peeling in the wrong order was a real bug.
      await expect(encryption.decrypt(storedNote as string)).rejects.toThrow();
    });
  });

  describe("a personal file reference", () => {
    const entity = createEntity({
      name: "entity",
      table: "pii_file_ref_test",
      fields: { userId: requiredText, attachment: createFileField({ personal: { of: "userId" } }) },
    });
    const context = contextFor(entity, "piiFileRefTest");
    const user = createTestUser({ id: testUserId(2) });
    const row = { userId: user.id, attachment: "11111111-1111-4111-8111-111111111111" };

    test("new writes keep the file uuid plaintext", async () => {
      const stored = await context.encryptForStorage(row, user);
      expect(stored["attachment"]).toBe(row.attachment);
    });

    test("reads decrypt a uuid that an older backfill stored as ciphertext", async () => {
      const legacy = await encryptPiiFieldValues(row, entity, ["attachment"], kms, kmsContext, {
        entityName: "piiFileRefTest",
      });
      expect(isPiiCiphertext(legacy["attachment"])).toBe(true);

      const read = await context.decryptForRead(legacy);
      expect(read["attachment"]).toBe(row.attachment);
    });
  });
});
