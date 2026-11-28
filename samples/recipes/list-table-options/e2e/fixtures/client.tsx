// Browser entry for list-table-options/e2e. Fetches the server-built AppSchema (see build-server.ts)
// and mounts the task list screen against the in-memory dispatcher.

import type { AppSchema } from "@cosmicdrift/kumiko-renderer";
import { createKumikoApp } from "@cosmicdrift/kumiko-renderer/web";
import { createInMemoryDispatcher } from "./mock-dispatcher";

const TASK_LIST_SCREEN_QN = "task-board:screen:task-list";

async function boot(): Promise<void> {
  const root = document.getElementById("root");
  if (root === null) throw new Error("list-table-options/e2e: #root not found");

  const response = await fetch("/schema.json");
  if (!response.ok) {
    throw new Error(`list-table-options/e2e: /schema.json fetch failed with ${response.status}`);
  }
  const schema = (await response.json()) as AppSchema;

  createKumikoApp({
    schema,
    dispatcher: createInMemoryDispatcher(),
    shell: ({ children }) => <div className="p-6">{children}</div>,
    screenQn: TASK_LIST_SCREEN_QN,
  });
}

boot().catch((error: unknown) => {
  const root = document.getElementById("root");
  if (root !== null) {
    root.textContent = `list-table-options/e2e: boot failed — ${String(error)}`;
  }
  throw error;
});
