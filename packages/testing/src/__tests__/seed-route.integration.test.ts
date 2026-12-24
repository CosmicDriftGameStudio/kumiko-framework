import { describe, expect, test } from "bun:test";
import { createInMemoryTransport } from "@cosmicdrift/kumiko-bundled-features/channel-email";
import {
  createMailFoundationFeature,
  isMailTransportPlugin,
} from "@cosmicdrift/kumiko-bundled-features/mail-foundation";
import { createMailTransportInMemoryFeature } from "@cosmicdrift/kumiko-bundled-features/mail-transport-inmemory";
import {
  TenantQueries,
  tenantEntity,
  tenantTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userEntity, userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedTenant } from "@cosmicdrift/kumiko-dev-server/testing";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  collectPiiEncryptedFields,
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  buildEntityTable,
  createEventStoreExecutor,
  fetchOne,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
  type EntityDefinition,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { SEED_ENABLE_ENV, SEED_ROUTES, SEED_TOKEN_ENV } from "../e2e/constants";
import { mailCapture } from "../e2e/mail-capture";
import { inboxResponseSchema } from "../e2e/seed-contract";
import type { E2eExtraSeeder } from "../e2e/seed-route";
import { withEnv } from "../helpers/with-env.ts";
import {
  membershipRoles,
  NOTE_CREATE,
  NOTE_LIST,
  noteFeature,
  seededAppForSuite,
} from "./seeded-app";

type SeededApp = ReturnType<typeof seededAppForSuite>;

const APP_ROLE = "TenantMember";

// Only TenantAdmin may create: tells `writeAs` from the seeders' SystemAdmin `write`.
const ledgerNoteEntity = createEntity({
  name: "ledger-note",
  table: "read_testing_ledger_notes",
  fields: {
    title: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
});
const ledgerNoteTable = buildEntityTable(ledgerNoteEntity);
const LEDGER_NOTE_CREATE = "testing-ledger:write:ledger-note:create";
const ledgerFeature = defineFeature("testing-ledger", (r) => {
  r.entity(ledgerNoteEntity);
  r.writeHandler(
    defineEntityCreateHandler("ledger-note", ledgerNoteEntity, {
      access: { roles: ["TenantAdmin"] },
    }),
  );
});

// The tenant feature has no delete verb; this hard-purges the row through the event-store executor.
const TENANT_PURGE = "tenant-purge:write:purge";
const tenantPurgeExecutor = createEventStoreExecutor(tenantTable, tenantEntity, {
  entityName: "tenant",
});
const tenantPurgeFeature = defineFeature("tenant-purge", (r) => {
  r.systemScope();
  r.writeHandler({
    name: "purge",
    schema: z.object({ id: z.uuid() }),
    access: { roles: [ROLES.SystemAdmin] },
    agent: { risk: "high" },
    description: "Test fixture: hard-purges a tenant row so existence checks can be exercised.",
    handler: async (event, ctx) => {
      if (!ctx.systemDb) throw new Error("tenant-purge requires ctx.systemDb");
      const db = ctx.systemDb.acknowledgeCrossTenant("test fixture purges a seeded tenant");
      return tenantPurgeExecutor.forget({ id: event.payload.id }, event.user, db);
    },
  });
});

const noteSeedBodySchema = z.strictObject({ titles: z.array(z.string()).min(1) });

const seedNotes: E2eExtraSeeder = async (ctx, tenantId, body) => {
  const { titles } = noteSeedBodySchema.parse(body);
  for (const title of titles) await ctx.write(NOTE_CREATE, { title });
  return { created: titles.length, tenantId };
};

const mailFeatures = [createMailFoundationFeature(), createMailTransportInMemoryFeature()];

// runDevApp encrypts PII on its ephemeral DB, so raw rows carry ciphertext.
async function fetchDecrypted(
  app: SeededApp,
  table: Parameters<typeof fetchOne>[1],
  entity: EntityDefinition,
  id: string,
): Promise<Record<string, unknown>> {
  const row = await fetchOne<Record<string, unknown>>(app.stack.db, table, { id });
  const kms = configuredPiiSubjectKms();
  if (!row || !kms) throw new Error(`cannot decrypt row ${id}: row or KMS missing`);
  return decryptPiiFieldValues(row, collectPiiEncryptedFields(entity), kms, {
    requestId: "seed-route-test",
  });
}

function getInbox(app: SeededApp, query: { tenantId?: string; to: string }, token?: null) {
  return app.request("GET", `${SEED_ROUTES.inbox}?${new URLSearchParams(query)}`, {
    ...(token === null && { token }),
  });
}

async function inboxMessages(app: SeededApp, query: { tenantId?: string; to: string }) {
  const res = await getInbox(app, query);
  expect(res.status).toBe(200);
  return inboxResponseSchema.parse(await res.json()).messages;
}

const inboxSubjects = async (app: SeededApp, query: { tenantId?: string; to: string }) =>
  (await inboxMessages(app, query)).map((message) => message.subject);

async function tenantMailTransport(tenantId: string) {
  const usage = createMailTransportInMemoryFeature().extensionUsages.find(
    (candidate) => candidate.entityName === "inmemory",
  );
  if (!usage || !isMailTransportPlugin(usage.options)) throw new Error("plugin not registered");
  return usage.options.build({ secrets: undefined }, tenantId);
}

describe("seed routes with extraRoles, extraSeeders and the tenant mail buffer", () => {
  const app = seededAppForSuite([noteFeature, ledgerFeature, tenantPurgeFeature, ...mailFeatures], {
    extraRoles: [APP_ROLE],
    extraSeeders: {
      notes: seedNotes,
      asTenantAdmin: (ctx) =>
        ctx.writeAs(["TenantAdmin"], LEDGER_NOTE_CREATE, { title: "as-admin" }),
      asSystemAdmin: (ctx) => ctx.write(LEDGER_NOTE_CREATE, { title: "as-system" }),
    },
  });
  const extraSeed = (tenantId: string, seeder: string, body?: unknown) =>
    app.post(SEED_ROUTES.extraSeed, { tenantId, seeder, body });
  const noteTitlesOf = async (user: { email: string; password: string }) =>
    (await app.apiOf(user)).queryOk<string[]>(NOTE_LIST, {});

  describe("gates", () => {
    // Every route with a body it would accept, so only the gate can turn it away.
    async function statusOfEveryRoute(tenantId: string, token?: string | null) {
      const option = token === undefined ? {} : { token };
      const calls = [
        app.request("POST", SEED_ROUTES.seedTenant, { body: {}, ...option }),
        app.request("POST", SEED_ROUTES.seedUser, {
          body: { tenantId, roles: ["SystemAdmin"] },
          ...option,
        }),
        app.request("POST", SEED_ROUTES.extraSeed, {
          body: { tenantId, seeder: "notes", body: { titles: ["x"] } },
          ...option,
        }),
        app.request("GET", `${SEED_ROUTES.inbox}?tenantId=${tenantId}&to=a@example.test`, option),
      ];
      return (await Promise.all(calls)).map((response) => response.status);
    }

    test.each([
      ["without KUMIKO_TEST_SEED=1", { [SEED_ENABLE_ENV]: undefined }],
      ["under NODE_ENV=production with flag and token", { NODE_ENV: "production" }],
    ])("%s every seed route is 404 and creates nothing", async (_label, env) => {
      const seeded = await app.seedTenant();
      const tenantsBefore = await selectMany(app.stack.db, tenantTable);

      const statuses = await withEnv(env, () => statusOfEveryRoute(seeded.id));

      expect(statuses).toEqual([404, 404, 404, 404]);
      expect(await membershipRoles(app.stack.db, { tenantId: seeded.id })).toHaveLength(1);
      expect(await selectMany(app.stack.db, tenantTable)).toHaveLength(tenantsBefore.length);
      expect(await noteTitlesOf(seeded.admin)).toEqual([]);
    });

    test.each([[null], ["wrong-token"], [""]])(
      "token %p is 401, creates nothing",
      async (token) => {
        const seeded = await app.seedTenant();
        const tenantsBefore = await selectMany(app.stack.db, tenantTable);

        expect(await statusOfEveryRoute(seeded.id, token)).toEqual([401, 401, 401, 401]);

        expect(await membershipRoles(app.stack.db, { tenantId: seeded.id })).toHaveLength(1);
        expect(await selectMany(app.stack.db, tenantTable)).toHaveLength(tenantsBefore.length);
        expect(await noteTitlesOf(seeded.admin)).toEqual([]);
      },
    );

    test("a token missing from the server env is a hard refusal, not an open route", async () => {
      const res = await withEnv({ [SEED_TOKEN_ENV]: undefined }, () =>
        app.post(SEED_ROUTES.seedTenant, {}, "anything"),
      );

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({
        error: `${SEED_TOKEN_ENV} is not set; refusing to serve seed routes`,
      });
    });
  });

  describe("POST /__test/seed-tenant", () => {
    test("creates tenant, admin and members as real rows; the credentials log in", async () => {
      const seeded = await app.seedTenant({ name: "route gmbh", members: 1 });

      expect(seeded.name).toBe("route gmbh");
      expect(seeded.members).toHaveLength(1);
      expect(await fetchDecrypted(app, tenantTable, tenantEntity, seeded.id)).toMatchObject({
        key: seeded.key,
        name: "route gmbh",
      });
      for (const [user, roles] of [
        [seeded.admin, ["TenantAdmin"]],
        [seeded.members[0]!, ["Member"]],
      ] as const) {
        expect(await fetchDecrypted(app, userTable, userEntity, user.id)).toMatchObject({
          email: user.email,
          emailVerified: true,
        });
        expect(
          await membershipRoles(app.stack.db, { userId: user.id, tenantId: seeded.id }),
        ).toEqual([roles]);

        const loggedIn = await app.login(user);
        expect(loggedIn.status).toBe(200);
        expect(loggedIn.headers.get("set-cookie")).toMatch(/kumiko_auth=/);
      }
      const wrongPassword = { email: seeded.admin.email, password: "wrong-password" };
      expect((await app.login(wrongPassword)).status).not.toBe(200);
    });

    test("two parallel calls create two independent tenants", async () => {
      const [left, right] = await Promise.all([app.seedTenant(), app.seedTenant()]);

      expect(left.id).not.toBe(right.id);
      expect(left.key).not.toBe(right.key);
      expect(left.admin.email).not.toBe(right.admin.email);
      expect((await app.login(left.admin)).status).toBe(200);
      expect((await app.login(right.admin)).status).toBe(200);
    });

    test.each([
      ["an empty body", undefined, 200],
      ["too many members", { members: 11 }, 400],
      ["an oversize name", { name: "x".repeat(101) }, 400],
      ["an admin that is no object", { admin: "root" }, 400],
    ])("%s answers with the right status", async (_label, body, status) => {
      expect((await app.post(SEED_ROUTES.seedTenant, body)).status).toBe(status);
    });
  });

  describe("POST /__test/seed-user", () => {
    test.each([[["Member"]], [[APP_ROLE, "Member"]]])(
      "adds a user with the roles %p who can log in",
      async (roles) => {
        const seeded = await app.seedTenant();

        const user = await app.seedUser({ tenantId: seeded.id, roles });

        expect(
          await membershipRoles(app.stack.db, { userId: user.id, tenantId: seeded.id }),
        ).toEqual([roles]);
        expect((await app.login(user)).status).toBe(200);
      },
    );

    test("an explicit displayName and email land on the created user row", async () => {
      const seeded = await app.seedTenant();

      const user = await app.seedUser({
        tenantId: seeded.id,
        roles: ["Member"],
        displayName: "Priya Screenshot",
        email: "priya-{tenantId}@example.test",
      });

      expect(await fetchDecrypted(app, userTable, userEntity, user.id)).toMatchObject({
        displayName: "Priya Screenshot",
        email: `priya-${seeded.id}@example.test`,
      });
    });

    test("roles nobody registered are 400 even with extraRoles and write nothing", async () => {
      const seeded = await app.seedTenant();

      for (const roles of [["systemadmin"], [APP_ROLE, "system"], ["Reviewer"], [""], [7], []]) {
        const res = await app.post(SEED_ROUTES.seedUser, { tenantId: seeded.id, roles });
        expect(res.status).toBe(400);
      }
      expect(await membershipRoles(app.stack.db, { tenantId: seeded.id })).toHaveLength(1);
    });

    test("SystemAdmin lands as a global user role, never as a membership role", async () => {
      const seeded = await app.seedTenant();

      for (const [roles, expectedMembership] of [
        [["SystemAdmin"], ["Member"]],
        [["TenantAdmin", "SystemAdmin"], ["TenantAdmin"]],
      ] as const) {
        const user = await app.seedUser({ tenantId: seeded.id, roles });
        const row = await fetchOne<{ roles: unknown }>(app.stack.db, userTable, { id: user.id });
        expect(parseRoles(row?.roles)).toEqual(["SystemAdmin"]);
        expect(
          await membershipRoles(app.stack.db, { userId: user.id, tenantId: seeded.id }),
        ).toEqual([expectedMembership]);
      }
    });

    test("a seeded SystemAdmin runs a SystemAdmin-only query a TenantAdmin is denied", async () => {
      const seeded = await app.seedTenant();
      const other = await app.seedTenant();
      const systemAdmin = await app.seedUser({ tenantId: seeded.id, roles: ["SystemAdmin"] });

      const asSystemAdmin = await app.apiOf(systemAdmin);
      const tenants = await asSystemAdmin.queryOk(TenantQueries.list, { limit: 500 });
      expect(tenants).toMatchObject({
        rows: expect.arrayContaining([
          expect.objectContaining({ id: seeded.id }),
          expect.objectContaining({ id: other.id }),
        ]),
      });

      const asTenantAdmin = await app.apiOf(seeded.admin);
      expect((await asTenantAdmin.queryErr(TenantQueries.list, {})).code).toBe("access_denied");
    });

    test("a second call with the same email updates that user, roles and password", async () => {
      const seeded = await app.seedTenant();
      const email = "seed-route-twice@example.test";
      const body = { tenantId: seeded.id, email, displayName: "Twice" };

      const first = await app.seedUser({ ...body, roles: ["Member"] });
      const second = await app.seedUser({ ...body, roles: ["TenantAdmin"] });

      expect(second.id).toBe(first.id);
      expect(
        await membershipRoles(app.stack.db, { tenantId: seeded.id, userId: first.id }),
      ).toEqual([["TenantAdmin"]]);
      expect((await app.login(second)).status).toBe(200);
    });

    test("an email of another tenant's account is an error and its password stays", async () => {
      const owner = await app.seedTenant();
      const other = await app.seedTenant();
      const account = { roles: ["Member"], email: "seed-route-foreign@example.test" };
      const credentials = await app.seedUser({ ...account, tenantId: owner.id });

      const res = await app.post(SEED_ROUTES.seedUser, { ...account, tenantId: other.id });

      expect(res.status).toBeGreaterThanOrEqual(400);
      expect((await app.login(credentials)).status).toBe(200);
      expect(await membershipRoles(app.stack.db, { tenantId: other.id })).toHaveLength(1);
    });

    test("a tenant removed after seed-tenant is 404 and gets no user", async () => {
      const seeded = await app.seedTenant();
      const purged = await app.stack.dispatcher.write(
        TENANT_PURGE,
        { id: seeded.id },
        createSystemUser(seeded.id as TenantId, [ROLES.SystemAdmin]),
      );
      expect(purged.isSuccess).toBe(true);

      const body = { tenantId: seeded.id, roles: ["Member"] };
      expect((await app.post(SEED_ROUTES.seedUser, body)).status).toBe(404);
      expect(await membershipRoles(app.stack.db, { tenantId: seeded.id })).toHaveLength(1);
    });
  });

  test("a tenant this server's own route did not seed is 403 and gets nothing", async () => {
    await app.seedTenant();
    const inProcess = await seedTenant(app.stack, { persist: true });

    for (const tenantId of [inProcess.id, crypto.randomUUID()]) {
      const user = { tenantId, roles: ["Member"] };
      expect((await app.post(SEED_ROUTES.seedUser, user)).status).toBe(403);
      expect((await extraSeed(tenantId, "notes", { titles: ["foreign"] })).status).toBe(403);
    }
    expect(await membershipRoles(app.stack.db, { tenantId: inProcess.id })).toHaveLength(1);
    expect(await inProcess.api.queryOk<string[]>(NOTE_LIST, {})).toEqual([]);
  });

  describe("POST /__test/seed", () => {
    test("a registered seeder writes into its tenant only and returns its result", async () => {
      const seeded = await app.seedTenant();
      const neighbour = await app.seedTenant();

      const res = await extraSeed(seeded.id, "notes", { titles: ["first", "second"] });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ result: { created: 2, tenantId: seeded.id } });
      expect((await noteTitlesOf(seeded.admin)).sort()).toEqual(["first", "second"]);
      expect(await noteTitlesOf(neighbour.admin)).toEqual([]);
    });

    test.each([["missing"], ["__proto__"], ["constructor"], ["toString"]])(
      "the unknown seeder %s is 404 and names the registered ones",
      async (seeder) => {
        const seeded = await app.seedTenant();

        const res = await extraSeed(seeded.id, seeder, {});

        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({
          error: `unknown seeder "${seeder}"; registered: notes, asTenantAdmin, asSystemAdmin`,
        });
      },
    );

    test("a body the seeder rejects is 400, a failing write 500, a bad request 400", async () => {
      const seeded = await app.seedTenant();

      const rejected = await extraSeed(seeded.id, "notes", { titles: [] });
      expect(rejected.status).toBe(400);
      expect(await rejected.json()).toEqual({ error: expect.stringContaining('seeder "notes"') });

      const failed = await extraSeed(seeded.id, "notes", { titles: [""] });
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({ error: expect.stringContaining(NOTE_CREATE) });

      expect((await extraSeed("not-a-uuid", "notes", { titles: ["x"] })).status).toBe(400);
      const unknownKey = { tenantId: seeded.id, seeder: "asTenantAdmin", extra: 1 };
      expect((await app.post(SEED_ROUTES.extraSeed, unknownKey)).status).toBe(400);
    });

    test("writeAs reaches a TenantAdmin-only handler, write() runs as SystemAdmin", async () => {
      const seeded = await app.seedTenant();

      expect((await extraSeed(seeded.id, "asTenantAdmin")).status).toBe(200);
      const denied = await extraSeed(seeded.id, "asSystemAdmin");

      expect(denied.status).toBe(500);
      expect(await denied.json()).toEqual({
        error: expect.stringMatching(new RegExp(`${LEDGER_NOTE_CREATE} failed:.*access_denied`)),
      });
      const rows = await selectMany(app.stack.db, ledgerNoteTable);
      expect(rows.map((row) => [row["tenantId"], row["title"]])).toEqual([[seeded.id, "as-admin"]]);
    });

    test("tenant.seed on the seedTenant fixture reaches the seeder over HTTP", async () => {
      await app.withSeedFixture(async (seedTenantFixture) => {
        const tenant = await seedTenantFixture();

        expect(await tenant.seed("notes", { titles: ["via fixture"] })).toEqual({
          created: 1,
          tenantId: tenant.id,
        });
        expect(await tenant.api.queryOk<string[]>(NOTE_LIST, {})).toEqual(["via fixture"]);
        await expect(tenant.seed("missing")).rejects.toThrow(/404/);
      });
    });
  });

  test("GET /__test/inbox returns only the recipient's messages of the tenant", async () => {
    const seeded = await app.seedTenant();
    const otherTenant = await app.seedTenant();
    const transport = await tenantMailTransport(seeded.id);
    await transport.send({ to: "Alice@example.test", subject: "for alice", html: "<p>a</p>" });
    await transport.send({ to: "bob@example.test", subject: "for bob", html: "<p>b</p>" });

    const to = "alice@example.test";
    expect(await inboxSubjects(app, { tenantId: seeded.id, to })).toEqual(["for alice"]);
    expect(await inboxSubjects(app, { tenantId: otherTenant.id, to })).toEqual([]);
    expect((await getInbox(app, { tenantId: "not-a-uuid", to })).status).toBe(400);
  });
});

describe("seed routes without options", () => {
  const app = seededAppForSuite();

  test("only the built-in roles are seedable, everything else is 400", async () => {
    const seeded = await app.seedTenant();

    for (const roles of [["system"], ["systemadmin"], ["Reviewer"], []]) {
      const res = await app.post(SEED_ROUTES.seedUser, { tenantId: seeded.id, roles });
      expect(res.status).toBe(400);
    }
    const noUuid = { tenantId: "not-a-uuid", roles: ["Member"] };
    expect((await app.post(SEED_ROUTES.seedUser, noUuid)).status).toBe(400);
    const appRole = { tenantId: seeded.id, roles: [APP_ROLE] };
    const res = await app.post(SEED_ROUTES.seedUser, appRole);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: expect.stringContaining("not a seedable role; allowed: TenantAdmin, Member"),
    });
    expect(await membershipRoles(app.stack.db, { tenantId: seeded.id })).toHaveLength(1);
  });

  test("no seeder is registered: 404", async () => {
    const { id: tenantId } = await app.seedTenant();
    const res = await app.post(SEED_ROUTES.extraSeed, { tenantId, seeder: "notes", body: {} });
    expect(res.status).toBe(404);
  });

  test("the inbox is 501: neither the tenant feature nor mailOutbox is available", async () => {
    const to = "a@example.test";
    expect((await getInbox(app, { tenantId: crypto.randomUUID(), to })).status).toBe(501);
    expect((await getInbox(app, { to })).status).toBe(501);
  });

  test("tenant.addUser carries an explicit displayName onto the created user row", async () => {
    await app.withSeedFixture(async (seedTenantFixture) => {
      const tenant = await seedTenantFixture();
      const member = await tenant.addUser(["Member"], { displayName: "Priya Screenshot" });

      expect(await fetchDecrypted(app, userTable, userEntity, member.id)).toMatchObject({
        displayName: "Priya Screenshot",
      });
    });
  });
});

describe("GET /__test/inbox with only mailOutbox mounted", () => {
  const outbox = createInMemoryTransport();
  const app = seededAppForSuite([noteFeature], { mailOutbox: outbox });

  test("reads a mail by `to`, with and without a tenantId, never without a token", async () => {
    const to = "outbox@example.test";
    await outbox.send({ to, subject: "outbox mail", html: "<p>x</p>" });

    expect(await inboxSubjects(app, { to })).toEqual(["outbox mail"]);
    expect(await inboxSubjects(app, { to, tenantId: crypto.randomUUID() })).toEqual([
      "outbox mail",
    ]);
    expect((await getInbox(app, { to }, null)).status).toBe(401);
  });

  test("passes the plain-text part through, and omits `text` for html-only mails", async () => {
    const to = "text-part@example.test";
    await outbox.send({ to, subject: "html only", html: "<p>h</p>" });
    await outbox.send({ to, subject: "multipart", html: "<p>h</p>", text: "plain body" });

    const [multipart, htmlOnly] = await inboxMessages(app, { to });

    expect(multipart).toMatchObject({ subject: "multipart", text: "plain body" });
    expect(htmlOnly?.subject).toBe("html only");
    expect(htmlOnly).not.toHaveProperty("text");
  });

  test("mails come back newest first; mailCapture with match still finds the older", async () => {
    const to = "dup@example.test";
    await outbox.send({ to, subject: "first", html: "<p>1</p>" });
    await outbox.send({ to, subject: "second", html: "<p>2</p>" });

    expect(await inboxSubjects(app, { to })).toEqual(["second", "first"]);

    const context = await app.newContext();
    const older = await mailCapture(context, to, { match: (mail) => mail.subject === "first" });
    expect(older.subject).toBe("first");
    expect((await mailCapture(context, to)).subject).toBe("second");
  });
});

describe("GET /__test/inbox with tenant buffer and mailOutbox mounted", () => {
  const outbox = createInMemoryTransport();
  const app = seededAppForSuite(mailFeatures, { mailOutbox: outbox });

  test("tenant mails come first, then outbox mails, each newest first", async () => {
    const seeded = await app.seedTenant();
    const transport = await tenantMailTransport(seeded.id);
    const to = "both@example.test";
    await transport.send({ to, subject: "tenant-1", html: "<p>1</p>" });
    await transport.send({ to, subject: "tenant-2", html: "<p>2</p>" });
    await outbox.send({ to, subject: "outbox-1", html: "<p>3</p>" });
    await outbox.send({ to, subject: "outbox-2", html: "<p>4</p>" });

    expect(await inboxSubjects(app, { tenantId: seeded.id, to })).toEqual([
      "tenant-2",
      "tenant-1",
      "outbox-2",
      "outbox-1",
    ]);
  });
});
