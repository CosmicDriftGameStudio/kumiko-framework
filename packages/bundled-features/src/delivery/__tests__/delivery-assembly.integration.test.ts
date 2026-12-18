// The pieces of the delivery admin together: sender of a Verwaltung in real mails, the proof on
// direct sending, the substitute title in mail and app list, and people of the platform tenant
// never showing up in a Verwaltung.

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import {
  createTestEnvelopeCipher,
  deleteRows,
  resetBlindIndexKeyForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { InAppQueries } from "../../channel-in-app/constants.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { openProofContent } from "../proofs.ts";
import { SenderConfigKeys } from "../sender-settings.ts";
import {
  deliveryAbsencesTable,
  deliveryProofsTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const tenantId: TenantId = testTenantId(961);
const foreignTenantId: TenantId = testTenantId(962);
const cipher = createTestEnvelopeCipher();
const transport = createInMemoryTransport();

const NORMAL = "assembly-probe:notify:normal";
const SECURITY = "assembly-probe:notify:security";
const PROVEN = "assembly-probe:notify:proven";
const NOW = new Date("2026-12-20T12:00:00Z");

const probe = defineFeature("assembly-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines", de: "Fristen" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
      "delivery.category.account.label": { en: "Account", de: "Konto" },
      "delivery.category.account.hint": { en: "Sign-in and security." },
    },
  });
  r.notification({
    name: "normal",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
      substitute: true,
    },
  });
  r.notification({
    name: "security",
    catalog: {
      kind: "security",
      category: "account",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "proven",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
      proof: {},
    },
  });
});

let stack: TestStack;
let service: DeliveryService;
let counter = 0;

const leader = createTestUser({ id: 9601, tenantId, roles: ["TenantAdmin"] });
const foreignLeader = createTestUser({
  id: 9602,
  tenantId: foreignTenantId,
  roles: ["TenantAdmin"],
});

beforeAll(async () => {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  stack = await setupTestStack({
    features: [
      localeDe(),
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      createPlainFallbackEmailFeature({
        transport,
        resolveEmail: async (userId: string) => `${userId}@mail.test`,
      }),
      ...authMailRendererFeatures(),
      probe,
    ],
    extraContext: (deps) => {
      const resolver = createConfigResolver();
      const configAccessorFactory = createConfigAccessorFactory(deps.registry, resolver);
      const ctx = createDeliveryTestContext(deps, {
        idempotencyRedis: deps.redis,
        addressCipher: cipher,
        defaultLocale: "de",
        tenantConfigFor: (tenant) =>
          configAccessorFactory({
            user: { id: createSystemUser(tenant).id, tenantId: tenant },
            db: createTenantDb({ db: deps.db, tenantId: tenant }),
          }),
      });
      service = scopedForTest(ctx.deliveryService);
      return {
        ...ctx,
        configResolver: resolver,
        configAccessorFactory,
      };
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
    notificationAddressOptOutsTable,
    notificationAddressBlocksTable,
    inAppMessagesTable,
    deliveryAbsencesTable,
    deliveryProofsTable,
  });
  await seedAuthMailTemplates(stack);
  await seedTenant(stack.db, {
    id: tenantId,
    key: "berger-assembly",
    name: "Hausverwaltung Berger",
  });
  await seedTenant(stack.db, { id: foreignTenantId, key: "fremd-assembly", name: "Fremd" });
});

afterAll(async () => {
  resetBlindIndexKeyForTests();
  await stack.cleanup();
});

beforeEach(async () => {
  setSystemTime(NOW);
  transport.sent.length = 0;
  await deleteRows(
    stack.db,
    deliveryAbsencesTable,
    {},
    { projectionOnly: "test starts without absences" },
  );
});

afterEach(() => setSystemTime());

async function member(displayName: string, tenant: TenantId = tenantId): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `assembly-${counter}@example.com`,
    displayName,
    passwordHash: "x",
    emailVerified: true,
    locale: "de",
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: tenant, roles: ["Member"] });
  return id;
}

async function sendMail(userId: string, type: string, tenant: TenantId = tenantId): Promise<void> {
  await service.notify(
    type,
    { to: userId, data: { title: "Frist läuft ab", body: "Bis Freitag" }, immediate: true },
    createSystemUser(tenant),
    tenant,
  );
}

const mailsTo = (userId: string) => transport.sent.filter((m) => m.to === `${userId}@mail.test`);
const setSender = (as: typeof leader, key: string, value: string) =>
  stack.http.write("config:write:set", { key, value, scope: "tenant" }, as);

describe("sender of a Verwaltung", () => {
  test("a name with an @ or a line break is refused, a plain name is stored", async () => {
    expect((await setSender(leader, SenderConfigKeys.senderName, "a@b.de")).ok).toBe(false);
    expect((await setSender(leader, SenderConfigKeys.senderName, "Berger\nBcc: x")).ok).toBe(false);
    expect((await setSender(leader, SenderConfigKeys.replyTo, "keine adresse")).ok).toBe(false);
    expect((await setSender(leader, SenderConfigKeys.senderName, "Hausverwaltung Berger")).ok).toBe(
      true,
    );
    expect((await setSender(leader, SenderConfigKeys.replyTo, "post@berger.example")).ok).toBe(
      true,
    );
  });

  test("normal mail carries the Verwaltung sender, security mail keeps the app sender, a foreign Verwaltung is unaffected", async () => {
    await setSender(leader, SenderConfigKeys.senderName, "Hausverwaltung Berger");
    await setSender(leader, SenderConfigKeys.replyTo, "post@berger.example");
    const ben = await member("Ben Weber");
    const stranger = await member("Fritz Fremd", foreignTenantId);

    await sendMail(ben, NORMAL);
    expect(mailsTo(ben)[0]).toMatchObject({
      fromName: "Hausverwaltung Berger",
      replyTo: "post@berger.example",
    });

    await sendMail(ben, SECURITY);
    const security = mailsTo(ben).at(-1);
    expect(security?.fromName).toBeUndefined();
    expect(security?.replyTo).toBeUndefined();

    await sendMail(stranger, NORMAL, foreignTenantId);
    expect(mailsTo(stranger)[0]?.fromName).toBeUndefined();
    expect(mailsTo(stranger)[0]?.replyTo).toBeUndefined();
  });

  test("the test mail goes only to the address of the person who pressed the button", async () => {
    await setSender(leader, SenderConfigKeys.senderName, "Hausverwaltung Berger");
    const ben = await member("Ben Weber");
    const chief = await seedUser(stack.db, {
      email: "chief-assembly@example.com",
      displayName: "Chefin",
      passwordHash: "x",
      emailVerified: true,
      locale: "de",
    });
    await seedTenantMembership(stack.db, {
      userId: chief.id,
      tenantId,
      roles: ["TenantAdmin"],
    });
    const caller = createTestUser({ id: 9603, tenantId, roles: ["TenantAdmin"] });
    const result = await stack.http.write(
      "delivery:write:send-sender-test",
      { to: ben },
      { ...caller, id: chief.id as typeof caller.id },
    );
    expect(result.ok).toBe(true);
    expect(mailsTo(ben)).toHaveLength(0);
    expect(mailsTo(chief.id)).toHaveLength(1);
    expect(mailsTo(chief.id)[0]?.fromName).toBe("Hausverwaltung Berger");
  });
});

describe("proof on direct sending", () => {
  test("a mail sent at once keeps its sealed text, readable only when opened", async () => {
    const ben = await member("Ben Weber");
    await service.notify(
      PROVEN,
      { to: ben, data: { title: "Mahnung Nr. 4711", body: "Bitte zahlen" }, immediate: true },
      createSystemUser(tenantId),
      tenantId,
    );
    const proofs = await selectMany<{ content: string }>(stack.db, deliveryProofsTable, {
      recipientId: ben,
    });
    expect(proofs).toHaveLength(1);
    expect(proofs[0]?.content).not.toContain("Mahnung Nr. 4711");
    const opened = await openProofContent(proofs[0]?.content ?? "", { tenantId }, cipher);
    expect(JSON.stringify(opened)).toContain("Mahnung Nr. 4711");
  });
});

describe("substitute title", () => {
  test("mail and app list both name the absent person in the title", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2026-12-20", endsOn: "2026-12-31" },
      leader,
    );
    await sendMail(anna, NORMAL);

    expect(mailsTo(ben).length).toBeGreaterThan(0);
    const inbox = await stack.http.queryOk<{ rows: readonly { title: string }[] }>(
      InAppQueries.inbox,
      {},
      createTestUser({ id: ben, tenantId, roles: ["Member"] }),
    );
    expect(inbox.rows.some((row) => row.title.includes("Vertretung für Anna Berger"))).toBe(true);
  });
});

describe("people of the platform tenant", () => {
  test("neither the selection, the list nor the entry of a team leader reaches them", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    const operator = await member("Betreiber Person", SYSTEM_TENANT_ID);
    const operatorSubstitute = await member("Betreiber Vertretung", SYSTEM_TENANT_ID);
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2026-12-24", endsOn: "2026-12-31" },
      leader,
    );

    const options = await stack.http.queryOk<{ rows: readonly { value: string }[] }>(
      "delivery:query:absence-options",
      { kind: "person" },
      leader,
    );
    expect(options.rows.map((row) => row.value)).not.toContain(operator);
    const substitutes = await stack.http.queryOk<{ rows: readonly { value: string }[] }>(
      "delivery:query:absence-options",
      { kind: "substitute", userId: anna },
      leader,
    );
    expect(substitutes.rows.map((row) => row.value)).not.toContain(operatorSubstitute);

    const refused = await stack.http.writeErr(
      DeliveryHandlers.createAbsence,
      {
        userId: anna,
        substituteUserId: operatorSubstitute,
        startsOn: "2027-01-05",
        endsOn: "2027-01-06",
      },
      leader,
    );
    expect(refused.httpStatus).toBe(422);

    const list = await stack.http.queryOk<{ rows: readonly { personName: string }[] }>(
      DeliveryQueries.absences,
      {},
      leader,
    );
    expect(list.rows.map((row) => row.personName)).toEqual(["Anna Berger"]);
  });
});

describe("absence options", () => {
  test("a member does not learn who someone else last represented", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    const carl = await member("Carl Meier");
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: carl, startsOn: "2026-12-24", endsOn: "2026-12-31" },
      leader,
    );
    const asBen = createTestUser({ id: ben, tenantId, roles: ["Member"] });
    const asLeader = await stack.http.queryOk<{ rows: readonly { value: string }[] }>(
      "delivery:query:absence-options",
      { kind: "substitute", userId: anna },
      leader,
    );
    expect(asLeader.rows[0]?.value).toBe(carl);
    const asMember = await stack.http.queryOk<{ rows: readonly { value: string }[] }>(
      "delivery:query:absence-options",
      { kind: "substitute", userId: anna },
      asBen,
    );
    expect(asMember.rows[0]?.value).not.toBe(carl);
    expect(asMember.rows.map((row) => row.value)).toContain(carl);
  });

  test("a member among 200 foreign entries still sees their own", async () => {
    const ben = await member("Ben Weber");
    const carl = await member("Carl Meier");
    const dora = await member("Dora Klein");
    for (let day = 0; day < 200; day++) {
      const start = Temporal.PlainDate.from("2027-01-01").add({ days: day * 2 });
      await stack.http.writeOk(
        DeliveryHandlers.createAbsence,
        {
          userId: carl,
          substituteUserId: dora,
          startsOn: start.toString(),
          endsOn: start.toString(),
        },
        leader,
      );
    }
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: ben, substituteUserId: dora, startsOn: "2026-12-24", endsOn: "2026-12-31" },
      leader,
    );
    const list = await stack.http.queryOk<{ rows: readonly { personName: string }[] }>(
      DeliveryQueries.absences,
      {},
      createTestUser({ id: ben, tenantId, roles: ["Member"] }),
    );
    expect(list.rows.map((row) => row.personName)).toEqual(["Ben Weber"]);
  });

  test("a foreign leader sees nothing of this Verwaltung", async () => {
    const list = await stack.http.queryOk<{ rows: readonly unknown[] }>(
      DeliveryQueries.absences,
      {},
      foreignLeader,
    );
    expect(list.rows).toHaveLength(0);
  });
});
