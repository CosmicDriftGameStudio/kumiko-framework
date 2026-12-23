import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { EventStoreExecutor } from "../../db/event-store-executor.ts";
import { getStep } from "../define-step.ts";
import { buildAggregateUpdateStep } from "../steps/aggregate-update.ts";
import type { PipelineCtx } from "../types/step.ts";

const mockUpdate = mock();
const mockExecutor = { update: mockUpdate } as unknown as EventStoreExecutor & {
  update: typeof mockUpdate;
};
const mockDb = {};

const mockCtx = {
  db: mockDb,
  event: { type: "test", payload: {}, user: { id: "u1" } },
  steps: {},
  scope: {},
} as unknown as PipelineCtx;

const base = { executor: mockExecutor, id: "abc", changes: {} };
const build = (name = "widget", rest: object = {}) =>
  buildAggregateUpdateStep(name, { ...base, ...rest });
const run = (rest: object = {}) =>
  getStep("aggregate.update")!.run({ name: "widget", ...base, ...rest }, mockCtx);

describe("buildAggregateUpdateStep", () => {
  it("returns a StepInstance with kind aggregate.update", () => {
    const step = build("widget", { id: "abc-123", changes: { label: "updated" } });
    expect(step.kind).toBe("aggregate.update");
    expect((step.args as { name: string }).name).toBe("widget");
  });

  it("stores the result key from the name arg", () => {
    const step = build("myUpdate");
    const def = getStep("aggregate.update");
    expect(def?.resultKey?.(step.args as { name: string })).toBe("myUpdate");
  });

  it("accepts an optional version resolver", () => {
    const step = build("widget", { version: () => 1 });
    expect(typeof (step.args as { version: unknown }).version).toBe("function");
  });

  it("accepts skipOptimisticLock flag", () => {
    const step = build("widget", { skipOptimisticLock: true });
    expect((step.args as { skipOptimisticLock: boolean }).skipOptimisticLock).toBe(true);
  });
});

describe("aggregate.update run", () => {
  beforeEach(() => {
    mock.clearAllMocks();
  });

  it("resolves id, changes, version and calls executor.update", async () => {
    mockUpdate.mockResolvedValue({
      isSuccess: true,
      data: { id: "abc", changes: { label: "updated" }, previous: { label: "old" } },
    });

    await run({ id: "abc-123", changes: { label: "updated" } });

    expect(mockExecutor.update).toHaveBeenCalled();
    const [input, user, db] = mockUpdate.mock.calls[0]!;
    expect(input).toMatchObject({ id: "abc-123", changes: { label: "updated" } });
    expect(user).toBe(mockCtx.event.user);
    expect(db).toBe(mockDb);
  });

  it("passes skipOptimisticLock when set", async () => {
    mockUpdate.mockResolvedValue({ isSuccess: true, data: { id: "abc", changes: {} } });
    await run({ skipOptimisticLock: true });
    const [, , , opts] = mockUpdate.mock.calls[0]!;
    expect(opts).toEqual({ skipOptimisticLock: true });
  });

  it("re-throws executor WriteFailure as a KumikoError", async () => {
    mockUpdate.mockResolvedValue({
      isSuccess: false,
      error: { code: "not_found", message: "aggregate not found" },
    });
    await expect(run({ id: "nonexistent" })).rejects.toThrow(/aggregate not found/);
  });
});
