import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { insertOne, tableExists } from "@cosmicdrift/kumiko-framework/db";
import {
  createProjectionStateTable,
  projectionStateTable,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { appOnDatabase, runKumiko, temporaryDirectory } from "./cli-stage";

const PROJECTION = "clistatetest:projection:items-per-group";
const SSE_CONSUMER = "system:consumer:sse-broadcast";

describe("on a database without state tables", () => {
  const app = appOnDatabase("projection-app");

  test.each([
    ["project list", "kumiko_projections", "kumiko_projections does not exist"],
    [`project status ${PROJECTION}`, "kumiko_projections", `${PROJECTION}: never-rebuilt`],
    ["consumer list", "kumiko_event_consumers", "kumiko_event_consumers does not exist"],
    [`consumer status ${SSE_CONSUMER}`, "kumiko_event_consumers", "never-run"],
  ])("%s creates no %s and prints %s", async (command, table, message) => {
    const { code, output } = await app.run(...command.split(" "));
    expect(code).toBe(0);
    expect(output).toContain(message);
    expect(await tableExists(app.db, `public.${table}`)).toBe(false);
  });

  test("ops seed:status lists a pending seed without creating kumiko_es_operations", async () => {
    const directory = temporaryDirectory();
    mkdirSync(join(directory, "seeds"));
    writeFileSync(join(directory, "seeds", "2026-01-01-a.ts"), "export default {};\n");
    const { code, output } = await runKumiko(directory, ["ops", "seed:status"]);
    expect(code).toBe(0);
    expect(output).toContain("2026-01-01-a (pending)");
    expect(await tableExists(app.db, "public.kumiko_es_operations")).toBe(false);
  });
});

describe("with stored state", () => {
  const app = appOnDatabase("projection-app", {
    prepare: async (db) => {
      await createProjectionStateTable(db);
      await insertOne(db, projectionStateTable, {
        name: PROJECTION,
        lastProcessedEventId: 7n,
        status: "idle",
        lastRebuildAt: Temporal.Instant.from("2026-01-02T03:04:05Z"),
      });
    },
  });

  test("project list prints the ISO rebuild time and the implicit entity projection", async () => {
    const { code, output } = await app.run("project", "list");
    expect(code).toBe(0);
    expect(output).toContain("2026-01-02T03:04:05");
    expect(output).toContain("clistatetest:projection:clistate-item-entity");
  });

  test("project status prints the ISO rebuild time and updated-at", async () => {
    const { code, output } = await app.run("project", "status", PROJECTION);
    expect(code).toBe(0);
    expect(output).toContain("last rebuild:  2026-01-02T03:04:05");
    expect(output).toMatch(/updated at:\s+\d{4}-\d{2}-\d{2}T/);
  });

  test("consumer disable creates the state table", async () => {
    const consumerTable = "public.kumiko_event_consumers";
    expect(await tableExists(app.db, consumerTable)).toBe(false);
    await app.run("consumer", "disable", SSE_CONSUMER);
    expect(await tableExists(app.db, consumerTable)).toBe(true);
  });
});
