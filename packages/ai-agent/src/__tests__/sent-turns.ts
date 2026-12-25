import type { ChatMessage, ChatRequest, ChatResponse } from "@cosmicdrift/kumiko-ai-foundation";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { ACTION_DIRECTORY_HEADER } from "../action-directory.ts";
import { DESCRIBE_ACTION_TOOL_NAME } from "../types.ts";

// The agent loop sends the whole history as cacheable turns; system messages are the static prefix.
export function sentTurns(request: ChatRequest | undefined): readonly ChatMessage[] {
  return (request?.cacheable ?? []).filter((m) => m.role !== "system");
}

/** A model round that only looks up one action, so the next request carries its schema. */
export function describeActionResponse(actionName: string): ChatResponse {
  return {
    text: "",
    toolCalls: [
      {
        id: `describe_${actionName}`,
        name: DESCRIBE_ACTION_TOOL_NAME,
        input: { name: actionName },
      },
    ],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "tool_use",
  };
}

const DIRECTORY_LINE = /^- (\S+) \(/;

function isDirectoryBlock(message: ChatMessage): message is ChatMessage & { content: string } {
  return (
    message.role === "system" &&
    typeof message.content === "string" &&
    message.content.startsWith(ACTION_DIRECTORY_HEADER)
  );
}

/** What the model may call: its provider tools plus every action the directory lists. */
export function sentActionNames(request: ChatRequest | undefined): readonly string[] {
  const directory = (request?.cacheable ?? []).find(isDirectoryBlock);
  // A parser that silently finds nothing would make every `not.toContain` assertion vacuous.
  if (request !== undefined && directory === undefined) {
    throw new Error("sent request carries no action directory block; its format may have changed");
  }
  const listed = (directory?.content.split("\n").slice(1) ?? []).flatMap((line) => {
    const name = DIRECTORY_LINE.exec(line)?.[1];
    return name === undefined ? [] : [name];
  });
  return [...(request?.tools ?? []).map((tool) => tool.name), ...listed];
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The input schema the last describe_action answer sent to the model. */
export function describedInputSchema(
  request: ChatRequest | undefined,
): Record<string, unknown> | undefined {
  let schema: Record<string, unknown> | undefined;
  for (const message of sentTurns(request)) {
    if (typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type !== "tool_result" || typeof block.content !== "string") continue;
      const answer = parsedJson(block.content);
      if (isPlainObject(answer) && isPlainObject(answer["inputSchema"]))
        schema = answer["inputSchema"];
    }
  }
  return schema;
}
