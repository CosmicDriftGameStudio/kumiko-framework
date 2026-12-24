import { describe, expect, test } from "bun:test";
import { InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEntity,
  createTextField,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { assertPiiBootInvariants } from "../pii-boot-gate.ts";
import { assertSessionBootInvariants } from "../session-boot-gate.ts";
import { shouldWireProdSessions } from "../session-wiring.ts";
import { captureConsoleForEachTest } from "./captured-io.ts";

const captured = captureConsoleForEachTest();

describe("sessions", () => {
  test.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])("auth %p and a sessionStore provider %p wire sessions: %p", (hasAuth, hasStore, wired) => {
    expect(shouldWireProdSessions(hasAuth, hasStore)).toBe(wired);
  });

  test.each<["prod" | "dev", boolean, boolean]>([
    ["prod", false, false],
    ["prod", true, true],
    ["dev", true, true],
  ])("%s boots quietly with auth %p and a store %p", (mode, hasAuth, hasStore) => {
    expect(() =>
      assertSessionBootInvariants({ hasAuth, sessionStoreProviderMounted: hasStore, mode }),
    ).not.toThrow();
    expect(captured.lines.warn).toEqual([]);
  });

  const authWithoutStore = { hasAuth: true, sessionStoreProviderMounted: false };

  test("prod aborts when auth has no sessionStore provider", () => {
    expect(() => assertSessionBootInvariants({ ...authWithoutStore, mode: "prod" })).toThrow(
      /BOOT ABORTED/,
    );
  });

  test("dev only warns when auth has no sessionStore provider", () => {
    expect(() => assertSessionBootInvariants({ ...authWithoutStore, mode: "dev" })).not.toThrow();
    const warnings = captured.lines.warn.join("\n");
    expect(warnings).toContain("sessionStore");
    expect(warnings).toContain("[runDevApp]");
  });
});

describe("personal data", () => {
  const piiEntity = defineFeature("gate-pii", (r) => {
    r.entity(
      createEntity({
        name: "person",
        table: "read_gate_persons",
        fields: { email: createTextField({ required: true, personal: "self", find: "exact" }) },
      }),
    );
  });
  const plainEntity = defineFeature("gate-plain", (r) => {
    r.entity(
      createEntity({
        name: "thing",
        table: "read_gate_things",
        fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
    );
  });
  // Entity-free: the gate must react to the event stance on its own.
  const piiEvent = defineFeature("gate-pii-event", (r) => {
    r.defineEvent("attempt", z.object({ userId: z.string(), email: z.string() }), {
      piiFields: { email: { personal: { of: "userId" } } },
    });
  });
  const noneEvent = defineFeature("gate-none-event", (r) => {
    r.defineEvent("ping", z.object({ at: z.string() }), { piiFields: "none" });
  });

  type GateOptions = Parameters<typeof assertPiiBootInvariants>[1];
  const kms = new InMemoryKmsAdapter();
  const encrypted: GateOptions = {
    mode: "prod",
    kms,
    blindIndexKey: Buffer.alloc(32, 7).toString("base64"),
  };
  const allowPlaintextPii = "kms rollout pending, infra#188";

  test.each<[string, FeatureDefinition, GateOptions]>([
    ["prod: a PII entity with KMS and blind index key", piiEntity, encrypted],
    ["prod: a PII event with KMS and blind index key", piiEvent, encrypted],
    ["prod: a PII entity with allowPlaintextPii", piiEntity, { mode: "prod", allowPlaintextPii }],
    ["prod: a PII event with allowPlaintextPii", piiEvent, { mode: "prod", allowPlaintextPii }],
    ["prod: an entity without PII", plainEntity, { mode: "prod" }],
    ['prod: an event declaring piiFields "none"', noneEvent, { mode: "prod" }],
    ["dev: a PII entity without a KMS", piiEntity, { mode: "dev" }],
    ["dev: a PII event without a KMS", piiEvent, { mode: "dev" }],
  ])("%s boots", (_case, feature, options) => {
    expect(() => assertPiiBootInvariants([feature], options)).not.toThrow();
  });

  test.each<[string, FeatureDefinition, GateOptions, RegExp]>([
    [
      "prod: a PII entity without a KMS",
      piiEntity,
      { mode: "prod" },
      /BOOT ABORTED.*PLAINTEXT.*allowPlaintextPii/s,
    ],
    [
      "prod: a PII event without a KMS",
      piiEvent,
      { mode: "prod" },
      /BOOT ABORTED.*gate-pii-event:event:attempt.*PLAINTEXT/s,
    ],
    ["prod: a KMS but no blind index key", piiEntity, { mode: "prod", kms }, /blindIndexKey/],
    ["dev: a KMS but no blind index key", piiEntity, { mode: "dev", kms }, /blindIndexKey/],
  ])("%s aborts", (_case, feature, options, message) => {
    expect(() => assertPiiBootInvariants([feature], options)).toThrow(message);
  });
});
