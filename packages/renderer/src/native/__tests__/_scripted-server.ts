import { spyOn } from "bun:test";

let fetchSpy: { readonly mockRestore: () => void } | undefined;

export function restoreServer(): void {
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
}

type Answer = {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: HeadersInit;
  readonly after?: Promise<void>;
};

// One answer per call to the given path, the last one repeats.
export function serverAnswering(byPath: Record<string, readonly Answer[]>): {
  readonly bodies: string[];
} {
  const bodies: string[] = [];
  const counts = new Map<string, number>();
  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname;
    bodies.push(`${path} ${String(init?.body)}`);
    const answers = byPath[path] ?? [];
    const index = Math.min(counts.get(path) ?? 0, answers.length - 1);
    counts.set(path, (counts.get(path) ?? 0) + 1);
    const given = answers[index] ?? { status: 500, body: {} };
    await given.after;
    return new Response(JSON.stringify(given.body), {
      status: given.status,
      ...(given.headers !== undefined && { headers: given.headers }),
    });
  };
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: fetch.preconnect }),
  );
  return { bodies };
}
