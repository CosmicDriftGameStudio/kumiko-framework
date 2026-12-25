import type {
  ChatMessage,
  ContentBlock,
  ToolCall,
  ToolDefinition,
} from "@cosmicdrift/kumiko-ai-foundation";
import type {
  ToolCatalog,
  ToolDispatchDescriptor,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { requiresApproval } from "./approval-requirement.ts";
import { sanitizeAgentLabel } from "./label.ts";
import { DESCRIBE_ACTION_TOOL_NAME, RUN_ACTION_TOOL_NAME } from "./types.ts";

const MAX_SUMMARY_CHARS = 160;

const ACTION_NOT_AVAILABLE = "No action with this name is available.";

const DESCRIBE_ACTION_TOOL: ToolDefinition = {
  name: DESCRIBE_ACTION_TOOL_NAME,
  description:
    "Returns the description and input schema of one listed action. Call it before you run an action for the first time in this conversation.",
  inputSchema: {
    type: "object",
    properties: { name: { type: "string", description: "Exact name of a listed action." } },
    required: ["name"],
  },
};

const RUN_ACTION_TOOL: ToolDefinition = {
  name: RUN_ACTION_TOOL_NAME,
  description: "Runs one listed action with its input object; it behaves exactly like a tool call.",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Exact name of a listed action." },
      input: { type: "object", description: "Input of the action, as its schema describes it." },
      confidence: {
        type: "number",
        minimum: 0,
        maximum: 1,
        description:
          "How sure you are that every input value is right as the user's text, the documents or the read results state it. Always set it.",
      },
      unsure: {
        type: "string",
        description:
          "Only when confidence is below 0.9: what is missing or uncertain, in a few words in the user's language, e.g. 'last name is missing'.",
      },
    },
    required: ["name", "input"],
  },
};

export const ACTION_DIRECTORY_HEADER = "ACTION DIRECTORY";

const DIRECTORY_RULES = [
  `${ACTION_DIRECTORY_HEADER} — Your tool catalog is this list of actions; every rule about tools applies to them.`,
  "Run an action with run_action, passing its exact name and its input object; confidence and unsure belong next to name and input, not inside input.",
  "Before you run an action for the first time in this conversation, call describe_action with its name to get its input schema, and fill the input exactly to that schema.",
  "Never run or describe an action that is not listed here.",
  "Describe every action you will need in one response, together with any reads, instead of one at a time.",
  'describe_action calls count as tool calls when you number steps for "$stepN.id".',
].join(" ");

// A catalog action can derive these names (e.g. run:write:action), which would shadow the fixed tools.
const RESERVED_TOOL_NAMES: ReadonlySet<string> = new Set([
  DESCRIBE_ACTION_TOOL_NAME,
  RUN_ACTION_TOOL_NAME,
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFixedClientTool(descriptor: ToolDispatchDescriptor): boolean {
  return (
    descriptor.kind === "client" && (descriptor.op === "navigate" || descriptor.op === "ask_user")
  );
}

/** Names of the catalog tools the directory lists: everything except the tools that stay native. */
export function directoryActionNames(catalog: ToolCatalog): ReadonlySet<string> {
  const names = new Set<string>();
  for (const [name, descriptor] of catalog.dispatchTable) {
    if (RESERVED_TOOL_NAMES.has(name)) continue;
    if (!isFixedClientTool(descriptor)) names.add(name);
  }
  return names;
}

/** navigate and ask_user keep their catalog definitions (their schemas carry the screen ids). */
export function providerToolsFor(catalog: ToolCatalog): readonly ToolDefinition[] {
  const fixedTools = catalog.tools.filter((tool) => {
    const descriptor = catalog.dispatchTable.get(tool.name);
    return descriptor !== undefined && isFixedClientTool(descriptor);
  });
  return [...fixedTools, DESCRIBE_ACTION_TOOL, RUN_ACTION_TOOL];
}

function actionKind(descriptor: ToolDispatchDescriptor): string {
  if (descriptor.kind === "client") return "app";
  if (descriptor.kind !== "server") return "read";
  if (descriptor.op === "write") return "write";
  return requiresApproval(descriptor) ? "read, needs approval" : "read";
}

export function summaryOf(description: string): string {
  const firstLine = (description.split("\n")[0] ?? "").trim();
  // A sentence ends before a capital letter, so "e.g. the" and "Art. 15" stay inside it.
  const sentenceEnd = firstLine.search(/\. (?=[A-Z])/);
  const sentence = sentenceEnd === -1 ? firstLine : firstLine.slice(0, sentenceEnd + 1);
  return sentence.length > MAX_SUMMARY_CHARS
    ? `${sentence.slice(0, MAX_SUMMARY_CHARS - 1)}…`
    : sentence;
}

export function actionDirectoryBlock(catalog: ToolCatalog): string {
  const names = directoryActionNames(catalog);
  const lines: string[] = [];
  for (const tool of catalog.tools) {
    const descriptor = catalog.dispatchTable.get(tool.name);
    if (!names.has(tool.name) || descriptor === undefined) continue;
    const summary = summaryOf(tool.description);
    lines.push(
      `- ${tool.name} (${actionKind(descriptor)})${summary.length > 0 ? `: ${summary}` : ""}`,
    );
  }
  return [DIRECTORY_RULES, ...lines].join("\n");
}

function wrapToolUse(block: ContentBlock, providerToolNames: ReadonlySet<string>): ContentBlock {
  if (block.type !== "tool_use" || providerToolNames.has(block.name)) return block;
  return {
    type: "tool_use",
    id: block.id,
    name: RUN_ACTION_TOOL_NAME,
    input: { name: block.name, input: block.input },
  };
}

/** Rewrites replayed tool_use blocks of catalog actions into the run_action call the model made, so every request shows the same fixed tool names. */
export function wrapActionToolUses(
  messages: readonly ChatMessage[],
  providerToolNames: ReadonlySet<string>,
): ChatMessage[] {
  return messages.map((message) =>
    Array.isArray(message.content)
      ? {
          ...message,
          content: message.content.map((block) => wrapToolUse(block, providerToolNames)),
        }
      : message,
  );
}

// Models sometimes send a large input object as a JSON string instead of an object.
function parsedJsonRecord(value: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export type StepConfidenceMeta = {
  readonly confidence?: number;
  readonly unsure?: string;
};

/** Model values are untrusted: a number outside 0..1 is clamped, a non-finite number or blank text is dropped. */
function stepConfidenceMetaOf(args: Readonly<Record<string, unknown>>): StepConfidenceMeta {
  const { confidence: rawConfidence, unsure: rawUnsure } = args;
  const confidence =
    typeof rawConfidence === "number" && Number.isFinite(rawConfidence)
      ? Math.min(1, Math.max(0, rawConfidence))
      : undefined;
  const unsure = typeof rawUnsure === "string" ? sanitizeAgentLabel(rawUnsure) : "";
  return {
    ...(confidence !== undefined && { confidence }),
    ...(unsure.length > 0 && { unsure }),
  };
}

/** Turns a valid run_action call into the call to the named action; anything else stays run_action and fails the unknown-tool guard. `ToolCall` has no room for the model's confidence, so it comes back beside the calls, keyed by tool call id (an id is minted when the provider sent none). */
export function unwrapRunActionCalls(
  calls: readonly ToolCall[],
  catalog: ToolCatalog,
): { readonly calls: ToolCall[]; readonly meta: ReadonlyMap<string, StepConfidenceMeta> } {
  const names = directoryActionNames(catalog);
  const meta = new Map<string, StepConfidenceMeta>();
  const unwrapped = calls.map((call): ToolCall => {
    if (call.name !== RUN_ACTION_TOOL_NAME) return call;
    const { name, input: rawInput } = call.input;
    if (typeof name !== "string" || !names.has(name)) return call;
    const input =
      typeof rawInput === "string"
        ? parsedJsonRecord(rawInput)
        : rawInput === undefined
          ? {}
          : rawInput;
    if (!isRecord(input)) return call;
    const stepMeta = stepConfidenceMetaOf(call.input);
    if (Object.keys(stepMeta).length === 0) return { ...call, name, input };
    const id = call.id ?? generateId();
    meta.set(id, stepMeta);
    return { ...call, id, name, input };
  });
  return { calls: unwrapped, meta };
}

export type DescribeActionResult =
  | {
      readonly ok: true;
      readonly data: {
        readonly name: string;
        readonly description: string;
        readonly inputSchema: Readonly<Record<string, unknown>>;
      };
    }
  | { readonly ok: false; readonly error: string };

export function describeActionResult(catalog: ToolCatalog, input: unknown): DescribeActionResult {
  const name = isRecord(input) ? input["name"] : undefined;
  if (typeof name !== "string" || !directoryActionNames(catalog).has(name)) {
    return { ok: false, error: ACTION_NOT_AVAILABLE };
  }
  const tool = catalog.tools.find((candidate) => candidate.name === name);
  if (tool === undefined) return { ok: false, error: ACTION_NOT_AVAILABLE };
  return {
    ok: true,
    data: { name, description: tool.description, inputSchema: tool.inputSchema },
  };
}
