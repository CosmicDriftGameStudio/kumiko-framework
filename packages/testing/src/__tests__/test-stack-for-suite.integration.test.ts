import { beforeAll, describe, expect, test } from "bun:test";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import { setupTestStackForSuite } from "../helpers/test-stack-for-suite.ts";
import type { TestStack } from "../stack/index.ts";

let stackOfFirstBlock: TestStack;
let dbOfFirstBlock: TestStack["db"];

describe("setupTestStackForSuite", () => {
  const stack = setupTestStackForSuite(() => ({ features: [] }));
  let answerFromLaterHook: unknown;

  let errorBeforeStart: unknown;
  try {
    void stack.db;
  } catch (error) {
    errorBeforeStart = error;
  }

  beforeAll(async () => {
    [answerFromLaterHook] = await asRawClient(stack.db).unsafe("SELECT 1 AS answer");
    stackOfFirstBlock = stack;
    dbOfFirstBlock = stack.db;
  });

  test("reading the stack before it has started throws", () => {
    expect(String(errorBeforeStart)).toContain("before it has started");
  });

  test("hooks registered after it reach the started stack", () => {
    expect(answerFromLaterHook).toEqual({ answer: 1 });
  });
});

describe("after the block", () => {
  test("the stack is cleaned up", async () => {
    await expect(asRawClient(dbOfFirstBlock).unsafe("SELECT 1")).rejects.toThrow();
    expect(() => stackOfFirstBlock.db).toThrow('TestStack: "db" was read after cleanup()');
  });
});
