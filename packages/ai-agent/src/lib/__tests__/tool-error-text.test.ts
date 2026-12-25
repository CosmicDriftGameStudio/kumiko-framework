import { describe, expect, test } from "bun:test";
import { isSpecificErrorKey, toolErrorText } from "../tool-error-text.ts";
import type { Translate } from "../translate.ts";

const TRANSLATIONS: Readonly<Record<string, string>> = {
  "agent.tool_failed": "The action could not be executed.",
  "agenttest:errors.locked": "Locked for {name}",
  "errors.unprocessable": "This is not allowed.",
};

const t = ((key: string, params?: Readonly<Record<string, unknown>>) => {
  const text = TRANSLATIONS[key];
  if (text === undefined) return key;
  return text.replace("{name}", String(params?.["name"]));
}) as Translate;

describe("toolErrorText order", () => {
  test("a specific translated key wins over the handler's message, with params", () => {
    expect(
      toolErrorText(t, {
        error: "Own message",
        errorI18nKey: "agenttest:errors.locked",
        errorParams: { name: "Ann" },
      }),
    ).toBe("Locked for Ann");
  });

  test("a specific key without a translation falls through to the readable handler message", () => {
    expect(toolErrorText(t, { error: "Own message", errorI18nKey: "agenttest:missing" })).toBe(
      "Own message",
    );
  });

  test("a readable handler message beats the generic framework key", () => {
    expect(toolErrorText(t, { error: "Own message", errorI18nKey: "errors.unprocessable" })).toBe(
      "Own message",
    );
  });

  test("a framework default message falls to the translated generic framework key", () => {
    expect(
      toolErrorText(t, { error: "unprocessable: reason", errorI18nKey: "errors.unprocessable" }),
    ).toBe("This is not allowed.");
  });

  test("a framework default message with nothing translated ends at the ai-agent generic text", () => {
    expect(toolErrorText(t, { error: "unprocessable: reason", errorI18nKey: "errors.other" })).toBe(
      "The action could not be executed.",
    );
    expect(toolErrorText(t, { error: "" })).toBe("The action could not be executed.");
  });

  test("a raw id in the message never shows", () => {
    const text = toolErrorText(t, {
      error: 'Could not read the current "version" for id "01a122fa-c1ee-73cd-a26e-d56d466eb24c"',
    });
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(text).toContain("Could not read the current");
  });
});

describe("isSpecificErrorKey", () => {
  test("a feature key is specific, the shared errors namespace and an empty key are not", () => {
    expect(isSpecificErrorKey("contracts.errors.locked")).toBe(true);
    expect(isSpecificErrorKey("errors.unprocessable")).toBe(false);
    expect(isSpecificErrorKey("")).toBe(false);
  });
});
