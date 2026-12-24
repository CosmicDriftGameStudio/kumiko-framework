// The CLI never boots the app: every command that writes or replays personal data has to wire the
// subject keys from the env itself, or refuse.

import { describe, expect, test } from "bun:test";
import {
  publicstatusLegacyTable,
  waitlistEntryEntity,
  waitlistEntryTable,
  waitlistImportId,
} from "@cosmicdrift/kumiko-bundled-features/waitlist";
import { isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient, deleteMany, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { append, loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createProjectionStateTable } from "@cosmicdrift/kumiko-framework/pipeline";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { seedRow, withEnvForEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { appDirectory, appOnDatabase, runKumiko } from "./cli-stage";
import { BACKFILL_CONTACT_TABLE, backfillContactEntity } from "./fixtures/backfill-pii-app";

const EMAIL = "legacy@example.com";
const WITHOUT_SUBJECT_KEYS = {
  SUBJECT_KEYS_DATABASE_URL: undefined,
  PLATFORM_KEK: undefined,
  KUMIKO_BLIND_INDEX_KEY: undefined,
};

describe("ops backfill-pii and project rebuild", () => {
  const TENANT = testTenantId(1);
  // As the application role the commands see tenant rows only in a system scope of their own.
  const app = appOnDatabase("backfill-pii-app", {
    applicationRole: true,
    prepare: async (db) => {
      await createProjectionStateTable(db);
      await unsafeCreateEntityTable(db, backfillContactEntity);
    },
  });
  const backfill = (...flags: string[]) => app.run("ops", "backfill-pii", ...flags);
  const rebuild = (...flags: string[]) =>
    app.run("project", "rebuild", "clibf:projection:clibfcontact-entity", ...flags);

  /** A contact from before the subject keys. Every test encrypts the one it adds. */
  async function plaintextContact() {
    const id = crypto.randomUUID();
    await append(app.db, {
      aggregateId: id,
      aggregateType: "clibfcontact",
      tenantId: TENANT,
      expectedVersion: 0,
      type: "clibfcontact.created",
      payload: { id, email: EMAIL, displayName: "Legacy" },
      metadata: { userId: "system" },
    });
    return {
      eventPayload: async () => (await loadAggregate(app.db, id, TENANT))[0]?.payload,
      rows: () =>
        runInRowLevelSecurityScope(tenantRowLevelSecurityScope(TENANT), () =>
          asRawClient(app.db).unsafe<{ email: string; email_bidx: string | null }>(
            `SELECT email, email_bidx FROM "${BACKFILL_CONTACT_TABLE}" WHERE id = $1`,
            [id],
          ),
        ),
    };
  }

  test("encrypts the plaintext event, then a second run changes nothing", async () => {
    const contact = await plaintextContact();
    expect(await contact.eventPayload()).toMatchObject({ email: EMAIL });

    const first = await backfill();
    expect(first.code).toBe(0);
    expect(first.output).toContain('"updatedEvents": 1');
    expect(first.output).not.toContain(EMAIL);
    const payload = await contact.eventPayload();
    expect(isPiiCiphertext(payload?.["email"])).toBe(true);
    expect(payload?.["displayName"]).toBe("Legacy");

    const second = await backfill();
    expect(second.code).toBe(0);
    expect(second.output).toContain('"updatedEvents": 0');
    expect(await contact.eventPayload()).toEqual(payload);
  });

  test("backfill --rebuild materializes the ciphertext into the projection table", async () => {
    const contact = await plaintextContact();
    expect((await backfill()).code).toBe(0);
    const { code, output } = await backfill("--rebuild");
    expect(code).toBe(0);
    expect(output).toContain("rebuilt");
    const rows = await contact.rows();
    expect(rows).toHaveLength(1);
    expect(isPiiCiphertext(rows[0]?.email)).toBe(true);
  });

  test("project rebuild fills the blind index", async () => {
    const contact = await plaintextContact();
    expect((await backfill()).code).toBe(0);
    const { code, output } = await rebuild();
    expect(code).toBe(0);
    expect(output).toContain("events");
    const rows = await contact.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.email_bidx).toMatch(/^kumiko-bidx:v1:/);
  });

  test("an unknown flag exits 1 before touching the database", async () => {
    const { code, output } = await backfill("--dryrun");
    expect(code).toBe(1);
    expect(output).toContain("unknown flag: --dryrun");
  });

  test("a config that fails registry validation exits 1 and releases the KMS connections", async () => {
    const brokenApp = appDirectory("backfill-pii-missing-dependency-app");
    const connectionCount = async (): Promise<number> => {
      const rows = await asRawClient(app.db).unsafe<{ count: string }>(
        `SELECT count(*)::text AS count FROM pg_stat_activity
         WHERE datname = current_database() AND pid <> pg_backend_pid()`,
      );
      return Number(rows[0]?.count);
    };
    const before = await connectionCount();
    const { code, output } = await runKumiko(brokenApp, ["ops", "backfill-pii"]);
    expect(code).toBe(1);
    expect(output).toContain("backfill-pii");
    expect(await connectionCount()).toBeLessThanOrEqual(before);
  });

  describe("project rebuild without subject keys", () => {
    withEnvForEachTest(WITHOUT_SUBJECT_KEYS);

    test.each([
      ["aborts instead of nulling the blind index", [], "--allow-plaintext-pii"],
      ["rejects an empty reason", ["--allow-plaintext-pii", " "], "requires a non-empty reason"],
    ])("%s", async (_name, flags, message) => {
      const { code, output } = await rebuild(...flags);
      expect(code).toBe(1);
      expect(output).toContain(message);
    });

    test("an explicit reason lets the rebuild past the gate", async () => {
      const { output } = await rebuild("--allow-plaintext-pii", "local copy");
      expect(output).toContain("Rebuilding clibf:projection:clibfcontact-entity");
    });
  });
});

describe("ops waitlist-migrate", () => {
  const SOURCE_TABLE = "legacy_publicstatus_waitlist";
  const legacyTable = publicstatusLegacyTable(SOURCE_TABLE);
  const app = appOnDatabase("waitlist-app", {
    prepare: async (db) => {
      await unsafeCreateEntityTable(db, waitlistEntryEntity);
      await unsafePushTables(db, { legacyTable });
    },
  });
  const command = ["ops", "waitlist-migrate", "--from", "publicstatus"];
  const migrate = (...flags: string[]) =>
    app.run(...command, "--source-table", SOURCE_TABLE, ...flags);

  /** The only entry of the legacy table. */
  async function legacyEntry() {
    await deleteMany(app.db, legacyTable, {});
    const legacyId = crypto.randomUUID();
    const createdAt = Temporal.Instant.from("2026-07-01T08:00:00Z");
    await seedRow(app.db, legacyTable, { id: legacyId, email: EMAIL, createdAt });
    const id = waitlistImportId(`publicstatus:${legacyId}`);
    return {
      importedRows: () => selectMany(app.db, waitlistEntryTable, { id }),
      eventPayload: async () => (await loadAggregate(app.db, id, SYSTEM_TENANT_ID))[0]?.payload,
    };
  }

  test("imports personal fields as ciphertext", async () => {
    const entry = await legacyEntry();
    const { code, output } = await migrate();
    expect(code).toBe(0);
    expect(output).toContain("created 1");
    const payload = await entry.eventPayload();
    expect(isPiiCiphertext(payload?.["email"])).toBe(true);
    expect(isPiiCiphertext(payload?.["name"])).toBe(true);
    expect(JSON.stringify(payload)).not.toContain(EMAIL);
  });

  describe("without subject keys", () => {
    withEnvForEachTest(WITHOUT_SUBJECT_KEYS);

    test("aborts without writing anything", async () => {
      const entry = await legacyEntry();
      const { code, output } = await migrate();
      expect(code).toBe(1);
      expect(output).toContain("--allow-plaintext-pii");
      expect(output).toContain("plaintext");
      expect(await entry.importedRows()).toEqual([]);
    });

    test("an empty reason is rejected", async () => {
      await legacyEntry();
      const { code, output } = await migrate("--allow-plaintext-pii", " ");
      expect(code).toBe(1);
      expect(output).toContain("requires a non-empty reason");
    });

    test("an explicit reason imports the entry as plaintext", async () => {
      const entry = await legacyEntry();
      const { code } = await migrate("--allow-plaintext-pii", "app without subject encryption");
      expect(code).toBe(0);
      expect(await entry.eventPayload()).toMatchObject({ email: EMAIL });
    });
  });
});
