// @runtime client
import { stripControlCharsKeepingLayout } from "../label.ts";

// Tool payloads are model-authored and unbounded in size — a large one must
// not be able to blow up the collapsible details panel.
const MAX_PAYLOAD_CHARS = 2000;

export function formatToolPayload(input: Readonly<Record<string, unknown>>): string {
  // JSON.stringify escapes quotes and real newlines but not bidi overrides —
  // they survive as literal codepoints and spoof the <pre> just the same.
  const json = stripControlCharsKeepingLayout(JSON.stringify(input, null, 2));
  return json.length > MAX_PAYLOAD_CHARS ? `${json.slice(0, MAX_PAYLOAD_CHARS)}\n…` : json;
}
