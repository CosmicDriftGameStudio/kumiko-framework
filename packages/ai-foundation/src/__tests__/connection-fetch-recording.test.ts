import { describe, expect, test } from "bun:test";
import { fingerprintOf } from "../connections/connection-fetch-recording.ts";

const hashOf = (callId: string, body: RequestInit["body"]) =>
  fingerprintOf("tenant-a", callId, body, undefined).inputHash;

describe("fingerprintOf", () => {
  test("bodies that can be read hash their content", () => {
    expect(hashOf("a", "x=1")).toBe(hashOf("b", new URLSearchParams({ x: "1" })));
    expect(hashOf("a", "x=1")).toBe(hashOf("b", new TextEncoder().encode("x=1")));
    expect(hashOf("a", "x=1")).toBe(hashOf("b", new TextEncoder().encode("x=1").buffer));
    expect(hashOf("a", "x=1")).not.toBe(hashOf("a", "x=2"));
    expect(hashOf("a", new URLSearchParams({ x: "1" }))).not.toBe(hashOf("a", ""));
  });

  test("a view only hashes its own window of the buffer", () => {
    const bytes = new TextEncoder().encode("..x=1..");
    expect(hashOf("a", bytes.subarray(2, 5))).toBe(hashOf("a", "x=1"));
  });

  test("bodies that cannot be read get a hash per call, never the hash of an empty body", () => {
    const first = new FormData();
    first.set("image", "one");
    const second = new FormData();
    second.set("image", "two");
    expect(hashOf("a", first)).not.toBe(hashOf("a", ""));
    expect(hashOf("a", first)).not.toBe(hashOf("b", second));
    expect(hashOf("a", new Blob(["x"]))).not.toBe(hashOf("b", new Blob(["x"])));
  });

  test("the same body hashes differently for another tenant", () => {
    expect(fingerprintOf("tenant-a", "a", "x=1", undefined).inputHash).not.toBe(
      fingerprintOf("tenant-b", "a", "x=1", undefined).inputHash,
    );
  });

  test("no body hashes like an empty body", () => {
    expect(hashOf("a", undefined)).toBe(hashOf("b", ""));
  });
});
