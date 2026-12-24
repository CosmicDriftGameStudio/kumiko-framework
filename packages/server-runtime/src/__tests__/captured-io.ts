// Stage for what a server process touches outside itself: console output, files on disk and the
// API answer that decides whether static files are served.
import { afterEach, beforeEach, spyOn } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { NO_ROUTE_MATCH_HEADER_NAME } from "@cosmicdrift/kumiko-framework/api";

const CONSOLE_METHODS = ["log", "info", "warn", "error"] as const;

export interface CapturedConsole {
  readonly lines: Readonly<Record<(typeof CONSOLE_METHODS)[number], string[]>>;
  readonly clear: () => void;
}

// Mutes the console for every test of the enclosing block; the arguments of a call form one line.
export function captureConsoleForEachTest(): CapturedConsole {
  const lines: CapturedConsole["lines"] = { log: [], info: [], warn: [], error: [] };
  const clear = (): void => {
    for (const method of CONSOLE_METHODS) lines[method].length = 0;
  };
  let spies: ReadonlyArray<{ mockRestore(): void }> = [];
  beforeEach(() => {
    clear();
    spies = CONSOLE_METHODS.map((method) =>
      spyOn(console, method).mockImplementation((...args: unknown[]) => {
        lines[method].push(args.map(String).join(" "));
      }),
    );
  });
  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
  });
  return { lines, clear };
}

export interface TempDir {
  readonly path: (...segments: string[]) => string;
  // Creates missing parent directories; keys are paths relative to the temp dir.
  readonly write: (files: Readonly<Record<string, string | Uint8Array>>) => void;
}

export function tempDirForEachTest(prefix = join(tmpdir(), "server-runtime-")): TempDir {
  let root = "";
  beforeEach(() => {
    // Code under test resolves symlinks, and macOS links its temp dir.
    root = realpathSync(mkdtempSync(prefix));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const path = (...segments: string[]): string => join(root, ...segments);
  return {
    path,
    write: (files) => {
      for (const [name, content] of Object.entries(files)) {
        mkdirSync(dirname(path(name)), { recursive: true });
        writeFileSync(path(name), content);
      }
    },
  };
}

// buildServer's app.notFound() marks a router miss with this header. A 404 without it is a matched
// route's own answer and never falls through to disk or SPA shell.
export function noRouteMatchedResponse(): Response {
  return new Response("404", { status: 404, headers: { [NO_ROUTE_MATCH_HEADER_NAME]: "1" } });
}
