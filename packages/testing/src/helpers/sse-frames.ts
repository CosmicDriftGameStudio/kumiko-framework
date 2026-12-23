export type SseFrame = {
  readonly event: string | undefined;
  readonly data: string;
  readonly id: string | undefined;
};

export type ReadSseFramesOptions = {
  readonly until: (frame: SseFrame, all: readonly SseFrame[]) => boolean;
  readonly skipPings?: boolean;
  readonly timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 5000;

// Returns the raw frames each decoded chunk completes; an unfinished one stays buffered.
function createFrameSplitter(): (text: string) => string[] {
  let buffer = "";
  // A "\r" at a chunk end may be the first half of "\r\n", so it is held back until the next chunk.
  let heldCarriageReturn = false;
  return (text) => {
    const decoded = (heldCarriageReturn ? "\r" : "") + text;
    heldCarriageReturn = decoded.endsWith("\r");
    buffer += (heldCarriageReturn ? decoded.slice(0, -1) : decoded).replace(/\r\n?/g, "\n");
    const completed = buffer.split("\n\n");
    buffer = completed.pop() ?? "";
    return completed;
  };
}

export async function readSseFrames(
  response: Response,
  options: ReadSseFramesOptions,
): Promise<SseFrame[]> {
  if (response.body === null) {
    throw new Error("sse response has no body");
  }
  const skipPings = options.skipPings ?? true;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const frames: SseFrame[] = [];
  const splitFrames = createFrameSplitter();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(new Error(`sse read timed out after ${timeoutMs}ms: ${frames.length} frames read`)),
      timeoutMs,
    );
  });

  try {
    for (;;) {
      const chunk = await Promise.race([reader.read(), timedOut]);
      if (chunk.done) {
        throw new Error(`sse stream ended before condition: ${frames.length} frames read`);
      }
      for (const rawFrame of splitFrames(decoder.decode(chunk.value, { stream: true }))) {
        const frame = parseFrame(rawFrame);
        if (frame === undefined || (skipPings && frame.event === "ping")) continue;
        frames.push(frame);
        if (options.until(frame, frames)) return frames;
      }
    }
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => undefined);
  }
}

function parseFrame(rawFrame: string): SseFrame | undefined {
  let event: string | undefined;
  let id: string | undefined;
  const dataLines: string[] = [];
  for (const line of rawFrame.split("\n")) {
    if (line === "" || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const rawValue = colon === -1 ? "" : line.slice(colon + 1);
    const value = rawValue.startsWith(" ") ? rawValue.slice(1) : rawValue;
    if (field === "event") event = value;
    else if (field === "id") id = value;
    else if (field === "data") dataLines.push(value);
  }
  if (event === undefined && id === undefined && dataLines.length === 0) {
    return undefined;
  }
  return { event, data: dataLines.join("\n"), id };
}
