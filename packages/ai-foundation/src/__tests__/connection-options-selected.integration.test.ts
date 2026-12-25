// A connection the listing cannot confirm still shows with its label while it is the field's value,
// instead of the raw id; unknown values never appear. Real HTTP over the options query.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  adminOf,
  CONNECTION_OPTIONS,
  platformKeyQn,
  setSystem,
  setupWiringStack,
} from "./wiring-test-stack.ts";

type Option = { value: string; label: string; description?: string };

let stack: TestStack;

beforeAll(async () => {
  stack = await setupWiringStack({});
  await setSystem(stack, platformKeyQn("openrouter"), "sk-or-platform");
});

afterAll(async () => {
  await stack.cleanup();
});

const optionsFor = async (payload: Record<string, unknown>) =>
  (await stack.http.queryOk<{ rows: Option[] }>(CONNECTION_OPTIONS, payload, adminOf(1))).rows;

describe("connection options keep the selected value", () => {
  test.each(["image", "transcription"] as const)(
    "%s: platform OpenRouter without a listing is offered with its label when selected",
    async (capability) => {
      expect(await optionsFor({ capability })).toEqual([]);
      const options = await optionsFor({ capability, selected: "platform:openrouter" });
      expect(options).toMatchObject([
        {
          value: "platform:openrouter",
          label: "Platform: OpenRouter",
          description: "The model list does not confirm this",
        },
      ]);
      expect(options[0]).toHaveProperty("group", "Platform");
    },
  );

  test("an unknown selected value is labelled as unknown, never shown raw", async () => {
    const options = await optionsFor({ capability: "image", selected: "platform:ghost" });
    expect(options).toEqual([{ value: "platform:ghost", label: "Unknown connection" }]);
  });

  test("a platform slot without a key keeps a label that says so", async () => {
    const options = await optionsFor({ capability: "text", selected: "platform:anthropic" });
    expect(options.map((option) => option.label)).toContain("Platform: Anthropic (no key)");
  });

  test("the connection list marks platform rows by name", async () => {
    const { rows } = await stack.http.queryOk<{ rows: { id: string; name: string }[] }>(
      "ai-foundation:query:list-connections",
      {},
      adminOf(1),
    );
    expect(rows.find((row) => row.id === "platform:openrouter")?.name).toBe("Platform: OpenRouter");
  });

  test("a language without own wording (fr) reads English", async () => {
    const res = await stack.http.queryWithHeaders(
      CONNECTION_OPTIONS,
      { capability: "text", selected: "platform:openrouter" },
      adminOf(1),
      { "Accept-Language": "fr" },
    );
    expect(await res.text()).toContain("Platform: OpenRouter");
  });

  test("a confirmed connection is listed once", async () => {
    const options = await optionsFor({ capability: "text", selected: "platform:openrouter" });
    expect(options.filter((option) => option.value === "platform:openrouter")).toHaveLength(1);
    expect(options[0]?.description).not.toBe("The model list does not confirm this");
  });
});

describe("connection options without a selected payload", () => {
  let configured: TestStack;

  beforeAll(async () => {
    configured = await setupWiringStack({ env: { AI_IMAGE_CONNECTION: "platform:openrouter" } });
    await setSystem(configured, platformKeyQn("openrouter"), "sk-or-platform");
  });

  afterAll(async () => {
    await configured.cleanup();
  });

  test("the configured value of the capability keeps its label", async () => {
    const { rows } = await configured.http.queryOk<{ rows: Option[] }>(
      CONNECTION_OPTIONS,
      { capability: "image" },
      adminOf(1),
    );
    expect(rows[0]?.label).toBe("Platform: OpenRouter");
  });
});
