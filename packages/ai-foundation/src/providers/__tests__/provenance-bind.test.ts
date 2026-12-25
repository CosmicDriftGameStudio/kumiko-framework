// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// withProvenance must keep class-method `this` and prototype members —
// a `{ ...provider }` spread + unbound chatStream call would throw on
// the first streaming request from a class-based plugin.

import { describe, expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { attachOutsideTransaction, bridgeStub } from "@cosmicdrift/kumiko-framework/engine";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { type ProvenanceContext, withProvenance } from "../provenance.ts";
import type { ChatRequest, ChatResponse, ChatStreamDelta, LLMProvider } from "../types.ts";

const REQUEST: ChatRequest = {
  cacheable: [{ role: "system", content: "sys" }],
  messages: [{ role: "user", content: "hi" }],
};

const RESPONSE: ChatResponse = {
  text: "ok",
  toolCalls: [],
  usage: { inputTokens: 1, outputTokens: 1 },
  stopReason: "end_turn",
};

class ClassProvider implements LLMProvider {
  readonly id = "class-provider";
  readonly displayName = "Class Provider";
  readonly capabilities = {
    efforts: [],
    maxOutputTokens: 64_000,
    maxNonStreamingOutputTokens: 64_000,
    inputMimeTypes: [],
    toolUse: false,
    forcedToolChoice: false,
    streaming: true,
  };
  // Intentionally on `this` — unbound method extraction loses it.
  private readonly client = { label: "bound" };

  async chat(_request: ChatRequest): Promise<ChatResponse> {
    return RESPONSE;
  }

  async *chatStream(_request: ChatRequest): AsyncIterable<ChatStreamDelta> {
    if (!this.client) throw new TypeError("Cannot read properties of undefined");
    yield { kind: "text", text: this.client.label };
    yield { kind: "done", response: RESPONSE };
  }
}

const TENANT_ID = testTenantId(1);

const noopLogger: Logger = {
  warn() {},
  info() {},
  error() {},
  debug() {},
  child: () => noopLogger,
};

function swallowRunner() {
  return {
    unsafe: () => {
      throw new Error("no db in unit test");
    },
    begin: () => {
      throw new Error("no db in unit test");
    },
  };
}

function swallowCtx(): ProvenanceContext {
  // tagged-template append target — always throw so recordAiCall warns
  const db = createTenantDb({ db: swallowRunner(), tenantId: TENANT_ID });
  return {
    db: attachOutsideTransaction(db, db),
    obs: { ...bridgeStub().obs, log: noopLogger },
  };
}

describe("withProvenance — class-method this binding", () => {
  test("chatStream keeps this when the underlying provider is a class", async () => {
    const provider = withProvenance(new ClassProvider(), swallowCtx(), {
      tenantId: TENANT_ID,
      providerId: "class-provider",
      handlerName: "test:chat",
    });
    if (!provider.chatStream) throw new Error("expected chatStream");

    const texts: string[] = [];
    for await (const delta of provider.chatStream(REQUEST)) {
      if (delta.kind === "text") texts.push(delta.text);
    }
    expect(texts).toEqual(["bound"]);
  });

  test("preserves prototype getters lost by object spread", () => {
    class WithGetter implements LLMProvider {
      readonly id = "g";
      readonly displayName = "g";
      readonly capabilities = {
        efforts: [],
        maxOutputTokens: 64_000,
        maxNonStreamingOutputTokens: 64_000,
        inputMimeTypes: [],
        toolUse: false,
        forcedToolChoice: false,
        streaming: false,
      };
      get region(): string {
        return "eu";
      }
      async chat(): Promise<ChatResponse> {
        return RESPONSE;
      }
    }
    const wrapped = withProvenance(new WithGetter(), swallowCtx(), {
      tenantId: TENANT_ID,
      providerId: "g",
      handlerName: "test:chat",
    });
    expect((wrapped as WithGetter).region).toBe("eu");
  });
});

describe("withProvenance — a failed provenance append", () => {
  test("counts the drop and logs only error name and code, never the message", async () => {
    const warnings: { message: string; fields: unknown }[] = [];
    const drops: string[] = [];
    const secretMessage = "duplicate key value violates constraint (payload: private prompt text)";
    const providerError = Object.assign(new Error(secretMessage), {
      name: "PostgresError",
      code: "23505",
    });
    const db = Object.defineProperty(
      createTenantDb({ db: swallowRunner(), tenantId: TENANT_ID }),
      "outsideTransaction",
      {
        get() {
          throw providerError;
        },
      },
    );
    const logger: Logger = {
      ...noopLogger,
      warn: (message, fields) => warnings.push({ message, fields }),
    };
    const base = bridgeStub().obs;
    const provider = withProvenance(
      new ClassProvider(),
      {
        db,
        obs: {
          ...base,
          log: logger,
          metricsFor: () => ({
            ...base.metricsFor("ai-foundation"),
            inc: (name) => drops.push(name),
          }),
        },
      },
      { tenantId: TENANT_ID, providerId: "class-provider", handlerName: "test:chat" },
    );

    const response = await provider.chat(REQUEST);

    expect(response.text).toBe("ok");
    expect(drops).toEqual(["provenance_drop_total"]);
    const failure = warnings.find((w) => w.message.includes("failed to record ai-call provenance"));
    expect(failure?.fields).toMatchObject({ errorName: "PostgresError", errorCode: "23505" });
    expect(JSON.stringify(failure?.fields)).not.toContain("private prompt text");
  });
});
