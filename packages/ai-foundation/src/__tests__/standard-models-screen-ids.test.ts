import { describe, expect, test } from "bun:test";
import { connectionScreens } from "../connections/screens.ts";
import { PLATFORM_STANDARD_MODELS_SCREEN_ID, STANDARD_MODELS_SCREEN_ID } from "../web.ts";

describe("standard models screen ids", () => {
  test("the ids the agent setup notice navigates to are mounted screens", () => {
    const ids = connectionScreens.map((screen) => screen.id);
    expect(ids).toContain(STANDARD_MODELS_SCREEN_ID);
    expect(ids).toContain(PLATFORM_STANDARD_MODELS_SCREEN_ID);
  });
});
