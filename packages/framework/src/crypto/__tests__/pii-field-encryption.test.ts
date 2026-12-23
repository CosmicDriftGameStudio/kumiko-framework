import { describe, expect, test } from "bun:test";
import { createCipheriv, randomBytes } from "node:crypto";
import { createEntity, createTextField } from "../../engine/factories.ts";
import { InMemoryKmsAdapter } from "../in-memory-kms-adapter.ts";
import {
  KeyErasedError,
  KeyNotFoundError,
  type KmsContext,
  type SubjectDek,
  type SubjectId,
  subjectIdFromKey,
  subjectIdToKey,
} from "../kms-adapter.ts";
import { EncryptionUnavailableError } from "../kms-outage.ts";
import {
  PII_CIPHERTEXT_CORRUPT_CODE,
  PiiCiphertextCorruptError,
} from "../pii-ciphertext-corrupt.ts";
import {
  decryptPiiFieldValues,
  decryptPiiValueForSubject,
  decryptPiiValues,
  encryptPiiFieldValues,
  encryptPiiValueForSubject,
  encryptPiiValuesForSubject,
  isPiiCiphertext,
  PII_CIPHERTEXT_PREFIX,
  PII_ERASED_SENTINEL,
} from "../pii-field-encryption.ts";
import { collectPiiSubjectFields } from "../subject-resolver.ts";

const UUID_A = "6b2f4a0e-1c9d-4f3a-9d2e-00000000000a";
const UUID_B = "6b2f4a0e-1c9d-4f3a-9d2e-00000000000b";
const KMS_CTX: KmsContext = { requestId: "test" };
const ENTITY_NAME = "pii-entity";

const userLikeEntity = createEntity({
  name: "userLike",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "none" }),
    role: createTextField({ personal: false, reason: "test_fixture" }),
  },
  table: "pii_users",
});

const commentEntity = createEntity({
  name: "comment",
  fields: {
    body: createTextField({
      personal: { of: "authorId" },
      find: "none",
    }),
    authorId: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
  table: "pii_comments",
});

const brandingEntity = createEntity({
  name: "branding",
  fields: {
    brandColor: createTextField({
      personal: "tenant",
      find: "none",
    }),
  },
  table: "pii_branding",
});

const OPTIONS = { entityName: ENTITY_NAME };
const USER_A: SubjectId = { kind: "user", userId: UUID_A };
const USER_B: SubjectId = { kind: "user", userId: UUID_B };

const encryptEmail = <Row extends Record<string, unknown>>(
  row: Row,
  kms: InMemoryKmsAdapter = new InMemoryKmsAdapter(),
) => encryptPiiFieldValues(row, userLikeEntity, ["email"], kms, KMS_CTX, OPTIONS);

describe("subjectIdFromKey", () => {
  test("round-trips user and tenant keys, rejects garbage", () => {
    expect(subjectIdFromKey(`user:${UUID_A}`)).toEqual({ kind: "user", userId: UUID_A });
    expect(subjectIdFromKey(`tenant:${UUID_B}`)).toEqual({ kind: "tenant", tenantId: UUID_B });
    expect(() => subjectIdFromKey("widget:x")).toThrow(/Invalid subject key/);
  });
});

describe("encryptPiiFieldValues / decryptPiiFieldValues", () => {
  test("pii self-subject: DB value is sniffable ciphertext, decrypt restores plaintext", async () => {
    const kms = new InMemoryKmsAdapter();
    const fields = collectPiiSubjectFields(userLikeEntity);
    const row = { id: UUID_A, email: "marc@example.com", role: "admin" };

    const stored = await encryptPiiFieldValues(row, userLikeEntity, fields, kms, KMS_CTX, OPTIONS);
    expect(isPiiCiphertext(stored["email"])).toBe(true);
    expect(String(stored["email"])).toStartWith(`${PII_CIPHERTEXT_PREFIX}user:${UUID_A}:`);
    expect(stored["role"]).toBe("admin");
    expect(row["email"]).toBe("marc@example.com");

    const read = await decryptPiiFieldValues(stored, fields, kms, KMS_CTX);
    expect(read["email"]).toBe("marc@example.com");
  });

  test("keeps the row's keys: typed property access yields ciphertext string and untouched plain field", async () => {
    const stored = await encryptEmail({ id: UUID_A, email: "typed@example.com", role: "admin" });
    const email: string = stored.email;
    const role: string = stored.role;
    expect(isPiiCiphertext(email)).toBe(true);
    expect(role).toBe("admin");
  });

  test("first write auto-creates the subject key", async () => {
    const kms = new InMemoryKmsAdapter();
    await expect(kms.getKey(USER_A)).rejects.toBeInstanceOf(KeyNotFoundError);
    await encryptEmail({ id: UUID_A, email: "a@b.c" }, kms);
    const dek = await kms.getKey(USER_A);
    expect(dek.length).toBe(32);
  });

  test("userOwned: ciphertext names the owner subject, not the row", async () => {
    const stored = await encryptPiiFieldValues(
      { id: UUID_A, body: "secret note", authorId: UUID_B },
      commentEntity,
      ["body"],
      new InMemoryKmsAdapter(),
      KMS_CTX,
      OPTIONS,
    );
    expect(String(stored["body"])).toStartWith(`${PII_CIPHERTEXT_PREFIX}user:${UUID_B}:`);
  });

  test("tenantOwned without tenantId column falls back to write-time tenant", async () => {
    const stored = await encryptPiiFieldValues(
      { id: UUID_A, brandColor: "#ff0000" },
      brandingEntity,
      ["brandColor"],
      new InMemoryKmsAdapter(),
      KMS_CTX,
      { tenantId: UUID_B, entityName: ENTITY_NAME },
    );
    expect(String(stored["brandColor"])).toStartWith(`${PII_CIPHERTEXT_PREFIX}tenant:${UUID_B}:`);
  });

  test("subjectSource resolves the owner when the partial row lacks it (update changes)", async () => {
    const kms = new InMemoryKmsAdapter();
    const changes = { body: "edited" };
    const stored = await encryptPiiFieldValues(changes, commentEntity, ["body"], kms, KMS_CTX, {
      onlyKeys: ["body"],
      subjectSource: { id: UUID_A, body: "edited", authorId: UUID_B },
      entityName: ENTITY_NAME,
    });
    expect(String(stored["body"])).toStartWith(`${PII_CIPHERTEXT_PREFIX}user:${UUID_B}:`);
  });

  test("erased subject: decrypt yields the sentinel, re-encrypt passes it through", async () => {
    const kms = new InMemoryKmsAdapter();
    const stored = await encryptEmail({ id: UUID_A, email: "gone@example.com" }, kms);
    await kms.eraseKey(USER_A);

    const read = await decryptPiiFieldValues(stored, ["email"], kms, KMS_CTX);
    expect(read["email"]).toBe(PII_ERASED_SENTINEL);

    const reStored = await encryptEmail(read, kms);
    expect(reStored["email"]).toBe(PII_ERASED_SENTINEL);
  });

  test("write to an erased subject fails (forget is permanent)", async () => {
    const kms = new InMemoryKmsAdapter();
    await kms.createKey(USER_A);
    await kms.eraseKey(USER_A);
    await expect(encryptEmail({ id: UUID_A, email: "new@b.c" }, kms)).rejects.toThrow(/erased/);
  });

  test("legacy plaintext rows pass through decrypt unchanged", async () => {
    const row = { id: UUID_A, email: "legacy@example.com" };
    const kms = new InMemoryKmsAdapter();
    const read = await decryptPiiFieldValues(row, ["email"], kms, KMS_CTX);
    expect(read["email"]).toBe("legacy@example.com");
  });

  test("already-ciphertext values are not double-encrypted (re-encrypt paths)", async () => {
    const kms = new InMemoryKmsAdapter();
    const once = await encryptEmail({ id: UUID_A, email: "a@b.c" }, kms);
    const twice = await encryptEmail(once, kms);
    expect(twice["email"]).toBe(once["email"]);
  });

  test("null values and fields outside onlyKeys are skipped", async () => {
    const kms = new InMemoryKmsAdapter();
    const stored = await encryptEmail({ id: UUID_A, email: null, role: "x" }, kms);
    expect(stored["email"]).toBeNull();

    const skipped = await encryptPiiFieldValues(
      { id: UUID_A, email: "a@b.c" },
      userLikeEntity,
      ["email"],
      kms,
      KMS_CTX,
      { onlyKeys: ["role"], entityName: ENTITY_NAME },
    );
    expect(skipped["email"]).toBe("a@b.c");
  });

  test("non-string pii value throws", async () => {
    await expect(encryptEmail({ id: UUID_A, email: 42 })).rejects.toThrow(/must be a string/);
  });

  test("ciphertext without a key row fails loud (wrong key store, not shredded)", async () => {
    const stored = await encryptEmail({ id: UUID_A, email: "a@b.c" });
    const otherKms = new InMemoryKmsAdapter();
    await expect(
      decryptPiiFieldValues(stored, ["email"], otherKms, KMS_CTX),
    ).rejects.toBeInstanceOf(KeyNotFoundError);
  });
});

describe("tenant-owned field encryption", () => {
  const IBAN = "DE89370400440532013000";
  const ibanRow = { id: UUID_A, tenantId: UUID_B, iban: IBAN };
  const ibanEntity = (table: string, access?: { read: string[] }) =>
    createEntity({
      name: "brandingWithAccess",
      fields: {
        iban: createTextField({ personal: "tenant", find: "none", ...(access && { access }) }),
      },
      table,
    });

  test("tenant-owned field round-trips through the subject-KMS pipeline", async () => {
    const kms = new InMemoryKmsAdapter();
    const entity = ibanEntity("pii_branding_iban", { read: ["TenantAdmin"] });
    const fields = collectPiiSubjectFields(entity);
    expect(fields).toEqual(["iban"]);

    const stored = await encryptPiiFieldValues(ibanRow, entity, fields, kms, KMS_CTX, OPTIONS);
    expect(isPiiCiphertext(stored["iban"])).toBe(true);
    expect(String(stored["iban"])).toStartWith(`${PII_CIPHERTEXT_PREFIX}tenant:${UUID_B}:`);

    const read = await decryptPiiFieldValues(stored, fields, kms, KMS_CTX);
    expect(read["iban"]).toBe(IBAN);
  });

  test("tenant-annotated field becomes unreadable after subject erasure (Art. 17)", async () => {
    const kms = new InMemoryKmsAdapter();
    const entity = ibanEntity("pii_branding_iban_erasure");
    const fields = collectPiiSubjectFields(entity);
    const stored = await encryptPiiFieldValues(ibanRow, entity, fields, kms, KMS_CTX, OPTIONS);

    // Erasure is subject-keyed, not field-flag-keyed — kms.eraseKey doesn't
    // know or care about the field's `personal` annotation, just the subject.
    await kms.eraseKey({ kind: "tenant", tenantId: UUID_B });

    const read = await decryptPiiFieldValues(stored, fields, kms, KMS_CTX);
    expect(read["iban"]).toBe(PII_ERASED_SENTINEL);
  });
});

describe("encryptPiiValueForSubject / decryptPiiValueForSubject", () => {
  test("round-trips a single value for a tenant subject", async () => {
    const kms = new InMemoryKmsAdapter();
    const subject = { kind: "tenant" as const, tenantId: UUID_B };
    const iban = "DE89370400440532013000";
    const stored = await encryptPiiValueForSubject(kms, subject, iban, KMS_CTX, "iban");
    expect(isPiiCiphertext(stored)).toBe(true);
    expect(stored).toStartWith(`${PII_CIPHERTEXT_PREFIX}tenant:${UUID_B}:`);

    const read = await decryptPiiValueForSubject(kms, stored, KMS_CTX, "iban");
    expect(read).toBe(iban);
  });

  test("erased subject: decrypt yields the sentinel", async () => {
    const kms = new InMemoryKmsAdapter();
    const phone = "+49 151 00000000";
    const stored = await encryptPiiValueForSubject(kms, USER_A, phone, KMS_CTX, "phone");
    await kms.eraseKey(USER_A);

    const read = await decryptPiiValueForSubject(kms, stored, KMS_CTX, "phone");
    expect(read).toBe(PII_ERASED_SENTINEL);
  });

  test("plaintext passes through decrypt unchanged (pre-engine rows)", async () => {
    const kms = new InMemoryKmsAdapter();
    const read = await decryptPiiValueForSubject(kms, "plain-value", KMS_CTX, "value");
    expect(read).toBe("plain-value");
  });
});

describe("cross-subject decrypt leak", () => {
  test("ciphertext forged to a different-but-valid subject's DEK fails GCM auth, not just KeyNotFound", async () => {
    const kms = new InMemoryKmsAdapter();
    const subjectA = { kind: "tenant" as const, tenantId: UUID_A };
    const subjectB = { kind: "tenant" as const, tenantId: UUID_B };
    // Both subjects must have a real key — otherwise this only re-proves the
    // existing "ciphertext without a key row fails loud" (KeyNotFoundError) case.
    await kms.createKey(subjectA);

    const secret = "tenant-b-secret";
    const storedForB = await encryptPiiValueForSubject(kms, subjectB, secret, KMS_CTX, "secret");
    const blob = storedForB.slice(storedForB.lastIndexOf(":") + 1);
    const forgedForA = `${PII_CIPHERTEXT_PREFIX}${subjectIdToKey(subjectA)}:${blob}`;

    const attempt = decryptPiiValueForSubject(kms, forgedForA, KMS_CTX, "secret");
    await expect(attempt).rejects.toBeInstanceOf(PiiCiphertextCorruptError);
  });
});

describe("cross-field decrypt leak", () => {
  test("ciphertext cut-and-pasted into a different field of the SAME subject fails GCM auth", async () => {
    const kms = new InMemoryKmsAdapter();
    const email = "secret@example.com";
    const storedAsEmail = await encryptPiiValueForSubject(kms, USER_A, email, KMS_CTX, "email");

    // Same subject, same DEK — only the declared field differs. Key
    // selection alone can't catch this; AAD must.
    const attempt = decryptPiiValueForSubject(kms, storedAsEmail, KMS_CTX, "phone");
    await expect(attempt).rejects.toBeInstanceOf(PiiCiphertextCorruptError);
  });

  test("legacy v1 ciphertext (no AAD) still decrypts under the matching subject/field", async () => {
    const kms = new InMemoryKmsAdapter();
    await kms.createKey(USER_A);
    const dek = await kms.getKey(USER_A);

    // Hand-roll a v1 blob (no setAAD) — real pre-migration rows
    // look exactly like this.
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", dek, iv);
    const ciphertext = Buffer.concat([cipher.update("legacy-value", "utf8"), cipher.final()]);
    const blob = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
    const v1 = `kumiko-pii:v1:${subjectIdToKey(USER_A)}:${blob.toString("base64")}`;

    const read = await decryptPiiValueForSubject(kms, v1, KMS_CTX, "email");
    expect(read).toBe("legacy-value");
  });
});

describe("corrupt PII ciphertext", () => {
  const storedEmail = (kms: InMemoryKmsAdapter) =>
    encryptPiiValueForSubject(kms, USER_A, "secret@example.com", KMS_CTX, "email");

  function withFlippedLastByte(stored: string): string {
    const sep = stored.lastIndexOf(":");
    const blob = Buffer.from(stored.slice(sep + 1), "base64");
    blob[blob.length - 1] = (blob[blob.length - 1] ?? 0) ^ 0xff;
    return `${stored.slice(0, sep + 1)}${blob.toString("base64")}`;
  }

  const readError = (email: string, kms: InMemoryKmsAdapter) =>
    decryptPiiFieldValues({ email }, ["email"], kms, KMS_CTX).catch((e: unknown) => e);

  test("a damaged ciphertext rejects with PiiCiphertextCorruptError naming the field", async () => {
    const kms = new InMemoryKmsAdapter();
    const error = await readError(withFlippedLastByte(await storedEmail(kms)), kms);

    expect(error).toBeInstanceOf(PiiCiphertextCorruptError);
    expect(error).toMatchObject({ code: PII_CIPHERTEXT_CORRUPT_CODE, field: "email" });
  });

  test("a key store returning a wrong-sized DEK is an outage, not a corrupt ciphertext", async () => {
    const stored = await storedEmail(new InMemoryKmsAdapter());
    class ShortDekKms extends InMemoryKmsAdapter {
      override async getKey(): Promise<Buffer> {
        return Buffer.alloc(16);
      }
    }

    const error = await readError(stored, new ShortDekKms());

    expect(error).toBeInstanceOf(EncryptionUnavailableError);
  });

  test("a ciphertext without a subject/blob separator is corrupt, not a generic error", async () => {
    const kms = new InMemoryKmsAdapter();
    const garbage = `${PII_CIPHERTEXT_PREFIX}garbage`;

    const attempt = decryptPiiValueForSubject(kms, garbage, KMS_CTX, "email");

    await expect(attempt).rejects.toBeInstanceOf(PiiCiphertextCorruptError);
  });

  test("a missing key stays KeyNotFoundError, so the caller can tell the key store apart", async () => {
    const email = await storedEmail(new InMemoryKmsAdapter());

    const kms = new InMemoryKmsAdapter();
    const attempt = decryptPiiFieldValues({ email }, ["email"], kms, KMS_CTX);

    await expect(attempt).rejects.toBeInstanceOf(KeyNotFoundError);
  });
});

class CountingKmsAdapter extends InMemoryKmsAdapter {
  getKeyCalls = 0;

  override async getKey(subject: SubjectId): Promise<SubjectDek> {
    this.getKeyCalls += 1;
    return super.getKey(subject);
  }
}

describe("encryptPiiValuesForSubject / decryptPiiValues", () => {
  const plainValues = ["one", "two", "three", "four", "five"];
  const encryptNotes = (kms: InMemoryKmsAdapter, subject: SubjectId, values: string[]) =>
    encryptPiiValuesForSubject(kms, subject, values, KMS_CTX, "note");

  test("encrypts a batch with one key lookup and decrypts it in input order", async () => {
    const kms = new CountingKmsAdapter();
    await kms.createKey(USER_A);
    kms.getKeyCalls = 0;

    const stored = await encryptNotes(kms, USER_A, plainValues);
    expect(kms.getKeyCalls).toBe(1);
    expect(stored.every(isPiiCiphertext)).toBe(true);

    const back = await decryptPiiValues(kms, [...stored, "plain"], KMS_CTX, "note");
    expect(back).toEqual([...plainValues, "plain"]);
    expect(kms.getKeyCalls).toBe(2);
  });

  test("decrypts ciphertexts of two subjects with one lookup per subject", async () => {
    const kms = new CountingKmsAdapter();
    const [a1, a2] = await encryptNotes(kms, USER_A, ["a1", "a2"]);
    const [b1] = await encryptNotes(kms, USER_B, ["b1"]);
    kms.getKeyCalls = 0;

    const back = await decryptPiiValues(kms, [a1 ?? "", b1 ?? "", a2 ?? ""], KMS_CTX, "note");
    expect(back).toEqual(["a1", "b1", "a2"]);
    expect(kms.getKeyCalls).toBe(2);
  });

  test("an erased subject throws on encrypt and yields the sentinel on decrypt", async () => {
    const kms = new CountingKmsAdapter();
    const [stored] = await encryptNotes(kms, USER_A, ["secret"]);
    await kms.eraseKey(USER_A);

    await expect(encryptNotes(kms, USER_A, ["fresh"])).rejects.toBeInstanceOf(KeyErasedError);
    expect(await decryptPiiValues(kms, [stored ?? "", "plain"], KMS_CTX, "note")).toEqual([
      PII_ERASED_SENTINEL,
      "plain",
    ]);
  });

  test("ciphertext and sentinel only: no key lookup, values pass through", async () => {
    const kms = new CountingKmsAdapter();
    const [stored] = await encryptNotes(kms, USER_A, ["secret"]);
    kms.getKeyCalls = 0;
    const input = [stored ?? "", PII_ERASED_SENTINEL];

    expect(await encryptNotes(kms, USER_A, input)).toEqual(input);
    expect(kms.getKeyCalls).toBe(0);
  });
});

describe("decryptPiiFieldValues key lookups", () => {
  const FIELDS = ["email", "displayName"];
  const PLAIN = { email: "a@example.com", displayName: "Ada" };

  async function storedRow(
    kms: CountingKmsAdapter,
    displayNameSubject: SubjectId,
  ): Promise<Record<string, unknown>> {
    const encrypt = (subject: SubjectId, value: string, field: string) =>
      encryptPiiValueForSubject(kms, subject, value, KMS_CTX, field);
    return {
      email: await encrypt(USER_A, PLAIN.email, "email"),
      displayName: await encrypt(displayNameSubject, PLAIN.displayName, "displayName"),
    };
  }

  test.each([
    ["decryptPiiFieldValues looks the key up once per subject across fields", USER_A, 1],
    ["two subjects mean two lookups", USER_B, 2],
  ])("%s", async (_name, displayNameSubject, lookups) => {
    const kms = new CountingKmsAdapter();
    const row = await storedRow(kms, displayNameSubject);
    kms.getKeyCalls = 0;

    const read = await decryptPiiFieldValues(row, FIELDS, kms, KMS_CTX);

    expect(read).toEqual(PLAIN);
    expect(kms.getKeyCalls).toBe(lookups);
  });

  test("an erased subject yields the sentinel for every field of that subject with one lookup", async () => {
    const kms = new CountingKmsAdapter();
    const row = await storedRow(kms, USER_A);
    await kms.eraseKey(USER_A);
    kms.getKeyCalls = 0;

    const read = await decryptPiiFieldValues(row, FIELDS, kms, KMS_CTX);

    expect(read).toEqual({ email: PII_ERASED_SENTINEL, displayName: PII_ERASED_SENTINEL });
    expect(kms.getKeyCalls).toBe(1);
  });
});
