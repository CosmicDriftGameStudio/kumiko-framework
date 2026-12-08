import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { taskFeature } from "../features/tasks";

// The task's voice note is a file field, so the stack needs file storage to boot.
export function setupTasksStack(): Promise<TestStack> {
  return setupAppTestStack([createFilesFeature(), taskFeature], {
    files: { storageProvider: createInMemoryFileProvider() },
  });
}
