// The file meta endpoint for tests that show file names: answers from a list of files and records
// the requested URLs. The renderer caches metas module-wide, so the cache is cleared per test.

import { afterEach, beforeEach } from "bun:test";
import { clearFileMetaCache } from "../primitives/file-thumbnail.tsx";

type FileMeta = { readonly fileName: string; readonly mimeType?: string };

const realFetch = globalThis.fetch;

/** Answers every request with `respond`; the returned list holds the requested URLs. */
export function stubFetch(respond: (url: string) => Response): string[] {
  const requests: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requests.push(String(input));
    return respond(String(input));
  }) as unknown as typeof fetch;
  return requests;
}

export const serveFiles = (metas: Readonly<Record<string, FileMeta>>) =>
  stubFetch((url) => {
    if (!url.startsWith("/api/files/meta?ids=")) return new Response("not found", { status: 404 });
    const files = Object.entries(metas)
      .filter(([id]) => url.includes(id))
      .map(([id, meta]) => ({ id, mimeType: "application/pdf", size: 1, ...meta }));
    return Response.json({ files });
  });

/** Serves `metas` in every test of the enclosing describe or file. */
export function withFiles(metas: Readonly<Record<string, FileMeta>>): void {
  beforeEach(() => {
    clearFileMetaCache();
    serveFiles(metas);
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
}
