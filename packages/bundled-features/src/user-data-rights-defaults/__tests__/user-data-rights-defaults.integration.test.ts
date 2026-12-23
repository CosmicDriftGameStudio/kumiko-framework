// user-data hooks: export completeness, PII anonymization/removal and cross-tenant isolation.
// The retention deadline itself expires in the cleanup cron pipeline, not here.

import { describe, expect, test } from "bun:test";
import { asRawClient, createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { variantSuffix } from "@cosmicdrift/kumiko-framework/derivatives";
import {
  createEntity,
  createFileField,
  createFilesField,
  createImageField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  deriveKey,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import {
  deleteRowViaEventStore,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createFileFoundationFeature } from "../../file-foundation/index.ts";
import {
  createUserFeature,
  USER_ANONYMIZED_DISPLAY_NAME,
  USER_DELETED_DISPLAY_NAME,
  USER_STATUS,
  userEntity,
  userTable,
} from "../../user/index.ts";
import { createUserDataRightsDefaultsFeature } from "../feature.ts";
import { fileRefDeleteHook, fileRefExportHook, userDeleteHook, userExportHook } from "../index.ts";

// Fixture: a business entity with file fields covering the three
// field-annotation shapes fileRefDeleteHook must branch on — explicitly
// non-personal (dealer's own business data), personal (self), and no
// annotation at all (the conservative "no annotation" case) — plus the
// remaining personal shapes: userOwned (`of: <owner field>`) and recordOwned
// (`of: "id"`) hard-delete; tenantOwned and subjectRef only sever the link.
const vehicleEntity = createEntity({
  name: "vehicle",
  table: "test_vehicles",
  fields: {
    dealerPhoto: createImageField({
      personal: false,
      reason: "dealer_business_data_test_fixture",
    }),
    driverSelfie: createImageField({ personal: "self" }),
    unannotatedDoc: createFileField(),
    ownerId: createTextField({ personal: false, reason: "owner_id_test_fixture" }),
    ownerPhoto: createImageField({ personal: { of: "ownerId", whenAbsent: "tenant" } }),
    recordPhoto: createImageField({ personal: { of: "id" } }),
    tenantLogo: createImageField({ personal: "tenant" }),
    subjectPhoto: createImageField({ personal: "ref" }),
  },
});

const vehicleFeature = defineFeature("testVehicleFileFields", (r) => {
  r.entity(vehicleEntity);
  r.writeHandler({
    name: "submit-intake",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async () => ({ isSuccess: true as const, data: {} }),
  });
  r.screen({
    id: "intake-form",
    type: "actionForm",
    dormant: true,
    handler: "test-vehicle-file-fields:write:submit-intake",
    fields: { attachments: createFilesField() },
    layout: { sections: [{ fields: ["attachments"] }] },
  });
});

// The vehicle fixture's image/file fields make server.ts's boot guard require
// a mounted file-storage provider (registryDeclaresFileFields). The hook
// tests below never resolve a provider through the registry — each passes
// its own `buildStorageProvider` directly — so this one only exists to
// satisfy that boot check.
const bootGuardFileProvider = createInMemoryFileProvider();
const testFileProviderFeature = defineFeature("testFileProviderBootGuard", (r) => {
  r.requires({ features: ["file-foundation"] });
  r.applyExtension({
    name: "fileProvider",
    entity: "test",
    build: async () => bootGuardFileProvider,
  });
});

const features = [
  createUserFeature(),
  createConfigFeature(),
  createFilesFeature(),
  createFileFoundationFeature(),
  testFileProviderFeature,
  ...userDataRightsFeatures(),
  createUserDataRightsDefaultsFeature(),
  vehicleFeature,
];

const stack = setupTestStackForSuite(() => ({ features }));

const TENANT_A = "00000000-0000-4000-8000-00000000000a";
const TENANT_B = "00000000-0000-4000-8000-00000000000b";

// file_refs.id is a UUID; counter-based ids keep the tests deterministic.
function uuid(suffix: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${suffix.toString(16).padStart(12, "0")}`;
}

// The user entity is tenant-agnostic, but its table still gets the framework's tenant_id.
async function seedUser(id: string, overrides: Record<string, unknown> = {}): Promise<void> {
  await seedRowViaEventStore(stack.db, userTable, {
    id,
    email: `user-${id}@example.com`,
    passwordHash: "hashed-password",
    displayName: `User ${id}`,
    locale: "de",
    emailVerified: true,
    roles: '["Member"]',
    status: USER_STATUS.Active,
    ...overrides,
  });
}

type SeedFile = {
  readonly tenantId?: string;
  readonly fileName?: string;
  readonly entityType?: string | null;
  readonly fieldName?: string | null;
  readonly isBound?: boolean;
  readonly storageKey?: string;
};

async function seedFileRef(id: string, userId: string, file: SeedFile = {}): Promise<void> {
  const { tenantId = TENANT_A, fileName = "f.pdf", entityType = null, fieldName = null } = file;
  const { isBound = entityType !== null, storageKey = `storage/${id}` } = file;
  const entityId = isBound ? "1" : null;
  await asRawClient(stack.db).unsafe(
    `INSERT INTO file_refs (id, tenant_id, storage_key, file_name, mime_type, size,
       entity_type, entity_id, field_name, inserted_by_id)
     VALUES ($1, $2, $3, $4, 'image/jpeg', 1024, $5, $6, $7, $8)
     ON CONFLICT (id) DO NOTHING`,
    [id, tenantId, storageKey, fileName, entityType, entityId, fieldName, userId],
  );
}

async function fetchUser(id: string) {
  const result = await asRawClient(stack.db).unsafe(
    `SELECT id, email, display_name, password_hash, status, deleted_at
     FROM read_users WHERE id = $1`,
    [id],
  );
  // biome-ignore lint/suspicious/noExplicitAny: drizzle execute returns any-typed array
  const rows = ((result as any).rows ?? result) as Array<{
    id: string;
    email: string;
    display_name: string;
    password_hash: string | null;
    status: string;
    deleted_at: string | null;
  }>;
  return rows[0] ?? null;
}

// insertedById null selects the rows whose uploader link was severed.
async function fetchFileRefs(tenantId: string, insertedById?: string | null) {
  const select = `SELECT * FROM file_refs WHERE tenant_id = $1`;
  const [filter, params] =
    insertedById === undefined
      ? ["", [tenantId]]
      : insertedById === null
        ? [" AND inserted_by_id IS NULL", [tenantId]]
        : [" AND inserted_by_id = $2", [tenantId, insertedById]];
  const result = await asRawClient(stack.db).unsafe(select + filter, params);
  // biome-ignore lint/suspicious/noExplicitAny: drizzle execute typing
  return (result as any).rows ?? result;
}

function hookContext(userId: string) {
  return {
    db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
    registry: stack.registry,
    tenantId: TENANT_A,
    userId,
  };
}

function forgetFiles(userId: string, strategy: "delete" | "anonymize" = "delete") {
  return fileRefDeleteHook(hookContext(userId), strategy);
}

async function expectHardDeleted(id: string): Promise<void> {
  const remaining = await fetchFileRefs(TENANT_A);
  expect(remaining.find((f: { id: string }) => f.id === id)).toBeUndefined();
}

async function expectSevered(id: string, userId: string): Promise<void> {
  expect(await fetchFileRefs(TENANT_A, userId)).toHaveLength(0);
  const survivors = await fetchFileRefs(TENANT_A, null);
  const row = survivors.find((f: { id: string }) => f.id === id);
  expect(row).toBeDefined();
  expect(row.inserted_by_id).toBeNull();
}

describe("user-data-rights-defaults :: feature loads", () => {
  test("Boot is clean (5 features in the requires-Chain)", () => {
    expect(stack).toBeDefined();
  });
});

describe("S2.H1 :: userExportHook", () => {
  test("returns profile JSON without passwordHash + roles (PII check)", async () => {
    await seedUser(uuid(1001), { displayName: "Marc" });

    const result = await userExportHook(hookContext(uuid(1001)));

    expect(result?.entity).toBe("user");
    expect(result?.rows).toHaveLength(1);
    const profile = result?.rows[0];
    expect(profile).toMatchObject({ displayName: "Marc", locale: "de" });
    expect(String(profile?.["email"])).toContain("@example.com");
    expect(profile?.["passwordHash"]).toBeUndefined();
    expect(profile?.["roles"]).toBeUndefined();
    expect(profile?.["status"]).toBeUndefined();
  });

  test("returns null when user does not exist", async () => {
    expect(await userExportHook(hookContext(uuid(1002)))).toBeNull();
  });
});

describe("S2.H1 :: userDeleteHook", () => {
  test('strategy="delete" → softDelete + email/displayName anonymisiert + status=deleted', async () => {
    await seedUser(uuid(1003));

    await userDeleteHook(hookContext(uuid(1003)), "delete");

    const row = await fetchUser(uuid(1003));
    expect(row).toMatchObject({
      display_name: USER_DELETED_DISPLAY_NAME,
      password_hash: null,
      status: USER_STATUS.Deleted,
    });
    expect(row?.email).toContain("anonymized.invalid");
    expect(row?.email).not.toContain("@example.com");
    expect(row?.deleted_at).not.toBeNull();
  });

  test('strategy="anonymize" → email/displayName anonymized but status remains active', async () => {
    await seedUser(uuid(1004));

    await userDeleteHook(hookContext(uuid(1004)), "anonymize");

    const row = await fetchUser(uuid(1004));
    expect(row).toMatchObject({
      display_name: USER_ANONYMIZED_DISPLAY_NAME,
      status: USER_STATUS.Active,
      deleted_at: null,
    });
    expect(row?.email).toContain("anonymized.invalid");
  });

  test.each([
    ["delete", 1006],
    ["anonymize", 1007],
  ] as const)('strategy="%s" reaches a soft-deleted account', async (strategy, suffix) => {
    const id = uuid(suffix);
    await seedUser(id);
    await deleteRowViaEventStore(
      stack.db,
      { table: userTable, entity: userEntity, entityName: "user" },
      { id },
    );

    await userDeleteHook(hookContext(id), strategy);

    expect((await fetchUser(id))?.email).toContain("anonymized.invalid");
  });

  test("idempotent: second delete call does not crash and state remains correctly deleted", async () => {
    await seedUser(uuid(1005));
    await userDeleteHook(hookContext(uuid(1005)), "delete");
    const afterFirst = await fetchUser(uuid(1005));
    if (!afterFirst) throw new Error("user should exist after first delete");

    await expect(userDeleteHook(hookContext(uuid(1005)), "delete")).resolves.toBeUndefined();

    // Same email: the second call must not anonymize again.
    expect(await fetchUser(uuid(1005))).toMatchObject({
      status: USER_STATUS.Deleted,
      display_name: USER_DELETED_DISPLAY_NAME,
      password_hash: null,
      email: afterFirst.email,
    });
  });
});

describe("S2.H2 :: fileRefExportHook", () => {
  test("returns FileRef metadata + signed-URL list for ZIP creation", async () => {
    await seedFileRef(uuid(101), "user-files-1", { fileName: "lebenslauf.pdf" });
    await seedFileRef(uuid(102), "user-files-1", { fileName: "anschreiben.pdf" });

    const result = await fileRefExportHook(hookContext("user-files-1"));

    expect(result?.entity).toBe("fileRef");
    expect(result?.rows).toHaveLength(2);
    expect(result?.fileRefs).toHaveLength(2);
    const names = result?.fileRefs?.map((f) => f.fileName).sort();
    expect(names).toEqual(["anschreiben.pdf", "lebenslauf.pdf"]);
  });

  test("returns null when user has no files", async () => {
    expect(await fileRefExportHook(hookContext("ghost-user-no-files"))).toBeNull();
  });
});

describe("S2.H2 :: fileRefDeleteHook", () => {
  test('strategy="delete" → FileRef rows for the user in the tenant are removed', async () => {
    await seedFileRef(uuid(201), "user-delete-files");
    await seedFileRef(uuid(202), "user-delete-files");

    await forgetFiles("user-delete-files");

    expect(await fetchFileRefs(TENANT_A, "user-delete-files")).toHaveLength(0);
  });

  test('strategy="anonymize" → insertedById=null, Files bleiben', async () => {
    await seedFileRef(uuid(203), "user-anon-files");
    await forgetFiles("user-anon-files", "anonymize");
    await expectSevered(uuid(203), "user-anon-files");
  });

  test("Cross-tenant isolation: Tenant A's Forget does not affect Tenant B's files (explicit user)", async () => {
    await seedFileRef(uuid(301), "shared-user", { fileName: "tenantA.pdf" });
    await seedFileRef(uuid(302), "shared-user", { tenantId: TENANT_B, fileName: "tenantB.pdf" });

    await forgetFiles("shared-user");

    expect(await fetchFileRefs(TENANT_A, "shared-user")).toHaveLength(0);
    const bRemaining = await fetchFileRefs(TENANT_B, "shared-user");
    expect(bRemaining).toHaveLength(1);
    expect(bRemaining[0]?.file_name).toBe("tenantB.pdf");
  });

  test("idempotent: second delete call does not crash and database state remains at 0 files", async () => {
    await seedFileRef(uuid(401), "user-idem-files");
    await forgetFiles("user-idem-files");
    expect(await fetchFileRefs(TENANT_A, "user-idem-files")).toHaveLength(0);

    await expect(forgetFiles("user-idem-files")).resolves.toBeUndefined();
    expect(await fetchFileRefs(TENANT_A, "user-idem-files")).toHaveLength(0);
  });
});

describe("fileRefDeleteHook — per-row PII decision", () => {
  test.each([
    ["delete", 621],
    ["anonymize", 622],
  ] as const)(
    'strategy="%s" — a trashed business file loses its uploader and stays trashed',
    async (strategy, suffix) => {
      const userId = `user-trashed-photo-${strategy}`;
      const fileId = uuid(suffix);
      await seedFileRef(fileId, userId, { entityType: "vehicle", fieldName: "dealerPhoto" });
      await deleteRowViaEventStore(
        stack.db,
        { table: fileRefsTable, entity: fileRefEntity, entityName: "fileRef" },
        { id: fileId },
        { tenantId: TENANT_A },
      );

      await forgetFiles(userId, strategy);

      const [row] = await asRawClient(stack.db).unsafe(
        `SELECT inserted_by_id, is_deleted FROM file_refs WHERE id = $1`,
        [fileId],
      );
      expect(row).toEqual({ inserted_by_id: null, is_deleted: true });
    },
  );

  const intakeForm = "test-vehicle-file-fields:screen:intake-form";

  test.each<[string, number, SeedFile]>([
    ["field marked personal (self)", 602, { entityType: "vehicle", fieldName: "driverSelfie" }],
    ["unattached upload (entityType/fieldName both null)", 603, {}],
    [
      "pending upload of an actionForm files field",
      620,
      { entityType: intakeForm, fieldName: "attachments", isBound: false },
    ],
    ["userOwned field (of: <ownerField>)", 611, { entityType: "vehicle", fieldName: "ownerPhoto" }],
    ['recordOwned field (of: "id")', 612, { entityType: "vehicle", fieldName: "recordPhoto" }],
  ])('strategy="delete" — %s: binary + row are gone', async (_case, suffix, file) => {
    const userId = `user-hard-${suffix}`;
    await seedFileRef(uuid(suffix), userId, file);
    await forgetFiles(userId);
    await expectHardDeleted(uuid(suffix));
  });

  test.each<[string, number, SeedFile]>([
    [
      "field explicitly non-personal (dealer business data)",
      601,
      { entityType: "vehicle", fieldName: "dealerPhoto" },
    ],
    ["field without annotation", 604, { entityType: "vehicle", fieldName: "unannotatedDoc" }],
    [
      "entityType not resolvable in the registry",
      605,
      { entityType: "no-such-entity", fieldName: "somefield" },
    ],
    [
      'tenantOwned field (personal: "tenant")',
      613,
      { entityType: "vehicle", fieldName: "tenantLogo" },
    ],
    [
      'subjectRef field (personal: "ref")',
      614,
      { entityType: "vehicle", fieldName: "subjectPhoto" },
    ],
    ["legacy row with entityType but fieldName null", 615, { entityType: "vehicle" }],
    ["legacy row with fieldName but entityType null", 616, { fieldName: "dealerPhoto" }],
  ])('strategy="delete" — %s: row survives, uploader severed', async (_case, suffix, file) => {
    const userId = `user-severed-${suffix}`;
    await seedFileRef(uuid(suffix), userId, file);
    await forgetFiles(userId);
    await expectSevered(uuid(suffix), userId);
  });
});

describe("fileRefDeleteHook — GDPR derivatives survive forget", () => {
  async function seedStoredFile(suffix: number, userId: string, extraKeys: string[] = []) {
    const originalKey = `derivatives-test/${uuid(suffix)}.jpg`;
    const provider = createInMemoryFileProvider();
    for (const key of [originalKey, ...extraKeys]) await provider.write(key, new Uint8Array([1]));
    await seedFileRef(uuid(suffix), userId, { storageKey: originalKey });
    return { originalKey, provider };
  }

  test('strategy="delete" removes the original AND its derivatives, but spares an unrelated same-prefix sibling', async () => {
    const userId = "user-derivatives-files";
    const derivedKey = deriveKey(
      `derivatives-test/${uuid(501)}.jpg`,
      variantSuffix("thumb", { maxEdge: 256 }),
    );
    // Only the extension differs: a plain prefix-delete would sweep this up too.
    const siblingKey = `derivatives-test/${uuid(501)}.png`;
    const { originalKey, provider } = await seedStoredFile(501, userId, [derivedKey, siblingKey]);

    await fileRefDeleteHook(
      { ...hookContext(userId), buildStorageProvider: async () => provider },
      "delete",
    );

    expect(await provider.exists(originalKey)).toBe(false);
    expect(await provider.exists(derivedKey)).toBe(false);
    expect(await provider.exists(siblingKey)).toBe(true);
    expect(await fetchFileRefs(TENANT_A, userId)).toHaveLength(0);
  });

  test('strategy="anonymize" leaves original AND derivative binaries untouched', async () => {
    const userId = "user-anon-derivatives-files";
    const derivedKey = deriveKey(
      `derivatives-test/${uuid(502)}.jpg`,
      variantSuffix("card", { maxEdge: 1024 }),
    );
    const { originalKey, provider } = await seedStoredFile(502, userId, [derivedKey]);

    await fileRefDeleteHook(
      { ...hookContext(userId), buildStorageProvider: async () => provider },
      "anonymize",
    );

    expect(await provider.exists(originalKey)).toBe(true);
    expect(await provider.exists(derivedKey)).toBe(true);
  });

  test("a provider.list() failure (e.g. missing s3:ListBucket) throws a wrapped, actionable error instead of a raw provider error", async () => {
    const userId = "user-list-fails-derivatives";
    const { provider } = await seedStoredFile(503, userId);
    const listDenied = {
      ...provider,
      list: async () => {
        throw new Error("AccessDenied");
      },
    };

    await expect(
      fileRefDeleteHook(
        { ...hookContext(userId), buildStorageProvider: async () => listDenied },
        "delete",
      ),
    ).rejects.toThrow(/list permission/);
  });
});
