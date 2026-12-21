export type CappedResponseBody =
  { readonly kind: "ok"; readonly bytes: Uint8Array } | { readonly kind: "too-large" };

// Stops reading as soon as the cap is passed, so a peer cannot make the process buffer its whole
// answer. Read errors (timeout, reset) are thrown to the caller.
export async function readResponseCapped(
  response: Response,
  maxBytes: number,
): Promise<CappedResponseBody> {
  if (Number(response.headers.get("content-length") ?? 0) > maxBytes) {
    await response.body?.cancel();
    return { kind: "too-large" };
  }
  if (response.body === null) return { kind: "ok", bytes: new Uint8Array() };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return { kind: "too-large" };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { kind: "ok", bytes };
}
