import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { resetPiiSubjectKmsForTests, sleep } from "@cosmicdrift/kumiko-testing/helpers";
import { SKIP_PII_BACKFILL_ENV, startPiiEventBackfillOnBoot } from "../pii-event-backfill-on-boot";

const piiFeature = defineFeature("backfill-boot-pii", (r) => {
  r.entity(
    createEntity({
      name: "person",
      table: "read_backfill_boot_persons",
      fields: { email: createTextField({ required: true, personal: "self", find: "exact" }) },
    }),
  );
});
const registry = createRegistry([piiFeature]);

// Any use of the connection rejects, which is how runPiiEventBackfill
// "crashes" once it gets past the KMS/PII skip checks.
const BROKEN_DB = new Proxy(
  {},
  {
    get(): never {
      throw new Error("db unavailable (test)");
    },
  },
) as unknown as DbConnection; // @cast-boundary test double, deliberately throws on any use

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => {
  unhandled.push(reason);
};
const logged: unknown[][] = [];
let consoleError: { mockRestore(): void };

beforeEach(() => {
  unhandled.length = 0;
  logged.length = 0;
  consoleError = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    logged.push(args);
  });
  process.on("unhandledRejection", onUnhandled);
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterEach(() => {
  process.off("unhandledRejection", onUnhandled);
  resetPiiSubjectKmsForTests();
  consoleError.mockRestore();
});

function startOnBrokenDb(envSource: Record<string, string>) {
  const hooks: { readonly name: string; readonly fn: () => Promise<void> }[] = [];
  startPiiEventBackfillOnBoot({
    db: BROKEN_DB,
    registry,
    lifecycle: { registerShutdownHook: (name, fn) => hooks.push({ name, fn }) },
    envSource,
  });
  return hooks;
}

describe("startPiiEventBackfillOnBoot", () => {
  test("KUMIKO_SKIP_PII_BACKFILL=1 starts no run and registers no shutdown hook", async () => {
    const hooks = startOnBrokenDb({ [SKIP_PII_BACKFILL_ENV]: "1" });
    await sleep(0);
    expect(hooks).toEqual([]);
    // A started run would have crashed on BROKEN_DB and logged.
    expect(logged).toEqual([]);
  });

  test("any other opt-out value does not skip", async () => {
    const hooks = startOnBrokenDb({ [SKIP_PII_BACKFILL_ENV]: "0" });
    expect(hooks.map((hook) => hook.name)).toEqual(["piiEventBackfill"]);
    await hooks[0]?.fn();
  });

  test("a crashing backfill is logged, the hook resolves and nothing is unhandled", async () => {
    const hooks = startOnBrokenDb({});
    expect(hooks.map((hook) => hook.name)).toEqual(["piiEventBackfill"]);
    await hooks[0]?.fn();
    await sleep(0);

    expect(logged).toHaveLength(1);
    const [message, data] = logged[0] ?? [];
    expect(message).toContain("PII event backfill crashed");
    expect(JSON.stringify(data)).toContain("db unavailable (test)");
    expect(unhandled).toStrictEqual([]);
  });
});
