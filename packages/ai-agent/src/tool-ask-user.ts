import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import type { AgentLoopDeps } from "./agent-loop.ts";
import type { CapturedWrite } from "./tool-dispatcher.ts";
import type { ClarifyTurnPayload, ToolTurnPayload } from "./types.ts";

const toolAskUserSchema = z.object({
  question: z.string().trim().min(1).max(500),
  options: z.array(z.string().trim().min(1).max(200)).min(1).max(8),
});

export type ToolAskUser = z.infer<typeof toolAskUserSchema>;

function parseAskUserField(
  result: unknown,
  toolName: string | undefined,
  log: AgentLoopDeps["log"],
): ToolAskUser | undefined {
  if (!isPlainObject(result) || !("askUser" in result)) return undefined;
  const parsed = toolAskUserSchema.safeParse(result["askUser"]);
  if (parsed.success) return parsed.data;
  log?.warn("[ai-agent] ignored an invalid askUser in a tool result", {
    toolName,
    fields: parsed.error.issues.map((issue) => issue.path.join(".")),
  });
  return undefined;
}

/** The newest valid `askUser` among one round's tool results; a malformed one is logged with its tool and skipped. */
export function latestToolResultAskUser(
  roundTurns: readonly ToolTurnPayload[],
  log: AgentLoopDeps["log"],
): ToolAskUser | undefined {
  let latest: ToolAskUser | undefined;
  for (let index = roundTurns.length - 1; index >= 0; index--) {
    const turn = roundTurns[index];
    const parsed = parseAskUserField(turn?.ok ? turn.data : undefined, turn?.toolName, log);
    latest ??= parsed;
  }
  return latest;
}

/** The `askUser` a write handler returned itself; `dispatchToolCall` reduces the result to `{ id }`, so it is read from the captured original. */
export function askUserOfCapturedWrite(
  written: CapturedWrite | undefined,
  toolName: string,
  log: AgentLoopDeps["log"],
): ToolAskUser | undefined {
  if (written === undefined || !written.isSuccess) return undefined;
  return parseAskUserField(written.data, toolName, log);
}

/** Only the parsed `askUser` is carried over: the rest of the write result never passed the read filter. */
export function dataWithAskUser(data: unknown, askUser: ToolAskUser | undefined): unknown {
  if (askUser === undefined) return data;
  if (data === undefined || data === null) return { askUser };
  if (isPlainObject(data)) return { ...data, askUser };
  return { result: data, askUser };
}

export function clarifyPayloadOf(askUser: ToolAskUser): ClarifyTurnPayload {
  return { kind: "clarify", question: askUser.question, options: askUser.options };
}

/** Collects every tool turn the run emits, so the closing `askUser` check knows which tool answered. */
export function withToolTurnLog(deps: AgentLoopDeps, log: ToolTurnPayload[]): AgentLoopDeps {
  return {
    ...deps,
    emit: async (turn) => {
      if (turn.payload.kind === "tool") log.push(turn.payload);
      return deps.emit(turn);
    },
  };
}
