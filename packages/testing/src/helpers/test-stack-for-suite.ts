import { afterAll, beforeAll } from "bun:test";
import { setupTestStack, type TestStack, type TestStackOptions } from "../stack/index.ts";

// One stack for the enclosing file or describe block, cleaned up after its last test. A beforeAll
// fills the returned object: read it in tests and in hooks registered after this call.
export function setupTestStackForSuite(
  options: () => TestStackOptions | Promise<TestStackOptions>,
): TestStack {
  const stack = {} as TestStack;
  let running: TestStack | undefined;
  beforeAll(async () => {
    running = await setupTestStack(await options());
    Object.assign(stack, running);
  });
  afterAll(() => running?.cleanup());
  return stack;
}
