import { readResponseCapped } from "@cosmicdrift/kumiko-framework/http";

// A tenant picks the endpoint, so no answer of it may be buffered without a bound.
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_ERROR_BODY_BYTES = 64 * 1024;

export async function readTextCapped(response: Response, what: string): Promise<string> {
  const body = await readResponseCapped(response, MAX_RESPONSE_BYTES);
  if (body.kind === "too-large") {
    throw new Error(`${what} exceeds ${MAX_RESPONSE_BYTES} bytes`);
  }
  return new TextDecoder().decode(body.bytes);
}

/** Never throws: the HTTP status is the error, the body only describes it. */
export async function readErrorBody(response: Response): Promise<string> {
  try {
    const body = await readResponseCapped(response, MAX_ERROR_BODY_BYTES);
    return body.kind === "ok" ? new TextDecoder().decode(body.bytes) : "(error body too large)";
  } catch {
    return "";
  }
}
