// What the watcher does with a changed file: server code needs a process restart (Bun caches
// module imports), client code only a hot reload, tests and other files nothing. A drift here
// costs either needless restarts or schema changes that never arrive.

import { describe, expect, test } from "bun:test";
import { readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import {
  classifyChange,
  classifyWatchedChange,
  isUnchangedSinceWatchStart,
  probeFilesystemClockMs,
} from "../create-kumiko-server-watcher.ts";
import { devServers } from "./dev-server-stage.ts";

const { folder } = devServers();

describe("classifyChange", () => {
  test.each([
    "/abs/samples/foo/src/features/items/feature.ts",
    "/abs/samples/foo/src/features/items/schema/item.ts",
    "/abs/samples/foo/bin/server.ts",
  ])("%s restarts the server", (path) => {
    expect(classifyChange(path)).toBe("restart");
  });

  // admin/, public/ and client/ hold client bundles in some apps; a restart there would reset the
  // database on every edit.
  test.each([
    "/abs/samples/foo/src/features/items/web/index.ts",
    "/abs/samples/foo/src/features/items/web/page.tsx",
    "C:\\abs\\samples\\foo\\src\\features\\items\\web\\page.tsx",
    "/abs/samples/foo/src/app/client.tsx",
    "/abs/samples/foo/src/app/client.ts",
    "/abs/samples/foo/src/admin/branding-settings.tsx",
    "/abs/samples/foo/src/public/StatusPage.tsx",
    "/abs/samples/foo/src/client/widgets.tsx",
  ])("%s is a hot reload", (path) => {
    expect(classifyChange(path)).toBe("hot-reload");
  });

  test.each([
    "/abs/samples/foo/src/feature.test.ts",
    "/abs/samples/foo/src/component.test.tsx",
    "/abs/samples/foo/src/__tests__/test-utils.ts",
    "/abs/samples/foo/src/feature.integration.test.ts",
    "/abs/samples/foo/src/something.e2e.ts",
    "/abs/samples/foo/src/styles.css",
    "/abs/samples/foo/src/data.json",
    "/abs/samples/foo/public/index.html",
  ])("%s is ignored", (path) => {
    expect(classifyChange(path)).toBe("ignore");
  });
});

describe("classifyWatchedChange", () => {
  const entryDir = "/abs/samples/foo/src";
  const entries = new Set([`${entryDir}/client.tsx`, `${entryDir}/client-admin.tsx`]);

  test.each([
    ["client.tsx", "hot-reload"],
    ["client-admin.tsx", "hot-reload"],
    ["web/page.tsx", "hot-reload"],
    ["feature.ts", "restart"],
  ] as const)("%s next to the client entries: %s", (file, action) => {
    expect(classifyWatchedChange(entryDir, file, entries)).toBe(action);
  });
});

describe("files saved around the start of the watcher", () => {
  const WATCH_STARTED_AT_MS = 1_800_000_000_000;

  function fileSavedAt(mtimeMs: number): string {
    const path = join(folder({ "saved.ts": "x" }), "saved.ts");
    utimesSync(path, mtimeMs / 1000, mtimeMs / 1000);
    return path;
  }

  test.each([
    ["before the start is unchanged", -7000, true],
    ["after the start is changed", 7000, false],
  ])("a file saved %s", (_case, offsetMs, unchanged) => {
    const path = fileSavedAt(WATCH_STARTED_AT_MS + offsetMs);
    expect(isUnchangedSinceWatchStart(path, WATCH_STARTED_AT_MS)).toBe(unchanged);
  });

  test("a deleted or renamed file counts as changed", () => {
    expect(isUnchangedSinceWatchStart(join(folder(), "gone.ts"), WATCH_STARTED_AT_MS)).toBe(false);
  });

  test("a file saved at the clock probe's own mtime counts as changed, not skipped", () => {
    const probeMs = probeFilesystemClockMs(folder());
    expect(isUnchangedSinceWatchStart(fileSavedAt(probeMs), probeMs)).toBe(false);
  });

  test("the clock probe removes its directory", () => {
    const dir = folder();
    probeFilesystemClockMs(dir);
    expect(readdirSync(dir)).toEqual([]);
  });
});
