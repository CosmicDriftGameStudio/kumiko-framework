// The demo runs without a model key: this answers as the "mock" provider with fixed texts, plus one
// scripted case ("close this ticket" on an open ticket) so the approval card can be tried out.
import { randomUUID } from "node:crypto";
import {
  type ChatRequest,
  type ChatResponse,
  createMockProvider,
  createMockTranscribeProvider,
  type LLMProvider,
  singleModelPlugin,
  singleModelTranscribePlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";
import { z } from "zod";
import { TICKET_CLOSE_QN } from "./constants.ts";

const MODEL = "mock";
const READ_TICKET_TOOL = "get_ticket";
const CLOSE_REQUEST = /\bclose\b|schlie(ß|ss)/i;
const CALL_ID_PREFIX = "toolu_demo_";
const RECORD_ID_IN_CONTEXT = /"recordId": "([0-9a-f-]{36})"/i;

const openTicketSchema = z.object({
  id: z.string(),
  version: z.number(),
  status: z.literal("open"),
});

function callTool(name: string, input: Readonly<Record<string, unknown>>): ChatResponse {
  return {
    text: "",
    toolCalls: [{ id: `${CALL_ID_PREFIX}${randomUUID()}`, name, input }],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "tool_use",
  };
}

// First the ticket is read, because closing needs its current version.
function scriptedCall(request: ChatRequest): ChatResponse | undefined {
  const messages = [...request.cacheable, ...request.messages];
  const last = messages.at(-1);
  if (last?.role !== "user") return undefined;

  if (typeof last.content === "string") {
    if (!CLOSE_REQUEST.test(last.content)) return undefined;
    const context = messages.at(-2)?.content;
    const recordId =
      typeof context === "string" ? RECORD_ID_IN_CONTEXT.exec(context)?.[1] : undefined;
    return recordId === undefined ? undefined : callTool(READ_TICKET_TOOL, { id: recordId });
  }

  // Matched by call id: the history names a deferred tool by its wrapper, not by the name called.
  // Of the scripted calls, only the ticket read answers with an open ticket.
  const [result] = last.content;
  if (result?.type !== "tool_result" || result.isError) return undefined;
  if (!result.toolUseId.startsWith(CALL_ID_PREFIX)) return undefined;
  const ticket = openTicketSchema.safeParse(parseJsonSafe<unknown>(result.content, undefined));
  if (!ticket.success) return undefined;
  const { id, version } = ticket.data;
  return callTool(toolNameForQn(TICKET_CLOSE_QN), { id, version });
}

const fixedAnswer = createMockProvider({
  defaultResponse: {
    text: 'This demo runs on a mock model, so no real LLM call was made. To try an approval, open a ticket and send "Close this ticket". For real answers, add a connection with your API key under "AI providers", then pick it for Text under "Standard models".',
    toolCalls: [],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "end_turn",
  },
});

function providerFor(request: ChatRequest) {
  const scripted = scriptedCall(request);
  return scripted === undefined ? fixedAnswer : createMockProvider({ defaultResponse: scripted });
}

const llmProvider: LLMProvider = {
  ...fixedAnswer,
  chat: (request) => providerFor(request).chat(request),
  chatStream: async function* (request) {
    const { chatStream } = providerFor(request);
    if (chatStream) yield* chatStream(request);
  },
};
const transcribeProvider = createMockTranscribeProvider({
  defaultResponse: { text: "Mock dictation: this text came from the mock provider." },
});

export const demoMockProviderFeature = defineFeature("ai-provider-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "llmProvider",
    entity: MODEL,
    ...singleModelPlugin(llmProvider, { model: MODEL }),
  });
  r.applyExtension({
    name: "transcribeProvider",
    entity: MODEL,
    ...singleModelTranscribePlugin(transcribeProvider, { model: MODEL }),
  });
});
