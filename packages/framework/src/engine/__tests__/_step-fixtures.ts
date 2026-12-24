import { mock } from "bun:test";
import type { RawDbClient } from "../../db/connection.ts";
import { getStep } from "../define-step.ts";
import type { PipelineCtx } from "../types/step.ts";

/** A pipeline ctx that carries only the parts the step under test touches. */
export function pipelineCtx(parts: Record<string, unknown>): PipelineCtx {
  return {
    event: { type: "test", payload: { title: "from-event" }, user: { id: "u1" } },
    steps: {},
    scope: {},
    ...parts,
  } as unknown as PipelineCtx;
}

export async function runStep(kind: string, args: object, ctx: PipelineCtx): Promise<unknown> {
  const step = getStep(kind);
  if (step === undefined) throw new Error(`step ${kind} is not registered`);
  return step.run(args, ctx);
}

/** A raw connection that answers every statement with `rows` and records SQL and params. */
export function recordingDb(rows: Record<string, unknown>[] = []) {
  const unsafe = mock(async (_sqlText: string, _params?: readonly unknown[]) =>
    Object.assign([...rows], { count: rows.length }),
  );
  const rawDb: RawDbClient = { unsafe, begin: (fn) => fn(rawDb) };
  const statement = () => {
    const [sqlText = "", params = []] = unsafe.mock.calls[0] ?? [];
    return { sqlText, params };
  };
  return { rawDb, unsafe, statement };
}
