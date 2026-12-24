import { describe, expect, test } from "bun:test";
import { runDevApp } from "@cosmicdrift/kumiko-dev-server";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  append,
  eventsTable,
  runSeedWritesAt,
  SeedModeDisabledError,
  SeedTimeOrderError,
} from "@cosmicdrift/kumiko-framework/event-store";
import { eventConsumerStateTable, pruneEvents } from "@cosmicdrift/kumiko-framework/pipeline";
import * as z from "zod";
import { createHttpApi } from "../e2e/auth-kit";
import { SEED_ENABLE_ENV, SEED_ROUTES } from "../e2e/constants";
import { seedRouteHeaders } from "../e2e/mail-capture";
import type { E2eExtraSeeder } from "../e2e/seed-route";
import { freeLoopbackPort } from "../helpers/free-loopback-port.ts";
import { withEnv } from "../helpers/with-env.ts";
import { drainEventConsumers } from "../stack/index.ts";
import { NOTE_CREATE, NOTE_UPDATE, noteFeature, noteTable, seededAppForSuite } from "./seeded-app";

const backdatedSeedBodySchema = z.strictObject({ daysAgo: z.number() });
const createdNoteSchema = z.object({ id: z.string(), data: z.object({ version: z.number() }) });

const seedBackdatedNote: E2eExtraSeeder = async (ctx, _tenantId, body) => {
  const { daysAgo } = backdatedSeedBodySchema.parse(body);
  const createdAt = Temporal.Now.instant().subtract({ hours: daysAgo * 24 });
  return runSeedWritesAt(createdAt, async () => {
    const created = createdNoteSchema.parse(await ctx.write(NOTE_CREATE, { title: "old" }));
    await ctx.write(NOTE_UPDATE, {
      id: created.id,
      version: created.data.version,
      changes: { title: "older update" },
    });
    return { id: created.id, createdAtMs: createdAt.epochMilliseconds };
  });
};

const seedNoteNow: E2eExtraSeeder = async (ctx) => {
  const created = createdNoteSchema.parse(await ctx.write(NOTE_CREATE, { title: "now" }));
  return { id: created.id };
};

const app = seededAppForSuite([noteFeature], {
  extraSeeders: { backdated: seedBackdatedNote, unscoped: seedNoteNow },
});

const seederReplySchema = z.object({
  result: z.object({ id: z.string(), createdAtMs: z.number().default(0) }),
});

async function runSeeder(tenantId: string, seeder: string, body: unknown = {}) {
  const res = await app.post(SEED_ROUTES.extraSeed, { tenantId, seeder, body });
  expect(res.status).toBe(200);
  return seederReplySchema.parse(await res.json()).result;
}

const eventsOf = (aggregateId: string) =>
  selectMany<{ id: bigint; version: number; createdAt: Temporal.Instant }>(
    app.stack.db,
    eventsTable,
    { aggregateId },
    { orderBy: { col: "version", direction: "asc" } },
  );

const daysBeforeNow = (days: number) => Temporal.Now.instant().subtract({ hours: days * 24 });

describe("seed writes with a caller-set event time", () => {
  test("a seed write 90 days back lands with that time in events and projection row", async () => {
    const tenant = await app.seedTenant();

    const seeded = await runSeeder(tenant.id, "backdated", { daysAgo: 90 });

    const seededAt = Temporal.Instant.fromEpochMilliseconds(seeded.createdAtMs);
    const events = await eventsOf(seeded.id);
    expect(events.map((event) => [event.version, event.createdAt.epochMilliseconds])).toEqual([
      [1, seeded.createdAtMs],
      [2, seeded.createdAtMs],
    ]);
    expect(await selectMany(app.stack.db, noteTable, { id: seeded.id })).toMatchObject([
      { insertedAt: seededAt, modifiedAt: seededAt },
    ]);
  });

  test("outside the scope the next write is stamped with the real clock again", async () => {
    const tenant = await app.seedTenant();
    await runSeeder(tenant.id, "backdated", { daysAgo: 90 });
    const before = Date.now();

    const live = await runSeeder(tenant.id, "unscoped");

    const [event] = await eventsOf(live.id);
    expect(event?.createdAt.epochMilliseconds).toBeGreaterThanOrEqual(before - 1000);
  });

  test("back-dated events keep id order, reach consumers and stay prunable by age", async () => {
    const tenant = await app.seedTenant();
    const live = await runSeeder(tenant.id, "unscoped");
    const old = await runSeeder(tenant.id, "backdated", { daysAgo: 90 });

    const [liveEvent] = await eventsOf(live.id);
    const [oldEvent] = await eventsOf(old.id);
    if (!liveEvent || !oldEvent) throw new Error("expected both streams to have events");
    // The back-dated event was written last: higher id, older created_at.
    expect(oldEvent.id > liveEvent.id).toBe(true);
    expect(oldEvent.createdAt.epochMilliseconds).toBeLessThan(
      liveEvent.createdAt.epochMilliseconds,
    );

    const consumers = await selectMany<{ name: string }>(app.stack.db, eventConsumerStateTable);
    const [firstConsumer, ...otherConsumers] = consumers.map((consumer) => consumer.name);
    if (!firstConsumer) throw new Error("expected the stack to register event consumers");
    await drainEventConsumers(app.stack, [firstConsumer, ...otherConsumers]);

    // Cursors are id based: after the drain no consumer lags the back-dated rows (that would be a
    // ConsumerLagError), so the age-based prune guard accepts exactly the old stream.
    const pruned = await pruneEvents(app.stack.db, {
      aggregateTypes: ["note"],
      aggregateIds: [old.id, live.id],
      olderThanDays: 30,
      dryRun: true,
    });
    expect(pruned.deletedCount).toBe(2);
  });
});

describe("a seed write dated before its stream predecessor", () => {
  test("is rejected by the dispatcher and by append with the typed error", async () => {
    const tenant = await app.seedTenant();
    const tenantId = tenant.id as TenantId;
    const old = await runSeeder(tenant.id, "backdated", { daysAgo: 10 });
    const [predecessor] = await eventsOf(old.id);
    if (!predecessor) throw new Error("expected events");
    const tooEarly = predecessor.createdAt.subtract({ hours: 1 });

    const dispatched = await runSeedWritesAt(tooEarly, () =>
      app.stack.dispatcher.write(
        NOTE_UPDATE,
        { id: old.id, version: 2, changes: { title: "too early" } },
        createSystemUser(tenantId, [ROLES.SystemAdmin]),
      ),
    );
    const appended = runSeedWritesAt(tooEarly, () =>
      append(app.stack.db, {
        aggregateId: old.id,
        aggregateType: "note",
        tenantId,
        expectedVersion: 2,
        type: "note.touched",
        payload: {},
        metadata: { userId: "system" },
      }),
    );

    expect(dispatched.isSuccess).toBe(false);
    await expect(appended).rejects.toBeInstanceOf(SeedTimeOrderError);
    await expect(appended).rejects.toMatchObject({ aggregateId: old.id, version: 3 });
    expect(await eventsOf(old.id)).toHaveLength(2);
  });
});

describe("seed-mode boundary", () => {
  test.each([
    ["without seed mode", { [SEED_ENABLE_ENV]: undefined }],
    ["under NODE_ENV=production, even with the flag set", { NODE_ENV: "production" }],
  ])("runSeedWritesAt %s throws and never runs the callback", async (_label, env) => {
    let ran = false;

    const attempt = withEnv(env, () =>
      runSeedWritesAt(daysBeforeNow(1), async () => {
        ran = true;
      }),
    );

    await expect(attempt).rejects.toBeInstanceOf(SeedModeDisabledError);
    expect(ran).toBe(false);
  });

  test("booting with seed mode and NODE_ENV=production fails", async () => {
    const port = await freeLoopbackPort();

    const booting = withEnv({ NODE_ENV: "production" }, () =>
      runDevApp({ features: [noteFeature], port }),
    );

    await expect(booting).rejects.toBeInstanceOf(SeedModeDisabledError);
  });

  test("a normal request cannot set the event time by payload, metadata or headers", async () => {
    const tenant = await app.seedTenant();
    const ninetyDaysAgo = daysBeforeNow(90).toString();
    const context = await app.newLoggedInContext(tenant.admin, {
      ...seedRouteHeaders(),
      "x-seed-created-at": ninetyDaysAgo,
      "x-created-at": ninetyDaysAgo,
      "x-kumiko-created-at": ninetyDaysAgo,
      date: ninetyDaysAgo,
    });
    const before = Date.now();

    const created = await createHttpApi(context).writeOk<{ id: string }>(NOTE_CREATE, {
      title: "from a request",
      createdAt: ninetyDaysAgo,
      insertedAt: ninetyDaysAgo,
      metadata: { createdAt: ninetyDaysAgo },
      seedCreatedAt: ninetyDaysAgo,
    });

    const [event] = await eventsOf(created.id);
    expect(event?.createdAt.epochMilliseconds).toBeGreaterThanOrEqual(before - 1000);
  });

  test("the seed route refuses a createdAt in its body", async () => {
    const tenant = await app.seedTenant();

    const res = await app.post(SEED_ROUTES.extraSeed, {
      tenantId: tenant.id,
      seeder: "unscoped",
      createdAt: daysBeforeNow(90).toString(),
    });

    expect(res.status).toBe(400);
  });
});
