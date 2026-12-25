// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A PDF reaches the provider only through the capability gate of ai-foundation, so these tests run
// the same chain a tenant call runs: listing record -> profile -> withModelSettings -> request body.

import { afterEach, describe, expect, test } from "bun:test";
import type { ChatRequest } from "@cosmicdrift/kumiko-ai-foundation";
import { withModelSettings } from "@cosmicdrift/kumiko-ai-foundation";
import { textProfileOfRecord } from "../capabilities.ts";
import { parseModelListing } from "../catalog.ts";
import { createOpenAICompatProvider } from "../openai-compat.ts";
import { type FetchMock, installFetchMock, okCompletion } from "./mock-fetch.ts";

let fetchMock: FetchMock | null = null;
afterEach(() => {
  fetchMock?.restore();
  fetchMock = null;
});

const PDF_REQUEST: ChatRequest = {
  cacheable: [],
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: "extract" },
        { type: "document", data: "JVBERi0=", mimeType: "application/pdf" },
      ],
    },
  ],
};

function recordOf(inputModalities: readonly string[]) {
  const [record] = parseModelListing({
    data: [{ id: "openai/gpt-6-luna", architecture: { input_modalities: inputModalities } }],
  });
  if (record === undefined) throw new Error("record missing");
  return record;
}

function gatedProvider(inputModalities: readonly string[], endpoint: string) {
  const profile = textProfileOfRecord(recordOf(inputModalities));
  return withModelSettings(
    createOpenAICompatProvider({
      endpoint,
      apiKey: "k",
      model: "openai/gpt-6-luna",
      capabilities: profile.capabilities,
    }),
    {
      promptSettings: {},
      tenantDefaults: { effort: "high", maxTokens: 1000 },
      capabilities: profile.capabilities,
      model: "openai/gpt-6-luna",
    },
  );
}

describe("PDF through the capability gate", () => {
  test("a listing with the file modality accepts application/pdf", () => {
    expect(
      textProfileOfRecord(recordOf(["file", "image", "text"])).capabilities.inputMimeTypes,
    ).toContain("application/pdf");
    expect(
      textProfileOfRecord(recordOf(["image", "text"])).capabilities.inputMimeTypes,
    ).not.toContain("application/pdf");
  });

  test("the file part and the native PDF plugin reach OpenRouter", async () => {
    fetchMock = installFetchMock(() => okCompletion());
    await gatedProvider(["file", "image", "text"], "https://openrouter.ai/api/v1").chat(
      PDF_REQUEST,
    );
    expect(fetchMock.captured[0]?.body).toMatchObject({
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "extract" },
            {
              type: "file",
              file: { filename: "document.pdf", file_data: "data:application/pdf;base64,JVBERi0=" },
            },
          ],
        },
      ],
      plugins: [{ id: "file-parser", pdf: { engine: "native" } }],
    });
  });

  test("a model without the file modality is refused before the call", async () => {
    fetchMock = installFetchMock(() => okCompletion());
    await expect(
      gatedProvider(["image", "text"], "https://openrouter.ai/api/v1").chat(PDF_REQUEST),
    ).rejects.toThrow(/application\/pdf/);
    expect(fetchMock.captured).toHaveLength(0);
  });
});
