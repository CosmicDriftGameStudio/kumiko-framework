import { describe, expect, test } from "bun:test";
import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-types/feature";
import * as z from "zod";
import { table as pgTable, text, uuid } from "../../db/dialect.ts";
import { BootValidationError } from "../boot-validator/boot-rule.ts";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { defineWriteHandler } from "../define-handler.ts";
import { createEntity, createTextField } from "../factories.ts";
import { createRegistry } from "../index.ts";
import { stepsPipeline } from "../pipeline.ts";
import { booting, violationsOf } from "./boot-fixtures.ts";
import { plaintextText } from "./plaintext-fields.ts";

const boot =
  (...features: FeatureDefinition[]) =>
  () =>
    validateBoot(features);
type BootCheck = Parameters<Parameters<Parameters<typeof defineFeature>[1]>[0]["bootCheck"]>[0];
const checking = (name: string, ...checks: BootCheck[]) =>
  defineFeature(name, (r) => {
    for (const check of checks) r.bootCheck(check);
  });

// The fixtures are not meant to satisfy every other boot rule.
const bootCheckMessages = (...features: FeatureDefinition[]) =>
  violationsOf(boot(...features))
    .filter(({ check }) => check === "runFeatureBootCheck")
    .map(({ message }) => message);

const failing = (message: string) => () => {
  throw new Error(message);
};

describe("r.bootCheck", () => {
  // A mount rule that depends on the feature's own shape, which r.requires cannot express.
  const promptStore = (field: ReturnType<typeof createTextField>) =>
    defineFeature("prompt-store", (r) => {
      r.entity(createEntity({ name: "prompt", fields: { text: field } }));
      r.bootCheck(({ features }) => {
        if (field.pii && !features.some(({ name }) => name === "user-data-hook")) {
          throw new Error("prompt-store has PII fields but no user-data-hook feature is mounted");
        }
      });
    });
  const piiText = createTextField({ personal: "self", find: "none" });
  const userDataHook = defineFeature("user-data-hook", () => {});

  test("a conditional mount rule fails only while its condition holds", () => {
    expect(bootCheckMessages(promptStore(piiText))).toEqual([
      "[Feature prompt-store] r.bootCheck failed: prompt-store has PII fields but no user-data-hook feature is mounted",
    ]);
    expect(bootCheckMessages(userDataHook, promptStore(piiText))).toEqual([]);
    expect(bootCheckMessages(promptStore(plaintextText))).toEqual([]);
    expect(bootCheckMessages(userDataHook)).toEqual([]);
  });

  test("every failing check is reported in order, a final period is not doubled", () => {
    const calls: string[] = [];
    const feature = checking(
      "multi-check",
      failing("X is missing."),
      () => calls.push("second"),
      failing("third check failed"),
    );
    expect(bootCheckMessages(feature)).toEqual([
      "[Feature multi-check] r.bootCheck failed: X is missing.",
      "[Feature multi-check] r.bootCheck failed: third check failed",
    ]);
    expect(calls).toEqual(["second"]);
  });

  test("a check sees every mounted feature", () => {
    let seen: string[] = [];
    const declaring = checking("feature-b", ({ features }) => {
      seen = features.map(({ name }) => name);
    });
    bootCheckMessages(
      defineFeature("feature-a", () => {}),
      declaring,
    );
    expect(seen).toEqual(["feature-a", "feature-b"]);
  });

  test("a TypeError inside a check surfaces as itself, not as a finding", () => {
    const buggy = checking("buggy-check", () => {
      const nothing = undefined as unknown as { foo: string };
      void nothing.foo;
    });
    expect(boot(buggy)).toThrow(TypeError);
  });

  test("a nested BootValidationError keeps its own violations", () => {
    const violations = ["inner broke", "inner broke too"].map(
      (message) => ({ ruleId: "nav/screen-unregistered", check: "inner", message }) as const,
    );
    const forwarding = checking("forwarding-check", () => {
      throw new BootValidationError(violations);
    });
    expect(violationsOf(boot(forwarding))).toEqual(violations);
  });
});

describe("trigger.catchUp with maxPerTenant", () => {
  const replaying = (maxPerTenant: JobDefinition["maxPerTenant"]) => () =>
    createRegistry([
      defineFeature("replay-cap", (r) => {
        const ping = r.defineEvent("ping", z.object({}), { piiFields: "none" });
        r.job({
          name: "on-ping",
          trigger: { on: ping.name, catchUp: true },
          runIn: "worker",
          maxPerTenant,
          handler: async () => {},
        });
      }),
    ]);

  test("rejects onLimit skip, which is also what a plain number means", () => {
    for (const cap of [2, { limit: 2, onLimit: "skip" } as const]) {
      expect(replaying(cap)).toThrow(/catchUp with maxPerTenant onLimit "skip"/);
      expect(replaying(cap)).toThrow(/replay must not discard history/);
    }
  });

  test("accepts onLimit defer and no cap", () => {
    expect(replaying({ limit: 2, onLimit: "defer" })).not.toThrow();
    expect(replaying(undefined)).not.toThrow();
  });
});

test("unsafeProjectionUpsert boots only on a table declared via r.requires.projection", () => {
  const table = pgTable("boot_allowlist_audit_log", {
    id: uuid("id").primaryKey().defaultRandom(),
    message: text("message").notNull(),
  });
  const writing = (...declared: string[]) =>
    booting("boot-allowlist", (r) => {
      for (const name of declared) r.requires.projection(name);
      r.writeHandler(
        defineWriteHandler({
          name: "log",
          schema: z.object({ msg: z.string() }),
          access: { roles: ["User"] },
          perform: stepsPipeline<{ msg: string }, { ok: true }>(({ event, r }) => [
            r.step.unsafeProjectionUpsert({
              table,
              on: ["id"],
              row: () => ({ message: event.payload.msg }),
            }),
            r.step.return({ isSuccess: true as const, data: { ok: true } }),
          ]),
        }),
      );
    });
  expect(writing()).toThrow(/did not declare it via r\.requires\.projection/);
  expect(writing("boot_allowlist_audit_log")).not.toThrow();
});
