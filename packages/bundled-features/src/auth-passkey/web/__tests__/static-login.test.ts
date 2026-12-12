import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isPasskeySupported, signInWithPasskey } from "../static-login.ts";

class FakePublicKeyCredential {
  static parseCreationOptionsFromJSON(options: unknown): unknown {
    return options;
  }
  static parseRequestOptionsFromJSON(options: unknown): unknown {
    return options;
  }
  toJSON(): unknown {
    return { id: "cred-1" };
  }
}

const originalCredential = Object.getOwnPropertyDescriptor(globalThis, "PublicKeyCredential");
const originalCredentials = Object.getOwnPropertyDescriptor(navigator, "credentials");
const originalFetch = globalThis.fetch;

function stubCredentialsGet(get: () => Promise<unknown>): void {
  Object.defineProperty(navigator, "credentials", { value: { get }, configurable: true });
}

function stubFetch(respond: (url: string) => Response): string[] {
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return respond(String(input));
  }) as unknown as typeof fetch;
  return urls;
}

const optionsResponse = () =>
  Response.json({ isSuccess: true, challengeId: "ch-1", options: { challenge: "abc" } });

beforeEach(() => {
  Object.defineProperty(globalThis, "PublicKeyCredential", {
    value: FakePublicKeyCredential,
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalCredential)
    Object.defineProperty(globalThis, "PublicKeyCredential", originalCredential);
  else Reflect.deleteProperty(globalThis, "PublicKeyCredential");
  if (originalCredentials) Object.defineProperty(navigator, "credentials", originalCredentials);
  else Reflect.deleteProperty(navigator, "credentials");
});

describe("static passkey sign-in", () => {
  test("success carries the landing path the server chose", async () => {
    stubCredentialsGet(async () => new FakePublicKeyCredential());
    stubFetch((url) =>
      url.endsWith("login-options")
        ? optionsResponse()
        : Response.json({
            isSuccess: true,
            token: "t",
            user: { id: "u", tenantId: "tn", roles: ["Admin"] },
            landingPath: "/app/home",
          }),
    );
    expect(await signInWithPasskey()).toEqual({ kind: "success", landingPath: "/app/home" });
  });

  test("success without a landing path carries none", async () => {
    stubCredentialsGet(async () => new FakePublicKeyCredential());
    stubFetch((url) =>
      url.endsWith("login-options")
        ? optionsResponse()
        : Response.json({
            isSuccess: true,
            token: "t",
            user: { id: "u", tenantId: "tn", roles: [] },
          }),
    );
    expect(await signInWithPasskey()).toEqual({ kind: "success" });
  });

  test("a dismissed dialog is cancelled, not an error", async () => {
    stubCredentialsGet(async () => {
      throw new DOMException("dismissed", "NotAllowedError");
    });
    stubFetch(optionsResponse);
    expect(await signInWithPasskey()).toEqual({ kind: "cancelled" });
  });

  test("a browser without WebAuthn JSON support fails without any request", async () => {
    Reflect.deleteProperty(globalThis, "PublicKeyCredential");
    const urls = stubFetch(optionsResponse);
    expect(isPasskeySupported()).toBe(false);
    expect(await signInWithPasskey()).toEqual({ kind: "failure", reason: "passkey_unsupported" });
    expect(urls).toEqual([]);
  });

  test("a rate limit names its reason and the wait", async () => {
    stubFetch(() => new Response("{}", { status: 429, headers: { "Retry-After": "30" } }));
    expect(await signInWithPasskey()).toEqual({
      kind: "failure",
      reason: "rate_limited",
      retryAfterSeconds: 30,
    });
  });

  test("a rate limit from the handler carries the wait in the body", async () => {
    stubFetch(() =>
      Response.json(
        { isSuccess: false, error: { code: "rate_limited", details: { retryAfterSeconds: 30 } } },
        { status: 429 },
      ),
    );
    expect(await signInWithPasskey()).toEqual({
      kind: "failure",
      reason: "rate_limited",
      retryAfterSeconds: 30,
    });
  });

  test("a network failure while fetching the options is a result, not a throw", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    expect(await signInWithPasskey()).toEqual({ kind: "failure", reason: "network" });
  });

  test("a network failure while verifying is a result, not a throw", async () => {
    stubCredentialsGet(async () => new FakePublicKeyCredential());
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("login-options")) return optionsResponse();
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    expect(await signInWithPasskey()).toEqual({ kind: "failure", reason: "network" });
  });

  test("a server refusal keeps its reason", async () => {
    stubCredentialsGet(async () => new FakePublicKeyCredential());
    stubFetch((url) =>
      url.endsWith("login-options")
        ? optionsResponse()
        : Response.json({ isSuccess: false, error: { code: "account_locked" } }, { status: 403 }),
    );
    expect(await signInWithPasskey()).toEqual({ kind: "failure", reason: "account_locked" });
  });
});

describe("static passkey import surface", () => {
  test("pulls in no React, renderer or barrel through its relative imports", () => {
    const forbidden =
      /react|renderer|auth-client|auth-gate|\.tsx$|(?<!auth-foundation\/web)\/index\.ts$/;
    const seen = new Set<string>();
    const queue = [new URL("../static-login.ts", import.meta.url)];
    while (queue.length > 0) {
      const file = queue.pop();
      if (file === undefined || seen.has(file.href)) continue;
      seen.add(file.href);
      const source = readFileSync(file, "utf8");
      // Type-only imports are erased at build time and load nothing.
      for (const match of source.matchAll(/^(?:import(?! type)|export)[^;]*?from\s+"([^"]+)"/gms)) {
        const specifier = match[1] ?? "";
        if (specifier.startsWith(".")) {
          expect(specifier).not.toMatch(forbidden);
          queue.push(new URL(specifier, file));
        } else {
          expect(specifier).not.toMatch(/^react|renderer/);
        }
      }
    }
    expect(seen.size).toBeGreaterThan(2);
  });
});
