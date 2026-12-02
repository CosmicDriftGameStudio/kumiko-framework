import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { signInWithPasskey } from "../passkey-client.ts";

class FakePublicKeyCredential {
  static parseCreationOptionsFromJSON(options: unknown): unknown {
    return options;
  }
  static parseRequestOptionsFromJSON(options: unknown): unknown {
    return options;
  }
}

const originalCredential = Object.getOwnPropertyDescriptor(globalThis, "PublicKeyCredential");
const originalCredentials = Object.getOwnPropertyDescriptor(navigator, "credentials");
const originalFetch = globalThis.fetch;

function stubCredentialsGet(failure: unknown): void {
  Object.defineProperty(navigator, "credentials", {
    value: {
      get: async () => {
        throw failure;
      },
    },
    configurable: true,
  });
}

beforeEach(() => {
  Object.defineProperty(globalThis, "PublicKeyCredential", {
    value: FakePublicKeyCredential,
    configurable: true,
    writable: true,
  });
  globalThis.fetch = (async () =>
    Response.json({
      isSuccess: true,
      challengeId: "challenge-1",
      options: { challenge: "abc" },
    })) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalCredential)
    Object.defineProperty(globalThis, "PublicKeyCredential", originalCredential);
  else Reflect.deleteProperty(globalThis, "PublicKeyCredential");
  if (originalCredentials) Object.defineProperty(navigator, "credentials", originalCredentials);
  else Reflect.deleteProperty(navigator, "credentials");
});

describe("signInWithPasskey failures", () => {
  test("an autofill request the browser cannot serve ends quietly as cancelled", async () => {
    stubCredentialsGet(new Error("no authenticator available"));

    const result = await signInWithPasskey({ conditional: true });

    expect(result.kind).toBe("cancelled");
  });

  test("the same failure behind the explicit button is reported", async () => {
    stubCredentialsGet(new Error("no authenticator available"));

    const result = await signInWithPasskey();

    expect(result).toEqual({ kind: "failure", error: { reason: "passkey_login_failed" } });
  });

  test("a dismissed prompt behind the explicit button is cancelled, not an error", async () => {
    stubCredentialsGet(new DOMException("dismissed", "NotAllowedError"));

    const result = await signInWithPasskey();

    expect(result.kind).toBe("cancelled");
  });
});
