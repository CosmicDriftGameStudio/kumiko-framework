import { describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import * as z from "zod";
import { table as pgTable, text, uuid } from "../../db/dialect.ts";
import { toTableName } from "../../db/table-builder.ts";
import { defineFeature } from "../define-feature.ts";
import { defineWriteHandler } from "../define-handler.ts";
import { defineStep } from "../define-step.ts";
import { createEntity, createTextField } from "../factories.ts";
import { stepsPipeline } from "../pipeline.ts";
import { validateProjectionAllowlist } from "../validate-projection-allowlist.ts";

type Payload = { msg: string };
type Build = Parameters<typeof stepsPipeline<Payload, { ok: true }>>[0];
type Ctx = Parameters<Build>[0];

function writingFeature(
  featureName: string,
  steps: (ctx: Ctx) => ReturnType<Build>,
  requires: { projection?: string; step?: string } = {},
) {
  return defineFeature(featureName, (r) => {
    if (requires.projection) r.requires.projection(requires.projection);
    if (requires.step) r.requires.step(requires.step);
    r.writeHandler(
      defineWriteHandler({
        name: "write",
        schema: z.object({ msg: z.string() }),
        access: { roles: ["User"] },
        perform: stepsPipeline<Payload, { ok: true }>((ctx) => [
          ...steps(ctx),
          ctx.r.step.return({ isSuccess: true as const, data: { ok: true } }),
        ]),
      }),
    );
  });
}

const demoLogTable = pgTable("validate_demo_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  message: text("message").notNull(),
});

const widgetTable = (name: string) =>
  pgTable(name, {
    id: uuid("id").primaryKey().defaultRandom(),
    label: text("label").notNull(),
  });

const upsert = ({ r }: Ctx, table = demoLogTable) =>
  r.step.unsafeProjectionUpsert({ table, on: ["id"], row: () => ({ message: "x" }) });

const remove = ({ r }: Ctx, table = demoLogTable) =>
  r.step.unsafeProjectionDelete({ table, where: () => ({ id: "anything" }) });

const entityFeature = (featureName: string, entityName: string, table?: string) =>
  defineFeature(featureName, (r) => {
    r.entity(
      createEntity({
        name: entityName,
        ...(table !== undefined && { table }),
        fields: {
          label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
        },
      }),
    );
  });

const undeclared = /did not declare it via r\.requires\.projection\("validate_demo_log"\)/;

describe("validateProjectionAllowlist", () => {
  // Nested rows guard the recursive walk: wrapping a step must not bypass the allowlist.
  it.each<[string, (ctx: Ctx) => ReturnType<Build>]>([
    ["unsafeProjectionUpsert", (ctx) => [upsert(ctx)]],
    ["unsafeProjectionDelete", (ctx) => [remove(ctx)]],
    [
      "upsert inside branch.onTrue",
      (ctx) => [ctx.r.step.branch({ if: () => true, onTrue: [upsert(ctx)] })],
    ],
    [
      "upsert inside forEach.do > branch.onTrue",
      (ctx) => [
        ctx.r.step.forEach({
          over: () => [],
          as: "item",
          do: [ctx.r.step.branch({ if: () => true, onTrue: [upsert(ctx)] })],
        }),
      ],
    ],
    [
      "upsert inside forEach.do",
      (ctx) => [ctx.r.step.forEach({ over: () => [], as: "x", do: [upsert(ctx)] })],
    ],
  ])("rejects %s on an undeclared table", (_name, steps) => {
    const feature = writingFeature("vproj-missing", steps);
    expect(() => validateProjectionAllowlist([feature])).toThrow(undeclared);
  });

  // Declaring the projection must not open an aggregate table; delete is pinned separately
  // so that narrowing the unsafe kind set cannot drop its protection silently.
  it.each([
    {
      owner: "vproj-owner",
      entityTable: "widgets",
      table: "widgets",
      step: upsert,
      message: /aggregate-projection of feature "vproj-owner".*r\.step\.aggregate\.\*/s,
    },
    {
      owner: "vproj-delete-owner",
      entityTable: "widgets-delete",
      table: "widgets-delete",
      step: remove,
      message: /aggregate-projection of feature "vproj-delete-owner".*r\.step\.aggregate\.\*/s,
    },
    {
      // Entity without `table`: the derived physical name is protected too.
      owner: "vproj-derived-owner",
      entityTable: undefined,
      table: toTableName("widget"),
      step: upsert,
      message: /aggregate-projection of feature "vproj-derived-owner"/,
    },
  ])("rejects a write onto the aggregate table of $owner", (row) => {
    const owner = entityFeature(row.owner, "widget", row.entityTable);
    const trespasser = writingFeature(
      "vproj-trespasser",
      (ctx) => [row.step(ctx, widgetTable(row.table))],
      { projection: row.table },
    );
    expect(() => validateProjectionAllowlist([owner, trespasser])).toThrow(row.message);
  });

  // Without this, the second entity silently overwrites the first and errors name the wrong owner.
  it("rejects two features registering r.entity on the same table", () => {
    const features = [
      entityFeature("dup-aggregate-a", "thing", "shared_table"),
      entityFeature("dup-aggregate-b", "thing", "shared_table"),
    ];
    expect(() => validateProjectionAllowlist(features)).toThrow(
      /both feature "dup-aggregate-a" and feature "dup-aggregate-b"/,
    );
  });

  it("rejects a derived table colliding with an explicit table of another feature", () => {
    const features = [
      entityFeature("vproj-collide-derived", "widget"),
      entityFeature("vproj-collide-explicit", "gadget", toTableName("widget")),
    ];
    expect(() => validateProjectionAllowlist(features)).toThrow(/registered by both feature/);
  });

  // The registration via defineStep({ subPaths }) is the gate: unregistered kinds are opaque.
  it("does NOT recurse into sub-arrays of an unregistered step kind", () => {
    const feature = writingFeature(
      "vproj-future-builder",
      (ctx) => [{ kind: "future-sub-builder", args: { children: [upsert(ctx)] } }],
      { projection: "validate_demo_log" },
    );
    expect(() => validateProjectionAllowlist([feature])).not.toThrow();
  });

  const registerSubPathKind = (prefix: string): string => {
    const kind = `${prefix}:${randomUUID()}`;
    defineStep({ kind, subPaths: ["children"], run: () => undefined });
    return kind;
  };

  it("DOES recurse into sub-arrays of kinds registered with subPaths via defineStep", () => {
    const kind = registerSubPathKind("test:future-builder");
    const undeclaredTable = pgTable(`undeclared_${randomUUID().replace(/-/g, "")}`, {
      id: uuid("id").primaryKey().defaultRandom(),
      message: text("message").notNull(),
    });
    const feature = writingFeature(`vproj-future-builder-${randomUUID()}`, (ctx) => [
      { kind, args: { children: [upsert(ctx, undeclaredTable)] } },
    ]);
    expect(() => validateProjectionAllowlist([feature])).toThrow(
      /did not declare it via r\.requires\.projection/,
    );
  });

  describe("fail-closed walk over malformed sub-steps", () => {
    const malformed = (args: (ctx: Ctx) => unknown, projection?: string) => {
      const kind = registerSubPathKind("test:sub-walker");
      // Hand-crafted instance: the args shape is deliberately outside the typed builders.
      return writingFeature(
        `vproj-malformed-${randomUUID()}`,
        (ctx) => [{ kind, args: args(ctx) }],
        { projection },
      );
    };

    it.each<[string, (ctx: Ctx) => unknown, string | undefined, RegExp]>([
      [
        "a malformed entry preceding an undeclared nested unsafeProjection",
        (ctx) => ({ children: ["garbage", upsert(ctx)] }),
        undefined,
        /step\[0\] "test:sub-walker:[^"]+" sub-path "children"\[0\] is not a step/,
      ],
      [
        "a malformed entry after a valid nested unsafeProjection",
        (ctx) => ({ children: [upsert(ctx), { kind: 42 }] }),
        "validate_demo_log",
        /"children"\[1\] is not a step/,
      ],
      ["non-object args", () => "nope", undefined, /args is not an object/],
      [
        "a sub-path that is not a list",
        () => ({ children: { kind: "x" } }),
        undefined,
        /sub-path "children" must be a list of steps/,
      ],
    ])("throws on %s", (_name, args, projection, message) => {
      const feature = malformed(args, projection);
      expect(() => validateProjectionAllowlist([feature])).toThrow(message);
    });

    it.each([
      ["an absent", {}],
      ["a null", { children: null }],
    ])("accepts %s optional sub-path", (_name, args) => {
      const feature = malformed(() => args);
      expect(() => validateProjectionAllowlist([feature])).not.toThrow();
    });
  });

  const callOtherFeature = ({ r }: Ctx) => [
    r.step.callFeature("subResult", { handler: "other:write:do", payload: () => ({}) }),
  ];

  it("rejects callFeature without r.requires.step(...) declaration", () => {
    const feature = writingFeature("step-discovery-call-missing", callOtherFeature);
    expect(() => validateProjectionAllowlist([feature])).toThrow(
      /did not declare it via r\.requires\.step\("callFeature"\)/,
    );
  });

  it("accepts a tier-2 step when r.requires.step(...) is declared", () => {
    const feature = writingFeature("step-discovery-happy", callOtherFeature, {
      step: "callFeature",
    });
    expect(() => validateProjectionAllowlist([feature])).not.toThrow();
  });

  it("accepts unsafeProjectionUpsert on a declared non-aggregate table", () => {
    const feature = writingFeature("vproj-happy", (ctx) => [upsert(ctx)], {
      projection: "validate_demo_log",
    });
    expect(() => validateProjectionAllowlist([feature])).not.toThrow();
  });
});
