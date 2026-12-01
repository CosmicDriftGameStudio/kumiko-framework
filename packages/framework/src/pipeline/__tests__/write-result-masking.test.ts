import { describe, expect, test } from "bun:test";
import type { WriteResult } from "@cosmicdrift/kumiko-types/handlers";
import { TestUsers } from "../../seeding/seed-users.ts";
import { maskWriteResultForClient } from "../write-result-masking.ts";

const registry = {
  getHandlerEntity: () => undefined,
  getEntity: () => undefined,
};

function success(data: unknown): WriteResult {
  return { isSuccess: true, data };
}

function maskedData(data: unknown): unknown {
  const masked = maskWriteResultForClient(
    registry,
    "media:write:upload",
    success(data),
    TestUsers.admin,
  );
  if (!masked.isSuccess) throw new Error("expected a success result");
  return masked.data;
}

describe("maskWriteResultForClient with binary payloads", () => {
  test("a nested Uint8Array keeps its reference and is not walked per byte", () => {
    const bytes = new Uint8Array(5_000_000);
    const data = { bytes, name: "episode.mp4" };
    expect(maskedData(data)).toBe(data);
    expect((maskedData(data) as typeof data).bytes).toBe(bytes);
  });

  test("Buffer, DataView and ArrayBuffer keep their reference when nested", () => {
    const buffer = Buffer.alloc(1024);
    const view = new DataView(new ArrayBuffer(16));
    const arrayBuffer = new ArrayBuffer(16);
    const data = { buffer, view, arrayBuffer, deep: { list: [buffer, arrayBuffer] } };
    expect(maskedData(data)).toBe(data);
  });

  test("a binary value as top-level data is returned as-is", () => {
    const bytes = new Uint8Array(5_000_000);
    expect(maskedData(bytes)).toBe(bytes);
    const arrayBuffer = new ArrayBuffer(8);
    expect(maskedData(arrayBuffer)).toBe(arrayBuffer);
    const view = new DataView(arrayBuffer);
    expect(maskedData(view)).toBe(view);
  });

  test("echoed events next to binary data are still stripped", () => {
    const bytes = new Uint8Array(1024);
    const data = {
      bytes,
      created: { kind: "save", event: { secret: "plaintext" }, data: { id: "1" } },
    };
    const masked = maskedData(data) as {
      bytes: Uint8Array;
      created: Record<string, unknown>;
    };
    expect(masked.bytes).toBe(bytes);
    expect(masked.created).not.toHaveProperty("event");
    expect(masked.created["data"]).toEqual({ id: "1" });
  });
});
