import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { egress } from "@cosmicdrift/kumiko-framework/http";
import { endpointEgressPolicy } from "../providers/provider-credentials.ts";
import { withAllowedPrivateEndpoints, withLoopbackOptIn } from "../testing.ts";

let restoreLoopbackOptIn: () => void;
let restoreAllowedPrivate: () => void;

beforeEach(() => {
  restoreLoopbackOptIn = withLoopbackOptIn(undefined);
  restoreAllowedPrivate = withAllowedPrivateEndpoints(undefined);
});

afterEach(() => {
  restoreAllowedPrivate();
  restoreLoopbackOptIn();
});

const LOOPBACK_TARGETS = [
  ["http://localhost:11434/v1/chat/completions", "http://localhost:11434"],
  ["http://127.0.0.1:8000/v1/audio/transcriptions", "http://127.0.0.1:8000"],
  ["http://[::1]:11434/v1/chat/completions", "http://[::1]:11434"],
  ["http://localhost/v1/chat/completions", "http://localhost"],
  ["https://127.0.0.1/v1/chat/completions", "https://127.0.0.1"],
] as const;

describe("endpointEgressPolicy without the opt-in", () => {
  test.each(LOOPBACK_TARGETS)("treats loopback %s as external", (target) => {
    expect(endpointEgressPolicy(target)).toEqual({ kind: "external" });
  });

  test("treats a cloud endpoint as external", () => {
    expect(endpointEgressPolicy("https://api.openai.com/v1/chat/completions")).toEqual({
      kind: "external",
    });
  });

  test("an opt-in value other than true does not enable loopback", () => {
    withLoopbackOptIn("false");
    expect(endpointEgressPolicy("http://127.0.0.1:8000/v1")).toEqual({ kind: "external" });
  });
});

describe("endpointEgressPolicy with KUMIKO_AI_ALLOW_LOOPBACK_ENDPOINTS=true", () => {
  beforeEach(() => {
    withLoopbackOptIn("true");
  });

  test.each(LOOPBACK_TARGETS)(
    "treats loopback %s as internal, allowlisting its origin",
    (target, origin) => {
      expect(endpointEgressPolicy(target)).toEqual({ kind: "internal", allowOrigins: [origin] });
    },
  );

  test.each(LOOPBACK_TARGETS)("egress accepts the origin pinned for %s", (target) => {
    expect(() => egress(endpointEgressPolicy(target))).not.toThrow();
  });

  test.each([
    "http://10.0.0.5/v1",
    "http://169.254.169.254/v1",
    "http://192.168.1.1/v1",
    "http://172.16.0.1/v1",
    "http://[fd00::1]/v1",
  ])("keeps private literal %s external", (target) => {
    expect(endpointEgressPolicy(target)).toEqual({ kind: "external" });
  });

  test("does not treat a localhost subdomain as loopback", () => {
    expect(endpointEgressPolicy("http://ollama.localhost/v1/chat/completions")).toEqual({
      kind: "external",
    });
  });
});

describe("endpointEgressPolicy with KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS", () => {
  beforeEach(() => {
    withAllowedPrivateEndpoints("http://10.0.0.5:11434,https://llm.lan:8443");
  });

  test("an allowed origin is internal with exactly that origin, not the whole list", () => {
    expect(endpointEgressPolicy("http://10.0.0.5:11434/v1/chat/completions")).toEqual({
      kind: "internal",
      allowOrigins: ["http://10.0.0.5:11434"],
    });
    expect(endpointEgressPolicy("https://llm.lan:8443/v1")).toEqual({
      kind: "internal",
      allowOrigins: ["https://llm.lan:8443"],
    });
  });

  test.each([
    ["another port", "http://10.0.0.5:11435/v1"],
    ["another scheme", "https://10.0.0.5:11434/v1"],
    ["another host", "http://10.0.0.6:11434/v1"],
    ["the default port of an allowed name", "https://llm.lan/v1"],
    ["a loopback address without the loopback opt-in", "http://127.0.0.1:11434/v1"],
  ])("%s stays external", (_reason, target) => {
    expect(endpointEgressPolicy(target)).toEqual({ kind: "external" });
  });

  test("ws: matches the allowed http origin and not the https one", () => {
    expect(endpointEgressPolicy("ws://10.0.0.5:11434/v1/realtime")).toEqual({
      kind: "internal",
      allowOrigins: ["http://10.0.0.5:11434"],
    });
    expect(endpointEgressPolicy("wss://10.0.0.5:11434/v1/realtime")).toEqual({ kind: "external" });
    expect(endpointEgressPolicy("wss://llm.lan:8443/v1/realtime")).toEqual({
      kind: "internal",
      allowOrigins: ["https://llm.lan:8443"],
    });
    expect(endpointEgressPolicy("ws://llm.lan:8443/v1/realtime")).toEqual({ kind: "external" });
  });

  test("an invalid neighbour allows nothing and the valid entry still applies", () => {
    withAllowedPrivateEndpoints("http://169.254.169.254:80,http://10.0.0.5:11434");
    expect(endpointEgressPolicy("http://169.254.169.254/latest")).toEqual({ kind: "external" });
    expect(endpointEgressPolicy("http://10.0.0.5:11434/v1")).toEqual({
      kind: "internal",
      allowOrigins: ["http://10.0.0.5:11434"],
    });
  });
});
