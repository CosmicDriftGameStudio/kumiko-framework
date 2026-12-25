// extractInput's cost-amplification caps (document.data, maxTokens) can't be
// proven over HTTP: the framework's default 1 MiB body limit rejects an
// over-cap request before it reaches this schema (see
// prompt-store-wiring.integration.test.ts). Unit-tested directly instead.

import { describe, expect, test } from "bun:test";
import { EXTRACT_DOCUMENT_MAX_BASE64_LENGTH, extractInput } from "../feature.ts";

const VALID = {
  outputSchema: { type: "object", properties: { x: { type: "string" } } },
  instructions: "Extract x.",
  text: "x is 1",
};

describe("extractInput", () => {
  test("document.data at the cap is accepted", () => {
    const result = extractInput.safeParse({
      ...VALID,
      document: {
        data: "a".repeat(EXTRACT_DOCUMENT_MAX_BASE64_LENGTH),
        mimeType: "application/pdf",
      },
    });
    expect(result.success).toBe(true);
  });

  test("document.data over the cap is rejected", () => {
    const result = extractInput.safeParse({
      ...VALID,
      document: {
        data: "a".repeat(EXTRACT_DOCUMENT_MAX_BASE64_LENGTH + 1),
        mimeType: "application/pdf",
      },
    });
    expect(result.success).toBe(false);
  });

  test("maxTokens over the cap is rejected", () => {
    const result = extractInput.safeParse({ ...VALID, maxTokens: 32_001 });
    expect(result.success).toBe(false);
  });
});

test("a scanned contract of a few MB fits under the cap", () => {
  const scannedContract = Buffer.alloc(3 * 1024 * 1024).toString("base64");
  const result = extractInput.safeParse({
    ...VALID,
    document: { data: scannedContract, mimeType: "application/pdf" },
  });
  expect(result.success).toBe(true);
});
