import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { Linking } = await import("react-native");
const { SignInPage } = await import("../sign-in-page.tsx");
const { kumikoDefaultTranslations } = await import("../../i18n-defaults.ts");
type Session = import("../native-session.ts").NativeSession;

const SERVER = "https://srv.test";
const WEB = "https://web.test/app";
const SIGNED_IN = { isSuccess: true, token: "t-1", user: { id: "u-1", roles: ["Admin"] } };

let fetchSpy: { readonly mockRestore: () => void } | undefined;
afterEach(() => {
  cleanup();
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
});

type Answer = {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: HeadersInit;
  readonly after?: Promise<void>;
};

// One answer per call to the given path, the last one repeats.
function serverAnswering(byPath: Record<string, readonly Answer[]>): { readonly bodies: string[] } {
  const bodies: string[] = [];
  const counts = new Map<string, number>();
  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname;
    bodies.push(`${path} ${String(init?.body)}`);
    const answers = byPath[path] ?? [];
    const index = Math.min(counts.get(path) ?? 0, answers.length - 1);
    counts.set(path, (counts.get(path) ?? 0) + 1);
    const given = answers[index] ?? { status: 500, body: {} };
    await given.after;
    return new Response(JSON.stringify(given.body), {
      status: given.status,
      ...(given.headers !== undefined && { headers: given.headers }),
    });
  };
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: fetch.preconnect }),
  );
  return { bodies };
}

function page(onSignedIn: (session: Session) => void): ReactElement {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <SignInPage serverUrl={SERVER} webUrl={WEB} onSignedIn={onSignedIn} />
    </LocaleProvider>
  );
}

async function passwordStep(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  await user.type(await screen.findByTestId("login-email"), "ada@example.com");
  await user.type(screen.getByTestId("login-password"), "secret");
  await user.click(screen.getByTestId("login-submit"));
  return user;
}

const MFA_REQUIRED = { isSuccess: true, mfaRequired: true, challengeToken: "challenge-1" };

describe("second factor", () => {
  test("the code page offers the one-time-code suggestion and signs in with the typed email", async () => {
    const onSignedIn = mock((_session: Session) => {});
    const { bodies } = serverAnswering({
      "/api/auth/login": [{ status: 200, body: MFA_REQUIRED }],
      "/api/auth/mfa/verify": [{ status: 200, body: SIGNED_IN }],
    });
    render(page(onSignedIn));
    const user = await passwordStep();
    const input = await screen.findByTestId("mfa-code");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    expect(screen.queryByTestId("login-email")).toBeNull();
    await user.type(input, "123456");
    await user.click(screen.getByTestId("mfa-submit"));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(onSignedIn.mock.calls[0]?.[0]).toEqual({
      token: "t-1",
      user: { id: "u-1", roles: ["Admin"], email: "ada@example.com" },
    });
    expect(bodies.at(-1)).toBe(
      `/api/auth/mfa/verify ${JSON.stringify({ challengeToken: "challenge-1", code: "123456" })}`,
    );
  });

  test("a recovery code goes through the same endpoint after the switch", async () => {
    const onSignedIn = mock((_session: Session) => {});
    const { bodies } = serverAnswering({
      "/api/auth/login": [{ status: 200, body: MFA_REQUIRED }],
      "/api/auth/mfa/verify": [{ status: 200, body: SIGNED_IN }],
    });
    render(page(onSignedIn));
    const user = await passwordStep();
    await user.click(await screen.findByTestId("mfa-toggle-recovery"));
    await user.type(screen.getByTestId("mfa-code"), "abcd-efgh");
    await user.click(screen.getByTestId("mfa-submit"));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(bodies.at(-1)).toContain('"code":"abcd-efgh"');
  });

  test("a wrong code shows an error and keeps the page; a rate limit names the wait", async () => {
    const onSignedIn = mock((_session: Session) => {});
    serverAnswering({
      "/api/auth/login": [{ status: 200, body: MFA_REQUIRED }],
      "/api/auth/mfa/verify": [
        { status: 401, body: { isSuccess: false, error: "invalid_totp_code" } },
        { status: 429, body: {}, headers: { "Retry-After": "30" } },
      ],
    });
    render(page(onSignedIn));
    const user = await passwordStep();
    await user.type(await screen.findByTestId("mfa-code"), "000000");
    await user.click(screen.getByTestId("mfa-submit"));
    await waitFor(() => screen.getByTestId("login-error"));
    screen.getByTestId("mfa-code");
    await user.click(screen.getByTestId("mfa-submit"));
    await waitFor(() => expect(screen.getByTestId("login-error").textContent).toContain("30"));
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  async function resendMailedCode() {
    const onSignedIn = mock((_session: Session) => {});
    const { bodies } = serverAnswering({
      "/api/auth/login": [{ status: 200, body: MFA_REQUIRED }],
      "/api/query": [{ status: 200, body: { data: { method: "email", maskedEmail: "a…@b.de" } } }],
      "/api/write": [
        {
          status: 200,
          body: {
            isSuccess: true,
            data: { challengeToken: "challenge-2", maskedEmail: "a…@b.de" },
          },
        },
      ],
      "/api/auth/mfa/verify": [{ status: 200, body: SIGNED_IN }],
    });
    render(page(onSignedIn));
    const user = await passwordStep();
    await user.click(await screen.findByTestId("mfa-resend"));
    return { user, bodies, onSignedIn };
  }

  test("a mailed code names the address and says a new one is on its way", async () => {
    await resendMailedCode();
    await waitFor(() =>
      expect(screen.getByTestId("mfa-hint").textContent).toBe(
        "We sent the code to a…@b.de. A new code is on its way.",
      ),
    );
    expect(screen.queryByTestId("mfa-toggle-recovery")).toBeNull();
  });

  test("a method that turns out to be e-mail takes back the switch to recovery codes", async () => {
    let answer = (): void => {};
    const after = new Promise<void>((resolve) => {
      answer = resolve;
    });
    serverAnswering({
      "/api/auth/login": [{ status: 200, body: MFA_REQUIRED }],
      "/api/query": [
        { status: 200, body: { data: { method: "email", maskedEmail: "a…@b.de" } }, after },
      ],
    });
    render(page(() => {}));
    const user = await passwordStep();
    await user.click(await screen.findByTestId("mfa-toggle-recovery"));
    answer();
    await waitFor(() =>
      expect(screen.getByTestId("mfa-hint").textContent).toBe("We sent the code to a…@b.de."),
    );
    expect(screen.getByTestId("mfa-code").getAttribute("inputmode")).toBe("numeric");
  });

  test("after sending again the code verifies against the new challenge", async () => {
    const { user, bodies, onSignedIn } = await resendMailedCode();
    await waitFor(() => expect(screen.getByTestId("mfa-hint").textContent).toContain("new code"));
    await user.type(screen.getByTestId("mfa-code"), "123456");
    await user.click(screen.getByTestId("mfa-submit"));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(bodies.at(-1)).toContain("challenge-2");
  });

  test("going back returns to the password step", async () => {
    serverAnswering({ "/api/auth/login": [{ status: 200, body: MFA_REQUIRED }] });
    render(page(() => {}));
    const user = await passwordStep();
    await user.click(await screen.findByTestId("mfa-restart"));
    screen.getByTestId("login-email");
    expect(screen.getByTestId("login-password")).toHaveProperty("value", "");
  });

  test("a missing second factor sends to the web and never sets up on the device", async () => {
    const open = spyOn(Linking, "openURL").mockResolvedValue(undefined);
    serverAnswering({
      "/api/auth/login": [
        {
          status: 200,
          body: { isSuccess: true, mfaSetupRequired: true, preauthSetupToken: "p-1" },
        },
      ],
    });
    render(page(() => {}));
    const user = await passwordStep();
    await user.click(await screen.findByTestId("mfa-setup-web"));
    expect(open).toHaveBeenCalledWith(WEB);
    expect(screen.queryByTestId("mfa-code")).toBeNull();
    await user.click(screen.getByTestId("mfa-setup-retry"));
    screen.getByTestId("login-email");
    open.mockRestore();
  });

  test("a rate-limited login names the wait", async () => {
    serverAnswering({
      "/api/auth/login": [{ status: 429, body: {}, headers: { "Retry-After": "12" } }],
    });
    render(page(() => {}));
    await passwordStep();
    await waitFor(() => expect(screen.getByTestId("login-error").textContent).toContain("12"));
  });
});

test("leaving the password step and coming back clears the wrong-credentials marking", async () => {
  serverAnswering({ "/api/auth/login": [{ status: 401, body: {} }] });
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <SignInPage
        serverUrl={SERVER}
        accountActions={{ resetPassword: true }}
        onSignedIn={() => {}}
      />
    </LocaleProvider>,
  );
  const user = await passwordStep();
  await waitFor(() =>
    expect(screen.getByTestId("login-email").getAttribute("aria-invalid")).toBe("true"),
  );
  await user.click(screen.getByTestId("login-forgot-password"));
  await user.click(screen.getByTestId("email-request-back"));
  expect(screen.getByTestId("login-email").getAttribute("aria-invalid")).toBeNull();
});
