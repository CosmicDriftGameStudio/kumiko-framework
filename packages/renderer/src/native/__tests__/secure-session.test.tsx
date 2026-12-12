import { afterEach, describe, expect, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";

function _PassthroughProvider({ children }: { children?: ReactNode }): ReactNode {
  return children;
}

import { mockNativeStack } from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

mockNativeStack();
await import("../test-setup/react-native-web-alias.ts");
const { KumikoNativeRoot } = await import("../kumiko-native-root.tsx");
type Controls = import("../system-controls.ts").NativeSystemControls;

const SERVER = "https://srv.test";
const STORAGE_KEY = "kumiko.session.https___srv.test";
const EXPIRED_NOTICE = "Your session has expired. Please sign in again.";
const SESSION_USER = { id: "u-1", roles: ["Admin"] };

let fetchSpy: { readonly mockRestore: () => void } | undefined;

afterEach(() => {
  cleanup();
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
});

function memoryStorage(initial: Record<string, string> = {}): {
  readonly entries: Map<string, string>;
  readonly controls: Controls;
} {
  const entries = new Map(Object.entries(initial));
  return {
    entries,
    controls: {
      secureStorage: {
        getItem: async (key) => entries.get(key),
        setItem: async (key, value) => {
          entries.set(key, value);
        },
        removeItem: async (key) => {
          entries.delete(key);
        },
      },
    },
  };
}

const LOGIN_ANSWER = { isSuccess: true, token: "stored-token", user: SESSION_USER };
const SESSION_ANSWER = { isSuccess: true, user: SESSION_USER };

type Answers = {
  readonly session?: number | "network-error";
  readonly schema?: readonly number[];
};

// The schema answer is not a valid app schema, so the app stops at its load-failed status page: enough to tell it from the sign-in.
function serverAnswering(answers: Answers): { readonly sessionAuthHeaders: string[] } {
  const sessionAuthHeaders: string[] = [];
  const schema = answers.schema ?? [200];
  let schemaCall = 0;
  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.endsWith("/api/auth/session")) {
      sessionAuthHeaders.push(new Headers(init?.headers).get("Authorization") ?? "");
      const answer = answers.session ?? 200;
      if (answer === "network-error") throw new TypeError("Network request failed");
      return new Response(JSON.stringify(answer === 200 ? SESSION_ANSWER : {}), { status: answer });
    }
    if (url.endsWith("/api/schema")) {
      const status = schema[Math.min(schemaCall, schema.length - 1)] ?? 500;
      schemaCall += 1;
      return new Response("{}", { status });
    }
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify(LOGIN_ANSWER), { status: 200 });
    }
    return new Response("{}", { status: 200 });
  };
  // fetch also carries preconnect, a hint the fake server has no use for; the real one keeps the type whole.
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: fetch.preconnect }),
  );
  return { sessionAuthHeaders };
}

async function signInThroughThePage(): Promise<void> {
  const user = userEvent.setup();
  await user.type(await screen.findByTestId("login-email"), "ada@example.com");
  await user.type(screen.getByTestId("login-password"), "secret");
  await user.click(screen.getByTestId("login-submit"));
}

describe("secure session storage", () => {
  test("only the token is stored after sign-in", async () => {
    serverAnswering({});
    const storage = memoryStorage();
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await signInThroughThePage();
    await screen.findByTestId("shell-status");
    await waitFor(() => expect(storage.entries.get(STORAGE_KEY)).toBe("stored-token"));
  });

  test("a stored token is checked against the session endpoint and opens the app without showing the sign-in", async () => {
    const { sessionAuthHeaders } = serverAnswering({});
    const storage = memoryStorage({ [STORAGE_KEY]: "stored-token" });
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    screen.getByTestId("session-restoring");
    expect(screen.queryByTestId("login-email")).toBeNull();
    await screen.findByTestId("shell-status");
    expect(screen.queryByTestId("login-email")).toBeNull();
    expect(sessionAuthHeaders).toEqual(["Bearer stored-token"]);
  });

  test("a token the server refuses is deleted and the sign-in shows", async () => {
    serverAnswering({ session: 401 });
    const storage = memoryStorage({ [STORAGE_KEY]: "stored-token" });
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await screen.findByTestId("login-email");
    screen.getByText(EXPIRED_NOTICE);
    expect(storage.entries.size).toBe(0);
  });

  test("no network at start shows the sign-in and keeps the token", async () => {
    serverAnswering({ session: "network-error" });
    const storage = memoryStorage({ [STORAGE_KEY]: "stored-token" });
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await screen.findByTestId("login-email");
    expect(screen.queryByText(EXPIRED_NOTICE)).toBeNull();
    expect(storage.entries.get(STORAGE_KEY)).toBe("stored-token");
  });

  test("a server error at start shows the sign-in and keeps the token", async () => {
    serverAnswering({ session: 503 });
    const storage = memoryStorage({ [STORAGE_KEY]: "stored-token" });
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await screen.findByTestId("login-email");
    expect(storage.entries.get(STORAGE_KEY)).toBe("stored-token");
  });

  test("a 401 after the app is up deletes the entry", async () => {
    serverAnswering({ schema: [401] });
    const storage = memoryStorage({ [STORAGE_KEY]: "stored-token" });
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await screen.findByTestId("login-email");
    screen.getByText(EXPIRED_NOTICE);
    expect(storage.entries.size).toBe(0);
  });

  test("signing out deletes the entry and shows the sign-in", async () => {
    serverAnswering({});
    const storage = memoryStorage({ [STORAGE_KEY]: "stored-token" });
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("status-sign-out"));
    await screen.findByTestId("login-email");
    expect(screen.queryByText(EXPIRED_NOTICE)).toBeNull();
    expect(storage.entries.size).toBe(0);
  });

  test("without secureStorage the sign-in shows at once and nothing is kept", async () => {
    serverAnswering({});
    render(<KumikoNativeRoot serverUrl={SERVER} />);
    screen.getByTestId("login-email");
    expect(screen.queryByTestId("session-restoring")).toBeNull();
    await signInThroughThePage();
    await screen.findByTestId("shell-status");
  });
});
