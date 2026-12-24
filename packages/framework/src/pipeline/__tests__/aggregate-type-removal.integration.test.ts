// Whole-type removal (`kumiko events prune`): exactly the named types leave the log, with
// everything per-aggregate hanging off them, and every kept row stays as it was.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
  testDatabaseUrl,
  withEnvForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { applicationRoleUrlOf } from "@cosmicdrift/kumiko-testing/stack";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { readRowLevelSecurityState } from "../../db/queries/rls-catalog.ts";
import { asRawClient } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createEntity, createRegistry, defineFeature } from "../../engine/index.ts";
import { archivedStreamsTable, archiveStream } from "../../event-store/archive.ts";
import { eventsTable } from "../../event-store/events-schema.ts";
import { append } from "../../event-store/index.ts";
import {
  createRebuildDeadLetterTable,
  rebuildDeadLetterTable,
  recordRebuildDeadLetters,
} from "../../event-store/rebuild-dead-letter.ts";
import { saveSnapshot, snapshotsTable } from "../../event-store/snapshot.ts";
import {
  createUpcasterDeadLetterTable,
  recordUpcasterDeadLetter,
  upcasterDeadLetterTable,
} from "../../event-store/upcaster-dead-letter.ts";
import { runEventsCli } from "../../events-cli.ts";
import { rebuildProjectionOrMultiStream } from "../../migrations/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { removeAggregateTypes } from "../aggregate-type-removal.ts";
import { entityWriter, plainText, rowsOf } from "./pipeline-stage.ts";

const RELEASE = "legacy-release";
const FILE = "legacy-file";
const KEPT = "kept-item";
const removedTypes = [RELEASE, FILE];

const releaseEntity = createEntity({
  name: RELEASE,
  table: "read_evprune_release",
  fields: { appId: plainText, name: plainText },
});
const named = (name: string) =>
  createEntity({
    name,
    table: `read_evprune_${name.toLowerCase().replaceAll("-", "_")}`,
    fields: { name: plainText },
  });
const fileEntity = named(FILE);
const keptEntity = named(KEPT);

const feature = defineFeature("evprune", (r) => {
  r.entity(releaseEntity);
  r.entity(fileEntity);
  r.entity(keptEntity);
});

const mixedProjection = (name: string, ...sources: readonly [string, string]) =>
  defineFeature("evprunemixed", (r) => {
    for (const source of sources) r.entity(named(source));
    r.projection({
      name,
      source: [...sources],
      table: buildEntityTable(named(sources[0])),
      apply: {},
    });
  });
// The dotted key stands for the removed type, the qualified one has no derivable aggregate type.
const mixedMultiStream = defineFeature("evprunemsp", (r) => {
  r.entity(named("msp-a"));
  r.multiStreamProjection({
    name: "msp-both",
    table: buildEntityTable(named("msp-a")),
    apply: { "msp-a.created": async () => {}, "evprunemsp:event:other": async () => {} },
  });
});

const plainDatabaseUrlOf = (url: string, dbName: string) =>
  Object.assign(new URL(url), { pathname: `/${dbName}` }).toString();

describe.each([
  ["superuser without policies", "off", plainDatabaseUrlOf],
  ["application role under FORCE row level security", "on", applicationRoleUrlOf],
] as const)("aggregate type removal as %s", (_role, rowLevelSecurity, databaseUrlOf) => {
  const dbName = `kumiko_evprune_${generateId().slice(-8)}`;
  const databaseUrl = databaseUrlOf(testDatabaseUrl(), dbName);
  withEnvForSuite({ DATABASE_URL: databaseUrl });
  const stack = setupTestStackForSuite(() => ({ features: [feature], dbName, rowLevelSecurity }));
  const releases = entityWriter(stack, releaseEntity);
  const files = entityWriter(stack, fileEntity);
  const kept = entityWriter(stack, keptEntity);

  beforeAll(async () => {
    await createRebuildDeadLetterTable(stack.db);
    await createUpcasterDeadLetterTable(stack.db);
  });
  emptyStackBeforeEachTest(stack);
  beforeEach(async () => {
    await withEsMaintenance(stack.db, (tx) =>
      asRawClient(tx).unsafe("TRUNCATE kumiko_upcaster_dead_letters, kumiko_rebuild_dead_letters"),
    );
    await seed();
  });

  // Both tenants own a release, a file and a kept item, each with a snapshot; one file is archived.
  async function seed(): Promise<void> {
    const { admin, otherTenant } = TestUsers;
    for (const user of [admin, otherTenant]) {
      const { tenantId } = user;
      const stored = {
        [RELEASE]: await releases.create({ appId: "a1", name: "release" }, user),
        [FILE]: await files.create({ name: "file" }, user),
        [KEPT]: await kept.create({ name: "kept" }, user),
      };
      for (const [aggregateType, aggregateId] of Object.entries(stored)) {
        const state = { name: "snap" };
        await saveSnapshot(stack.db, { aggregateId, tenantId, aggregateType, version: 1, state });
      }
      if (user === otherTenant) continue;
      const file = { tenantId, aggregateId: stored[FILE], aggregateType: FILE };
      await archiveStream(stack.db, { ...file, archivedBy: user.id });
    }
    // As in prod: an old event of a type whose entity has since gained a required column.
    const event = await append(stack.db, {
      aggregateId: generateId(),
      aggregateType: RELEASE,
      tenantId: admin.tenantId,
      expectedVersion: 0,
      type: `${RELEASE}.created`,
      payload: { name: "old" },
      metadata: { userId: admin.id },
    });
    const failure = { event, error: "x" };
    await recordUpcasterDeadLetter(stack.db, { ...failure, fromVersion: 1, targetVersion: 2 });
    await recordRebuildDeadLetters(stack.db, "evprune:projection:legacy-release", [failure]);
  }

  type Typed = { readonly aggregateType: string };
  async function world() {
    return {
      events: await rowsOf<Typed>(stack.db, eventsTable),
      snapshots: await rowsOf<Typed>(stack.db, snapshotsTable),
      archivedStreams: await rowsOf<Typed>(stack.db, archivedStreamsTable),
      upcasterDeadLetters: await rowsOf<Typed>(stack.db, upcasterDeadLetterTable),
      rebuildDeadLetters: await rowsOf<Typed>(stack.db, rebuildDeadLetterTable),
      releases: await rowsOf(stack.db, releases.table),
      files: await rowsOf(stack.db, files.table),
      kept: await rowsOf(stack.db, kept.table),
    };
  }
  type World = Awaited<ReturnType<typeof world>>;
  const sizeOf = (rows: World) =>
    Object.fromEntries(Object.entries(rows).map(([name, { length }]) => [name, length]));
  const onlyKept = (rows: readonly Typed[]) =>
    rows.filter(({ aggregateType }) => aggregateType === KEPT);
  const withoutRemovedTypes = (before: World): World => ({
    events: onlyKept(before.events),
    snapshots: onlyKept(before.snapshots),
    archivedStreams: [],
    upcasterDeadLetters: [],
    rebuildDeadLetters: [],
    releases: [],
    files: [],
    kept: before.kept,
  });

  const remove = (types: readonly string[], apply: boolean, registry = stack.registry) =>
    removeAggregateTypes(stack.unscopedDb, registry, { types: [...types], apply });

  async function prune(...argv: readonly string[]) {
    const lines: string[] = [];
    const out = { log: (l: string) => lines.push(l), err: (l: string) => lines.push(`ERR ${l}`) };
    const code = await runEventsCli([...argv], out, { features: [feature], rowLevelSecurity });
    return { code, text: lines.join("\n") };
  }

  test("the read tables are under row level security only for the application role", async () => {
    const isOn = rowLevelSecurity === "on";
    const state = await readRowLevelSecurityState(stack.db, "public", "read_evprune_release");
    expect(state).toMatchObject({ enabled: isOn, forced: isOn });
  });

  test("a dry run counts every tenant per type and deletes nothing", async () => {
    const before = await world();
    expect(sizeOf(before)).toEqual({
      events: 7,
      snapshots: 6,
      archivedStreams: 1,
      upcasterDeadLetters: 1,
      rebuildDeadLetters: 1,
      releases: 2,
      files: 2,
      kept: 2,
    });

    const { plan, deleted } = await remove(removedTypes, false);

    expect(deleted).toBeUndefined();
    expect(plan.stats).toEqual([
      { aggregateType: RELEASE, events: 3, aggregates: 3, tenants: 2 },
      { aggregateType: FILE, events: 2, aggregates: 2, tenants: 2 },
    ]);
    expect(await world()).toEqual(before);
  });

  test("apply removes exactly the named types of every tenant", async () => {
    const before = await world();

    const { deleted } = await remove(removedTypes, true);

    expect(deleted).toEqual({
      events: 5,
      snapshots: 4,
      archivedStreams: 1,
      upcasterDeadLetters: 1,
      rebuildDeadLetters: 1,
      projectionRows: {
        [`evprune:projection:${RELEASE}-entity`]: 2,
        [`evprune:projection:${FILE}-entity`]: 2,
      },
    });
    expect(await world()).toEqual(withoutRemovedTypes(before));
  });

  test("a rebuild over the registry fails on the old event before and passes after", async () => {
    const rebuildAll = async () => {
      for (const name of stack.registry.getAllProjections().keys()) {
        await rebuildProjectionOrMultiStream(name, {
          db: stack.unscopedDb,
          registry: stack.registry,
        });
      }
    };
    const before = await world();
    await expect(rebuildAll()).rejects.toThrow(/null value|not-null|app_id/i);

    await remove(removedTypes, true);
    await rebuildAll();

    expect(await world()).toEqual(withoutRemovedTypes(before));
  });

  test.each([
    ["a projection", "mixed-a", "mixed-both", mixedProjection("mixed-both", "mixed-a", "mixed-b")],
    // camelCase entity names are written to the event store under their kebab-case form.
    [
      "a camelCase source",
      "camel-a",
      "camel-both",
      mixedProjection("camel-both", "camelA", "camelB"),
    ],
    ["an event without an aggregate type", "msp-a", "msp-both", mixedMultiStream],
  ])("refuses, deleting nothing, when %s mixes removed and other types", async (...row) => {
    const [, type, projection, mixed] = row;
    const before = await world();
    await expect(remove([type], true, createRegistry([feature, mixed]))).rejects.toThrow(
      new RegExp(`Refusing.*${projection}`),
    );
    expect(await world()).toEqual(before);
  });

  test("the CLI prints counts without --apply and deletes with it", async () => {
    const before = await world();

    const dryRun = await prune("prune", "--aggregate-type", RELEASE);
    expect(dryRun.code).toBe(0);
    expect(dryRun.text).toContain(`${RELEASE}: 3 events, 3 aggregates, 2 tenants`);
    expect(dryRun.text).toContain("Dry run");
    expect(dryRun.text).not.toContain(databaseUrl);
    expect(await world()).toEqual(before);

    expect((await prune("prune", "--aggregate-type", RELEASE, "--apply")).code).toBe(0);
    expect(await rowsOf<Typed>(stack.db, eventsTable)).toEqual(
      before.events.filter(({ aggregateType }) => aggregateType !== RELEASE),
    );

    expect((await prune("prune", "--aggregate-type", FILE, "--apply")).code).toBe(0);
    expect(await world()).toEqual(withoutRemovedTypes(before));
  });

  const unknown = ["--aggregate-type", "no-such-type"];
  const known = ["--aggregate-type", RELEASE];
  test.each([
    ["an unknown type", ["prune", ...unknown, "--apply"], "Unknown aggregate type"],
    ["an unknown next to a known type", ["prune", ...known, ...unknown, "--apply"], "no-such-type"],
    ["a missing type", ["prune", "--apply"], "At least one"],
    ["an unknown flag", ["prune", ...known, "--force"], "Unknown argument"],
    ["an unknown subcommand", ["purge"], "Unknown subcommand"],
  ])("the CLI refuses %s and changes nothing", async (_name, argv, message) => {
    const before = await world();
    const { code, text } = await prune(...argv);
    expect(code).toBe(1);
    expect(text).toContain(message);
    expect(await world()).toEqual(before);
  });
});
