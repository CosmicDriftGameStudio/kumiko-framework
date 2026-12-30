// What the watcher does with a changed file: server code needs a process restart (Bun caches
// module imports), client code only a hot reload, tests and other files nothing. A drift here
// costs either needless restarts or schema changes that never arrive.

import { describe, expect, test } from "bun:test";
import { chmodSync, readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import {
  classifyChange,
  classifyWatchedChange,
  createSaveDetector,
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
    ["before the start does not count", -7000, false],
    ["after the start counts", 7000, true],
  ])("a file saved %s", (_case, offsetMs, counts) => {
    const path = fileSavedAt(WATCH_STARTED_AT_MS + offsetMs);
    expect(createSaveDetector(WATCH_STARTED_AT_MS)(path)).toBe(counts);
  });

  test("a saved file whose mode changes does not count again until the next save", () => {
    const path = fileSavedAt(WATCH_STARTED_AT_MS + 7000);
    const isNewSave = createSaveDetector(WATCH_STARTED_AT_MS);
    expect(isNewSave(path)).toBe(true);
    chmodSync(path, 0o600);
    expect(isNewSave(path)).toBe(false);
    utimesSync(path, WATCH_STARTED_AT_MS / 1000 + 8, WATCH_STARTED_AT_MS / 1000 + 8);
    expect(isNewSave(path)).toBe(true);
  });

  test("a deleted or renamed file counts as changed", () => {
    expect(createSaveDetector(WATCH_STARTED_AT_MS)(join(folder(), "gone.ts"))).toBe(true);
  });

  test("a file saved at the clock probe's own mtime counts as changed, not skipped", () => {
    const probeMs = probeFilesystemClockMs(folder());
    expect(createSaveDetector(probeMs)(fileSavedAt(probeMs))).toBe(true);
  });

  test("the clock probe removes its directory", () => {
    const dir = folder();
    probeFilesystemClockMs(dir);
    expect(readdirSync(dir)).toEqual([]);
  });
});
