import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { AI_AGENT_ASK_CLIENT_ACTION, AI_AGENT_ASK_INVALID_REQUEST_KEY } from "../constants.ts";
import { type AskRequest, publishAgentRequest } from "./agent-request-channel.ts";

export function parseAskRequest(payload: unknown): AskRequest | null {
  if (!isPlainObject(payload)) return null;
  const { prompt, send } = payload;
  if (typeof prompt !== "string" || prompt.trim().length === 0) return null;
  if (send !== undefined && typeof send !== "boolean") return null;
  return { prompt, send: send === true };
}

export async function handleAskAction(
  payload: Readonly<Record<string, unknown>>,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  const request = parseAskRequest(payload);
  if (request === null) return { ok: false, message: AI_AGENT_ASK_INVALID_REQUEST_KEY };
  publishAgentRequest({ kind: "ask", ...request });
  return { ok: true };
}

export const askClientActions = {
  [AI_AGENT_ASK_CLIENT_ACTION]: handleAskAction,
} as const;
