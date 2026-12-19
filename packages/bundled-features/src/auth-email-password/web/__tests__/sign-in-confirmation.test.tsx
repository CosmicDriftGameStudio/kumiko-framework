import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createFreshSignInChannel,
  createStaticLocaleResolver,
  FreshSignInChannelProvider,
  LocaleProvider,
  PrimitivesProvider,
  useFreshSignInChannel,
  useUnsavedInputSource,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { type AuthGateOptions, type MfaVerifyComponentProps, makeAuthGate } from "../auth-gate.tsx";
import { defaultTranslations } from "../i18n.ts";
import {
  type PasskeyLoginCapability,
  PasskeyLoginCapabilityProvider,
  type PasskeyLoginResult,
} from "../passkey-login-capability.tsx";
import { SessionProvider, useSession } from "../session.tsx";
import { clearCsrfCookie, setCsrfCookie } from "./test-utils.tsx";

// What the server reports with the refusal.
let lastSignInMethod: string | undefined;
const originalReplace = window.location.replace;
const originalReload = window.location.reload;
const originalFetch = globalThis.fetch;
const replaceMock = mock((_url: string | URL): void => {});
const reloadMock = mock((): void => {});

const passkeySignInMock = mock<() => Promise<PasskeyLoginResult>>(async () => ({
  kind: "cancelled",
}));
const passkeyCapability: PasskeyLoginCapability = {
  isSupported: () => true,
  signIn: passkeySignInMock,
};

let requestedUrls: string[] = [];
let loginBody: Record<string, unknown> = {};

function DraftField(): ReactNode {
  const [value, setValue] = useState("");
  useUnsavedInputSource(() => value !== "");
  return <input aria-label="draft" value={value} onChange={(e) => setValue(e.target.value)} />;
}

// Stands in for a refused write: asks the channel the dispatcher would ask and shows the answer.
function WriteButton({ onAnswer }: { readonly onAnswer: (confirmed: boolean) => void }): ReactNode {
  const channel = useFreshSignInChannel();
  return (
    <button type="button" onClick={() => void channel?.request(lastSignInMethod).then(onAnswer)}>
      save
    </button>
  );
}

function SecondFactor({ onSuccess }: MfaVerifyComponentProps): ReactNode {
  const { refresh } = useSession();
  return (
    <button
      type="button"
      onClick={() => {
        void refresh().then(() => onSuccess?.());
      }}
    >
      second factor ok
    </button>
  );
}

function mockBackend(
  userIdAfterLogin = "u1",
  opts: {
    readonly tenantIdAfterLogin?: string;
    readonly failReadsAfterLogin?: number;
    readonly holdReadsAfterLogin?: Promise<void>;
    readonly holdLogin?: Promise<void>;
    readonly switchNeedsSecondFactor?: boolean;
  } = {},
): void {
  let currentUserId = "u1";
  let activeTenantId = "t1";
  let readsToFail = 0;
  let heldReads: Promise<void> | undefined;
  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    requestedUrls.push(url);
    if (url === "/api/auth/tenants") {
      await heldReads;
      if (readsToFail > 0) {
        readsToFail--;
        return new Response(null, { status: 503 });
      }
      return new Response(JSON.stringify({ tenants: [], activeTenantId }), { status: 200 });
    }
    if (url === "/api/auth/switch-tenant") {
      if (opts.switchNeedsSecondFactor === true) {
        const pending = { isSuccess: true, mfaRequired: true, challengeToken: "c" };
        return new Response(JSON.stringify(pending), { status: 200 });
      }
      activeTenantId = JSON.parse(String(init?.body ?? "{}")).tenantId;
      return new Response(JSON.stringify({ isSuccess: true, token: "t" }), { status: 200 });
    }
    if (url === "/api/query") {
      return new Response(
        JSON.stringify({
          data: { id: currentUserId, email: "u@example.com", displayName: "U", roles: "[]" },
        }),
        { status: 200 },
      );
    }
    if (url === "/api/auth/login") {
      loginBody = JSON.parse(String(init?.body ?? "{}"));
      await opts.holdLogin;
      currentUserId = userIdAfterLogin;
      activeTenantId = opts.tenantIdAfterLogin ?? activeTenantId;
      readsToFail = opts.failReadsAfterLogin ?? 0;
      heldReads = opts.holdReadsAfterLogin;
      setCsrfCookie("confirmed-token");
      return new Response(JSON.stringify({ isSuccess: true, token: "t", ...loginResult }), {
        status: 200,
      });
    }
    if (url === "/api/auth/request-login-code") {
      return new Response(JSON.stringify({ isSuccess: true, requestId: "req-1" }), {
        status: 200,
      });
    }
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch;
}

let loginResult: Record<string, unknown> = {};

function renderApp(gateOptions: AuthGateOptions = {}, answers: boolean[] = []) {
  const channel = createFreshSignInChannel();
  const Gate = makeAuthGate(gateOptions);
  return render(
    <PrimitivesProvider value={defaultPrimitives}>
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[defaultTranslations]}
      >
        <FreshSignInChannelProvider channel={channel}>
          <PasskeyLoginCapabilityProvider capability={passkeyCapability}>
            <SessionProvider>
              <Gate>
                <DraftField />
                <WriteButton onAnswer={(confirmed) => answers.push(confirmed)} />
              </Gate>
            </SessionProvider>
          </PasskeyLoginCapabilityProvider>
        </FreshSignInChannelProvider>
      </LocaleProvider>
    </PrimitivesProvider>,
  );
}

async function openConfirmation(): Promise<void> {
  await waitFor(() => screen.getByLabelText("draft"));
  fireEvent.change(screen.getByLabelText("draft"), { target: { value: "half typed" } });
  fireEvent.click(screen.getByRole("button", { name: "save" }));
  await waitFor(() => screen.getByRole("dialog"));
}

function draftValue(): string {
  const field = screen.getByLabelText("draft");
  return field instanceof HTMLInputElement ? field.value : "";
}

beforeEach(() => {
  setCsrfCookie("initial-token");
  requestedUrls = [];
  loginBody = {};
  loginResult = { user: { id: "u1", tenantId: "t1", roles: [] } };
  lastSignInMethod = undefined;
  replaceMock.mockClear();
  reloadMock.mockClear();
  passkeySignInMock.mockReset();
  passkeySignInMock.mockImplementation(async () => ({ kind: "cancelled" }));
  window.location.replace = replaceMock as typeof window.location.replace;
  window.location.reload = reloadMock as typeof window.location.reload;
});

afterEach(() => {
  clearCsrfCookie();
  globalThis.fetch = originalFetch;
  window.location.replace = originalReplace;
  window.location.reload = originalReload;
});

describe("sign-in confirmation window", () => {
  test("password: only the password is asked, the app and its input stay, success answers true", async () => {
    lastSignInMethod = "password";
    mockBackend();
    const answers: boolean[] = [];
    renderApp({}, answers);

    await openConfirmation();

    expect(screen.getAllByText("Confirm it is you").length).toBeGreaterThan(0);
    screen.getByText(/Signed in as u@example\.com/);
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
    expect(screen.queryByText(/sign up|forgot/i)).toBeNull();
    expect(draftValue()).toBe("half typed");
    expect(answers).toEqual([]);

    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "pw-1234567" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(answers).toEqual([true]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(loginBody["email"]).toBe("u@example.com");
    expect(draftValue()).toBe("half typed");
    expect(reloadMock).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  test("closing the window answers false and keeps the input", async () => {
    lastSignInMethod = "password";
    mockBackend();
    const answers: boolean[] = [];
    renderApp({}, answers);
    await openConfirmation();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    await waitFor(() => expect(answers).toEqual([false]));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(draftValue()).toBe("half typed");
  });

  test("password with a second factor: the second step follows, then true", async () => {
    lastSignInMethod = "password";
    mockBackend();
    loginResult = { mfaRequired: true, challengeToken: "challenge-1" };
    const answers: boolean[] = [];
    renderApp({ mfaVerifyScreen: SecondFactor }, answers);
    await openConfirmation();

    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "pw-1234567" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => screen.getByRole("button", { name: "second factor ok" }));
    expect(answers).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "second factor ok" }));

    await waitFor(() => expect(answers).toEqual([true]));
    expect(draftValue()).toBe("half typed");
  });

  test("passkey: the prompt starts by itself, after cancel only the retry button remains", async () => {
    lastSignInMethod = "passkey";
    mockBackend();
    const answers: boolean[] = [];
    renderApp({ loginScreenProps: { passkey: true } }, answers);

    await openConfirmation();

    await waitFor(() => expect(passkeySignInMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
    passkeySignInMock.mockImplementation(async () => ({
      kind: "success",
      data: { token: "t", user: { id: "u1", tenantId: "t1", roles: [] } },
    }));

    fireEvent.click(screen.getByRole("button", { name: "Confirm with passkey" }));

    await waitFor(() => expect(answers).toEqual([true]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(draftValue()).toBe("half typed");
  });

  test("code: the code goes to the known address and only the code field is shown", async () => {
    lastSignInMethod = "code";
    mockBackend();
    renderApp({ loginScreenProps: { loginMethods: ["password", "code"] } });

    await openConfirmation();

    await screen.findByLabelText(/^Code/);
    expect(requestedUrls).toContain("/api/auth/request-login-code");
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Use a different address" })).toBeNull();
  });

  test("unknown way falls back to the password; another way is one quiet link away", async () => {
    mockBackend();
    renderApp({ loginScreenProps: { loginMethods: ["password", "code"] } });

    await openConfirmation();

    screen.getByLabelText(/^Password/);
    fireEvent.click(screen.getByRole("button", { name: "Sign in another way" }));
    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in code" }));

    await screen.findByLabelText(/^Code/);
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
  });

  test("a different user after the confirmation reloads the page", async () => {
    lastSignInMethod = "password";
    mockBackend("u2");
    renderApp();
    await openConfirmation();

    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "pw-1234567" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
  });

  async function confirmWithPassword(): Promise<void> {
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "pw-1234567" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  }

  test("a login that lands in another tenant goes back to the tenant of the open page", async () => {
    lastSignInMethod = "password";
    mockBackend("u1", { tenantIdAfterLogin: "t2" });
    const answers: boolean[] = [];
    renderApp({}, answers);
    await openConfirmation();

    await confirmWithPassword();

    await waitFor(() => expect(answers).toEqual([true]));
    expect(requestedUrls).toContain("/api/auth/switch-tenant");
    expect(draftValue()).toBe("half typed");
    expect(reloadMock).not.toHaveBeenCalled();
  });

  test("the open page's tenant asks for a second factor: the page reloads instead of blaming the sign-in", async () => {
    lastSignInMethod = "password";
    mockBackend("u1", { tenantIdAfterLogin: "t2", switchNeedsSecondFactor: true });
    renderApp();
    await openConfirmation();

    await confirmWithPassword();

    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
  });

  test("an unreadable new session is said in the window, the next try goes through", async () => {
    lastSignInMethod = "password";
    mockBackend("u1", { failReadsAfterLogin: 1 });
    const answers: boolean[] = [];
    renderApp({}, answers);
    await openConfirmation();

    await confirmWithPassword();
    await screen.findByText("That did not work. Please try again.");
    expect(answers).toEqual([]);

    mockBackend();
    await confirmWithPassword();

    await waitFor(() => expect(answers).toEqual([true]));
    expect(draftValue()).toBe("half typed");
  });

  test("an unreadable new session still reloads on closing after a wrong password", async () => {
    lastSignInMethod = "password";
    mockBackend("u1", { tenantIdAfterLogin: "t2", failReadsAfterLogin: 1 });
    const answers: boolean[] = [];
    renderApp({}, answers);
    await openConfirmation();
    await confirmWithPassword();
    await screen.findByText("That did not work. Please try again.");

    const backend = globalThis.fetch;
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input) === "/api/auth/login"
        ? new Response(
            JSON.stringify({ isSuccess: false, error: { code: "invalid_credentials" } }),
            { status: 401 },
          )
        : backend(input, init),
    ) as unknown as typeof fetch;
    await confirmWithPassword();
    await waitFor(() =>
      expect(screen.queryByText("That did not work. Please try again.")).toBeNull(),
    );

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    await waitFor(() => expect(answers).toEqual([false]));
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  test("closing while somebody else's new session is being read still reloads the page", async () => {
    lastSignInMethod = "password";
    const reads = Promise.withResolvers<void>();
    mockBackend("u2", { holdReadsAfterLogin: reads.promise });
    const answers: boolean[] = [];
    renderApp({}, answers);
    await openConfirmation();
    await confirmWithPassword();
    await waitFor(() => expect(requestedUrls.at(-1)).not.toBe("/api/auth/login"));

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(answers).toEqual([false]));
    expect(reloadMock).not.toHaveBeenCalled();
    reads.resolve();

    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
  });

  test("closing during the login request reloads when the login lands on another identity", async () => {
    lastSignInMethod = "password";
    const loginAnswer = Promise.withResolvers<void>();
    mockBackend("u2", { holdLogin: loginAnswer.promise });
    renderApp();
    await openConfirmation();
    await confirmWithPassword();
    await waitFor(() => expect(requestedUrls).toContain("/api/auth/login"));

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    loginAnswer.resolve();

    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
  });

  test("closing during the login request keeps the input when the same person comes back", async () => {
    lastSignInMethod = "password";
    const loginAnswer = Promise.withResolvers<void>();
    mockBackend("u1", { holdLogin: loginAnswer.promise });
    renderApp();
    await openConfirmation();
    await confirmWithPassword();
    const readsBefore = requestedUrls.filter((url) => url === "/api/query").length;

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    loginAnswer.resolve();

    await waitFor(() =>
      expect(requestedUrls.filter((url) => url === "/api/query").length).toBeGreaterThan(
        readsBefore,
      ),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(draftValue()).toBe("half typed");
    expect(reloadMock).not.toHaveBeenCalled();
  });

  test("without a gate nobody can ask, so the refused write fails instead of hanging", async () => {
    mockBackend();
    const answers: boolean[] = [];
    render(
      <FreshSignInChannelProvider channel={createFreshSignInChannel()}>
        <SessionProvider>
          <WriteButton onAnswer={(confirmed) => answers.push(confirmed)} />
        </SessionProvider>
      </FreshSignInChannelProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "save" }));

    await waitFor(() => expect(answers).toEqual([false]));
  });

  test("with an external loginUrl the built-in window still opens and nothing redirects", async () => {
    lastSignInMethod = "password";
    mockBackend();
    renderApp({ loginUrl: "https://example.com/login" });

    await openConfirmation();

    screen.getByLabelText(/^Password/);
    expect(replaceMock).not.toHaveBeenCalled();
  });
});
