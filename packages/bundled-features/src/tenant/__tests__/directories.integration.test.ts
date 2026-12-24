// Who reads which people and tenants: the members query and the two directories that back the
// `user:user` and `tenant:tenant` reference labels. A TenantAdmin stays in their own tenant, a
// SystemAdmin reaches everything, and names are ciphertext at rest but plaintext in every answer.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { isPiiCiphertext, PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import {
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { backfillEventPiiEncryption } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { REFERENCE_LOOKUP_SOURCES } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  emptyStackBeforeEachTest,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { decryptStoredPii } from "../../shared/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { tenantTable } from "../schema/tenant.ts";
import { updateTenantViaEventStore } from "../testing.ts";
import { TenantHandlers, TenantQueries } from "../web/constants.ts";
import { encryptFromNowOn, operatorIn, tenantStage } from "./tenant-suite.ts";

const { memberDirectory, tenantDirectory } = TenantQueries;
type DirectoryRow = { readonly id: string; readonly label: string };

const stack = setupTestStackForSuite(() => ({ features: identityFeatures() }));
const stage = tenantStage(stack);
emptyStackBeforeEachTest(stack);
afterEach(() => resetPiiSubjectKmsForTests());

const lookUp = async (source: string, caller: SessionUser, payload: object = {}) =>
  (await stack.http.queryOk<{ rows: readonly DirectoryRow[] }>(source, payload, caller)).rows;
const named = (tenantId: TenantId, displayName: string, roles?: readonly string[]) =>
  stage.newMember(tenantId, roles, { displayName });
const lowest = (count: number, users: readonly SessionUser[]) =>
  users
    .map(({ id }) => id)
    .sort()
    .slice(0, count);
const idsOf = (rows: readonly DirectoryRow[]) => rows.map(({ id }) => id);

test.each([
  ["user:user", memberDirectory],
  ["tenant:tenant", tenantDirectory],
] as const)("%s references are looked up in %s", (reference, queryQn) => {
  expect(REFERENCE_LOOKUP_SOURCES[reference]).toEqual({ queryQn, labelKey: "label" });
});

describe("member directory", () => {
  let own: TenantId;
  let foreign: TenantId;
  let admin: SessionUser;

  beforeEach(async () => {
    own = await stage.newTenant();
    foreign = await stage.newTenant();
    admin = await named(own, "Own Admin", ["TenantAdmin"]);
  });
  const label = ({ id }: SessionUser, text: string) => ({ id, label: text });

  test("a SystemAdmin lookup skips non-uuid ids such as the anonymous actor", async () => {
    const rows = await lookUp(memberDirectory, operatorIn(admin), { ids: [admin.id, "anonymous"] });
    expect(rows).toEqual([label(admin, "Own Admin")]);
    expect(await lookUp(memberDirectory, operatorIn(admin), { ids: ["anonymous"] })).toEqual([]);
  });

  test("ids resolve exactly those users, a TenantAdmin only within their own tenant", async () => {
    await named(own, "Colleague");
    const stranger = await named(foreign, "Stranger");
    expect(await lookUp(memberDirectory, admin, { ids: [admin.id] })).toEqual([
      label(admin, "Own Admin"),
    ]);
    expect(await lookUp(memberDirectory, admin, { ids: [stranger.id] })).toEqual([]);
    expect(await lookUp(memberDirectory, operatorIn(admin), { ids: [stranger.id] })).toEqual([
      label(stranger, "Stranger"),
    ]);
  });

  test("a TenantAdmin gets their own members, never a foreign-tenant user", async () => {
    const colleague = await named(own, "Colleague");
    await named(foreign, "Stranger", ["TenantAdmin"]);
    const rows = await lookUp(memberDirectory, admin);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([label(admin, "Own Admin"), label(colleague, "Colleague")]),
    );
  });

  test("search finds a member beyond the first `limit` rows, case-insensitively", async () => {
    await named(own, "Bravo");
    await named(own, "Charlie");
    const target = await named(own, "Zulu Needle");
    await named(foreign, "Needle Foreign");
    const rows = await lookUp(memberDirectory, admin, { limit: 2, search: "needle" });
    expect(rows).toEqual([label(target, "Zulu Needle")]);
  });

  test("limit keeps the lowest ids and never reaches into a foreign tenant", async () => {
    const members = [admin];
    for (const name of ["A", "B", "C", "D", "E", "F"]) members.push(await named(own, name));
    await named(foreign, "Stranger");
    const rows = await lookUp(memberDirectory, admin, { limit: 3 });
    expect(idsOf(rows)).toEqual(lowest(3, members));
  });

  test("a SystemAdmin limit keeps the lowest ids across all tenants", async () => {
    const everyone = [admin];
    for (const name of ["A", "B", "C", "D", "E", "F"]) everyone.push(await named(foreign, name));
    const rows = await lookUp(memberDirectory, operatorIn(admin), { limit: 3 });
    expect(idsOf(rows)).toEqual(lowest(3, everyone));
  });

  test("search with limit 1 returns exactly one of several matches", async () => {
    const matches = [await named(own, "Needle One"), await named(own, "Needle Two")];
    const rows = await lookUp(memberDirectory, admin, { limit: 1, search: "needle" });
    expect(idsOf(rows)).toEqual(lowest(1, matches));
  });

  test("rows carry only id and label: no email or roles leave the directory", async () => {
    const rows = await lookUp(memberDirectory, admin);
    expect(rows.map((row) => Object.keys(row).sort())).toEqual([["id", "label"]]);
  });

  test("a user shared with a foreign tenant is still listed once", async () => {
    const shared = await named(foreign, "Shared Person");
    await stage.join(shared, own);
    const rows = await lookUp(memberDirectory, admin);
    expect(rows.filter(({ id }) => id === shared.id)).toEqual([label(shared, "Shared Person")]);
  });

  test("display names come back decrypted when a KMS is active", async () => {
    encryptFromNowOn();
    const secret = await named(foreign, "Encrypted Admin", ["TenantAdmin"]);
    expect(await lookUp(memberDirectory, secret)).toEqual([label(secret, "Encrypted Admin")]);
  });

  test("a SystemAdmin without membership resolves every user, themselves included", async () => {
    const stranger = await named(foreign, "Stranger");
    const operator = await named(SYSTEM_TENANT_ID, "Platform Operator");
    const caller = { ...operator, tenantId: own, roles: ["SystemAdmin"] };
    const rows = await lookUp(memberDirectory, caller);
    expect(rows).toEqual(
      expect.arrayContaining([
        label(operator, "Platform Operator"),
        label(admin, "Own Admin"),
        label(stranger, "Stranger"),
      ]),
    );
  });
});

describe("tenant directory", () => {
  let own: TenantId;
  let foreign: TenantId;
  let admin: SessionUser;

  beforeEach(async () => {
    // Limits cut in key order, labels sort by name: the foreign tenant comes first in both.
    own = await stage.newTenant("Own Tenant", "own");
    foreign = await stage.newTenant("Foreign Tenant", "foreign");
    admin = await stage.newMember(own, ["TenantAdmin"]);
  });
  const ownRow = () => ({ id: own, label: "Own Tenant" });
  const foreignRow = () => ({ id: foreign, label: "Foreign Tenant" });

  test("a TenantAdmin gets only their own tenant as id/label", async () => {
    expect(await lookUp(tenantDirectory, admin)).toEqual([ownRow()]);
  });

  test("a SystemAdmin without membership in the active tenant resolves every tenant", async () => {
    expect(await lookUp(tenantDirectory, operatorIn(admin))).toEqual([foreignRow(), ownRow()]);
  });

  test("ids resolve exactly those tenants, for a TenantAdmin only the own one", async () => {
    const operator = operatorIn(admin);
    expect(await lookUp(tenantDirectory, operator, { ids: [foreign] })).toEqual([foreignRow()]);
    expect(await lookUp(tenantDirectory, operator, { ids: [] })).toEqual([]);
    expect(await lookUp(tenantDirectory, admin, { ids: [foreign] })).toEqual([]);
  });

  test.each([
    ["search narrows the labels case-insensitively", { search: "foreign" }],
    ["limit caps the rows without a search", { limit: 1 }],
    ["search with limit 1 returns one of several matches", { limit: 1, search: "tenant" }],
  ])("a SystemAdmin %s", async (_name, payload) => {
    expect(await lookUp(tenantDirectory, operatorIn(admin), payload)).toEqual([foreignRow()]);
  });

  test("a search stops decrypting once enough names matched", async () => {
    const kms = encryptFromNowOn();
    const bulkCount = 12;
    for (let number = 1; number <= bulkCount; number++) await stage.newTenant(`Bulk ${number}`);
    kms.requested = [];
    const payload = { limit: 2, search: "bulk" };
    expect(await lookUp(tenantDirectory, operatorIn(admin), payload)).toHaveLength(2);
    expect(kms.requested.length).toBeGreaterThanOrEqual(2);
    expect(kms.requested.length).toBeLessThan(bulkCount);
  });

  test("a TenantAdmin search only matches their own tenant", async () => {
    expect(await lookUp(tenantDirectory, admin, { search: "OWN" })).toEqual([ownRow()]);
    const payload = { search: "foreign", limit: 50 };
    expect(await lookUp(tenantDirectory, admin, payload)).toEqual([]);
  });
});

test.each([memberDirectory, tenantDirectory])("%s refuses a plain member", async (source) => {
  const { tenantId } = await stage.newAdmin();
  const member = await stage.newMember(tenantId);
  expect(await stage.query(source, {}, member)).toBe("403 access_denied");
});

describe("members query with a KMS", () => {
  const membersFor = (caller: SessionUser) =>
    stack.http.queryOk<readonly unknown[]>(TenantQueries.members, {}, caller);

  test("email and displayName are ciphertext at rest and plaintext in the answer", async () => {
    encryptFromNowOn();
    const person = { email: "kms-member@example.com", displayName: "KMS Member" };
    const admin = await stage.newAdmin(person);
    const [stored] = await stage.rowsOf(userTable, { id: admin.id });
    expect(isPiiCiphertext(stored?.["email"])).toBe(true);
    expect(isPiiCiphertext(stored?.["displayName"])).toBe(true);
    expect(await membersFor(admin)).toMatchObject([{ userId: admin.id, ...person }]);
  });

  test("email and displayName cost one key lookup per user", async () => {
    const kms = encryptFromNowOn();
    const admin = await stage.newAdmin({ email: "first@example.com" });
    const second = await named(admin.tenantId, "Second Member");
    kms.requested = [];
    const members = await membersFor(admin);
    expect(members).toHaveLength(2);
    expect(members).toContainEqual(
      expect.objectContaining({ userId: admin.id, email: "first@example.com" }),
    );
    expect(members).toContainEqual(
      expect.objectContaining({ userId: second.id, displayName: "Second Member" }),
    );
    expect(kms.requested).toHaveLength(2);
  });
});

// Encrypted under the tenant record itself: tenant events live in the writer's system stream, so
// `personal: "tenant"` would not resolve to the tenant being written.
describe("tenant.name as personal data", () => {
  const { systemAdmin } = TestUsers;
  const createTenant = async (key: string, name: string) =>
    (await stack.http.writeOk<{ id: TenantId }>(TenantHandlers.create, { key, name }, systemAdmin))
      .id;
  const storedName = async (id: TenantId) => (await stage.rowsOf(tenantTable, { id }))[0]?.["name"];
  const eventNames = async (aggregateId: TenantId) =>
    (await storedEvents(stack.db, { aggregateId }))
      .map(({ payload }) => payload["name"])
      .filter((name) => name !== undefined);
  async function expectEncrypted(stored: unknown, id: TenantId, name: string): Promise<void> {
    expect(isPiiCiphertext(stored)).toBe(true);
    expect(String(stored)).toContain(`record:tenant:${id}`);
    expect(String(stored)).not.toContain(name);
    expect(await decryptStoredPii(String(stored), "name", "test")).toBe(name);
  }

  test("create without an id encrypts projection and event under the tenant record", async () => {
    encryptFromNowOn();
    const id = await createTenant("acme", "Secret Name GmbH");
    const names = await eventNames(id);
    expect(names).toHaveLength(1);
    for (const stored of [await storedName(id), ...names]) {
      await expectEncrypted(stored, id, "Secret Name GmbH");
    }
  });

  test("me returns the decrypted name", async () => {
    encryptFromNowOn();
    const admin = await stage.newMember(await createTenant("me", "Me Tenant"), ["TenantAdmin"]);
    const me = await stack.http.queryOk(TenantQueries.me, {}, admin);
    expect(me).toMatchObject({ name: "Me Tenant", key: "me" });
  });

  test("memberships lists the plaintext name of every tenant the user belongs to", async () => {
    encryptFromNowOn();
    const alpha = await createTenant("alpha", "Alpha Holding");
    const beta = await createTenant("beta", "Beta Works");
    const user = await stage.newMember(alpha);
    await stage.join(user, beta);
    expect(isPiiCiphertext(await storedName(alpha))).toBe(true);

    const payload = { userId: user.id };
    const memberships = await stack.http.queryOk<
      readonly { tenantId: string; tenantName?: string }[]
    >(TenantQueries.memberships, payload, systemAdmin);
    expect(new Map(memberships.map((row) => [row.tenantId, row.tenantName]))).toEqual(
      new Map([
        [alpha, "Alpha Holding"],
        [beta, "Beta Works"],
      ]),
    );
  });

  test("tenant directory finds a tenant by its plaintext name and sorts by name", async () => {
    encryptFromNowOn();
    // Keys sort opposite to the names so the label order proves the in-memory sort.
    const zulu = { id: await createTenant("dir-a", "Zulu Logistics"), label: "Zulu Logistics" };
    const alpha = { id: await createTenant("dir-b", "Alpha Logistics"), label: "Alpha Logistics" };
    expect(await lookUp(tenantDirectory, systemAdmin)).toEqual([alpha, zulu]);
    expect(await lookUp(tenantDirectory, systemAdmin, { search: "zulu" })).toEqual([zulu]);
  });

  test("backfill encrypts a plaintext pre-KMS event under the tenant record", async () => {
    const id = await createTenant("legacy", "Legacy Inc");
    expect(await eventNames(id)).toEqual(["Legacy Inc"]);
    expect(await storedName(id)).toBe("Legacy Inc");

    encryptFromNowOn();
    const result = await backfillEventPiiEncryption(stack.db, stack.registry);

    expect(result.failures).toEqual([]);
    const names = await eventNames(id);
    expect(names).toHaveLength(1);
    await expectEncrypted(names[0], id, "Legacy Inc");
  });

  test("backfill erases a tenant destroyed before it instead of minting a fresh key", async () => {
    const id = await createTenant("destroyed", "Destroyed GmbH");
    const destroyedAt = Temporal.Instant.from("2026-01-15T00:00:00Z");
    await updateTenantViaEventStore(stack.db, id, { status: "destroyed", destroyedAt });

    encryptFromNowOn();
    const result = await backfillEventPiiEncryption(stack.db, stack.registry);

    expect(result.failures).toEqual([]);
    expect(await eventNames(id)).toEqual([PII_ERASED_SENTINEL]);
  });
});
