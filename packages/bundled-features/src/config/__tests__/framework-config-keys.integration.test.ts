// The config values the framework itself reads: ctx.tz from tenant:config:timezone and the grace
// period of soft-deleted rows.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createEntity,
  createTenantConfig,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineEntityListHandler,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { colleagueOf, runJob, waitFor, writtenAt } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  setupTestStack,
  type TestDb,
  type TestStack,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { ConfigHandlers } from "../web/constants.ts";
import { configStackForSuite, configStackOptions, newAdmin } from "./config-stage.ts";

const TIMEZONE = "tenant:config:timezone";
const GRACE_DAYS = "soft-delete:config:grace-days";
const openToAll = { reason: "test handler callable by any signed-in test user" };
const adminOnly = { access: { roles: ["Admin"] } };

// Stands in for the bundled tenant feature: same qualified key, none of its entities.
const tenant = defineFeature("tenant", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      timezone: createTenantConfig("select", {
        default: "UTC",
        options: ["UTC", "Europe/Berlin", "Asia/Tokyo"],
        write: access.roles("Admin"),
      }),
    },
  });
});

const thing = createEntity({
  name: "thing",
  table: "config_grace_things",
  softDelete: true,
  fields: {
    label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
});
const thingTable = buildEntityTable(thing);

const probe = defineFeature("probe", (r) => {
  r.requires({ features: ["tenant"] });
  r.entity(thing);
  r.writeHandler(defineEntityCreateHandler("thing", thing, adminOnly));
  r.writeHandler(defineEntityDeleteHandler("thing", thing, adminOnly));
  r.queryHandler(defineEntityListHandler("thing", thing, adminOnly));
  r.writeHandler({
    name: "read-tz",
    schema: z.object({}),
    handler: async (_event, { tz }) => ({
      isSuccess: true,
      data: { tenant: tz.tenant, user: tz.user },
    }),
    access: { openToAll },
  });
  // The nested write resolves ctx.tz inside the transaction that then rolls back.
  r.writeHandler({
    name: "set-tz-then-fail",
    schema: z.object({}),
    handler: async (_event, { dispatch }) => {
      await dispatch.write(ConfigHandlers.set, { key: TIMEZONE, value: "Asia/Tokyo" });
      await dispatch.write("probe:write:read-tz", {});
      return writeFailure(new UnprocessableError("rolled_back_on_purpose"));
    },
    ...adminOnly,
  });
  // A query, not a write: only reads outside a transaction fill the timezone cache.
  r.queryHandler({
    name: "read-tz",
    schema: z.object({}),
    handler: async (_query, { tz }) => ({ tenant: tz.tenant }),
    access: { openToAll },
  });
});

const shortGrace = newAdmin();
const defaultGrace = newAdmin();

const { stack, set } = configStackForSuite([tenant, probe], {
  jobs: {
    consumerLane: "worker",
    getActiveTenantIds: async () => [shortGrace.tenantId, defaultGrace.tenantId],
  },
});

describe("ctx.tz", () => {
  const timezonesOf = (user: SessionUser) => stack.http.writeOk("probe:write:read-tz", {}, user);

  test("is UTC while neither tenant nor user has a timezone", async () => {
    expect(await timezonesOf(newAdmin())).toEqual({ tenant: "UTC", user: "UTC" });
  });

  test("takes the tenant's timezone, which a user's own one beats for the user", async () => {
    const admin = newAdmin();
    await set(admin, TIMEZONE, "Europe/Berlin");
    const inherited = { tenant: "Europe/Berlin", user: "Europe/Berlin" };
    expect(await timezonesOf(admin)).toEqual(inherited);

    const traveller = { ...colleagueOf(admin), timezone: "Asia/Tokyo" };
    expect(await timezonesOf(traveller)).toEqual({ tenant: "Europe/Berlin", user: "Asia/Tokyo" });
  });

  test("never caches a timezone read inside a rolled-back transaction", async () => {
    const admin = newAdmin();
    const error = await stack.http.writeErr("probe:write:set-tz-then-fail", {}, admin);
    expect(error).toMatchObject({ details: { reason: "rolled_back_on_purpose" } });
    expect(await timezonesOf(admin)).toEqual({ tenant: "UTC", user: "UTC" });
  });
});

// Two stacks on one database and one Redis namespace stand in for two API pods.
describe("the timezone cache of two pods", () => {
  let sharedDb: TestDb;
  let podA: TestStack;
  let podB: TestStack;

  const bootPod = (options: { sharedRedisWith?: TestStack } = {}) =>
    setupTestStack(
      configStackOptions([tenant, probe], {
        dbName: sharedDb.dbName,
        persistentDb: true,
        cacheSync: true,
        ...options,
      }),
    );

  beforeAll(async () => {
    sharedDb = await createTestDb({ applicationRole: true });
    podA = await bootPod();
    podB = await bootPod({ sharedRedisWith: podA });
  });

  afterAll(async () => {
    await podB.cleanup();
    await podA.cleanup();
    await sharedDb.cleanup();
  });

  test("a write on one pod reaches the warm cache of the other", async () => {
    const admin = newAdmin();
    const readOnB = () => podB.http.queryOk<{ tenant: string }>("probe:query:read-tz", {}, admin);
    expect(await readOnB()).toEqual({ tenant: "UTC" });

    const payload = { key: TIMEZONE, value: "Europe/Berlin" };
    await podA.http.writeOk(ConfigHandlers.set, payload, admin);
    await waitFor(async () => (await readOnB()).tenant === "Europe/Berlin");
  });
});

describe("the grace days of soft-deleted rows", () => {
  const setGraceDays = (user: SessionUser, days: number) =>
    set(colleagueOf(user, ["SystemAdmin"]), GRACE_DAYS, days);

  function thingDeletedTenDaysAgo(user: SessionUser): Promise<string> {
    const deletedAt = getTemporal()
      .Now.instant()
      .subtract({ hours: 10 * 24 });
    return writtenAt(deletedAt, async () => {
      const payload = { label: "x" };
      const { id } = await stack.http.writeOk<{ id: string }>(
        "probe:write:thing:create",
        payload,
        user,
      );
      await stack.http.writeOk("probe:write:thing:delete", { id }, user);
      return id;
    });
  }

  test("the cleanup purges by the tenant's own grace days, else by the default", async () => {
    await setGraceDays(shortGrace, 7);
    const expiredId = await thingDeletedTenDaysAgo(shortGrace);
    const keptId = await thingDeletedTenDaysAgo(defaultGrace);
    expect(await selectMany(stack.db, thingTable, { id: expiredId })).toHaveLength(1);

    await runJob(stack, "soft-delete:job:cleanup");
    expect(await selectMany(stack.db, thingTable, { id: expiredId })).toHaveLength(0);
    expect(await selectMany(stack.db, thingTable, { id: keptId })).toHaveLength(1);
  });

  test("the trash list names the tenant's grace days, the live list none", async () => {
    const [admin, withDefault] = [newAdmin(), newAdmin()];
    await setGraceDays(admin, 14);
    const list = (user: SessionUser, payload = {}) =>
      stack.http.queryOk<object>("probe:query:thing:list", payload, user);
    const trash = { onlyDeleted: true };
    expect(await list(admin, trash)).toMatchObject({ retentionDays: 14 });
    expect(await list(withDefault, trash)).toMatchObject({ retentionDays: 30 });
    expect(await list(admin)).not.toHaveProperty("retentionDays");
  });
});
