import { afterEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CompatibleFingerprints } from "@cosmicdrift/kumiko-types/handlers";
import type { EventSchemaFingerprints } from "../db/event-schema-fingerprint.ts";
import type { SchemaCliOut } from "../schema-cli/shared.ts";
import { runSchemaCli } from "../schema-cli.ts";

const ENGINE_SRC = join(import.meta.dir, "../engine/index.ts");
const ZOD_SRC = Bun.resolveSync("zod", import.meta.dir);

function captureOut(): { out: SchemaCliOut; log: string[]; err: string[] } {
  const log: string[] = [];
  const err: string[] = [];
  return { out: { log: (l) => log.push(l), err: (l) => err.push(l) }, log, err };
}

const createdDirs: string[] = [];

// The runtime caches an imported kumiko/schema.ts per path, so each payload shape needs its own dir.
function appWithPayload(
  payloadSource: string,
  carryMigrationsFrom?: string,
  compatibleFingerprints?: CompatibleFingerprints,
): string {
  const eventOptions = JSON.stringify({ piiFields: "none", compatibleFingerprints });
  const dir = mkdtempSync(join(tmpdir(), "kumiko-schema-cli-event-schemas-"));
  createdDirs.push(dir);
  mkdirSync(join(dir, "kumiko"), { recursive: true });
  if (carryMigrationsFrom !== undefined) {
    cpSync(join(carryMigrationsFrom, "kumiko/migrations"), join(dir, "kumiko/migrations"), {
      recursive: true,
    });
  }
  writeFileSync(
    join(dir, "kumiko/schema.ts"),
    `import * as z from "${ZOD_SRC}";
import { defineFeature } from "${ENGINE_SRC}";
export const ENTITY_METAS = [
  { tableName: "read_widgets", source: "unmanaged", indexes: [],
    columns: [{ name: "id", pgType: "uuid", notNull: true, primaryKey: true, defaultSql: "gen_random_uuid()" }] },
];
export const FEATURES = [
  defineFeature("fp", (r) => {
    r.defineEvent("thing-happened", ${payloadSource}, ${eventOptions});
  }),
];
`,
  );
  return dir;
}

afterEach(() => {
  for (const dir of createdDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ORIGINAL = "z.object({ id: z.string() })";
const CHANGED = "z.object({ id: z.string(), note: z.string().optional() })";
const EVENT = "fp:event:thing-happened";

function recordedFingerprint(dir: string): string {
  const snapshot: { eventSchemas: EventSchemaFingerprints } = JSON.parse(
    readFileSync(join(dir, "kumiko/migrations/.snapshot.json"), "utf8"),
  );
  const recorded = snapshot.eventSchemas[EVENT];
  if (recorded === undefined) throw new Error(`no fingerprint recorded for ${EVENT}`);
  return recorded.fingerprint;
}

async function appsAroundPayloadChange() {
  const original = appWithPayload(ORIGINAL);
  await run(["generate", "init"], original);
  const target = appWithPayload(CHANGED);
  await run(["generate", "init"], target);
  return {
    original,
    declared: { from: [recordedFingerprint(original)], to: recordedFingerprint(target) },
  };
}

async function run(args: readonly string[], dir: string) {
  const cap = captureOut();
  const code = await runSchemaCli(args, dir, cap.out);
  return { code, log: cap.log.join("\n"), err: cap.err.join("\n") };
}

describe("event schema fingerprints in schema generate and validate", () => {
  test("generate refuses a changed payload at the same version and names both ways out", async () => {
    const first = appWithPayload(ORIGINAL);
    expect((await run(["generate", "init"], first)).code).toBe(0);

    const changed = appWithPayload(CHANGED, first);
    const result = await run(["generate", "next"], changed);
    expect(result.code).toBe(1);
    expect(result.err).toContain("without a raised event version");
    expect(result.err).toContain("raise the event version");
    expect(result.err).toContain("--accept-event-schemas");
    expect(readdirSync(join(changed, "kumiko/migrations"))).not.toContain("0002_next.sql");
  });

  test("validate fails on a changed payload at the same version", async () => {
    const first = appWithPayload(ORIGINAL);
    await run(["generate", "init"], first);

    const changed = appWithPayload(CHANGED, first);
    const result = await run(["validate"], changed);
    expect(result.code).toBe(1);
    expect(result.err).toContain("event schema drift");
    expect(result.err).toContain("--accept-event-schemas");
  });

  test("generate --accept-event-schemas re-records the fingerprints without a migration, then validate passes", async () => {
    const first = appWithPayload(ORIGINAL);
    await run(["generate", "init"], first);
    const before = readFileSync(join(first, "kumiko/migrations/.snapshot.json"), "utf8");

    const changed = appWithPayload(CHANGED, first);
    const accepted = await run(["generate", "next", "--accept-event-schemas"], changed);
    expect(accepted.code).toBe(0);
    expect(accepted.log).toContain("accepted event schema: fp:event:thing-happened");
    const migrationsDir = join(changed, "kumiko/migrations");
    expect(readdirSync(migrationsDir)).not.toContain("0002_next.sql");
    expect(readFileSync(join(migrationsDir, ".snapshot.json"), "utf8")).not.toBe(before);

    const validated = await run(["validate"], changed);
    expect(validated.err).not.toContain("event schema drift");
    expect(validated.code).toBe(0);
  });

  test("generate accepts a change the event declares compatible without the flag", async () => {
    const { original, declared } = await appsAroundPayloadChange();
    const changed = appWithPayload(CHANGED, original, declared);

    const result = await run(["generate", "next"], changed);

    expect(result.code).toBe(0);
    expect(result.log).toContain(
      `accepted event schema declared compatible by its definition: ${EVENT} (version 1)`,
    );
    expect(recordedFingerprint(changed)).toBe(declared.to);
  });

  test("validate passes a change the event declares compatible", async () => {
    const { original, declared } = await appsAroundPayloadChange();

    const undeclared = await run(["validate"], appWithPayload(CHANGED, original));
    const result = await run(["validate"], appWithPayload(CHANGED, original, declared));

    expect(undeclared.code).toBe(1);
    expect(result.err).not.toContain("event schema drift");
    expect(result.code).toBe(0);
  });
});
