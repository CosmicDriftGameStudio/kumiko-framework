// Entering, listing and ending substitutes stays inside the caller's own tenant, and a simple
// member can only do for themselves what the team leader can do for everybody.

import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { deleteRows } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryAbsencesTable } from "../tables.ts";

const tenantId = testTenantId(794);
const otherTenantId = testTenantId(795);
let stack: TestStack;
let counter = 0;

type Row = {
  id: string;
  personName: string;
  substituteName: string;
  state: string;
  stateText: string;
  canEnd: boolean;
};

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
    ],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    deliveryAbsencesTable,
  });
  await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Hausverwaltung Berger" });
  await seedTenant(stack.db, { id: otherTenantId, key: `t-${otherTenantId}`, name: "Fremd" });
});

afterAll(async () => {
  setSystemTime();
  await stack.cleanup();
});

beforeEach(async () => {
  setSystemTime(new Date("2026-12-20T12:00:00Z"));
  await deleteRows(
    stack.db,
    deliveryAbsencesTable,
    { tenantId },
    { projectionOnly: "test starts without absences" },
  );
});

async function person(displayName: string, tenant = tenantId): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `absence-admin-${counter}@example.com`,
    displayName,
    passwordHash: "x",
    emailVerified: true,
    locale: "de",
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: tenant, roles: ["Member"] });
  return id;
}

const asLeader = () => createTestUser({ id: 7101, tenantId, roles: ["TenantAdmin"] });
const asMember = (id: string) => createTestUser({ id, tenantId, roles: ["TenantMember"] });
const enter = (as: ReturnType<typeof asLeader>, body: Record<string, string>) =>
  stack.http.writeErr(DeliveryHandlers.createAbsence, body, as);
const list = (as: ReturnType<typeof asLeader>) =>
  stack.http.queryOk<{ rows: Row[] }>(DeliveryQueries.absences, {}, as);

describe("entering a substitute", () => {
  test("the team leader enters it for anybody, and the list shows a plain sentence per state", async () => {
    const anna = await person("Anna Berger");
    const ben = await person("Ben Weber");
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2026-12-24", endsOn: "2026-12-31" },
      asLeader(),
    );

    const { rows } = await list(asLeader());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      personName: "Anna Berger",
      substituteName: "Ben Weber",
      state: "upcoming",
      canEnd: true,
    });
    expect(rows[0]?.stateText).toContain("24");
  });

  test("a member enters a substitute for themselves but not for somebody else", async () => {
    const anna = await person("Anna Berger");
    const ben = await person("Ben Weber");
    const days = { startsOn: "2026-12-24", endsOn: "2026-12-31" };

    const foreign = await enter(asMember(ben), { userId: anna, substituteUserId: ben, ...days });
    expect(foreign.httpStatus).toBe(422);
    expect(foreign.i18nKey).toBe("delivery.errors.absenceOnlyOwn");

    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: ben, substituteUserId: anna, ...days },
      asMember(ben),
    );
  });

  test("somebody from another tenant cannot be the substitute or the absent person", async () => {
    const anna = await person("Anna Berger");
    const stranger = await person("Fritz Fremd", otherTenantId);
    const days = { startsOn: "2026-12-24", endsOn: "2026-12-31" };

    for (const body of [
      { userId: anna, substituteUserId: stranger, ...days },
      { userId: stranger, substituteUserId: anna, ...days },
    ]) {
      const refused = await enter(asLeader(), body);
      expect(refused.httpStatus).toBe(422);
      expect(refused.i18nKey).toBe("delivery.errors.absenceNotMember");
    }
  });

  test.each([
    ["the same person", { endsOn: "2026-12-31" }, "same", "delivery.errors.absenceSamePerson"],
    [
      "an end before the start",
      { startsOn: "2026-12-31", endsOn: "2026-12-24" },
      "other",
      "delivery.errors.absenceEndBeforeStart",
    ],
    [
      "an end in the past",
      { startsOn: "2026-12-01", endsOn: "2026-12-10" },
      "other",
      "delivery.errors.absenceInPast",
    ],
  ])("%s is refused with its own sentence", async (_name, days, who, key) => {
    const anna = await person("Anna Berger");
    const ben = await person("Ben Weber");
    const refused = await enter(asLeader(), {
      userId: anna,
      substituteUserId: who === "same" ? anna : ben,
      startsOn: "2026-12-24",
      ...days,
    });
    expect(refused.httpStatus).toBe(422);
    expect(refused.i18nKey).toBe(key);
  });

  test("overlapping days of the same person are refused, days next to them are fine", async () => {
    const anna = await person("Anna Berger");
    const ben = await person("Ben Weber");
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2026-12-24", endsOn: "2026-12-31" },
      asLeader(),
    );

    const overlap = await enter(asLeader(), {
      userId: anna,
      substituteUserId: ben,
      startsOn: "2026-12-30",
      endsOn: "2027-01-05",
    });
    expect(overlap.i18nKey).toBe("delivery.errors.absenceOverlap");

    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2027-01-01", endsOn: "2027-01-05" },
      asLeader(),
    );
  });

  test("two submits at the same time for the same person leave exactly one absence", async () => {
    const anna = await person("Anna Berger");
    const ben = await person("Ben Weber");
    const submit = () =>
      stack.http.write(
        DeliveryHandlers.createAbsence,
        { userId: anna, substituteUserId: ben, startsOn: "2026-12-24", endsOn: "2026-12-31" },
        asLeader(),
      );

    const responses = await Promise.all([submit(), submit()]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 422]);
    const refused = responses.find((response) => response.status === 422);
    expect(await refused?.text()).toContain("delivery.errors.absenceOverlap");
    expect((await list(asLeader())).rows).toHaveLength(1);
  });

  test("the form prefills the last substitute only while that person is still a member", async () => {
    const anna = await person("Anna Berger");
    const ben = await person("Ben Weber");
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2026-12-24", endsOn: "2026-12-31" },
      asMember(anna),
    );
    const defaults = () =>
      stack.http.queryOk<{ substituteUserId?: string }>(
        DeliveryQueries.absenceDefaults,
        {},
        asMember(anna),
      );
    expect((await defaults()).substituteUserId).toBe(ben);

    await deleteRows(
      stack.db,
      tenantMembershipsTable,
      { tenantId, userId: ben },
      { projectionOnly: "the substitute has left the tenant" },
    );

    expect((await defaults()).substituteUserId).toBeUndefined();
  });
});

describe("who sees and ends what", () => {
  test("a member sees only their own entries and those naming them as substitute, the leader all", async () => {
    const anna = await person("Anna Berger");
    const ben = await person("Ben Weber");
    const carl = await person("Carl Meier");
    const dora = await person("Dora Klein");
    const days = { startsOn: "2026-12-24", endsOn: "2026-12-31" };
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, ...days },
      asLeader(),
    );
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: carl, substituteUserId: dora, ...days },
      asLeader(),
    );

    expect((await list(asLeader())).rows).toHaveLength(2);
    expect((await list(asMember(anna))).rows.map((row) => row.personName)).toEqual(["Anna Berger"]);
    expect((await list(asMember(ben))).rows.map((row) => row.substituteName)).toEqual([
      "Ben Weber",
    ]);
    const bensRow = (await list(asMember(ben))).rows[0];
    expect(bensRow?.canEnd).toBe(false);
  });

  test("another tenant's leader sees nothing and cannot end the entry", async () => {
    const anna = await person("Anna Berger");
    const ben = await person("Ben Weber");
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2026-12-24", endsOn: "2026-12-31" },
      asLeader(),
    );
    const id = (await list(asLeader())).rows[0]?.id;
    const foreignLeader = createTestUser({
      id: 7102,
      tenantId: otherTenantId,
      roles: ["TenantAdmin"],
    });

    expect((await list(foreignLeader)).rows).toHaveLength(0);
    const refused = await stack.http.writeErr(DeliveryHandlers.endAbsence, { id }, foreignLeader);
    expect(refused.i18nKey).toBe("delivery.errors.absenceNotFound");
    expect((await list(asLeader())).rows[0]?.state).toBe("upcoming");
  });

  test("the absent person ends their own entry, a member who is only the substitute cannot, and afterwards it reads as ended", async () => {
    const anna = await person("Anna Berger");
    const ben = await person("Ben Weber");
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2026-12-20", endsOn: "2026-12-31" },
      asLeader(),
    );
    const id = (await list(asLeader())).rows[0]?.id;

    const refused = await stack.http.writeErr(DeliveryHandlers.endAbsence, { id }, asMember(ben));
    expect(refused.i18nKey).toBe("delivery.errors.absenceNotFound");

    await stack.http.writeOk(DeliveryHandlers.endAbsence, { id }, asMember(anna));
    const afterwards = (await list(asMember(anna))).rows[0];
    expect(afterwards).toMatchObject({
      state: "ended",
      substituteName: "Ben Weber",
      canEnd: false,
    });

    const again = await stack.http.writeErr(DeliveryHandlers.endAbsence, { id }, asLeader());
    expect(again.i18nKey).toBe("delivery.errors.absenceAlreadyEnded");
  });
});
