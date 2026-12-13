// user-data hook integration tests.
//
// Explicit checks:
//   - all data included (the export bundle contains the user profile and fileRefs)
//   - PII check in the data (forget anonymizes email/displayName, and the export
//     bundle excludes passwordHash/roles)
//   - exports and deadlines: no data remains after the deletion period (forget
//     with strategy=delete removes PII; the deadline expiry itself runs in the
//     cleanup cron pipeline)
//   - cross-data matrix (cross-tenant isolation: Tenant A's fileRef forget does
//     not affect Tenant B's files)

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";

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
import { deleteRowViaEventStore, seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createDataRetentionFeature } from "../../data-retention/index.ts";
import { createFileFoundationFeature } from "../../file-foundation/index.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import {
  createUserFeature,
  USER_ANONYMIZED_DISPLAY_NAME,
  USER_DELETED_DISPLAY_NAME,
  USER_STATUS,
  userEntity,
  userTable,
} from "../../user/index.ts";
import { createUserDataRightsFeature } from "../../user-data-rights/index.ts";
import { createUserDataRightsDefaultsFeature } from "../feature.ts";
import { fileRefDeleteHook, fileRefExportHook, userDeleteHook, userExportHook } from "../index.ts";

let stack: TestStack;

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
  createDataRetentionFeature(),
  createComplianceProfilesFeature(),
  createAuthFoundationFeature(),
  createSessionsFeature(),
  createUserDataRightsFeature(),
  createUserDataRightsDefaultsFeature(),
  vehicleFeature,
];

beforeAll(async () => {
  stack = await setupTestStack({ features });

  // Migrate userEntity through the framework helper because it knows about softDelete and
  // the automatic tenant_id column; manual CREATE would conflict with
  // Drizzle-generated queries.
  await unsafeCreateEntityTable(stack.db, userEntity);

  // file_refs is now the buildEntityTable-driven fileRef entity, including softDelete
  // columns (is_deleted/deleted_at/deleted_by_id). Push the real entity table instead
  // of using hand-written CREATE so the hooks' is_deleted filter applies.
  await unsafePushTables(stack.db, { fileRefsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

const TENANT_A = "00000000-0000-4000-8000-00000000000a";
const TENANT_B = "00000000-0000-4000-8000-00000000000b";

// file_refs.id is a UUID, so the helper builds counter-based UUIDs to keep tests
// deterministic.
function uuid(suffix: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${suffix.toString(16).padStart(12, "0")}`;
}

async function seedUser(id: string, overrides: Record<string, unknown> = {}): Promise<void> {
  // Drizzle inserts use the schema, including the framework-managed tenantId column.
  // Although the user entity is tenant-agnostic in the domain, the database schema
  // adds tenant_id automatically; tests therefore use SYSTEM_TENANT_ID for user rows.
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

async function seedFileRef(
  id: string,
  tenantId: string,
  insertedById: string | null,
  fileName: string,
): Promise<void> {
  await asRawClient(stack.db).unsafe(
    `
    INSERT INTO file_refs (id, tenant_id, storage_key, file_name, mime_type, size, inserted_by_id)
    VALUES ($1, $2, $3, $4, 'application/pdf', 1024, $5)
    ON CONFLICT (id) DO NOTHING
  `,
    [id, tenantId, `storage/${id}`, fileName, insertedById],
  );
}

// Seeds a fileRef attached to an entity/field, for testing the
// per-row PII-vs-business-data decision in fileRefDeleteHook.
async function seedFileRefWithField(
  id: string,
  tenantId: string,
  insertedById: string,
  entityType: string | null,
  fieldName: string | null,
  fileName: string,
  isBound = entityType !== null,
): Promise<void> {
  await asRawClient(stack.db).unsafe(
    `
    INSERT INTO file_refs (id, tenant_id, storage_key, file_name, mime_type, size, entity_type, entity_id, field_name, inserted_by_id)
    VALUES ($1, $2, $3, $4, 'image/jpeg', 1024, $5, $6, $7, $8)
    ON CONFLICT (id) DO NOTHING
  `,
    [
      id,
      tenantId,
      `storage/${id}`,
      fileName,
      entityType,
      isBound ? "1" : null,
      fieldName,
      insertedById,
    ],
  );
}

async function fetchUser(id: string) {
  const result = await asRawClient(stack.db).unsafe(
    `
    SELECT id, email, display_name, password_hash, status, deleted_at
    FROM read_users WHERE id = $1
  `,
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

async function fetchFileRefs(tenantId: string, insertedById?: string | null) {
  const result =
    insertedById === undefined
      ? await asRawClient(stack.db).unsafe(`SELECT * FROM file_refs WHERE tenant_id = $1`, [
          tenantId,
        ])
      : insertedById === null
        ? await asRawClient(stack.db).unsafe(
            `SELECT * FROM file_refs WHERE tenant_id = $1 AND inserted_by_id IS NULL`,
            [tenantId],
          )
        : await asRawClient(stack.db).unsafe(
            `SELECT * FROM file_refs WHERE tenant_id = $1 AND inserted_by_id = $2`,
            [tenantId, insertedById],
          );
  // biome-ignore lint/suspicious/noExplicitAny: drizzle execute typing
  return (result as any).rows ?? result;
}

describe("user-data-rights-defaults :: feature loads", () => {
  test("Boot is clean (5 features in the requires-Chain)", () => {
    expect(stack).toBeDefined();
  });
});

describe("S2.H1 :: userExportHook", () => {
  test("returns profile JSON without passwordHash + roles (PII check)", async () => {
    await seedUser(uuid(1001), { displayName: "Marc" });

    const result = await userExportHook({
      db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
      registry: stack.registry,
      tenantId: TENANT_A,
      userId: uuid(1001),
    });

    expect(result).toBeDefined();
    expect(result?.entity).toBe("user");
    expect(result?.rows).toHaveLength(1);
    const profile = result?.rows[0];
    expect(String(profile?.["email"])).toContain("@example.com");
    expect(profile?.["displayName"]).toBe("Marc");
    expect(profile?.["locale"]).toBe("de");
    // PII-Check: KEINE passwordHash + roles im Bundle
    expect(profile?.["passwordHash"]).toBeUndefined();
    expect(profile?.["roles"]).toBeUndefined();
    expect(profile?.["status"]).toBeUndefined();
  });

  test("returns null when user does not exist", async () => {
    const result = await userExportHook({
      db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
      registry: stack.registry,
      tenantId: TENANT_A,
      userId: uuid(1002),
    });
    expect(result).toBeNull();
  });
});

describe("S2.H1 :: userDeleteHook", () => {
  test('strategy="delete" → softDelete + email/displayName anonymisiert + status=deleted', async () => {
    await seedUser(uuid(1003));

    await userDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId: uuid(1003),
      },
      "delete",
    );

    const row = await fetchUser(uuid(1003));
    expect(row).not.toBeNull();
    if (!row) throw new Error("row should exist");
    expect(row.email).toContain("anonymized.invalid"); // PII raus
    expect(row.email).not.toContain("@example.com"); // urspruengliche email weg
    expect(row.display_name).toBe(USER_DELETED_DISPLAY_NAME);
    expect(row.password_hash).toBeNull();
    expect(row.status).toBe(USER_STATUS.Deleted);
    expect(row.deleted_at).not.toBeNull(); // softDelete-Timestamp gesetzt
  });

  test('strategy="anonymize" → email/displayName anonymized but status remains active', async () => {
    await seedUser(uuid(1004));

    await userDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId: uuid(1004),
      },
      "anonymize",
    );

    const row = await fetchUser(uuid(1004));
    if (!row) throw new Error("row should exist");
    expect(row.email).toContain("anonymized.invalid");
    expect(row.display_name).toBe(USER_ANONYMIZED_DISPLAY_NAME);
    expect(row.status).toBe(USER_STATUS.Active); // not flipped to deleted
    expect(row.deleted_at).toBeNull(); // no soft delete
  });

  for (const strategy of ["delete", "anonymize"] as const) {
    test(`strategy="${strategy}" reaches a soft-deleted account`, async () => {
      const id = uuid(strategy === "delete" ? 1006 : 1007);
      await seedUser(id);
      await deleteRowViaEventStore(
        stack.db,
        { table: userTable, entity: userEntity, entityName: "user" },
        { id },
      );

      await userDeleteHook(
        {
          db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
          registry: stack.registry,
          tenantId: TENANT_A,
          userId: id,
        },
        strategy,
      );

      const row = await fetchUser(id);
      expect(row?.email).toContain("anonymized.invalid");
    });
  }

  test("idempotent: second delete call does not crash and state remains correctly deleted", async () => {
    await seedUser(uuid(1005));

    await userDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId: uuid(1005),
      },
      "delete",
    );
    const afterFirst = await fetchUser(uuid(1005));
    if (!afterFirst) throw new Error("user should exist after first delete");

    // The second call must not throw.
    await expect(
      userDeleteHook(
        {
          db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
          registry: stack.registry,
          tenantId: TENANT_A,
          userId: uuid(1005),
        },
        "delete",
      ),
    ).resolves.toBeUndefined();

    // Verify idempotence: the row remains deleted, with no status reset or change to
    // anonymized values.
    const afterSecond = await fetchUser(uuid(1005));
    if (!afterSecond) throw new Error("user should exist after second delete");
    expect(afterSecond.status).toBe(USER_STATUS.Deleted);
    expect(afterSecond.display_name).toBe(USER_DELETED_DISPLAY_NAME);
    expect(afterSecond.password_hash).toBeNull();
    expect(afterSecond.email).toBe(afterFirst.email); // The value is unchanged rather than anonymized again
  });
});

describe("S2.H2 :: fileRefExportHook", () => {
  test("returns FileRef metadata + signed-URL list for ZIP creation", async () => {
    await seedFileRef(uuid(101), TENANT_A, "user-files-1", "lebenslauf.pdf");
    await seedFileRef(uuid(102), TENANT_A, "user-files-1", "anschreiben.pdf");

    const result = await fileRefExportHook({
      db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
      registry: stack.registry,
      tenantId: TENANT_A,
      userId: "user-files-1",
    });

    expect(result?.entity).toBe("fileRef");
    expect(result?.rows).toHaveLength(2);
    expect(result?.fileRefs).toHaveLength(2);
    const names = result?.fileRefs?.map((f) => f.fileName).sort();
    expect(names).toEqual(["anschreiben.pdf", "lebenslauf.pdf"]);
  });

  test("returns null when user has no files", async () => {
    const result = await fileRefExportHook({
      db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
      registry: stack.registry,
      tenantId: TENANT_A,
      userId: "ghost-user-no-files",
    });
    expect(result).toBeNull();
  });
});

describe("S2.H2 :: fileRefDeleteHook", () => {
  test('strategy="delete" → FileRef rows for the user in the tenant are removed', async () => {
    await seedFileRef(uuid(201), TENANT_A, "user-delete-files", "f1.pdf");
    await seedFileRef(uuid(202), TENANT_A, "user-delete-files", "f2.pdf");

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId: "user-delete-files",
      },
      "delete",
    );

    const remaining = await fetchFileRefs(TENANT_A, "user-delete-files");
    expect(remaining).toHaveLength(0);
  });

  test('strategy="anonymize" → insertedById=null, Files bleiben', async () => {
    await seedFileRef(uuid(203), TENANT_A, "user-anon-files", "shared.pdf");

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId: "user-anon-files",
      },
      "anonymize",
    );

    const ownedAfter = await fetchFileRefs(TENANT_A, "user-anon-files");
    expect(ownedAfter).toHaveLength(0); // No rows remain associated with insertedById=user
    const anonymized = await fetchFileRefs(TENANT_A, null);
    const file = anonymized.find((f: { id: string }) => f.id === uuid(203));
    expect(file).toBeDefined();
    expect(file.inserted_by_id).toBeNull();
  });

  test("Cross-tenant isolation: Tenant A's Forget does not affect Tenant B's files (explicit user)", async () => {
    await seedFileRef(uuid(301), TENANT_A, "shared-user", "tenantA.pdf");
    await seedFileRef(uuid(302), TENANT_B, "shared-user", "tenantB.pdf");

    // Delete only Tenant A's files for "shared-user"
    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId: "shared-user",
      },
      "delete",
    );

    const aRemaining = await fetchFileRefs(TENANT_A, "shared-user");
    const bRemaining = await fetchFileRefs(TENANT_B, "shared-user");

    expect(aRemaining).toHaveLength(0); // Tenant A: weg
    expect(bRemaining).toHaveLength(1); // Tenant B: unangetastet
    expect(bRemaining[0]?.file_name).toBe("tenantB.pdf");
  });

  test("idempotent: second delete call does not crash and database state remains at 0 files", async () => {
    await seedFileRef(uuid(401), TENANT_A, "user-idem-files", "f.pdf");

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId: "user-idem-files",
      },
      "delete",
    );
    const afterFirst = await fetchFileRefs(TENANT_A, "user-idem-files");
    expect(afterFirst).toHaveLength(0);

    // The second call must not throw, and the database must still contain zero files.
    await expect(
      fileRefDeleteHook(
        {
          db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
          registry: stack.registry,
          tenantId: TENANT_A,
          userId: "user-idem-files",
        },
        "delete",
      ),
    ).resolves.toBeUndefined();
    const afterSecond = await fetchFileRefs(TENANT_A, "user-idem-files");
    expect(afterSecond).toHaveLength(0);
  });
});

describe("fileRefDeleteHook — per-row PII decision", () => {
  test('strategy="delete" — field explicitly non-personal (dealer business data): binary + row survive, insertedById=null', async () => {
    const userId = "user-dealer-photo";
    await seedFileRefWithField(
      uuid(601),
      TENANT_A,
      userId,
      "vehicle",
      "dealerPhoto",
      "vehicle-front.jpg",
    );

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId,
      },
      "delete",
    );

    const ownedAfter = await fetchFileRefs(TENANT_A, userId);
    expect(ownedAfter).toHaveLength(0);
    const anonymized = await fetchFileRefs(TENANT_A, null);
    const row = anonymized.find((f: { id: string }) => f.id === uuid(601));
    expect(row).toBeDefined();
    expect(row.inserted_by_id).toBeNull();
  });

  for (const strategy of ["delete", "anonymize"] as const) {
    test(`strategy="${strategy}" — a trashed business file loses its uploader and stays trashed`, async () => {
      const userId = `user-trashed-photo-${strategy}`;
      const fileId = uuid(strategy === "delete" ? 621 : 622);
      await seedFileRefWithField(
        fileId,
        TENANT_A,
        userId,
        "vehicle",
        "dealerPhoto",
        "vehicle-trashed.jpg",
      );
      await deleteRowViaEventStore(
        stack.db,
        { table: fileRefsTable, entity: fileRefEntity, entityName: "fileRef" },
        { id: fileId },
        { tenantId: TENANT_A },
      );

      await fileRefDeleteHook(
        {
          db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
          registry: stack.registry,
          tenantId: TENANT_A,
          userId,
        },
        strategy,
      );

      const [row] = await asRawClient(stack.db).unsafe(
        `SELECT inserted_by_id, is_deleted FROM file_refs WHERE id = $1`,
        [fileId],
      );
      expect(row).toEqual({ inserted_by_id: null, is_deleted: true });
    });
  }

  test('strategy="delete" — field marked personal (self): binary + row are gone', async () => {
    const userId = "user-driver-selfie";
    await seedFileRefWithField(
      uuid(602),
      TENANT_A,
      userId,
      "vehicle",
      "driverSelfie",
      "selfie.jpg",
    );

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId,
      },
      "delete",
    );

    const remaining = await fetchFileRefs(TENANT_A);
    expect(remaining.find((f: { id: string }) => f.id === uuid(602))).toBeUndefined();
  });

  test('strategy="delete" — unattached upload (entityType/fieldName both null): hard-deleted', async () => {
    const userId = "user-unattached-hard";
    await seedFileRefWithField(uuid(603), TENANT_A, userId, null, null, "loose-file.pdf");

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId,
      },
      "delete",
    );

    const remaining = await fetchFileRefs(TENANT_A);
    expect(remaining.find((f: { id: string }) => f.id === uuid(603))).toBeUndefined();
  });

  test('strategy="delete" — pending upload of an actionForm files field: hard-deleted', async () => {
    const userId = "user-pending-form-upload";
    await seedFileRefWithField(
      uuid(620),
      TENANT_A,
      userId,
      "test-vehicle-file-fields:screen:intake-form",
      "attachments",
      "beleg.pdf",
      false,
    );

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId,
      },
      "delete",
    );

    const remaining = await fetchFileRefs(TENANT_A);
    expect(remaining.find((f: { id: string }) => f.id === uuid(620))).toBeUndefined();
  });

  test('strategy="delete" — field exists but carries no annotation: anonymized, not hard-deleted', async () => {
    const userId = "user-unannotated-field";
    await seedFileRefWithField(uuid(604), TENANT_A, userId, "vehicle", "unannotatedDoc", "doc.pdf");

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId,
      },
      "delete",
    );

    const ownedAfter = await fetchFileRefs(TENANT_A, userId);
    expect(ownedAfter).toHaveLength(0);
    const anonymized = await fetchFileRefs(TENANT_A, null);
    const row = anonymized.find((f: { id: string }) => f.id === uuid(604));
    expect(row).toBeDefined();
    expect(row.inserted_by_id).toBeNull();
  });

  test('strategy="delete" — entityType not resolvable in the registry: anonymized, never a silent hard-delete', async () => {
    const userId = "user-unresolvable-entity";
    await seedFileRefWithField(
      uuid(605),
      TENANT_A,
      userId,
      "no-such-entity",
      "somefield",
      "orphaned.pdf",
    );

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId,
      },
      "delete",
    );

    const ownedAfter = await fetchFileRefs(TENANT_A, userId);
    expect(ownedAfter).toHaveLength(0);
    const anonymized = await fetchFileRefs(TENANT_A, null);
    const row = anonymized.find((f: { id: string }) => f.id === uuid(605));
    expect(row).toBeDefined();
    expect(row.inserted_by_id).toBeNull();
  });
});

describe("S2.H2 :: fileRefDeleteHook — remaining personal-annotation branches", () => {
  async function forgetUser(userId: string): Promise<void> {
    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId,
      },
      "delete",
    );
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

  test("userOwned field (personal: { of: <ownerField> }): hard-deleted", async () => {
    const userId = "user-owned-photo";
    await seedFileRefWithField(uuid(611), TENANT_A, userId, "vehicle", "ownerPhoto", "owner.jpg");
    await forgetUser(userId);
    await expectHardDeleted(uuid(611));
  });

  test('recordOwned field (personal: { of: "id" }): hard-deleted', async () => {
    const userId = "user-record-owned-photo";
    await seedFileRefWithField(uuid(612), TENANT_A, userId, "vehicle", "recordPhoto", "rec.jpg");
    await forgetUser(userId);
    await expectHardDeleted(uuid(612));
  });

  test('tenantOwned field (personal: "tenant"): row survives, only the uploader link is severed', async () => {
    const userId = "user-tenant-logo";
    await seedFileRefWithField(uuid(613), TENANT_A, userId, "vehicle", "tenantLogo", "logo.png");
    await forgetUser(userId);
    await expectSevered(uuid(613), userId);
  });

  test('subjectRef field (personal: "ref"): row survives, only the uploader link is severed', async () => {
    const userId = "user-subject-ref-photo";
    await seedFileRefWithField(uuid(614), TENANT_A, userId, "vehicle", "subjectPhoto", "ref.jpg");
    await forgetUser(userId);
    await expectSevered(uuid(614), userId);
  });

  test("legacy row with entityType set but fieldName null: anonymized, never hard-deleted", async () => {
    const userId = "user-legacy-no-field";
    await seedFileRefWithField(uuid(615), TENANT_A, userId, "vehicle", null, "legacy-a.pdf");
    await forgetUser(userId);
    await expectSevered(uuid(615), userId);
  });

  test("legacy row with fieldName set but entityType null: anonymized, never hard-deleted", async () => {
    const userId = "user-legacy-no-entity";
    await seedFileRefWithField(uuid(616), TENANT_A, userId, null, "dealerPhoto", "legacy-b.pdf");
    await forgetUser(userId);
    await expectSevered(uuid(616), userId);
  });
});

describe("fileRefDeleteHook — GDPR derivatives survive forget", () => {
  async function seedFileRefWithKey(
    id: string,
    tenantId: string,
    insertedById: string,
    storageKey: string,
  ): Promise<void> {
    await asRawClient(stack.db).unsafe(
      `
      INSERT INTO file_refs (id, tenant_id, storage_key, file_name, mime_type, size, inserted_by_id)
      VALUES ($1, $2, $3, 'photo.jpg', 'image/jpeg', 2048, $4)
      ON CONFLICT (id) DO NOTHING
    `,
      [id, tenantId, storageKey, insertedById],
    );
  }

  test('strategy="delete" removes the original AND its derivatives, but spares an unrelated same-prefix sibling', async () => {
    const userId = "user-derivatives-files";
    const originalKey = `derivatives-test/${uuid(501)}.jpg`;
    const derivedKey = deriveKey(originalKey, variantSuffix("thumb", { maxEdge: 256 }));
    // Same base as originalKey (only the extension differs) — a plain
    // prefix-delete would sweep this up too; the grammar-anchored filter
    // must not.
    const siblingKey = `derivatives-test/${uuid(501)}.png`;

    const provider = createInMemoryFileProvider();
    await provider.write(originalKey, new Uint8Array([1]));
    await provider.write(derivedKey, new Uint8Array([2]));
    await provider.write(siblingKey, new Uint8Array([3]));

    await seedFileRefWithKey(uuid(501), TENANT_A, userId, originalKey);

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId,
        buildStorageProvider: async () => provider,
      },
      "delete",
    );

    expect(await provider.exists(originalKey)).toBe(false);
    expect(await provider.exists(derivedKey)).toBe(false);
    expect(await provider.exists(siblingKey)).toBe(true);

    const remaining = await fetchFileRefs(TENANT_A, userId);
    expect(remaining).toHaveLength(0);
  });

  test('strategy="anonymize" leaves original AND derivative binaries untouched', async () => {
    const userId = "user-anon-derivatives-files";
    const originalKey = `derivatives-test/${uuid(502)}.jpg`;
    const derivedKey = deriveKey(originalKey, variantSuffix("card", { maxEdge: 1024 }));

    const provider = createInMemoryFileProvider();
    await provider.write(originalKey, new Uint8Array([1]));
    await provider.write(derivedKey, new Uint8Array([2]));

    await seedFileRefWithKey(uuid(502), TENANT_A, userId, originalKey);

    await fileRefDeleteHook(
      {
        db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
        registry: stack.registry,
        tenantId: TENANT_A,
        userId,
        buildStorageProvider: async () => provider,
      },
      "anonymize",
    );

    expect(await provider.exists(originalKey)).toBe(true);
    expect(await provider.exists(derivedKey)).toBe(true);
  });

  test("a provider.list() failure (e.g. missing s3:ListBucket) throws a wrapped, actionable error instead of a raw provider error", async () => {
    const userId = "user-list-fails-derivatives";
    const originalKey = `derivatives-test/${uuid(503)}.jpg`;

    const base = createInMemoryFileProvider();
    await base.write(originalKey, new Uint8Array([1]));
    const provider = {
      ...base,
      list: async () => {
        throw new Error("AccessDenied");
      },
    };

    await seedFileRefWithKey(uuid(503), TENANT_A, userId, originalKey);

    await expect(
      fileRefDeleteHook(
        {
          db: createTenantDb({ db: stack.db, tenantId: TENANT_A, mode: "tenant" }),
          registry: stack.registry,
          tenantId: TENANT_A,
          userId,
          buildStorageProvider: async () => provider,
        },
        "delete",
      ),
    ).rejects.toThrow(/list permission/);
  });
});
