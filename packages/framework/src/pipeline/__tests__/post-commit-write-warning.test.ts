import { describe, expect, test } from "bun:test";
import { createPostCommitWriteWarnGate } from "../post-commit-write-warning.ts";

describe("createPostCommitWriteWarnGate", () => {
  test("warns once per handler and target pair", () => {
    const shouldWarn = createPostCommitWriteWarnGate();

    expect(shouldWarn("task:postSave", "counter:write:bump")).toBe(true);
    expect(shouldWarn("task:postSave", "counter:write:bump")).toBe(false);
    expect(shouldWarn("task:postSave", "other:write:bump")).toBe(true);
    expect(shouldWarn("other:postSave", "counter:write:bump")).toBe(true);
  });

  test("a full set restarts instead of growing past its bound", () => {
    const shouldWarn = createPostCommitWriteWarnGate(2);

    expect(shouldWarn("h", "a")).toBe(true);
    expect(shouldWarn("h", "b")).toBe(true);
    expect(shouldWarn("h", "b")).toBe(false);
    expect(shouldWarn("h", "c")).toBe(true); // set was full: cleared, then tracks only "c"
    expect(shouldWarn("h", "c")).toBe(false);
    expect(shouldWarn("h", "a")).toBe(true); // forgotten by the restart
  });
});
