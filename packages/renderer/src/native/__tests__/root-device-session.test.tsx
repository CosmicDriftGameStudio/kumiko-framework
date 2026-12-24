import { afterEach, describe, expect, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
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

const base64Url = (text: string): string =>
  btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (claims: Readonly<Record<string, unknown>>): string =>
  `${base64Url('{"alg":"HS256"}')}.${base64Url(JSON.stringify(claims))}.sig`;

const FUTURE_EXP = Math.floor(Date.now() / 1000) + 4 * 60 * 60;
const SIGNED_IN_TOKEN = jwt({ jti: "sid-1", exp: FUTURE_EXP });
const RENEWED_TOKEN = jwt({ jti: "sid-1", exp: FUTURE_EXP + 60 });
const STORED_DEVICE = {
  sessionId: "sid-1",
  deviceSecret: "secret-1",
  user: SESSION_USER,
  expiresAt: new Date((FUTURE_EXP + 30 * 24 * 60 * 60) * 1000).toISOString(),
};
const STORED_SESSION = {
  [TOKEN_KEY]: SIGNED_IN_TOKEN,
  [DEVICE_KEY]: JSON.stringify(STORED_DEVICE),
};

type Answers = {
  /** Status of the session checks in order; the last one repeats. */
  readonly session?: readonly (number | "network-error")[];
  /** "old-token": refused for the signed-in token, answered for the renewed one. */
  readonly schema?: number | "old-token";
  readonly device?: number;
  readonly renew?: number;
  /** Holds the renewal answer back until it resolves. */
  readonly renewAfter?: Promise<void>;
  /** Session ids of the sign-ins in order; the last one repeats. */
  readonly loginSessions?: readonly string[];
  readonly loginUser?: typeof SESSION_USER;
  readonly logout?: "old-token";
};

let fetchSpy: { readonly mockRestore: () => void } | undefined;
afterEach(() => fetchSpy?.mockRestore());

function serverAnswering(answers: Answers) {
  const calls: string[] = [];
  const logoutTokens: (string | null)[] = [];
  const asked = (path: string): number => calls.filter((call) => call === path).length;
  const inTurn = <T,>(path: string, list: readonly T[] = []): T | undefined =>
    list[asked(path) - 1] ?? list.at(-1);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input).replace(SERVER, "");
    calls.push(path);
    const sentToken = new Headers(init?.headers).get("Authorization");
    const statusFor = (rule: number | "old-token" = 200): number => {
      if (rule !== "old-token") return rule;
      return sentToken === `Bearer ${SIGNED_IN_TOKEN}` ? 401 : 200;
    };
    switch (path) {
      case "/api/auth/session": {
        const status = inTurn(path, answers.session) ?? 200;
        if (status === "network-error") throw new TypeError("Network request failed");
        return json({ isSuccess: true, user: SESSION_USER }, status);
      }
      case "/api/auth/session/device": {
        const { deviceSecret, expiresAt } = STORED_DEVICE;
        return json({ isSuccess: true, deviceSecret, expiresAt }, answers.device);
      }
      case "/api/auth/session/renew": {
        await answers.renewAfter;
        const { renew = 200 } = answers;
        if (renew !== 200)
          return json({ isSuccess: false, error: "device_session_invalid" }, renew);
        const renewed = { token: RENEWED_TOKEN, deviceSecret: "secret-2", user: SESSION_USER };
        return json({ isSuccess: true, ...renewed });
      }
      // No valid schema: the app stops at its status page, enough to tell it from the sign-in.
      case "/api/schema":
        return json({}, statusFor(answers.schema));
      case "/api/auth/logout":
        logoutTokens.push(sentToken);
        return json({}, statusFor(answers.logout));
      case "/api/auth/login": {
        const jti = inTurn(path, answers.loginSessions) ?? "sid-1";
        const user = answers.loginUser ?? SESSION_USER;
        return json({ isSuccess: true, token: jwt({ jti, exp: FUTURE_EXP }), user });
      }
      default:
        return json({});
    }
  };
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: fetch.preconnect }),
  );
  return { calls, logoutTokens, asked };
}

type SecureStorage = NonNullable<Controls["secureStorage"]>;
type RootSetup = Partial<ComponentProps<typeof KumikoNativeRoot>> & {
  readonly answers?: Answers;
  /** What the phone kept from last time; a signed-in session when left out. */
  readonly stored?: Readonly<Record<string, string>>;
  readonly controls?: Controls;
  /** Runs before each write of the secure storage. */
  readonly beforeWrite?: () => Promise<void> | undefined;
};

/** Starts the app on a phone with `stored` against a server giving `answers`. */
function openRoot({ answers = {}, stored = STORED_SESSION, ...setup }: RootSetup = {}) {
  const { controls, beforeWrite, ...rootProps } = setup;
  const server = serverAnswering(answers);
  const entries = new Map(Object.entries(stored));
  const secureStorage: SecureStorage = {
    getItem: async (key) => entries.get(key),
    setItem: async (key, value) => {
      await beforeWrite?.();
      entries.set(key, value);
    },
    removeItem: async (key) => void entries.delete(key),
  };
  let signOuts = 0;
  render(
    <KumikoNativeRoot
      serverUrl={SERVER}
      systemControls={{ secureStorage, ...controls }}
      onSignedOut={() => {
        signOuts += 1;
      }}
      {...rootProps}
    />,
  );
  return {
    ...server,
    entries,
    token: () => entries.get(TOKEN_KEY),
    device: () => JSON.parse(entries.get(DEVICE_KEY) ?? "{}"),
    signOuts: () => signOuts,
  };
}

/** A promise a test finishes by hand. */
function heldBack() {
  let finish: () => void = () => {};
  const until = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { until, finish: () => finish() };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const appOpens = () => screen.findByTestId("shell-status");
const signInPage = () => screen.findByTestId("login-email");
const noSignInPage = () => expect(screen.queryByTestId("login-email")).toBeNull();

async function signInThroughThePage(): Promise<void> {
  const user = userEvent.setup();
  await user.type(await signInPage(), "ada@example.com");
  await user.type(screen.getByTestId("login-password"), "secret");
  await user.click(screen.getByTestId("login-submit"));
}

const press = async (testId: string) => userEvent.setup().click(await screen.findByTestId(testId));

describe("signing in", () => {
  test("stores the device secret beside the token", async () => {
    const root = openRoot({ stored: {} });
    await signInThroughThePage();
    await appOpens();
    const user = { ...SESSION_USER, email: "ada@example.com" };
    await waitFor(() => expect(root.device()).toEqual({ ...STORED_DEVICE, user }));
    expect(root.token()).toBe(SIGNED_IN_TOKEN);
  });

  test.each([
    ["keeps only the token on a server without device sessions", {}],
    [
      "drops the secret of the previous sign-in",
      { [DEVICE_KEY]: JSON.stringify({ ...STORED_DEVICE, sessionId: "sid-0" }) },
    ],
  ])("%s", async (_, stored) => {
    const root = openRoot({ stored, answers: { device: 404 } });
    await signInThroughThePage();
    await appOpens();
    await waitFor(() => expect(root.token()).toBe(SIGNED_IN_TOKEN));
    expect(root.entries.has(DEVICE_KEY)).toBe(false);
  });

  test("a slow write of the previous session never replaces the entries of the next", async () => {
    const slow = heldBack();
    let writes = 0;
    const beforeWrite = () => {
      writes += 1;
      return writes === 1 ? slow.until : undefined;
    };
    const root = openRoot({
      answers: { loginSessions: ["sid-a", "sid-b"] },
      stored: {},
      beforeWrite,
    });
    await signInThroughThePage();
    await press("status-sign-out");
    await signInThroughThePage();
    await appOpens();
    await tick();
    slow.finish();
    await waitFor(() => expect(root.device().sessionId).toBe("sid-b"));
    expect(root.token()).toBe(jwt({ jti: "sid-b", exp: FUTURE_EXP }));
  });
});

describe("a stored session", () => {
  test("opens the app from the stored user without network", async () => {
    openRoot({ answers: { session: ["network-error"] } });
    await appOpens();
    noSignInPage();
  });

  test("renews once on a refused request, which is sent again with the new token", async () => {
    const root = openRoot({ answers: { schema: "old-token" } });
    await waitFor(() => expect(root.token()).toBe(RENEWED_TOKEN));
    await appOpens();
    expect(root.asked("/api/auth/session/renew")).toBe(1);
    expect(root.asked("/api/schema")).toBe(2);
    expect(root.device().deviceSecret).toBe("secret-2");
    noSignInPage();
  });

  test.each([
    ["the renewed token is refused again, without renewing in a loop", { schema: 401 }],
    ["the renewal is refused", { schema: 401, renew: 401 }],
  ])("ends with token and secret deleted when %s", async (_, answers) => {
    const root = openRoot({ answers });
    await signInPage();
    screen.getByText(EXPIRED_NOTICE);
    expect(root.asked("/api/auth/session/renew")).toBe(1);
    await waitFor(() => expect(root.entries.size).toBe(0));
    expect(root.signOuts()).toBe(0);
  });

  test("survives a renewal without network", async () => {
    const root = openRoot({ answers: { schema: 401, renew: 503 } });
    await waitFor(() => expect(root.calls).toContain("/api/auth/session/renew"));
    await tick();
    noSignInPage();
    expect(root.entries.size).toBe(2);
    expect(root.token()).toBe(SIGNED_IN_TOKEN);
  });

  test("a user refresh during a renewal is not taken for a sign-out", async () => {
    const renewal = heldBack();
    let networkReturns: (online: boolean) => void = () => {};
    const network: Controls["network"] = {
      isOnline: async () => true,
      subscribe: (listener) => {
        networkReturns = listener;
        return () => {};
      },
    };
    const root = openRoot({
      answers: {
        session: ["network-error", 200],
        schema: "old-token",
        renewAfter: renewal.until,
      },
      controls: { network },
    });
    await waitFor(() => expect(root.calls).toContain("/api/auth/session/renew"));
    networkReturns(true);
    await waitFor(() => expect(root.asked("/api/auth/session")).toBe(2));
    await tick();
    renewal.finish();
    await waitFor(() => expect(root.token()).toBe(RENEWED_TOKEN));
    await appOpens();
    expect(root.device().deviceSecret).toBe("secret-2");
    noSignInPage();
  });
});

describe("signing out", () => {
  test("deletes token and secret and tells the app", async () => {
    const root = openRoot();
    await press("status-sign-out");
    await signInPage();
    expect(root.entries.size).toBe(0);
    await waitFor(() => expect(root.signOuts()).toBe(1));
  });

  test("with an expired token still revokes the session on the server", async () => {
    const { logoutTokens, entries } = openRoot({ answers: { logout: "old-token" } });
    await press("status-sign-out");
    await signInPage();
    const tokens = [`Bearer ${SIGNED_IN_TOKEN}`, `Bearer ${RENEWED_TOKEN}`];
    await waitFor(() => expect(logoutTokens).toEqual(tokens));
    expect(entries.size).toBe(0);
  });

  test("works although the app's onSignedOut fails", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const { entries } = openRoot({ onSignedOut: () => Promise.reject(new Error("disk full")) });
    await press("status-sign-out");
    await signInPage();
    expect(entries.size).toBe(0);
    await waitFor(() => expect(warn).toHaveBeenCalled());
    warn.mockRestore();
  });

  test("a capture still being sent then never goes out under the next person", async () => {
    const STORED_ITEM = "outbox-item-item-1.json";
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
    disk.files.set(STORED_ITEM, JSON.stringify(item));
    const upload = heldBack();
    const outcomes: unknown[] = [];
    const { calls } = openRoot({
      answers: { loginUser: { id: "u-2", roles: ["Admin"] } },
      controls: { fileStore: fakeFileStore(disk) },
      outboxSenders: {
        report: async (sending, { dispatcher }) => {
          outcomes.push("started");
          await upload.until;
          const result = await dispatcher.write("app:write:report:create", { id: sending.id });
          const outcome = result.isSuccess ? "sent" : outboxOutcomeOfError(result.error);
          outcomes.push(outcome);
          return outcome;
        },
      },
    });
    await waitFor(() => expect(outcomes).toEqual(["started"]));
    await press("status-sign-out");
    await signInThroughThePage();
    await appOpens();
    upload.finish();
    await waitFor(() => expect(outcomes).toEqual(["started", { retry: true, noNetwork: true }]));
    expect(calls).not.toContain("/api/write");
    const kept = () => JSON.parse(disk.files.get(STORED_ITEM) ?? "{}").state;
    await waitFor(() => expect(kept()).toBe("waiting"));
  });
});

describe("app lock at the root", () => {
  /** The app with its lock on a phone whose biometric prompt ends with `result`. */
  function openLocked(
    result: BiometricResult,
    setup: RootSetup = {},
    isAvailable: () => Promise<boolean> = async () => true,
  ) {
    let prompts = 0;
    const authenticate = async () => {
      prompts += 1;
      return result;
    };
    const controls = { biometrics: { isAvailable, authenticate } };
    const root = openRoot({ appLock: { afterSeconds: 60 }, controls, ...setup });
    return { ...root, prompts: () => prompts };
  }

  test("a restored session opens behind the lock and the prompt starts by itself", async () => {
    const root = openLocked("cancelled", { appName: "Field Notes" });
    await screen.findByTestId("app-lock");
    await screen.findByTestId("app-lock-sign-out");
    expect(root.prompts()).toBe(1);
    await press("app-lock-sign-out");
    await signInPage();
    await waitFor(() => expect(root.signOuts()).toBe(1));
  });

  test("right after a sign-in there is no lock", async () => {
    const { prompts } = openLocked("cancelled", { stored: {} });
    await signInThroughThePage();
    await appOpens();
    expect(screen.queryByTestId("app-lock")).toBeNull();
    expect(prompts()).toBe(0);
  });

  test("without biometrics there is no lock", async () => {
    openRoot({ appLock: { afterSeconds: 60 } });
    await appOpens();
    expect(screen.queryByTestId("app-lock")).toBeNull();
  });

  test("biometrics that are gone lead to the sign-in with password", async () => {
    const root = openLocked("unavailable");
    await signInPage();
    await waitFor(() => expect(root.entries.size).toBe(0));
    expect(root.signOuts()).toBe(0);
  });

  test.each([
    ["a device without passcode", async () => false],
    ["a check that throws", () => Promise.reject(new Error("native module missing"))],
  ])("%s never opens a stored session without the password", async (_, isAvailable) => {
    const root = openLocked("success", {}, isAvailable);
    await signInPage();
    await waitFor(() => expect(root.entries.size).toBe(0));
    await waitFor(() => expect(root.logoutTokens).toHaveLength(1));
    expect(root.calls).not.toContain("/api/schema");
    expect(root.signOuts()).toBe(0);
  });
});
