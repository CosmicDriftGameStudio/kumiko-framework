// Server-side eager loading for reference fields.
// Focus: tenant isolation — a cross-tenant reference must NEVER be resolved
// (TenantDb filters it), or eager loading would leak foreign rows into _refs.

import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  createTestEnvelopeCipher,
  resetPiiSubjectKmsForTests,
  seedRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  configurePiiSubjectKms,
  encryptPiiFieldValues,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "../../crypto/index.ts";
import {
  createEntity,
  createLocatedTimestampField,
  createMoneyField,
  createTextField,
  defineFeature,
  from,
} from "../../engine/index.ts";

import { createTestUser, TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import {
  collectReferenceFields,
  type EagerLoadViewer,
  type EagerloadedRow,
  enrichRowWithReferences,
  enrichWithReferences,
} from "../eagerload.ts";
import {
  collectEncryptedFieldNames,
  configureEntityFieldEncryption,
  encryptEntityFieldValues,
  resetEntityFieldEncryptionCacheForTests,
} from "../entity-field-encryption.ts";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "../row-level-security-scope.ts";
import { buildEntityTable } from "../table-builder.ts";
import { createTenantDb } from "../tenant-db.ts";

const authorEntity = createEntity({
  name: "author",
  table: "el_authors",
  fields: { name: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const postEntity = createEntity({
  name: "post",
  table: "el_posts",
  fields: {
    title: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    author: { type: "reference", entity: "author" },
    tags: { type: "reference", entity: "author", multiple: true },
  },
});
const authorTable = buildEntityTable(authorEntity);

// Eager-loaded _refs bypassed PII/entity-field decryption entirely —
// a raw selectMany read the referenced row straight from the table, so
// piiCiphertextResponseGuard 500'd on the leaked ciphertext.
const contactEntity = createEntity({
  name: "contact",
  table: "el_contacts",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    email: createTextField({ required: true, personal: "tenant", find: "none" }),
    iban: createTextField({
      personal: false,
      reason: "test_fixture",
      required: true,
      encrypted: true,
    }),
  },
});
const leadEntity = createEntity({
  name: "lead",
  table: "el_leads",
  fields: {
    title: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    contact: { type: "reference", entity: "contact" },
    ownedContact: { type: "reference", entity: "ownedContact" },
    unrestrictedContact: { type: "reference", entity: "unrestrictedContact" },
  },
});
const contactTable = buildEntityTable(contactEntity);

// Ownership-scoped ref entity — eagerload has no SessionUser to
// evaluate access.read against, so PII/encrypted fields must be stripped
// entirely rather than decrypted (fail closed, not a same-tenant PII leak).
const ownedContactEntity = createEntity({
  name: "ownedContact",
  table: "el_owned_contacts",
  fields: {
    ownerId: createTextField({ personal: false, reason: "technical_reference" }),
    name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    email: createTextField({ required: true, personal: "tenant", find: "none" }),
    iban: createTextField({
      personal: false,
      reason: "test_fixture",
      required: true,
      encrypted: true,
    }),
    // Multi-word names: a raw SELECT * would hand these on as snake_case, and
    // the blind-index column (work_email_bidx) would leak next to them.
    workEmail: createTextField({ personal: "tenant", find: "exact" }),
    salaryBand: createTextField({
      personal: false,
      reason: "test_fixture",
      access: { read: ["Admin"] },
    }),
  },
  access: { read: { admin: from("user:id", "ownerId") } },
});
const ownedContactTable = buildEntityTable(ownedContactEntity);

// access.read present but every role is "all" (unrestricted) — must NOT
// trigger the strip path, or the decrypt would silently regress for
// every entity that merely declares an access.read map without narrowing it.
const unrestrictedContactEntity = createEntity({
  name: "unrestrictedContact",
  table: "el_unrestricted_contacts",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    email: createTextField({ required: true, personal: "tenant", find: "none" }),
  },
  access: { read: { admin: "all", member: "all" } },
});
const unrestrictedContactTable = buildEntityTable(unrestrictedContactEntity);

const resolve = (name: string): EntityDefinition | undefined => {
  if (name === "author") return authorEntity;
  if (name === "contact") return contactEntity;
  if (name === "ownedContact") return ownedContactEntity;
  if (name === "unrestrictedContact") return unrestrictedContactEntity;
  return undefined;
};

const tenantA = testTenantId(91);
const tenantB = testTenantId(92);

const A1 = "11111111-1111-4111-8111-111111111111";
const A2 = "22222222-2222-4222-8222-222222222222";
const BX = "33333333-3333-4333-8333-333333333333";
const NOPE = "55555555-5555-4555-8555-555555555555";

// _refs keys are dynamic, so bracket access is required; the helpers encapsulate
// the cast.
const single = (r: EagerloadedRow | undefined, f: string) =>
  r?._refs?.[f] as Record<string, unknown> | undefined;
const many = (r: EagerloadedRow | undefined, f: string) =>
  r?._refs?.[f] as ReadonlyArray<Record<string, unknown>> | undefined;

const CX = "44444444-4444-4444-8444-444444444444";
const OWNED = "66666666-6666-4666-8666-666666666666";
const UNRESTRICTED = "88888888-8888-4888-8888-888888888888";
const BROKEN = "77777777-7777-4777-8777-777777777777";
const TEST_KEY = Buffer.from("a]bJm#kP9xQ2@wN!vL$hR5yT8eU0iO3f").toString("base64");
const cipher = createTestEnvelopeCipher(TEST_KEY);
const kms = new InMemoryKmsAdapter();

const ownerUser = createTestUser({ id: 71, roles: ["admin"], tenantId: tenantA });
const otherUser = createTestUser({ id: 72, roles: ["admin"], tenantId: tenantA });
const viewerFor = (user: typeof ownerUser): EagerLoadViewer => ({
  user,
  parentVisibility: { entities: new Map() },
});
const viewer = viewerFor(ownerUser);

let stack: TestStack;
let dbA: ReturnType<typeof createTenantDb>;

beforeAll(async () => {
  stack = await setupTestStack({ features: [] });
  await unsafeCreateEntityTable(stack.db, authorEntity);
  await unsafeCreateEntityTable(stack.db, contactEntity);
  await unsafeCreateEntityTable(stack.db, ownedContactEntity);
  await unsafeCreateEntityTable(stack.db, unrestrictedContactEntity);
  dbA = createTenantDb({ db: stack.db, tenantId: tenantA, mode: "tenant" });

  await seedRows(
    stack.db,
    authorTable,
    [
      { id: A1, tenantId: tenantA, name: "Ada" },
      { id: A2, tenantId: tenantA, name: "Linus" },
      { id: BX, tenantId: tenantB, name: "Foreign" },
    ],
    { projectionOnly: "fixture plants a projection row without its event" },
  );

  configureEntityFieldEncryption(cipher);
  configurePiiSubjectKms(kms);
  const plainContact = {
    id: CX,
    tenantId: tenantA,
    name: "Grace",
    email: "grace@acme.test",
    iban: "DE12345",
  };
  const piiEncrypted = await encryptPiiFieldValues(
    plainContact,
    contactEntity,
    ["email"],
    kms,
    { requestId: "test" },
    { entityName: "contact" },
  );
  const encrypted = await encryptEntityFieldValues(
    piiEncrypted,
    collectEncryptedFieldNames(contactEntity),
    cipher,
  );
  await seedRows(stack.db, contactTable, [encrypted], {
    projectionOnly: "fixture plants a projection row without its event",
  });

  const plainOwned = {
    id: OWNED,
    tenantId: tenantA,
    ownerId: ownerUser.id,
    name: "Owned Grace",
    email: "owned-grace@acme.test",
    iban: "DE99999",
    workEmail: "work@acme.test",
    salaryBand: "B7",
  };
  const ownedPiiEncrypted = await encryptPiiFieldValues(
    plainOwned,
    ownedContactEntity,
    ["email", "workEmail"],
    kms,
    { requestId: "test" },
    { entityName: "owned-contact" },
  );
  const ownedEncrypted = await encryptEntityFieldValues(
    ownedPiiEncrypted,
    collectEncryptedFieldNames(ownedContactEntity),
    cipher,
  );
  await seedRows(stack.db, ownedContactTable, [ownedEncrypted], {
    projectionOnly: "fixture plants a projection row without its event",
  });

  // Legacy/backfilled row: iban never went through encryptEntityFieldValues,
  // so decryptEntityFieldValues throws on it —
  // a single row like this must not 500 the whole eagerload lookup.
  await seedRows(
    stack.db,
    contactTable,
    [
      {
        id: BROKEN,
        tenantId: tenantA,
        name: "Broken",
        email: "broken@acme.test",
        iban: "not-an-envelope",
      },
    ],
    { projectionOnly: "fixture plants a projection row without its event" },
  );

  await seedRows(
    stack.db,
    unrestrictedContactTable,
    [
      {
        id: UNRESTRICTED,
        tenantId: tenantA,
        name: "Unrestricted",
        email: "unrestricted@acme.test",
      },
    ],
    { projectionOnly: "fixture plants a projection row without its event" },
  );
});

afterAll(async () => {
  resetEntityFieldEncryptionCacheForTests();
  resetPiiSubjectKmsForTests();
  await stack.cleanup();
});

async function enrichA(row: Record<string, unknown>): Promise<EagerloadedRow | undefined> {
  const [out] = (await enrichWithReferences(
    [row],
    postEntity,
    resolve,
    dbA,
    viewer,
  )) as EagerloadedRow[];
  return out;
}

describe("collectReferenceFields", () => {
  test("extrahiert reference-Felder, parst cross-feature-Prefix, flaggt multiple", () => {
    const e = createEntity({
      name: "e",
      table: "x",
      fields: {
        title: createTextField({ personal: false, reason: "test_fixture" }),
        author: { type: "reference", entity: "users:user" },
        tags: { type: "reference", entity: "tag", multiple: true },
      },
    });
    expect(collectReferenceFields(e)).toEqual([
      { fieldName: "author", refEntityName: "user", multiple: false },
      { fieldName: "tags", refEntityName: "tag", multiple: true },
    ]);
  });

  test("no reference fields → empty", () => {
    expect(collectReferenceFields(authorEntity)).toEqual([]);
  });
});

describe("enrichWithReferences", () => {
  test("resolves single ref to a row", async () => {
    const row = await enrichA({ id: "p1", author: A1 });
    expect(single(row, "author")?.["name"]).toBe("Ada");
  });

  test("resolves multiple ref to an array in order", async () => {
    const row = await enrichA({ id: "p1", tags: [A2, A1] });
    expect(many(row, "tags")?.map((t) => t["name"])).toEqual(["Linus", "Ada"]);
  });

  test("null/empty ref value → _refs[field] undefined", async () => {
    const row = await enrichA({ id: "p1", author: null });
    expect(single(row, "author")).toBeUndefined();
  });

  // Multiple-reference contract: ALWAYS an array (filtered), never undefined —
  // unlike single references (above). A renderer can rely on .map() without a
  // null check.
  test("multiple-ref filters out cross-tenant refs, keeps the rest as an array", async () => {
    const row = await enrichA({ id: "p1", tags: [A1, BX] });
    expect(many(row, "tags")?.map((t) => t["name"])).toEqual(["Ada"]);
  });

  test("multiple-ref only cross-tenant → [] (empty array, NOT undefined)", async () => {
    const row = await enrichA({ id: "p1", tags: [BX] });
    expect(many(row, "tags")).toEqual([]);
  });

  test("multiple-ref null → [] (empty array, not undefined)", async () => {
    const row = await enrichA({ id: "p1", tags: null });
    expect(many(row, "tags")).toEqual([]);
  });

  test("TENANT-ISOLATION: cross-tenant-ref is NOT resolved", async () => {
    // bx belongs to tenantB; dbA is scoped to tenantA, so the lookup filters it
    // out and _refs remains undefined (the renderer falls back to the UUID).
    const row = await enrichA({ id: "p1", author: BX });
    expect(single(row, "author")).toBeUndefined();
  });

  test("dangling UUID (no row) → undefined, no crash", async () => {
    const row = await enrichA({ id: "p1", author: NOPE });
    expect(single(row, "author")).toBeUndefined();
  });

  test("unknown ref entity (resolve→undefined) → undefined, no crash", async () => {
    const [row] = (await enrichWithReferences(
      [{ id: "p1", author: A1 }],
      postEntity,
      () => undefined,
      dbA,
      viewer,
    )) as EagerloadedRow[];
    expect(single(row, "author")).toBeUndefined();
  });

  test("no reference fields → flat copy without lookup", async () => {
    const out = await enrichWithReferences(
      [{ id: "x1", name: "n" }],
      authorEntity,
      resolve,
      dbA,
      viewer,
    );
    expect(out).toEqual([{ id: "x1", name: "n" }]);
  });

  test("enrichRowWithReferences (single-row-Variante) stempelt _refs", async () => {
    const row = (await enrichRowWithReferences(
      { id: "p1", author: A1 },
      postEntity,
      resolve,
      dbA,
      viewer,
    )) as EagerloadedRow;
    expect(single(row, "author")?.["name"]).toBe("Ada");
  });

  test("referenced PII-/encrypted fields are decrypted, no Ciphertext leaks", async () => {
    const [row] = (await enrichWithReferences(
      [{ id: "l1", contact: CX }],
      leadEntity,
      resolve,
      dbA,
      viewer,
    )) as EagerloadedRow[];
    const contact = single(row, "contact");

    expect(contact?.["email"]).toBe("grace@acme.test");
    expect(contact?.["iban"]).toBe("DE12345");
    expect(isPiiCiphertext(contact?.["email"])).toBe(false);
  });

  test('access.read map where every rule is "all" (unrestricted) does NOT trigger the strip path', async () => {
    const [row] = (await enrichWithReferences(
      [{ id: "l1", unrestrictedContact: UNRESTRICTED }],
      leadEntity,
      resolve,
      dbA,
      viewer,
    )) as EagerloadedRow[];
    const unrestricted = single(row, "unrestrictedContact");

    expect(unrestricted).toBeDefined();
    expect(unrestricted?.["name"]).toBe("Unrestricted");
    expect(unrestricted?.["email"]).toBe("unrestricted@acme.test");
  });

  test("ownership-scoped ref entity: the owner sees PII/encrypted fields decrypted", async () => {
    // The ownership path reads through the raw runner, which follows the dispatch scope a request would carry.
    const [row] = (await runInRowLevelSecurityScope(tenantRowLevelSecurityScope(tenantA), () =>
      enrichWithReferences(
        [{ id: "l1", ownedContact: OWNED }],
        leadEntity,
        resolve,
        dbA,
        viewerFor(ownerUser),
      ),
    )) as EagerloadedRow[];
    const owned = single(row, "ownedContact");

    expect(owned?.["name"]).toBe("Owned Grace");
    expect(owned?.["email"]).toBe("owned-grace@acme.test");
    expect(owned?.["iban"]).toBe("DE99999");
  });

  test("ownership-scoped ref entity: multi-word fields come back camelCase, decrypted, without blind-index columns", async () => {
    const [row] = (await runInRowLevelSecurityScope(tenantRowLevelSecurityScope(tenantA), () =>
      enrichWithReferences(
        [{ id: "l1", ownedContact: OWNED }],
        leadEntity,
        resolve,
        dbA,
        viewerFor(ownerUser),
      ),
    )) as EagerloadedRow[];
    const owned = single(row, "ownedContact");

    expect(owned?.["workEmail"]).toBe("work@acme.test");
    expect(Object.keys(owned ?? {}).filter((key) => key.includes("_"))).toEqual([]);
    expect(Object.keys(owned ?? {}).filter((key) => /bidx/i.test(key))).toEqual([]);
  });

  test("ownership-scoped ref entity: a non-owner gets no ref at all", async () => {
    const [row] = (await enrichWithReferences(
      [{ id: "l1", ownedContact: OWNED }],
      leadEntity,
      resolve,
      dbA,
      viewerFor(otherUser),
    )) as EagerloadedRow[];

    expect(single(row, "ownedContact")).toBeUndefined();
  });

  test("malformed ref value is ignored instead of failing the whole lookup", async () => {
    const row = await enrichA({ id: "p1", tags: [A1, "not-a-uuid"] });
    expect(many(row, "tags")?.map((t) => t["name"])).toEqual(["Ada"]);
  });

  test("a row with a broken envelope is dropped, a sibling row's good ref still resolves in the same batch", async () => {
    const [goodRow, brokenRow] = (await enrichWithReferences(
      [
        { id: "l1", contact: CX },
        { id: "l2", contact: BROKEN },
      ],
      leadEntity,
      resolve,
      dbA,
      viewer,
    )) as EagerloadedRow[];

    expect(single(goodRow, "contact")?.["email"]).toBe("grace@acme.test");
    expect(single(brokenRow, "contact")).toBeUndefined();
  });

  describe("referenced rows of the same subject", () => {
    const ids = [generateId(), generateId(), generateId()];

    beforeAll(async () => {
      const rows = await Promise.all(
        ids.map((id) =>
          encryptPiiFieldValues(
            { id, tenantId: tenantA, name: id, email: `${id}@acme.test` },
            unrestrictedContactEntity,
            ["email"],
            kms,
            { requestId: "test" },
            { entityName: "unrestricted-contact" },
          ),
        ),
      );
      await seedRows(stack.db, unrestrictedContactTable, rows, {
        projectionOnly: "fixture plants a projection row without its event",
      });
    });

    async function referencedEmails(): Promise<unknown[]> {
      const rows = (await enrichWithReferences(
        ids.map((id) => ({ id, unrestrictedContact: id })),
        leadEntity,
        resolve,
        dbA,
        viewer,
      )) as EagerloadedRow[];
      return rows.map((row) => single(row, "unrestrictedContact")?.["email"]);
    }

    test("share one key lookup", async () => {
      const getKey = spyOn(kms, "getKey");
      try {
        expect(await referencedEmails()).toEqual(ids.map((id) => `${id}@acme.test`));
        expect(getKey).toHaveBeenCalledTimes(1);
      } finally {
        getKey.mockRestore();
      }
    });

    test("a failed lookup drops one row, the next row asks again", async () => {
      const getKey = spyOn(kms, "getKey").mockRejectedValueOnce(new Error("connection lost"));
      try {
        const emails = await referencedEmails();
        expect(emails.filter((email) => email === undefined)).toHaveLength(1);
        expect(getKey).toHaveBeenCalledTimes(2);
      } finally {
        getKey.mockRestore();
      }
    });
  });
});

describe("eager-loaded refs over HTTP: compound fields have the detail shape", () => {
  const vehicleEntity = createEntity({
    name: "vehicle",
    table: "el_vehicles",
    fields: {
      label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
      price: createMoneyField(),
      listedAt: createLocatedTimestampField(),
      purchasePrice: createMoneyField({ access: { read: ["SystemAdmin"] } }),
    },
  });
  const inquiryEntity = createEntity({
    name: "inquiry",
    table: "el_inquiries",
    fields: {
      title: createTextField({ required: true, personal: false, reason: "test_fixture" }),
      vehicle: { type: "reference", entity: "vehicle" },
    },
  });
  const crudAccess = {
    write: { access: { roles: ["Admin"] } },
    read: { access: { roles: ["Admin"] } },
  };
  const feature = defineFeature("el", (r) => {
    r.crud(vehicleEntity, crudAccess);
    r.crud(inquiryEntity, crudAccess);
  });
  const admin = TestUsers.admin;
  let httpStack: TestStack;

  beforeAll(async () => {
    httpStack = await setupTestStack({ features: [feature] });
  });

  afterAll(async () => {
    await httpStack.cleanup();
  });

  test("money and located timestamp in _refs equal the referenced detail, an unreadable money field is absent", async () => {
    const { id: vehicleId } = await httpStack.http.writeOk<{ id: string }>(
      "el:write:vehicle:create",
      {
        label: "Roadster",
        price: { amount: 1_890_000, currency: "EUR" },
        listedAt: { at: "2026-01-02T03:04:05", tz: "Europe/Berlin" },
        purchasePrice: { amount: 1_500_000, currency: "CHF" },
      },
      admin,
    );
    await httpStack.http.writeOk(
      "el:write:inquiry:create",
      { title: "Test drive", vehicle: vehicleId },
      admin,
    );

    const detail = await httpStack.http.queryOk<Record<string, unknown>>(
      "el:query:vehicle:detail",
      { id: vehicleId },
      admin,
    );
    const list = await httpStack.http.queryOk<{ rows: EagerloadedRow[] }>(
      "el:query:inquiry:list",
      { limit: 10 },
      admin,
    );
    const vehicle = single(list.rows[0], "vehicle");

    expect(detail["price"]).toEqual({ amount: 1_890_000, currency: "EUR" });
    expect(vehicle?.["price"]).toEqual(detail["price"]);
    expect(vehicle?.["listedAt"]).toEqual(detail["listedAt"]);
    expect(Object.keys(vehicle ?? {}).sort()).toEqual(Object.keys(detail).sort());
    expect(vehicle).not.toHaveProperty("priceCurrency");
    expect(vehicle).not.toHaveProperty("purchasePrice");
    expect(vehicle).not.toHaveProperty("purchasePriceCurrency");

    // In-process, before any HTTP serializer: a handler result carrying _refs goes through JSON.stringify as is.
    const [inProcess] = (await enrichWithReferences(
      [{ id: "i1", vehicle: vehicleId }],
      inquiryEntity,
      (name) => (name === "vehicle" ? vehicleEntity : undefined),
      createTenantDb({ db: httpStack.db, tenantId: admin.tenantId, mode: "tenant" }),
      viewerFor(admin),
    )) as EagerloadedRow[];
    const inProcessVehicle = single(inProcess, "vehicle");
    expect(inProcessVehicle?.["price"]).toEqual(detail["price"]);
    expect(JSON.parse(JSON.stringify(inProcessVehicle))).toEqual(vehicle ?? {});
  });
});
