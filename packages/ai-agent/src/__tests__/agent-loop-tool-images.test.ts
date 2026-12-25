// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, it } from "bun:test";
import {
  type ChatMessage,
  createMockProvider,
  type LLMProvider,
  type MockProvider,
  withModelSettings,
} from "@cosmicdrift/kumiko-ai-foundation";
import type {
  AgentManifest,
  ToolDispatchDescriptor,
  ToolDispatcher,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { type AgentLoopDeps, driveAgentTurn, type EmittedTurn } from "../agent-loop.ts";
import {
  attachToolImages,
  createToolImageTracker,
  MAX_IMAGES_PER_TOOL_SET,
  MAX_TOOL_IMAGE_BASE64_CHARS,
  TOOL_RESULT_IMAGES_KEY,
} from "../tool-images.ts";
import { AGENT_REASONS, type AgentContext, type ToolTurnPayload } from "../types.ts";

const USER: SessionUser = { id: "user-1", tenantId: "tenant-1", roles: ["User"] };
const CONTEXT: AgentContext = { workspaceId: "ws-1", locale: "en" };
const MANIFEST: AgentManifest = {
  builtForRoles: ["User"],
  features: [],
  entities: [],
  handlers: [],
  screens: [],
  navs: [],
  workspaces: [],
  tenantSettings: { locale: "en" },
};
const PREVIEW_TOOL = "preview_png";
const DISPATCH_TABLE: ReadonlyMap<string, ToolDispatchDescriptor> = new Map([
  [
    PREVIEW_TOOL,
    {
      kind: "server",
      op: "query",
      qn: "renderer:query:preview-png",
      risk: "low",
    } satisfies ToolDispatchDescriptor,
  ],
]);

// Real PNG signature; 14 chars, so the 6-char tail keeps the length a multiple of 4.
const PNG_HEAD = "iVBORw0KGgoAAA";

const paddedBase64 = (text: string): string => text.padEnd(Math.ceil(text.length / 4) * 4, "A");

const pages = (count: number, tag: string): { mimeType: string; data: string }[] =>
  Array.from({ length: count }, (_, index) => ({
    mimeType: "image/png",
    data: paddedBase64(`${PNG_HEAD}${tag}${index}AAAA`),
  }));

const END = {
  text: "Done.",
  toolCalls: [],
  usage: { inputTokens: 0, outputTokens: 0 },
  stopReason: "end_turn",
} as const;

describe("tool result images", () => {
  let provider: MockProvider;
  let turns: EmittedTurn[];
  let nextResult: Record<string, unknown>;

  const dispatcher: ToolDispatcher = {
    query: async () => nextResult,
    write: async () => ({ isSuccess: true, data: {} }),
  };

  beforeEach(() => {
    provider = createMockProvider();
    turns = [];
    nextResult = {};
  });

  function deps(): AgentLoopDeps {
    return {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: DISPATCH_TABLE },
      dispatcher,
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (turn) => {
        turns.push(turn);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };
  }

  const sentMessages = (requestIndex: number): readonly ChatMessage[] => {
    const request = provider.requests[requestIndex];
    return request === undefined ? [] : [...request.cacheable, ...request.messages];
  };
  const imageBlocksOf = (messages: readonly ChatMessage[]) =>
    messages.flatMap((message) =>
      Array.isArray(message.content) ? message.content.filter((b) => b.type === "image") : [],
    );
  const textLines = (messages: readonly ChatMessage[]): string[] =>
    messages.flatMap((message) =>
      typeof message.content === "string"
        ? [message.content]
        : message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])),
    );
  const toolPayloads = (): ToolTurnPayload[] =>
    turns.flatMap((turn) => (turn.payload.kind === "tool" ? [turn.payload] : []));

  async function run(rounds: number): Promise<void> {
    for (let round = 0; round < rounds; round++) provider.scriptToolCall(PREVIEW_TOOL, {});
    provider.script(END);
    await driveAgentTurn(deps(), { context: CONTEXT, history: [], prompt: "show me" });
  }

  it("puts two pages behind the tool_result in the same user message, without base64 in the text", async () => {
    nextResult = { pages: 2, [TOOL_RESULT_IMAGES_KEY]: pages(2, "a") };
    await run(1);

    const messages = sentMessages(1);
    const resultIndex = messages.findIndex(
      (m) => Array.isArray(m.content) && m.content.some((b) => b.type === "tool_result"),
    );
    const result = messages[resultIndex];
    expect(result?.role).toBe("user");
    const blocks = Array.isArray(result?.content) ? result.content : [];
    expect(blocks.map((block) => block.type)).toEqual(["tool_result", "text", "image", "image"]);
    expect(JSON.stringify(blocks[0])).not.toContain("a0AAAA");
    expect(JSON.stringify(blocks[0])).toContain("2 page images");
    expect(blocks[1]).toMatchObject({ type: "text", text: expect.stringContaining("preview_png") });
    expect(JSON.stringify(toolPayloads()[0]?.data)).not.toContain("a0AAAA");
    expect(toolPayloads()[0]?.toolImages).toEqual({ count: 2, unsupportedFormat: 0, sizeLimit: 0 });
  });

  it("keeps only the newest image set and replaces older ones with a text line", async () => {
    nextResult = { [TOOL_RESULT_IMAGES_KEY]: pages(2, "a") };
    provider.scriptToolCall(PREVIEW_TOOL, {});
    provider.scriptToolCall(PREVIEW_TOOL, {});
    provider.scriptToolCall(PREVIEW_TOOL, {});
    provider.script(END);
    let call = 0;
    const tags = ["a", "b", "c"];
    const rotating: ToolDispatcher = {
      ...dispatcher,
      query: async () => ({ [TOOL_RESULT_IMAGES_KEY]: pages(2, tags[call++] ?? "z") }),
    };
    await driveAgentTurn(
      { ...deps(), dispatcher: rotating },
      { context: CONTEXT, history: [], prompt: "show me" },
    );

    const third = sentMessages(3);
    const blocks = imageBlocksOf(third);
    expect(blocks).toHaveLength(2);
    expect(blocks.every((b) => b.type === "image" && b.data.startsWith(`${PNG_HEAD}c`))).toBe(true);
    const lines = textLines(third).filter((line) => line.startsWith("Page images"));
    expect(lines).toEqual([
      'Page images from tool "preview_png" (image set 1) removed.',
      'Page images from tool "preview_png" (image set 2) removed.',
      'Page images from tool "preview_png" (image set 3):',
    ]);
  });

  it("removes an invalid entry from the data and names it as left out", async () => {
    nextResult = {
      [TOOL_RESULT_IMAGES_KEY]: [{ mimeType: "image/bmp", data: "BMPDATA" }, ...pages(1, "a")],
    };
    await run(1);

    expect(imageBlocksOf(sentMessages(1))).toHaveLength(1);
    expect(JSON.stringify(sentMessages(1))).not.toContain("BMPDATA");
    expect(JSON.stringify(toolPayloads()[0]?.data)).not.toContain("BMPDATA");
    expect(JSON.stringify(sentMessages(1))).toContain("1 unsupported format");
    expect(toolPayloads()[0]?.toolImages).toEqual({ count: 1, unsupportedFormat: 1, sizeLimit: 0 });
  });

  it("drops wrong-length base64 and bytes that do not match the declared type, and counts them", async () => {
    const webpBase64 = Buffer.concat([
      Buffer.from("RIFF"),
      Buffer.alloc(4),
      Buffer.from("WEBP"),
    ]).toString("base64");
    nextResult = {
      [TOOL_RESULT_IMAGES_KEY]: [
        { mimeType: "image/png", data: `${PNG_HEAD}AAAAA` },
        { mimeType: "image/jpeg", data: `${PNG_HEAD}AAAAAA` },
        { mimeType: "image/webp", data: webpBase64 },
        { mimeType: "image/gif", data: webpBase64 },
      ],
    };
    await run(1);

    expect(imageBlocksOf(sentMessages(1))).toHaveLength(1);
    expect(toolPayloads()[0]?.toolImages).toEqual({ count: 1, unsupportedFormat: 3, sizeLimit: 0 });
  });

  it("removes a non-array image value and counts it as one left out", async () => {
    nextResult = { pages: 1, [TOOL_RESULT_IMAGES_KEY]: "NOTALISTBASE64" };
    await run(1);

    expect(JSON.stringify(sentMessages(1))).not.toContain("NOTALISTBASE64");
    expect(imageBlocksOf(sentMessages(1))).toHaveLength(0);
    expect(toolPayloads()[0]?.toolImages).toEqual({ count: 0, unsupportedFormat: 1, sizeLimit: 0 });
  });

  it("skips a single oversized image and still shows the next ones", async () => {
    const oversized = {
      mimeType: "image/png",
      data: PNG_HEAD + "A".repeat(MAX_TOOL_IMAGE_BASE64_CHARS - PNG_HEAD.length + 4),
    };
    nextResult = { [TOOL_RESULT_IMAGES_KEY]: [oversized, ...pages(2, "a")] };
    await run(1);

    expect(imageBlocksOf(sentMessages(1))).toHaveLength(2);
    expect(JSON.stringify(sentMessages(1))).toContain("1 size limit");
    expect(toolPayloads()[0]?.toolImages).toEqual({ count: 2, unsupportedFormat: 0, sizeLimit: 1 });
  });

  it("caps the images per turn and names how many were left out", async () => {
    nextResult = { [TOOL_RESULT_IMAGES_KEY]: pages(MAX_IMAGES_PER_TOOL_SET + 3, "a") };
    await run(1);

    expect(imageBlocksOf(sentMessages(1))).toHaveLength(MAX_IMAGES_PER_TOOL_SET);
    expect(JSON.stringify(sentMessages(1))).toContain("3 size limit");
    expect(toolPayloads()[0]?.toolImages).toEqual({
      count: MAX_IMAGES_PER_TOOL_SET,
      unsupportedFormat: 0,
      sizeLimit: 3,
    });
  });

  it("keeps the set of another tool and replaces only the earlier set of the same tool", async () => {
    const toolTable: ReadonlyMap<string, ToolDispatchDescriptor> = new Map(
      ["tool_a", "tool_b"].map((name) => [
        name,
        {
          kind: "server",
          op: "query",
          qn: `renderer:query:${name}`,
          risk: "low",
        } satisfies ToolDispatchDescriptor,
      ]),
    );
    provider.scriptToolCall("tool_a", {});
    provider.scriptToolCall("tool_b", {});
    provider.scriptToolCall("tool_b", {});
    provider.script(END);
    const tags = ["a", "b", "c"];
    let call = 0;
    const perCall: ToolDispatcher = {
      ...dispatcher,
      query: async () => ({ [TOOL_RESULT_IMAGES_KEY]: pages(2, tags[call++] ?? "z") }),
    };
    await driveAgentTurn(
      { ...deps(), dispatcher: perCall, catalog: { tools: [], dispatchTable: toolTable } },
      { context: CONTEXT, history: [], prompt: "compare" },
    );

    const last = sentMessages(3);
    const images = imageBlocksOf(last);
    expect(images.map((b) => (b.type === "image" ? b.data : ""))).toEqual([
      `${PNG_HEAD}a0AAAA`,
      `${PNG_HEAD}a1AAAA`,
      `${PNG_HEAD}c0AAAA`,
      `${PNG_HEAD}c1AAAA`,
    ]);
    expect(textLines(last).filter((line) => line.startsWith("Page images"))).toEqual([
      'Page images from tool "tool_a" (image set 1):',
      'Page images from tool "tool_b" (image set 2) removed.',
      'Page images from tool "tool_b" (image set 3):',
    ]);
  });

  it("keeps at most two image sets across tools and drops the oldest", async () => {
    const names = ["tool_a", "tool_b", "tool_c"];
    const toolTable: ReadonlyMap<string, ToolDispatchDescriptor> = new Map(
      names.map((name) => [
        name,
        {
          kind: "server",
          op: "query",
          qn: `renderer:query:${name}`,
          risk: "low",
        } satisfies ToolDispatchDescriptor,
      ]),
    );
    for (const name of names) provider.scriptToolCall(name, {});
    provider.script(END);
    const tags = ["a", "b", "c"];
    let call = 0;
    const perCall: ToolDispatcher = {
      ...dispatcher,
      query: async () => ({ [TOOL_RESULT_IMAGES_KEY]: pages(1, tags[call++] ?? "z") }),
    };
    await driveAgentTurn(
      { ...deps(), dispatcher: perCall, catalog: { tools: [], dispatchTable: toolTable } },
      { context: CONTEXT, history: [], prompt: "compare" },
    );

    const last = sentMessages(3);
    expect(imageBlocksOf(last).map((b) => (b.type === "image" ? b.data : ""))).toEqual([
      `${PNG_HEAD}b0AAAA`,
      `${PNG_HEAD}c0AAAA`,
    ]);
    expect(textLines(last).filter((line) => line.startsWith("Page images"))).toEqual([
      'Page images from tool "tool_a" (image set 1) removed.',
      'Page images from tool "tool_b" (image set 2):',
      'Page images from tool "tool_c" (image set 3):',
    ]);
  });

  it("moves the block index of a later set in the same message when an earlier one is removed", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: [{ type: "text", text: "tool results" }] },
    ];
    const tracker = createToolImageTracker();
    const [first, second] = pages(2, "x");
    const image = (data: string | undefined) => ({
      type: "image" as const,
      mimeType: "image/png" as const,
      data: data ?? "",
    });
    attachToolImages(messages, tracker, "tool_a", [image(first?.data), image(second?.data)]);
    attachToolImages(messages, tracker, "tool_b", [image("bbbb")]);
    // tool_a's set is dropped (it sits before tool_b's), then tool_b's set is replaced at its shifted position
    attachToolImages(messages, tracker, "tool_a", [image("cccc")]);
    attachToolImages(messages, tracker, "tool_b", [image("dddd")]);

    const content = messages[0]?.content;
    const blocks = Array.isArray(content) ? content : [];
    expect(
      blocks.map((block) => {
        if (block.type === "image") return `image:${block.data}`;
        return block.type === "text" ? block.text : block.type;
      }),
    ).toEqual([
      "tool results",
      'Page images from tool "tool_a" (image set 1) removed.',
      'Page images from tool "tool_b" (image set 2) removed.',
      'Page images from tool "tool_a" (image set 3):',
      "image:cccc",
      'Page images from tool "tool_b" (image set 4):',
      "image:dddd",
    ]);
  });

  describe("a model without the needed capability", () => {
    const withCapabilities = (override: {
      toolUse?: boolean;
      inputMimeTypes?: readonly never[];
    }): LLMProvider =>
      withModelSettings(provider, {
        promptSettings: {},
        tenantDefaults: { effort: "high", maxTokens: 1000 },
        capabilities: { ...provider.capabilities, ...override },
        model: "tiny-model",
      });

    it("ends with a named error turn when the model cannot use tools", async () => {
      provider.script(END);
      const capped = withCapabilities({ toolUse: false });
      await expect(
        driveAgentTurn(
          { ...deps(), provider: capped },
          { context: CONTEXT, history: [], prompt: "show me" },
        ),
      ).rejects.toThrow();

      const errorTurn = turns.at(-1);
      expect(errorTurn?.kind).toBe("error");
      expect(errorTurn?.payload).toMatchObject({
        kind: "error",
        reason: AGENT_REASONS.modelCannotUseTools,
        message: 'The model "tiny-model" cannot use tools.',
      });
    });

    it("ends with a named error turn when the model cannot read the images", async () => {
      nextResult = { [TOOL_RESULT_IMAGES_KEY]: pages(1, "a") };
      provider.scriptToolCall(PREVIEW_TOOL, {});
      provider.script(END);
      const capped = withCapabilities({ inputMimeTypes: [] });
      await expect(
        driveAgentTurn(
          { ...deps(), provider: capped },
          { context: CONTEXT, history: [], prompt: "show me" },
        ),
      ).rejects.toThrow();

      expect(turns.at(-1)?.payload).toMatchObject({
        kind: "error",
        reason: AGENT_REASONS.modelCannotReadImages,
        message: 'The model "tiny-model" cannot read image/png.',
      });
    });

    it("does not claim a missing image capability when the rejected attachment is a PDF", async () => {
      provider.script(END);
      const capped = withCapabilities({ inputMimeTypes: [] });
      await expect(
        driveAgentTurn(
          { ...deps(), provider: capped },
          {
            context: CONTEXT,
            history: [],
            prompt: "read it",
            promptAttachmentBlocks: [
              { type: "document", mimeType: "application/pdf", data: "JVBERi0xLjQK" },
            ],
          },
        ),
      ).rejects.toThrow();

      const payload = turns.at(-1)?.payload;
      expect(payload).toMatchObject({ kind: "error" });
      expect(JSON.stringify(payload)).not.toContain(AGENT_REASONS.modelCannotReadImages);
    });
  });
});
