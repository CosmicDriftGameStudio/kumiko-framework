import { beforeAll, describe, expect, test } from "bun:test";
import { asRawClient, createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  createTenantFileContext,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { systemTenantReadDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  runInRowLevelSecurityScope,
  runInSystemRowLevelSecurityScope,
  seedRowViaEventStore,
  setupTestStackForSuite,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createAuthEmailPasswordFeature } from "../auth-email-password/feature.ts";
import { createAuthFoundationFeature } from "../auth-foundation/index.ts";
import { createAuthMfaFeature } from "../auth-mfa/index.ts";
import { readFileRefContent } from "../file-foundation/read-file-ref-content.ts";
import { createPersonalAccessTokensFeature } from "../personal-access-tokens/feature.ts";
import { createSessionsFeature } from "../sessions/index.ts";
import { userSessionTable } from "../sessions/schema/user-session.ts";
import { testAuthMfaOptions } from "./auth-mfa-test-options.ts";
import { identityFeatures } from "./feature-bundles.ts";

const CREDENTIAL_TABLES = [
  "read_users",
  "read_user_mfa",
  "store_api_tokens",
  "store_user_sessions",
] as const;
const SYSTEM_READABLE_TABLES = ["read_config_values"] as const;

const tenantA = testTenantId(1);
const tenantB = testTenantId(2);

const SYSTEM_FILE = "00000000-0000-4000-8000-0000000000a1";
const FILE_OF_A = "00000000-0000-4000-8000-0000000000a2";
const FILE_OF_B = "00000000-0000-4000-8000-0000000000a3";
const FILE_BYTES = new TextEncoder().encode("system template file");
const fileProvider = createInMemoryFileProvider();

type ColumnInfo = {
  column_name: string;
  data_type: string;
  is_nullable: string;
  column_default: string | null;
};

const DUMMY_VALUE_BY_DATA_TYPE: Readonly<Record<string, string>> = {
  uuid: "gen_random_uuid()",
  text: "'x'",
  "character varying": "'x'",
  "timestamp with time zone": "now()",
  "timestamp without time zone": "now()",
  date: "current_date",
  integer: "0",
  bigint: "0",
  smallint: "0",
  numeric: "0",
  boolean: "false",
  jsonb: "'{}'::jsonb",
};

async function insertSystemTenantRow(tableName: string): Promise<void> {
  const columns = await asRawClient(stack.unscopedDb).unsafe<ColumnInfo>(
    `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1`,
    [tableName],
  );
  const required = columns.filter(
    (column) => column.is_nullable === "NO" && column.column_default === null,
  );
  const values = required.map((column) => {
    if (column.column_name === "tenant_id") return `'${SYSTEM_TENANT_ID}'`;
    const value = DUMMY_VALUE_BY_DATA_TYPE[column.data_type];
    if (value === undefined) {
      throw new Error(
        `no dummy value for ${tableName}.${column.column_name} (${column.data_type})`,
      );
    }
    return value;
  });
  const names = required.map((column) => `"${column.column_name}"`).join(", ");
  await runInSystemRowLevelSecurityScope("test seeds a system tenant row per table", () =>
    asRawClient(stack.unscopedDb).unsafe(
      `INSERT INTO "${tableName}" (${names}) VALUES (${values.join(", ")})`,
    ),
  );
}

async function tenantIdsVisibleToTenantA(tableName: string): Promise<readonly string[]> {
  const rows = await runInRowLevelSecurityScope(tenantRowLevelSecurityScope(tenantA), () =>
    asRawClient(stack.unscopedDb).unsafe<{ tenant_id: string }>(
      `SELECT tenant_id::text AS tenant_id FROM "${tableName}"`,
    ),
  );
  return rows.map((row) => row.tenant_id);
}

async function storeFile(id: string, tenantId: TenantId): Promise<void> {
  const storageKey = `storage/${id}`;
  const mimeType = "application/pdf";
  await fileProvider.write(storageKey, FILE_BYTES, mimeType);
  await seedRowViaEventStore(stack.db, fileRefsTable, {
    id,
    tenantId,
    storageKey,
    fileName: `${id}.pdf`,
    mimeType,
    size: FILE_BYTES.length,
  });
}

const sessionOfA = () => createTenantDb({ db: stack.unscopedDb, tenantId: tenantA });

const stack = setupTestStackForSuite(() => ({
  features: [
    ...identityFeatures(),
    createAuthEmailPasswordFeature(),
    createAuthFoundationFeature(),
    createSessionsFeature(),
    createAuthMfaFeature(testAuthMfaOptions),
    createPersonalAccessTokensFeature({ scopes: {} }),
    createFilesFeature(),
  ],
}));

beforeAll(async () => {
  for (const tableName of [...CREDENTIAL_TABLES, ...SYSTEM_READABLE_TABLES]) {
    await insertSystemTenantRow(tableName);
  }
  await storeFile(SYSTEM_FILE, SYSTEM_TENANT_ID);
  await storeFile(FILE_OF_A, tenantA);
  await storeFile(FILE_OF_B, tenantB);
});

describe("system tenant rows under a tenant scope (role kumiko_app, row level security on)", () => {
  test.each(CREDENTIAL_TABLES)(
    "%s keeps its system tenant rows hidden from a tenant session",
    async (tableName) => {
      expect(await tenantIdsVisibleToTenantA(tableName)).toEqual([]);
    },
  );

  test.each(SYSTEM_READABLE_TABLES)(
    "%s, marked systemRowsReadable, still shows them",
    async (tableName) => {
      expect(await tenantIdsVisibleToTenantA(tableName)).toEqual([SYSTEM_TENANT_ID]);
    },
  );

  test("exactly the marked tables carry the system read policy", async () => {
    const rows = await asRawClient(stack.unscopedDb).unsafe<{ tablename: string }>(
      `SELECT tablename FROM pg_policies
       WHERE schemaname = 'public' AND policyname = 'kumiko_system_tenant_read'
       ORDER BY tablename COLLATE "C"`,
    );
    expect(rows.map((row) => row.tablename)).toEqual([...SYSTEM_READABLE_TABLES]);
  });
});

// file_refs carries no system read policy: its system rows are reached only through a narrow read.
describe("a file by id from a session of tenant A", () => {
  test.each<[string, string, TenantId[], TenantId | null]>([
    [
      "the system file, system tenant allowed",
      SYSTEM_FILE,
      [tenantA, SYSTEM_TENANT_ID],
      SYSTEM_TENANT_ID,
    ],
    ["the system file, system tenant not allowed", SYSTEM_FILE, [tenantA], null],
    ["tenant B's file, system tenant allowed", FILE_OF_B, [tenantA, SYSTEM_TENANT_ID], null],
    ["its own file, system tenant allowed", FILE_OF_A, [tenantA, SYSTEM_TENANT_ID], tenantA],
  ])("%s", async (_label, fileRefId, allowedTenantIds, foundIn) => {
    const file = await readFileRefContent({
      db: sessionOfA(),
      filesForTenant: (tenantId) => createTenantFileContext(async () => fileProvider, tenantId),
      fileRefId,
      allowedTenantIds,
    });
    const found = file && { tenantId: file.tenantId, content: file.content };
    expect(found).toEqual(foundIn === null ? null : { tenantId: foundIn, content: FILE_BYTES });
  });
});

describe("systemTenantReadDb", () => {
  test.each([
    ["a tenant session", sessionOfA],
    ["a raw runner", () => stack.unscopedDb],
  ])("reads only the system tenant's rows of an unmarked table from %s", async (_label, db) => {
    const rows = await systemTenantReadDb(db()).selectMany<{ id: string }>(fileRefsTable, {});
    expect(rows.map((row) => row.id)).toEqual([SYSTEM_FILE]);
  });

  test("refuses writes", async () => {
    const write = systemTenantReadDb(sessionOfA()).insertOne(userSessionTable, { ip: "x" });
    await expect(write).rejects.toThrow(/writes are not available/);
  });
});
