import { describe, expect, test } from "bun:test";
import type { AgentContext } from "../../types.ts";
import { contextLabel } from "../context-label.ts";
import type { Translate } from "../translate.ts";

const BASE: AgentContext = { workspaceId: "ws1", locale: "de" };

function t(key: string, vars?: Readonly<Record<string, unknown>>): string {
  return vars ? `${key}(${JSON.stringify(vars)})` : key;
}

describe("contextLabel", () => {
  test("entityName + recordId + screenId: the screen title, never the recordId", () => {
    const context: AgentContext = {
      ...BASE,
      entityName: "task",
      recordId: "42",
      screenId: "task-detail",
    };
    const label = contextLabel(context, t);
    expect(label).toBe("task-detail");
    expect(label).not.toContain("42");
  });

  test("screenId only: resolves the screen title key, falls back to the raw id", () => {
    const context: AgentContext = { ...BASE, screenId: "task-list" };
    expect(contextLabel(context, t)).toBe("task-list");
  });

  test("screenId with a real translation: uses the translated title", () => {
    const context: AgentContext = { ...BASE, screenId: "task-list" };
    const translated: Translate = (key) => (key === "screen:task-list.title" ? "Aufgaben" : key);
    expect(contextLabel(context, translated)).toBe("Aufgaben");
  });

  test("entityName without screenId: the entity-level key", () => {
    const context: AgentContext = { ...BASE, entityName: "task" };
    expect(contextLabel(context, t)).toBe('ai-agent:ui.contextEntity({"entity":"task"})');
  });

  test("neither: the none-fallback key", () => {
    expect(contextLabel(BASE, t)).toBe("ai-agent:ui.contextNone");
  });
});
