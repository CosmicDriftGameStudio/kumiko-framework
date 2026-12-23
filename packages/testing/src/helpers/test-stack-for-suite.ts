import { afterAll, beforeAll } from "bun:test";
import { setupTestStack, type TestStack, type TestStackOptions } from "../stack/index.ts";

// One stack for the enclosing file or describe block, cleaned up after its last test. A beforeAll
// starts it: read it in tests and in hooks registered after this call.
export function setupTestStackForSuite(
  options: () => TestStackOptions | Promise<TestStackOptions>,
): TestStack {
  let running: TestStack | undefined;
  beforeAll(async () => {
    running = await setupTestStack(await options());
  });
  afterAll(async () => {
    await running?.cleanup();
    running = undefined;
  });
  // The proxy target stays empty: every read goes to the started stack.
  return new Proxy({} as TestStack, {
    get(_target, key) {
      if (running === undefined) {
        throw new Error(
          "setupTestStackForSuite: the stack is read before it has started or after it was cleaned up",
        );
      }
      return Reflect.get(running, key);
    },
  });
}
