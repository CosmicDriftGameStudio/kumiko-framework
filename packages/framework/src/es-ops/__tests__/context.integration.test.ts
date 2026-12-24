// The entities read by SeedMigrationContext live in bundled-features, which the framework package
// cannot import, so mirror entities provide their tables.

import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { seedRow, seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import { createTestDb } from "@cosmicdrift/kumiko-testing/stack";
import {
  configurePiiSubjectKms,
  encryptPiiValueForSubject,
  InMemoryKmsAdapter,
} from "../../crypto/index.ts";
import { resetPiiSubjectKmsForTests } from "../../crypto/pii-field-encryption.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "../../engine/index.ts";
import { append } from "../../event-store/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { seedingApp } from "./seed-stage.ts";

const text = createTextField({ personal: false, reason: "test_fixture", required: true });
const userEntity = createEntity({ name: "user", table: "read_users", fields: { email: text } });
const tenantEntity = createEntity({
  name: "tenant",
  table: "read_tenants",
  fields: { name: text, key: text },
});
const membershipEntity = createEntity({
  name: "tenant-membership",
  table: "read_tenant_memberships",
  fields: { userId: text, roles: text },
});
const templateEntity = createEntity({
  name: "template-resource",
  table: "read_template_resources",
  fields: { slug: text, kind: text, locale: text, status: text },
});
const tenantTable = buildEntityTable(tenantEntity);
const membershipTable = buildEntityTable(membershipEntity);

const app = seedingApp(
  defineFeature("readmodels", (r) => {
    for (const entity of [userEntity, tenantEntity, membershipEntity, templateEntity]) {
      r.entity(entity);
    }
  }),
);
const context = () => app.contextOn(app.stack.db);
const eventless = { projectionOnly: "no mounted feature writes these read models" };

test("findUserByEmail maps the stored user, and answers null for an unknown address", async () => {
  const user = { id: randomUUID(), email: "admin@example.com", tenantId: testTenantId(1) };
  await seedRow(app.stack.db, buildEntityTable(userEntity), user, eventless);
  expect(await context().findUserByEmail(user.email)).toEqual(user);
  expect(await context().findUserByEmail("does-not-exist@example.com")).toBeNull();
});

describe("findMembershipsOfUser", () => {
  async function seedMembership(userId: string, tenantId: TenantId, roles: string) {
    const id = randomUUID();
    await seedRow(app.stack.db, membershipTable, { id, userId, tenantId, roles }, eventless);
    return id;
  }

  /** A membership whose event is in the stream of `streamTenantId`. */
  async function seedWithEvent(
    userId: string,
    tenantId: TenantId,
    roles: string,
    streamTenantId = tenantId,
  ) {
    await append(app.stack.db, {
      aggregateId: await seedMembership(userId, tenantId, roles),
      aggregateType: "tenant-membership",
      tenantId: streamTenantId,
      expectedVersion: 0,
      type: "tenant-membership.created",
      payload: {},
      metadata: { userId: "system" },
    });
  }

  // seedTenantMembership called by a system admin stores the event under the system tenant while
  // the row belongs to the target tenant, so both tenants are reported.
  test("reports the parsed roles, the tenant and the tenant of the event stream", async () => {
    const userId = randomUUID();
    const [first, second] = [testTenantId(1), testTenantId(2)];
    await seedWithEvent(userId, first, '["Admin", "TenantAdmin"]');
    await seedWithEvent(userId, second, '["User"]', SYSTEM_TENANT_ID);
    await seedWithEvent(randomUUID(), first, '["Admin"]');

    const memberships = await context().findMembershipsOfUser(userId);
    expect(memberships).toHaveLength(2);
    expect(memberships).toContainEqual({
      userId,
      tenantId: first,
      streamTenantId: first,
      roles: ["Admin", "TenantAdmin"],
    });
    expect(memberships).toContainEqual({
      userId,
      tenantId: second,
      streamTenantId: SYSTEM_TENANT_ID,
      roles: ["User"],
    });
  });

  // The seed must not fail on a corrupted row; its author decides how to proceed.
  test("malformed roles JSON is an empty list", async () => {
    const userId = randomUUID();
    await seedWithEvent(userId, testTenantId(1), "not-json");
    expect(await context().findMembershipsOfUser(userId)).toMatchObject([{ roles: [] }]);
  });

  // A row without a stream tenant would only surface later as a version_conflict that is hard to
  // trace.
  test("leaves out a membership without an event, and is empty for a user without memberships", async () => {
    const userId = randomUUID();
    await seedMembership(userId, testTenantId(1), '["Admin"]');
    expect(await context().findMembershipsOfUser(userId)).toEqual([]);
    expect(await context().findMembershipsOfUser(randomUUID())).toEqual([]);
  });
});

describe("tenants", () => {
  afterEach(() => resetPiiSubjectKmsForTests());

  test("findTenants returns all tenants sorted by inserted_at", async () => {
    const insertedOn = (day: string) => Temporal.Instant.from(`${day}T00:00:00Z`);
    const beta = { id: testTenantId(2), name: "Beta", key: "beta" };
    const alpha = { id: testTenantId(1), name: "Alpha", key: "alpha" };
    const rows = [
      { ...beta, tenantId: beta.id, insertedAt: insertedOn("2026-01-02") },
      { ...alpha, tenantId: alpha.id, insertedAt: insertedOn("2026-01-01") },
    ];
    await seedRows(app.stack.db, tenantTable, rows, eventless);
    expect(await context().findTenants()).toMatchObject([
      { name: "Alpha", tenantKey: "alpha" },
      { name: "Beta", tenantKey: "beta" },
    ]);
  });

  test("findTenants returns the plaintext name of a tenant stored as ciphertext", async () => {
    const kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
    const tenantId = testTenantId(3);
    const subject = { kind: "tenant", tenantId } as const;
    const request = { requestId: "test" };
    const name = await encryptPiiValueForSubject(kms, subject, "Gamma GmbH", request, "name");
    const row = { id: tenantId, tenantId, name, key: "gamma" };
    await seedRow(app.stack.db, tenantTable, row, eventless);
    expect(await context().findTenants()).toMatchObject([
      { name: "Gamma GmbH", tenantKey: "gamma" },
    ]);
  });

  test("ctx.db can be used for custom lookups", async () => {
    const id = testTenantId(7);
    await seedRow(
      app.stack.db,
      tenantTable,
      { id, tenantId: id, name: "Lucky", key: "lucky" },
      eventless,
    );
    expect(await selectMany(context().db, tenantTable, { key: "lucky" })).toMatchObject([
      { name: "Lucky" },
    ]);
  });
});

// The test against the real template schema lives in bundled-features
// (template-resolver/__tests__/seed-context-templates).
describe("findTemplateResources", () => {
  const template = (slug: string, locale: string, overrides = {}) => ({
    id: randomUUID(),
    tenantId: SYSTEM_TENANT_ID,
    slug,
    kind: "ai-prompt",
    locale,
    status: "active",
    ...overrides,
  });
  const otherTenant = testTenantId(99);
  const welcomeEn = template("welcome", "en");
  const welcomeDe = template("welcome", "de");
  const incident = template("incident", "en", { kind: "text-block", status: "archived" });
  const foreign = template("welcome", "en", { tenantId: otherTenant });

  test.each([
    ["the system tenant's, by slug and locale", undefined, [incident, welcomeDe, welcomeEn]],
    ["filtered by slug and locale", { slug: "welcome", locale: "de" }, [welcomeDe]],
    ["filtered by kind and status", { kind: "text-block", status: "archived" }, [incident]],
    ["none when no row matches", { slug: "welcome", status: "archived" }, []],
    ["another tenant's", { tenantId: otherTenant }, [foreign]],
    ["none for SQL in a value", { slug: "welcome' OR '1'='1" }, []],
  ])("returns %s", async (_which, filter, expected) => {
    const rows = [welcomeEn, welcomeDe, incident, foreign];
    await seedRows(app.stack.db, buildEntityTable(templateEntity), rows, eventless);
    expect(await context().findTemplateResources(filter)).toEqual(expected);
  });

  test("returns [] when the template table does not exist", async () => {
    const { db, cleanup } = await createTestDb();
    try {
      expect(await app.contextOn(db).findTemplateResources()).toEqual([]);
    } finally {
      await cleanup();
    }
  });
});
