import { describe, expect, mock, test } from "bun:test";
import { randomUUID } from "node:crypto";
import * as z from "zod";
import { InternalError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { defineWriteHandler } from "../define-handler.ts";
import { defineStep } from "../define-step.ts";
import { stepsPipeline } from "../pipeline.ts";
import { buildBranchStep } from "../steps/branch.ts";
import { buildForEachStep } from "../steps/for-each.ts";
import { buildReturnStep } from "../steps/return.ts";
import { buildMinimalCtx } from "./_pipeline-test-utils.ts";

type Payload = { readonly base: number };
type Build = Parameters<typeof stepsPipeline<Payload, unknown>>[0];

const handlerShape = {
  name: "demo:run",
  schema: z.object({ base: z.number() }),
  access: { roles: ["User"] },
};
const event = { type: "demo:run", payload: { base: 5 }, user: TestUsers.admin };
const ok = (data: unknown) => ({ isSuccess: true as const, data });

const pipelineHandler = (build: Build) =>
  defineWriteHandler({ ...handlerShape, perform: stepsPipeline<Payload, unknown>(build) });
const run = async (build: Build) => pipelineHandler(build).handler(event, buildMinimalCtx());

describe("pipeline engine", () => {
  test("a perform block compiles into a handler", () => {
    const definition = pipelineHandler(({ r }) => [r.step.return(ok({}))]);
    expect(typeof definition.handler).toBe("function");
    expect(definition.perform?.__kind).toBe("pipeline");
  });

  test("a free-form handler runs unchanged, without a pipeline", async () => {
    const definition = defineWriteHandler({
      ...handlerShape,
      handler: async ({ payload }) => ok({ doubled: payload.base * 2 }),
    });
    expect(definition.perform).toBeUndefined();
    expect(await definition.handler(event, buildMinimalCtx())).toEqual(ok({ doubled: 10 }));
  });

  test("return takes a static WriteResult or a resolver that sees event and earlier steps", async () => {
    expect(await run(({ r }) => [r.step.return(ok({ done: true }))])).toEqual(ok({ done: true }));
    const threaded = await run(({ event: { payload }, r }) => [
      r.step.compute("offset", () => 10),
      r.step.compute("doubled", () => payload.base * 2),
      r.step.return(({ steps }) => ok([payload.base, steps["offset"], steps["doubled"]])),
    ]);
    expect(threaded).toEqual(ok([5, 10, 10]));
  });

  test("compute resolvers run once per pipeline run, not at build time", async () => {
    let counter = 0;
    const { handler } = pipelineHandler(({ r }) => [
      r.step.compute("tick", () => ++counter),
      r.step.return(({ steps }) => ok(steps["tick"])),
    ]);
    expect(await handler(event, buildMinimalCtx())).toEqual(ok(1));
    expect(await handler(event, buildMinimalCtx())).toEqual(ok(2));
  });

  test.each<[string, Build, RegExp]>([
    ["a pipeline without r.step.return", () => [], /r\.step\.return/],
    // A never-registered kind simulates a typo in a future step-builder factory.
    [
      "an unknown step kind",
      () => [{ kind: "this-step-does-not-exist", args: {} }],
      /Unknown step kind "this-step-does-not-exist"/,
    ],
  ])("%s fails at run time", async (_name, build, message) => {
    await expect(run(build)).rejects.toThrow(message);
  });

  // JSON.parse yields an untyped value, standing in for a JS caller that skipped the types.
  test("a return resolver must yield a WriteResult, a failure counts as one", async () => {
    const returning = (json: string) => run(({ r }) => [r.step.return(() => JSON.parse(json))]);
    const refused = await returning('{"id":1}').catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InternalError);
    expect(refused).toMatchObject({
      message: expect.stringContaining(
        'Step "return" at index 0 must return a WriteResult, got object with keys [id]',
      ),
    });
    const failure = await returning('{"isSuccess":false,"error":{"code":"x"}}');
    expect(failure.isSuccess).toBe(false);
  });

  test("defineWriteHandler refuses handler and perform together", () => {
    // `as unknown as` bypasses the discriminated union so the runtime guard is under test.
    const conflicting = {
      ...handlerShape,
      handler: async () => ok({}),
      perform: stepsPipeline<Payload, unknown>(({ r }) => [r.step.return(ok({}))]),
    } as unknown as Parameters<typeof defineWriteHandler>[0];
    expect(() => defineWriteHandler(conflicting)).toThrow(/both `handler` and `perform` are set/);
  });

  test("defineStep throws when the same kind is registered with a different definition", () => {
    // Unique per run: a re-executed file in the same process must not hit its own registration.
    const kind = `test-only:duplicate-guard:${randomUUID()}`;
    defineStep({ kind, run: () => undefined });
    expect(() => defineStep({ kind, run: () => "different" })).toThrow(/already registered/);
  });
});

// branch and forEach take static StepInstance arrays as sub-pipelines and share the build-time
// no-return guard (steps/_no-return-guard.ts).
describe("sub-pipelines", () => {
  test.each([
    [true, { inThen: 42 }],
    [false, { inElse: 99 }],
  ])("branch on %p runs only that arm, its results reach outer steps", async (condition, seen) => {
    const result = await run(({ r }) => [
      r.step.branch({
        if: () => condition,
        onTrue: [r.step.compute("inThen", () => 42)],
        onFalse: [r.step.compute("inElse", () => 99)],
      }),
      r.step.return(({ steps }) => ok({ ...steps })),
    ]);
    expect(result).toEqual(ok(seen));
  });

  test("branch is a no-op when the condition is falsy and `onFalse` is omitted", async () => {
    const result = await run(({ r }) => [
      r.step.branch({ if: () => false, onTrue: [r.step.compute("ran", () => true)] }),
      r.step.return(({ steps }) => ok({ ...steps })),
    ]);
    expect(result).toEqual(ok({}));
  });

  test("forEach runs its body per item with scope[as] set, the key does not leak", async () => {
    const seen: unknown[] = [];
    await run(({ r }) => {
      const record = r.step.compute("recorded", ({ scope }) => seen.push(scope["item"]));
      return [
        r.step.forEach({ over: () => [], as: "item", do: [record] }),
        r.step.forEach({ over: () => [10, 20, 30], as: "item", do: [record] }),
        record,
        r.step.return(ok({})),
      ];
    });
    expect(seen).toEqual([10, 20, 30, undefined]);
  });

  test("forEach propagates a thrown error and skips the later steps", async () => {
    const later = mock(() => null);
    const result = run(({ r }) => [
      r.step.forEach({
        over: () => [1, 2, 3],
        as: "item",
        do: [
          r.step.compute("check", ({ scope }) => {
            if (scope["item"] === 2) throw new Error("item-2-bang");
            return null;
          }),
        ],
      }),
      r.step.compute("after", later),
      r.step.return(ok({})),
    ]);
    await expect(result).rejects.toThrow(/item-2-bang/);
    expect(later).not.toHaveBeenCalled();
  });

  test("forEach throws when the over-resolver returns a non-array at run time", async () => {
    // Cast: the runtime guard covers dynamically built cases TypeScript cannot see.
    const over = (() => "not an array") as unknown as () => readonly never[];
    const result = run(({ r }) => [
      r.step.forEach({ over, as: "x", do: [] }),
      r.step.return(ok({})),
    ]);
    await expect(result).rejects.toThrow(/'over' resolver must return an array/);
  });

  const returnStep = buildReturnStep(() => ok({}));
  const always = () => true;
  const loop = { over: () => [], as: "x", do: [] };

  test.each([
    [
      "return inside onTrue",
      () => buildBranchStep({ if: always, onTrue: [returnStep] }),
      /r\.step\.return is not allowed inside r\.step\.branch\.onTrue/,
    ],
    [
      "return inside onFalse",
      () => buildBranchStep({ if: always, onTrue: [], onFalse: [returnStep] }),
      /r\.step\.return is not allowed inside r\.step\.branch\.onFalse/,
    ],
    [
      "return inside do",
      () => buildForEachStep({ ...loop, do: [returnStep] }),
      /r\.step\.return is not allowed inside r\.step\.forEach\.do/,
    ],
    // Cast, not @ts-expect-error: stays valid once the type accepts N>1.
    [
      "unsupported concurrency",
      () => buildForEachStep({ ...loop, concurrency: 5 as 1 }),
      /concurrency=5 not supported in M\.1\.6/,
    ],
  ])("%s is rejected at build time", (_name, build, message) => {
    expect(build).toThrow(message);
  });
});
