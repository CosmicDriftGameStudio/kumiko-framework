// Event sourcing under concurrency on real bundled entities (tags, tag assignments) and
// the app's note entity, booted like the dev app with real sessions.

import { beforeAll, describe, expect, test } from "bun:test";
import { seedTenant } from "@cosmicdrift/kumiko-dev-server/testing";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import type { InProcessSeededTenant } from "@cosmicdrift/kumiko-testing";
import { devAppForSuite, rowsOfTenant } from "./app-stage";

const NOTE = "notes-demo:write:note";
const TAG = "tags:write:tag";
type Entity = typeof NOTE | typeof TAG;
const DETAIL: Record<Entity, string> = {
  [NOTE]: "notes-demo:query:note:detail",
  [TAG]: "tags:query:tag:detail",
};
const ASSIGN = "tags:write:assign-tag";
const REMOVE = "tags:write:remove-tag";

const stack = devAppForSuite();
let tenant: InProcessSeededTenant;
beforeAll(async () => {
  tenant = await seedTenant(stack(), { persist: true });
});

type Answer = { data?: { id?: string }; error?: { code?: string } };

async function write(type: string, payload: unknown, requestId?: string) {
  const { http } = stack();
  const response = await http.write(type, payload, tenant.admin.session, requestId);
  const { data, error }: Answer = await response.json();
  return { status: response.status, id: data?.id, code: error?.code };
}

async function versionOf(entity: Entity, id: string): Promise<number | undefined> {
  const response = await stack().http.query(DETAIL[entity], { id }, tenant.admin.session);
  if (!response.ok) return undefined;
  const { data }: { data?: { version?: number } | null } = await response.json();
  return data?.version;
}

async function created(entity: Entity, fields: Record<string, string>): Promise<string> {
  const { id } = await write(`${entity}:create`, fields);
  if (!id) throw new Error(`${entity} was not created`);
  return id;
}

const readModels = () =>
  rowsOfTenant(stack(), ["read_demo_notes", "read_tags", "read_tag_assignments"], tenant.id);

async function liveAssignments() {
  return (await readModels()).read_tag_assignments.filter((row) => row["is_deleted"] === false);
}

// Deterministic LCG so a failing mix can be replayed.
function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

describe("event sourcing under concurrency", () => {
  test("parallel updates with the same version: exactly one wins, the rest conflict", async () => {
    const id = await created(NOTE, { title: "contended" });
    const version = await versionOf(NOTE, id);
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, (_, n) =>
        write(`${NOTE}:update`, { id, version, changes: { title: `writer-${n}` } }),
      ),
    );
    const losers = outcomes.filter(({ status }) => status !== 200);
    expect(losers.map(({ code }) => code)).toEqual(Array(7).fill("version_conflict"));
    expect(await versionOf(NOTE, id)).toBe((version ?? 0) + 1);
  });

  test("the same requestId sent concurrently creates the record exactly once", async () => {
    const requestId = crypto.randomUUID();
    const title = `idempotent-${requestId}`;
    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () => write(`${NOTE}:create`, { title }, requestId)),
    );
    const stored = (await readModels()).read_demo_notes.filter((row) => row["title"] === title);
    expect(stored).toHaveLength(1);
    const answeredIds = outcomes.filter(({ status }) => status === 200).map(({ id }) => id);
    expect([...new Set(answeredIds)]).toStrictEqual([String(stored[0]?.["id"])]);
  });

  test("re-assigning a tag after it was deleted does not revive the cascaded assignment", async () => {
    const entityId = await created(NOTE, { title: "restore-target" });
    const tagId = await created(TAG, { name: "restore-tag" });
    const assignment = { tagId, entityType: "note", entityId };
    expect((await write(ASSIGN, assignment)).status).toBe(200);
    expect((await write(`${TAG}:delete`, { id: tagId })).status).toBe(200);

    expect((await write(ASSIGN, assignment)).status).toBe(404);
    expect((await liveAssignments()).filter((row) => row["tag_id"] === tagId)).toEqual([]);
  });

  test("rebuild after 100 mixed parallel commands reproduces the live read models", async () => {
    const random = createRandom(20261020);
    const pick = (ids: readonly string[]) => ids[Math.floor(random() * ids.length)] ?? "";
    const ids: Record<Entity, string[]> = { [NOTE]: [], [TAG]: [] };

    const create = async (entity: Entity, fields: Record<string, string>) => {
      const outcome = await write(`${entity}:create`, fields);
      if (outcome.id) ids[entity].push(outcome.id);
      return outcome;
    };
    const update = async (entity: Entity, changes: Record<string, string>) => {
      const id = pick(ids[entity]);
      return write(`${entity}:update`, { id, version: await versionOf(entity, id), changes });
    };
    const remove = (entity: Entity) => write(`${entity}:delete`, { id: pick(ids[entity]) });
    const onPair = (command: string) =>
      write(command, {
        tagId: pick(ids[TAG]),
        entityType: "note",
        entityId: pick(ids[NOTE]),
      });

    // Each command runs for rolls below its limit.
    const mix: [below: number, kind: string, run: (label: string) => ReturnType<typeof write>][] = [
      [0.12, "note:create", (label) => create(NOTE, { title: label })],
      [0.3, "note:update", (label) => update(NOTE, { title: label })],
      [0.36, "note:delete", () => remove(NOTE)],
      [0.46, "tag:create", (label) => create(TAG, { name: label })],
      [0.58, "tag:update", (label) => update(TAG, { name: label })],
      [0.64, "tag:delete", () => remove(TAG)],
      [0.88, "assign", () => onPair(ASSIGN)],
      [1, "remove", () => onPair(REMOVE)],
    ];
    for (let i = 0; i < 4; i++) {
      await create(NOTE, { title: `base-note-${i}` });
      await create(TAG, { name: `base-tag-${i}` });
    }

    const succeeded = new Set<string>();
    const serverErrors: string[] = [];
    for (let wave = 0; wave < 10; wave++) {
      const commands = Array.from({ length: 10 }, async (_, slot) => {
        const roll = random();
        const [, kind, run] = mix.find(([below]) => roll < below) ?? [];
        if (!kind || !run) throw new Error(`no command for roll ${roll}`);
        const { status, code } = await run(`${wave}-${slot}`);
        if (status === 200) succeeded.add(kind);
        if (status >= 500) serverErrors.push(`${kind} ${status} ${code}`);
      });
      await Promise.all(commands);
    }
    expect(serverErrors).toEqual([]);
    // Otherwise the mix would compare read models that hardly anything had changed.
    expect([...succeeded].sort()).toEqual(mix.map(([, kind]) => kind).sort());

    // A delete-tag cascades over the assignments it can see, while an assign-tag that checked
    // the tag before the delete committed lands afterwards and would stay behind.
    const tagIds = new Set((await readModels()).read_tags.map((row) => row["id"]));
    expect((await liveAssignments()).filter((row) => !tagIds.has(row["tag_id"]))).toEqual([]);

    const live = await readModels();
    const { db, registry } = stack();
    const drift: Record<string, number> = {};
    for (const [name, { source }] of registry.getAllProjections()) {
      if (![source].flat().some((it) => ["note", "tag", "tag-assignment"].includes(String(it))))
        continue;
      drift[name] = (await rebuildProjection(name, { db, registry })).columnDriftCount;
    }
    expect(drift).toEqual({
      "notes-demo:projection:note-entity": 0,
      "tags:projection:tag-entity": 0,
      "tags:projection:tag-assignment-entity": 0,
    });
    expect(await readModels()).toEqual(live);
  });
});
