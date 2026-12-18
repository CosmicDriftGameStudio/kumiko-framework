import { afterEach, describe, expect, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { fakeDisk, fakeFileStore } from "../outbox/__tests__/fake-file-store.ts";
import { mockNativeStack } from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });
mockNativeStack();
await import("../test-setup/react-native-web-alias.ts");
const { KumikoNativeRoot } = await import("../kumiko-native-root.tsx");
const { outboxOutcomeOfError } = await import("../outbox/outbox-runner.ts");
type Controls = import("../system-controls.ts").NativeSystemControls;
type BiometricResult = import("../system-controls.ts").BiometricResult;

const SERVER = "https://srv.test";
const TOKEN_KEY = "kumiko.session.https___srv.test";
const DEVICE_KEY = "kumiko.device.https___srv.test";
const EXPIRED_NOTICE = "Your session has expired. Please sign in again.";
const SESSION_USER = { id: "u-1", roles: ["Admin"] };

function base64Url(text: string): string {
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function jwt(claims: Readonly<Record<string, unknown>>): string {
  return `${base64Url('{"alg":"HS256"}')}.${base64Url(JSON.stringify(claims))}.sig`;
}

const FUTURE_EXP = Math.floor(Date.now() / 1000) + 4 * 60 * 60;
const SIGNED_IN_TOKEN = jwt({ jti: "sid-1", exp: FUTURE_EXP });
const RENEWED_TOKEN = jwt({ jti: "sid-1", exp: FUTURE_EXP + 60 });
const STORED_DEVICE = {
  sessionId: "sid-1",
  deviceSecret: "secret-1",
  user: SESSION_USER,
  expiresAt: "2027-01-15T12:00:00.000Z",
};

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

function storedSession(): ReturnType<typeof memoryStorage> {
  return memoryStorage({
    [TOKEN_KEY]: SIGNED_IN_TOKEN,
    [DEVICE_KEY]: JSON.stringify(STORED_DEVICE),
  });
}

type Answers = {
  readonly session?: number | "network-error";
  /** Later answers of the session check; the first one is `session`. */
  readonly sessionLater?: number;
  /** "old-token": refused for the signed-in token, answered for the renewed one. */
  readonly schema?: number | "old-token";
  readonly device?: number;
  readonly renew?: number;
  /** Holds the renewal answer back until it resolves. */
  readonly renewAfter?: Promise<void>;
  /** Session ids of the sign-ins in order; the last one repeats. */
  readonly loginSessions?: readonly string[];
  readonly loginUser?: { readonly id: string; readonly roles: readonly string[] };
  /** "old-token": refused for the signed-in token, answered for the renewed one. */
  readonly logout?: "old-token";
};

// The schema answer is not a valid app schema, so the app stops at its load-failed status page: enough to tell it from the sign-in.
function serverAnswering(answers: Answers): {
  readonly calls: string[];
  readonly logoutTokens: (string | null)[];
} {
  const calls: string[] = [];
  const logoutTokens: (string | null)[] = [];
  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input).replace(SERVER, "");
    calls.push(path);
    if (path === "/api/auth/session") {
      const asked = calls.filter((call) => call === path).length;
      const status = (asked > 1 ? answers.sessionLater : undefined) ?? answers.session ?? 200;
      if (status === "network-error") throw new TypeError("Network request failed");
      return new Response(JSON.stringify({ isSuccess: true, user: SESSION_USER }), { status });
    }
    if (path === "/api/auth/session/device") {
      const status = answers.device ?? 200;
      return new Response(
        JSON.stringify({
          isSuccess: true,
          deviceSecret: "secret-1",
          expiresAt: STORED_DEVICE.expiresAt,
        }),
        { status },
      );
    }
    if (path === "/api/auth/session/renew") {
      await answers.renewAfter;
      const status = answers.renew ?? 200;
      return new Response(
        JSON.stringify(
          status === 200
            ? {
                isSuccess: true,
                token: RENEWED_TOKEN,
                deviceSecret: "secret-2",
                user: SESSION_USER,
              }
            : { isSuccess: false, error: "device_session_invalid" },
        ),
        { status },
      );
    }
    if (path === "/api/schema") {
      const sentToken = new Headers(init?.headers).get("Authorization");
      const status =
        answers.schema === "old-token"
          ? sentToken === `Bearer ${SIGNED_IN_TOKEN}`
            ? 401
            : 200
          : (answers.schema ?? 200);
      return new Response("{}", { status });
    }
    if (path === "/api/auth/logout") {
      const sentToken = new Headers(init?.headers).get("Authorization");
      logoutTokens.push(sentToken);
      const refused = answers.logout === "old-token" && sentToken === `Bearer ${SIGNED_IN_TOKEN}`;
      return new Response("{}", { status: refused ? 401 : 200 });
    }
    if (path === "/api/auth/login") {
      const sessions = answers.loginSessions ?? [];
      const session = sessions[calls.filter((call) => call === path).length - 1] ?? sessions.at(-1);
      return new Response(
        JSON.stringify({
          isSuccess: true,
          token: session === undefined ? SIGNED_IN_TOKEN : jwt({ jti: session, exp: FUTURE_EXP }),
          user: answers.loginUser ?? SESSION_USER,
        }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 200 });
  };
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: fetch.preconnect }),
  );
  return { calls, logoutTokens };
}

async function signInThroughThePage(): Promise<void> {
  const user = userEvent.setup();
  await user.type(await screen.findByTestId("login-email"), "ada@example.com");
  await user.type(screen.getByTestId("login-password"), "secret");
  await user.click(screen.getByTestId("login-submit"));
}

function withBiometrics(
  controls: Controls,
  result: BiometricResult,
  isAvailable: () => Promise<boolean> = async () => true,
): {
  readonly controls: Controls;
  readonly prompts: () => number;
} {
  let prompts = 0;
  return {
    prompts: () => prompts,
    controls: {
      ...controls,
      biometrics: {
        isAvailable,
        authenticate: async () => {
          prompts += 1;
          return result;
        },
      },
    },
  };
}

describe("device session", () => {
  test("a sign-in stores the device secret beside the token", async () => {
    serverAnswering({});
    const storage = memoryStorage();
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await signInThroughThePage();
    await screen.findByTestId("shell-status");
    await waitFor(() =>
      expect(JSON.parse(storage.entries.get(DEVICE_KEY) ?? "{}")).toEqual({
        ...STORED_DEVICE,
        user: { ...SESSION_USER, email: "ada@example.com" },
      }),
    );
    expect(storage.entries.get(TOKEN_KEY)).toBe(SIGNED_IN_TOKEN);
  });

  test("a server without device sessions keeps only the token, as before", async () => {
    serverAnswering({ device: 404 });
    const storage = memoryStorage();
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await signInThroughThePage();
    await screen.findByTestId("shell-status");
    await waitFor(() => expect(storage.entries.get(TOKEN_KEY)).toBe(SIGNED_IN_TOKEN));
    expect(storage.entries.has(DEVICE_KEY)).toBe(false);
  });

  test("a start without network opens the app from the stored user", async () => {
    serverAnswering({ session: "network-error" });
    const storage = storedSession();
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await screen.findByTestId("shell-status");
    expect(screen.queryByTestId("login-email")).toBeNull();
  });

  test("a refused request renews once and is sent again with the new token", async () => {
    const { calls } = serverAnswering({ schema: "old-token" });
    const storage = storedSession();
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await waitFor(() => expect(storage.entries.get(TOKEN_KEY)).toBe(RENEWED_TOKEN));
    await screen.findByTestId("shell-status");
    expect(calls.filter((path) => path === "/api/auth/session/renew")).toHaveLength(1);
    expect(calls.filter((path) => path === "/api/schema")).toHaveLength(2);
    expect(JSON.parse(storage.entries.get(DEVICE_KEY) ?? "{}").deviceSecret).toBe("secret-2");
    expect(screen.queryByTestId("login-email")).toBeNull();
  });

  test("a token refused again right after its renewal ends the session instead of renewing in a loop", async () => {
    const { calls } = serverAnswering({ schema: 401 });
    const storage = storedSession();
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await screen.findByTestId("login-email");
    screen.getByText(EXPIRED_NOTICE);
    expect(calls.filter((path) => path === "/api/auth/session/renew")).toHaveLength(1);
    await waitFor(() => expect(storage.entries.size).toBe(0));
  });

  test("a refused renewal ends the session and deletes token and secret", async () => {
    serverAnswering({ schema: 401, renew: 401 });
    const storage = storedSession();
    let signedOut = 0;
    render(
      <KumikoNativeRoot
        serverUrl={SERVER}
        systemControls={storage.controls}
        onSignedOut={() => {
          signedOut += 1;
        }}
      />,
    );
    await screen.findByTestId("login-email");
    screen.getByText(EXPIRED_NOTICE);
    expect(storage.entries.size).toBe(0);
    expect(signedOut).toBe(0);
  });

  test("a renewal without network keeps the session", async () => {
    const { calls } = serverAnswering({ schema: 401, renew: 503 });
    const storage = storedSession();
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await waitFor(() => expect(calls).toContain("/api/auth/session/renew"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId("login-email")).toBeNull();
    expect(storage.entries.size).toBe(2);
    expect(storage.entries.get(TOKEN_KEY)).toBe(SIGNED_IN_TOKEN);
  });

  test("a user refresh during a renewal is not taken for a sign-out", async () => {
    let finishRenewal: () => void = () => {};
    const renewAfter = new Promise<void>((resolve) => {
      finishRenewal = resolve;
    });
    const { calls } = serverAnswering({
      session: "network-error",
      sessionLater: 200,
      schema: "old-token",
      renewAfter,
    });
    const storage = storedSession();
    let networkReturns: (online: boolean) => void = () => {};
    const controls: Controls = {
      ...storage.controls,
      network: {
        isOnline: async () => true,
        subscribe: (listener) => {
          networkReturns = listener;
          return () => {};
        },
      },
    };
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={controls} />);
    await waitFor(() => expect(calls).toContain("/api/auth/session/renew"));
    networkReturns(true);
    await waitFor(() =>
      expect(calls.filter((path) => path === "/api/auth/session")).toHaveLength(2),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    finishRenewal();
    await waitFor(() => expect(storage.entries.get(TOKEN_KEY)).toBe(RENEWED_TOKEN));
    await screen.findByTestId("shell-status");
    expect(JSON.parse(storage.entries.get(DEVICE_KEY) ?? "{}").deviceSecret).toBe("secret-2");
    expect(screen.queryByTestId("login-email")).toBeNull();
  });

  test("a capture still being sent at the sign-out never goes out under the next person", async () => {
    const { calls } = serverAnswering({ loginUser: { id: "u-2", roles: ["Admin"] } });
    const storage = storedSession();
    const disk = fakeDisk();
    const item = {
      id: "item-1",
      kind: "report",
      userId: SESSION_USER.id,
      createdAt: "2026-12-16T08:00:00.000Z",
      label: "Broken window",
      payload: {},
      files: [],
      state: "waiting",
      attempts: 0,
    };
    disk.files.set("outbox-item-item-1.json", JSON.stringify(item));
    let finishUpload: () => void = () => {};
    const upload = new Promise<void>((resolve) => {
      finishUpload = resolve;
    });
    const outcomes: unknown[] = [];
    render(
      <KumikoNativeRoot
        serverUrl={SERVER}
        systemControls={{ ...storage.controls, fileStore: fakeFileStore(disk) }}
        outboxSenders={{
          report: async (sending, { dispatcher }) => {
            outcomes.push("started");
            await upload;
            const result = await dispatcher.write("app:write:report:create", { id: sending.id });
            const outcome = result.isSuccess ? "sent" : outboxOutcomeOfError(result.error);
            outcomes.push(outcome);
            return outcome;
          },
        }}
      />,
    );
    await waitFor(() => expect(outcomes).toEqual(["started"]));
    await userEvent.setup().click(await screen.findByTestId("status-sign-out"));
    await signInThroughThePage();
    await screen.findByTestId("shell-status");
    finishUpload();
    await waitFor(() => expect(outcomes).toEqual(["started", { retry: true, noNetwork: true }]));
    expect(calls).not.toContain("/api/write");
    await waitFor(() =>
      expect(JSON.parse(disk.files.get("outbox-item-item-1.json") ?? "{}").state).toBe("waiting"),
    );
  });

  test("a slow write of the previous session never replaces the entries of the next sign-in", async () => {
    serverAnswering({ loginSessions: ["sid-a", "sid-b"] });
    const storage = memoryStorage();
    const { secureStorage } = storage.controls;
    if (secureStorage === undefined) throw new Error("no storage");
    let finishWrite: () => void = () => {};
    const slow = new Promise<void>((resolve) => {
      finishWrite = resolve;
    });
    let writes = 0;
    const controls: Controls = {
      secureStorage: {
        ...secureStorage,
        setItem: async (key, value) => {
          writes += 1;
          if (writes === 1) await slow;
          await secureStorage.setItem(key, value);
        },
      },
    };
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={controls} />);
    await signInThroughThePage();
    await userEvent.setup().click(await screen.findByTestId("status-sign-out"));
    await signInThroughThePage();
    await screen.findByTestId("shell-status");
    await new Promise((resolve) => setTimeout(resolve, 0));
    finishWrite();
    await waitFor(() =>
      expect(JSON.parse(storage.entries.get(DEVICE_KEY) ?? "{}").sessionId).toBe("sid-b"),
    );
    expect(storage.entries.get(TOKEN_KEY)).toBe(jwt({ jti: "sid-b", exp: FUTURE_EXP }));
  });

  test("signing out deletes token and secret and tells the app", async () => {
    serverAnswering({});
    const storage = storedSession();
    let signedOut = 0;
    render(
      <KumikoNativeRoot
        serverUrl={SERVER}
        systemControls={storage.controls}
        onSignedOut={() => {
          signedOut += 1;
        }}
      />,
    );
    await userEvent.setup().click(await screen.findByTestId("status-sign-out"));
    await screen.findByTestId("login-email");
    expect(storage.entries.size).toBe(0);
    await waitFor(() => expect(signedOut).toBe(1));
  });

  test("signing out with an expired token still revokes the session on the server", async () => {
    const { logoutTokens } = serverAnswering({ logout: "old-token" });
    const storage = storedSession();
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await userEvent.setup().click(await screen.findByTestId("status-sign-out"));
    await screen.findByTestId("login-email");
    await waitFor(() =>
      expect(logoutTokens).toEqual([`Bearer ${SIGNED_IN_TOKEN}`, `Bearer ${RENEWED_TOKEN}`]),
    );
    expect(storage.entries.size).toBe(0);
  });

  test("a new sign-in drops the secret of the previous one", async () => {
    serverAnswering({ device: 404 });
    const storage = memoryStorage({
      [DEVICE_KEY]: JSON.stringify({ ...STORED_DEVICE, sessionId: "sid-0" }),
    });
    render(<KumikoNativeRoot serverUrl={SERVER} systemControls={storage.controls} />);
    await signInThroughThePage();
    await waitFor(() => expect(storage.entries.get(TOKEN_KEY)).toBe(SIGNED_IN_TOKEN));
    expect(storage.entries.has(DEVICE_KEY)).toBe(false);
  });

  test("a failing onSignedOut does not stop the sign-out", async () => {
    serverAnswering({});
    const storage = storedSession();
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    render(
      <KumikoNativeRoot
        serverUrl={SERVER}
        systemControls={storage.controls}
        onSignedOut={async () => {
          throw new Error("disk full");
        }}
      />,
    );
    await userEvent.setup().click(await screen.findByTestId("status-sign-out"));
    await screen.findByTestId("login-email");
    expect(storage.entries.size).toBe(0);
    await waitFor(() => expect(warn).toHaveBeenCalled());
    warn.mockRestore();
  });
});

describe("app lock at the root", () => {
  test("a restored session opens behind the lock and the prompt starts by itself", async () => {
    serverAnswering({});
    const lock = withBiometrics(storedSession().controls, "cancelled");
    let signedOut = 0;
    render(
      <KumikoNativeRoot
        serverUrl={SERVER}
        appName="Field Notes"
        appLock={{ afterSeconds: 60 }}
        systemControls={lock.controls}
        onSignedOut={() => {
          signedOut += 1;
        }}
      />,
    );
    await screen.findByTestId("app-lock");
    await screen.findByTestId("app-lock-sign-out");
    expect(lock.prompts()).toBe(1);
    await userEvent.setup().click(screen.getByTestId("app-lock-sign-out"));
    await screen.findByTestId("login-email");
    await waitFor(() => expect(signedOut).toBe(1));
  });

  test("right after a sign-in there is no lock", async () => {
    serverAnswering({});
    const lock = withBiometrics(memoryStorage().controls, "cancelled");
    render(
      <KumikoNativeRoot
        serverUrl={SERVER}
        appLock={{ afterSeconds: 60 }}
        systemControls={lock.controls}
      />,
    );
    await signInThroughThePage();
    await screen.findByTestId("shell-status");
    expect(screen.queryByTestId("app-lock")).toBeNull();
    expect(lock.prompts()).toBe(0);
  });

  test("without biometrics there is no lock", async () => {
    serverAnswering({});
    render(
      <KumikoNativeRoot
        serverUrl={SERVER}
        appLock={{ afterSeconds: 60 }}
        systemControls={storedSession().controls}
      />,
    );
    await screen.findByTestId("shell-status");
    expect(screen.queryByTestId("app-lock")).toBeNull();
  });

  test("biometrics that are gone lead to the sign-in with password", async () => {
    serverAnswering({});
    const storage = storedSession();
    const lock = withBiometrics(storage.controls, "unavailable");
    let signedOut = 0;
    render(
      <KumikoNativeRoot
        serverUrl={SERVER}
        appLock={{ afterSeconds: 60 }}
        systemControls={lock.controls}
        onSignedOut={() => {
          signedOut += 1;
        }}
      />,
    );
    await screen.findByTestId("login-email");
    await waitFor(() => expect(storage.entries.size).toBe(0));
    expect(signedOut).toBe(0);
  });

  for (const [label, isAvailable] of [
    ["a device without passcode", async () => false],
    [
      "a check that throws",
      async () => {
        throw new Error("native module missing");
      },
    ],
  ] as const) {
    test(`${label} never opens a stored session without the password`, async () => {
      const { calls, logoutTokens } = serverAnswering({});
      const storage = storedSession();
      const lock = withBiometrics(storage.controls, "success", isAvailable);
      let signedOut = 0;
      render(
        <KumikoNativeRoot
          serverUrl={SERVER}
          appLock={{ afterSeconds: 60 }}
          systemControls={lock.controls}
          onSignedOut={() => {
            signedOut += 1;
          }}
        />,
      );
      await screen.findByTestId("login-email");
      await waitFor(() => expect(storage.entries.size).toBe(0));
      await waitFor(() => expect(logoutTokens).toHaveLength(1));
      expect(calls).not.toContain("/api/schema");
      expect(signedOut).toBe(0);
    });
  }
});
