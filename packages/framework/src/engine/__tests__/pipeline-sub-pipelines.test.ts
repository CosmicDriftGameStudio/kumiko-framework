// branch and forEach take static StepInstance arrays as sub-pipelines (Q11) and share the
// build-time no-return guard (Q12, steps/_no-return-guard.ts).

import { describe, expect, it } from "bun:test";
import * as z from "zod";
import { TestUsers } from "../../seeding/seed-users.ts";
import { defineWriteHandler } from "../define-handler.ts";
import { stepsPipeline } from "../pipeline.ts";
import { buildBranchStep } from "../steps/branch.ts";
import { buildForEachStep } from "../steps/for-each.ts";
import { buildReturnStep } from "../steps/return.ts";
import { buildMinimalCtx } from "./_pipeline-test-utils.ts";

type Build<TData> = Parameters<typeof stepsPipeline<Record<string, never>, TData>>[0];

/** Runs a write handler "demo:<name>" whose pipeline is `build`. */
function run<TData>(name: string, build: Build<TData>) {
  const handlerDef = defineWriteHandler({
    name: `demo:${name}`,
    schema: z.object({}),
    access: { roles: ["User"] },
    perform: stepsPipeline<Record<string, never>, TData>(build),
  });
  return handlerDef.handler(
    { type: `demo:${name}`, payload: {}, user: TestUsers.admin },
    buildMinimalCtx(),
  );
}

const DONE = { isSuccess: true as const, data: { ok: true as const } };
const returnStep = () => buildReturnStep(() => ({ isSuccess: true as const, data: { x: 1 } }));

describe("r.step.branch", () => {
  it.each([
    ["onTrue", true, "inThen", -1, 42],
    ["onFalse", false, "inElse", 99, 99],
  ])("runs the `%s` array, its results reach outer steps", async (...row) => {
    const [arm, condition, step, elseValue, value] = row;
    const result = await run<{ value: number }>(`branch-${arm}`, ({ r }) => [
      r.step.branch({
        if: () => condition,
        onTrue: [r.step.compute("inThen", () => 42)],
        onFalse: [r.step.compute("inElse", () => elseValue)],
      }),
      r.step.return(({ steps }) => ({
        isSuccess: true as const,
        data: { value: (steps[step] as number | undefined) ?? 0 },
      })),
    ]);

    expect(result).toMatchObject({ isSuccess: true });
    if (result.isSuccess) expect(result.data).toEqual({ value });
  });

  it("is a no-op when the condition is falsy and `onFalse` is omitted", async () => {
    const result = await run<{ ran: boolean }>("branch-noop", ({ r }) => [
      r.step.branch({ if: () => false, onTrue: [r.step.compute("ran", () => true)] }),
      r.step.return(({ steps }) => ({
        isSuccess: true as const,
        data: { ran: (steps["ran"] as boolean | undefined) ?? false },
      })),
    ]);

    expect(result).toMatchObject({ isSuccess: true });
    if (result.isSuccess) expect(result.data).toEqual({ ran: false });
  });

  it.each([
    [
      "onTrue",
      { onTrue: [returnStep()] },
      /r\.step\.return is not allowed inside r\.step\.branch\.onTrue/,
    ],
    [
      "onFalse",
      { onTrue: [], onFalse: [returnStep()] },
      /r\.step\.return is not allowed inside r\.step\.branch\.onFalse/,
    ],
  ])("rejects r.step.return inside `%s` at build time", (_arm, arms, message) => {
    expect(() => buildBranchStep({ if: () => true, ...arms })).toThrow(message);
  });
});

describe("r.step.forEach", () => {
  it("iterates the sub-pipeline once per item with scope[as] set", async () => {
    const observed: number[] = [];
    await run<{ ok: true }>("foreach", ({ r }) => [
      r.step.forEach({
        over: () => [10, 20, 30],
        as: "n",
        do: [
          r.step.compute("recorded", ({ scope }) => {
            observed.push(scope["n"] as number);
            return scope["n"];
          }),
        ],
      }),
      r.step.return(DONE),
    ]);

    expect(observed).toEqual([10, 20, 30]);
  });

  it("does not leak the scope key past the loop", async () => {
    let scopeKeyAfter: unknown = "INITIAL";
    await run<{ ok: true }>("foreach-cleanup", ({ r }) => [
      r.step.forEach({ over: () => [1], as: "tmp", do: [r.step.compute("noop", () => null)] }),
      r.step.compute("after", ({ scope }) => {
        scopeKeyAfter = scope["tmp"];
        return null;
      }),
      r.step.return(DONE),
    ]);

    expect(scopeKeyAfter).toBeUndefined();
  });

  it("is a no-op for an empty array", async () => {
    let bodyRan = false;
    await run<{ ok: true }>("foreach-empty", ({ r }) => [
      r.step.forEach({
        over: () => [],
        as: "n",
        do: [
          r.step.compute("ranOnce", () => {
            bodyRan = true;
            return null;
          }),
        ],
      }),
      r.step.return(DONE),
    ]);

    expect(bodyRan).toBe(false);
  });

  it("rejects r.step.return inside `do` at build time", () => {
    expect(() => buildForEachStep({ over: () => [], as: "x", do: [returnStep()] })).toThrow(
      /r\.step\.return is not allowed inside r\.step\.forEach\.do/,
    );
  });

  it("rejects unsupported concurrency at build time (Q16)", () => {
    // Cast, not @ts-expect-error: stays valid once the type accepts N>1.
    const concurrency = 5 as 1;
    expect(() => buildForEachStep({ over: () => [], as: "x", do: [], concurrency })).toThrow(
      /concurrency=5 not supported in M\.1\.6/,
    );
  });

  it("propagates a thrown error from a sub-step and skips the later steps", async () => {
    let postForEachRan = false;
    const result = run<never>("foreach-throws", ({ r }) => [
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
      r.step.compute("after", () => {
        postForEachRan = true;
        return null;
      }),
      r.step.return({ isSuccess: true as const, data: undefined as never }),
    ]);

    await expect(result).rejects.toThrow(/item-2-bang/);
    expect(postForEachRan).toBe(false);
  });

  it("throws when the over-resolver returns a non-array at runtime", async () => {
    // Cast: the runtime guard covers dynamically built cases TypeScript cannot see.
    const over = (() => "not an array") as unknown as () => readonly never[];
    const result = run<{ ok: true }>("foreach-bad-over", ({ r }) => [
      r.step.forEach({ over, as: "x", do: [] }),
      r.step.return(DONE),
    ]);

    await expect(result).rejects.toThrow(/'over' resolver must return an array/);
  });
});
