import { describe, expect, test } from "bun:test";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { runStandaloneCli } from "../standalone-cli.ts";
import { tempDirForEachTest } from "./captured-io.ts";

const options = { features: [], envSchema: composeEnvSchema({ features: [] }) };

describe("runStandaloneCli", () => {
  const app = tempDirForEachTest();

  async function run(...argv: string[]): Promise<{ code: number; log: string; err: string }> {
    const log: string[] = [];
    const err: string[] = [];
    const out = { log: (line: string) => log.push(line), err: (line: string) => err.push(line) };
    const code = await runStandaloneCli(argv, app.path(), out, options);
    return { code, log: log.join("\n"), err: err.join("\n") };
  }

  test.each<[string, string[], string]>([
    ["an unknown command", ["nope"], "Unknown: kumiko nope"],
    ["a missing command", [], "Unknown: kumiko"],
  ])("rejects %s", async (_name, argv, message) => {
    const { code, err } = await run(...argv);
    expect(code).toBe(1);
    expect(err).toContain(message);
  });

  test("dispatches schema to the schema CLI", async () => {
    const { code, log } = await run("schema", "--help");
    expect(code).toBe(0);
    expect(log).toContain("Subcommands:");
    expect(log).toContain("apply");
  });

  test.each([["generate"], ["baseline"]])(
    "rejects the development-only schema %s in the bundle",
    async (devOnly) => {
      const { code, err } = await run("schema", devOnly, "test");
      expect(code).toBe(1);
      expect(err).toContain("Unknown subcommand");
      expect(err).toContain("bun kumiko-schema");
    },
  );

  test("keeps schema validate reachable", async () => {
    const { err } = await run("schema", "validate");
    expect(err).not.toContain("only runs in development");
  });

  test("dispatches events to the events CLI", async () => {
    const { code, log } = await run("events");
    expect(code).toBe(0);
    expect(log).toContain("prune");
  });

  test("dispatches consumer to the consumer CLI", async () => {
    const { code, err } = await withEnv({ DATABASE_URL: undefined }, () =>
      run("consumer", "status", "orders"),
    );
    expect(code).toBe(1);
    expect(err).toContain("DATABASE_URL not set.");
  });
});
