import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_SHELL_HEADER_HEIGHT_PX, readShellHeaderHeightPx } from "../floating-geometry.ts";

const HEADER_HEIGHT_PROPERTY = "--shell-header-height";

describe("readShellHeaderHeightPx", () => {
  afterEach(() => {
    document.documentElement.style.removeProperty(HEADER_HEIGHT_PROPERTY);
    document.documentElement.style.removeProperty("font-size");
  });

  test("reads a px value from the root custom property", () => {
    document.documentElement.style.setProperty(HEADER_HEIGHT_PROPERTY, "64px");
    expect(readShellHeaderHeightPx()).toBe(64);
  });

  test("resolves a rem value against the root font size", () => {
    document.documentElement.style.fontSize = "20px";
    document.documentElement.style.setProperty(HEADER_HEIGHT_PROPERTY, "3rem");
    expect(readShellHeaderHeightPx()).toBe(60);
  });

  test("falls back to the default header height when the property is unset", () => {
    expect(readShellHeaderHeightPx()).toBe(DEFAULT_SHELL_HEADER_HEIGHT_PX);
  });
});
