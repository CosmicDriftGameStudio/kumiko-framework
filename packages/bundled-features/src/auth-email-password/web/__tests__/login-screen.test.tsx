import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { login } from "../auth-client.ts";
import { LoginScreen } from "../login-screen.tsx";
import type { SessionApi } from "../session.tsx";
import { makeSessionApi, renderWithProviders } from "./test-utils.tsx";

const requestEmailVerificationMock = mock<() => Promise<unknown>>(() => Promise.resolve());
mockModuleForFile(
  fileURLToPath(new URL("../auth-client.ts", import.meta.url)),
  await import("../auth-client.ts"),
  { requestEmailVerification: requestEmailVerificationMock },
);

type LoginResult = Awaited<ReturnType<SessionApi["login"]>>;

function sessionReturning(result: LoginResult) {
  return makeSessionApi({
    status: "unauthenticated",
    user: null,
    login: mock<SessionApi["login"]>(async () => result),
  });
}

function failingSession(reason: string) {
  return sessionReturning({ kind: "failure", error: { reason } });
}

function typeEmail(email: string): void {
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: email } });
}

function submitLogin(email = "a@b.c", password = "x"): void {
  typeEmail(email);
  fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

async function expectAlert(text: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByRole("alert").textContent).toContain(text);
  });
}

function hrefOfLink(name: string | RegExp): string | null {
  return screen.getByRole("link", { name }).getAttribute("href");
}

const FORGOT = /Forgot password/i;
const UNLOCK = /Unlock account/i;

describe("LoginScreen", () => {
  beforeEach(() => {
    requestEmailVerificationMock.mockReset();
  });

  test("renders translated title + email + password labels (de)", () => {
    renderWithProviders(<LoginScreen />);
    screen.getByRole("heading", { name: "Sign in" });
    screen.getByLabelText(/^Email/);
    screen.getByLabelText(/^Password/);
    screen.getByRole("button", { name: "Sign in" });
  });

  test("submit calls session.login with form values", async () => {
    const session = makeSessionApi({ status: "unauthenticated", user: null });
    renderWithProviders(<LoginScreen />, { session });

    submitLogin("demo@example.com", "secret");

    await waitFor(() => {
      expect(session.login).toHaveBeenCalledWith({
        email: "demo@example.com",
        password: "secret",
      });
    });
  });

  test("server landingPath wins after a successful login", async () => {
    const originalReplace = window.location.replace;
    const replaceMock = mock((_url: string | URL): void => {});
    window.location.replace = replaceMock as typeof window.location.replace;
    try {
      const session = sessionReturning({
        kind: "success",
        data: {
          token: "t",
          user: { id: "u1", tenantId: "t1", roles: [] },
          landingPath: "/app/home",
        },
      });
      renderWithProviders(<LoginScreen />, { session });

      submitLogin("demo@example.com", "secret");

      await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/app/home"));
    } finally {
      window.location.replace = originalReplace;
    }
  });

  test("an unreachable server shows an error and leaves the form usable", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(() => Promise.reject(new TypeError("Failed to fetch")), {
      preconnect: originalFetch.preconnect,
    });
    try {
      const session = makeSessionApi({
        status: "unauthenticated",
        user: null,
        login: mock<SessionApi["login"]>(login),
      });
      renderWithProviders(<LoginScreen />, { session });

      submitLogin();

      await expectAlert("Login failed.");
      expect(screen.getByRole("button", { name: "Sign in" }).hasAttribute("disabled")).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("invalid_credentials → renders translated error message", async () => {
    renderWithProviders(<LoginScreen />, { session: failingSession("invalid_credentials") });

    submitLogin("wrong@example.com");

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe("Invalid email or password.");
    });
  });

  test.each<[string, LoginResult, string]>([
    [
      "account_locked with retryAfterSeconds (540s → 9 minutes, Math.ceil)",
      { kind: "failure", error: { reason: "account_locked", retryAfterSeconds: 540 } },
      "9 minutes",
    ],
    ["no_membership", { kind: "failure", error: { reason: "no_membership" } }, "no tenant access"],
    [
      "rate_limited",
      { kind: "failure", error: { reason: "rate_limited" } },
      "Too many login attempts",
    ],
    ["invalid_body", { kind: "failure", error: { reason: "invalid_body" } }, "Invalid input"],
    ["unknown reason", { kind: "failure", error: { reason: "weird_unknown" } }, "Login failed"],
    [
      "mfa_setup_required",
      { kind: "failure", error: { reason: "mfa_setup_required" } },
      "Two-step verification required",
    ],
    [
      "mfa-challenge without callback → mfa_not_supported",
      { kind: "mfa-challenge", challengeToken: "chal-1" },
      "doesn't support two-step verification",
    ],
    [
      "mfa-setup-required without callback",
      { kind: "mfa-setup-required", preauthSetupToken: "setup-token-value" },
      "Two-step verification required",
    ],
  ])("error banner: %s", async (_case, result, text) => {
    renderWithProviders(<LoginScreen />, { session: sessionReturning(result) });

    submitLogin();

    await expectAlert(text);
  });

  test("mfa-challenge with onMfaChallenge fires token", async () => {
    const onMfaChallenge = mock<(t: string) => void>();
    const session = sessionReturning({ kind: "mfa-challenge", challengeToken: "chal-1" });
    renderWithProviders(<LoginScreen onMfaChallenge={onMfaChallenge} />, { session });

    submitLogin();

    await waitFor(() => {
      expect(onMfaChallenge).toHaveBeenCalledWith("chal-1");
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("mfa-setup-required with onMfaSetupRequired fires token and account label", async () => {
    const onMfaSetupRequired = mock<(preauthSetupToken: string, accountLabel: string) => void>();
    const session = sessionReturning({
      kind: "mfa-setup-required",
      preauthSetupToken: "setup-token-value",
    });
    renderWithProviders(<LoginScreen onMfaSetupRequired={onMfaSetupRequired} />, { session });

    submitLogin();

    await waitFor(() => {
      expect(onMfaSetupRequired).toHaveBeenCalledWith("setup-token-value", "a@b.c");
    });
  });

  test("forgotPasswordHref prop → Link renders with the correct href", () => {
    renderWithProviders(<LoginScreen forgotPasswordHref="/forgot-password" />);
    expect(hrefOfLink(FORGOT)).toBe("/forgot-password");
  });

  test("forgotPasswordHref prop → second link for first-time visitors points at ?first=1", () => {
    renderWithProviders(<LoginScreen forgotPasswordHref="/forgot-password" />);
    const link = screen.getByRole("link", { name: /First time here\? Set your password/ });
    expect(link.getAttribute("href")).toBe("/forgot-password?first=1");
  });

  test("without forgotPasswordHref → no link (login remains minimal)", () => {
    renderWithProviders(<LoginScreen />);
    expect(screen.queryByRole("link", { name: FORGOT })).toBeNull();
  });

  test("signupHref renders signup link", () => {
    renderWithProviders(<LoginScreen signupHref="/signup" />);
    expect(hrefOfLink("Create account")).toBe("/signup");
  });

  // The login screen is often the only public page of an admin domain —
  // without an accessible legal notice, the domain violates legal-notice
  // requirements.
  test("legalLinks prop → Impressum/Datenschutz links with correct hrefs", () => {
    renderWithProviders(
      <LoginScreen
        legalLinks={[
          { label: "Impressum", href: "/legal/impressum" },
          { label: "Datenschutz", href: "/legal/datenschutz" },
        ]}
      />,
    );
    screen.getByTestId("login-legal-links");
    expect(hrefOfLink("Impressum")).toBe("/legal/impressum");
    expect(hrefOfLink("Datenschutz")).toBe("/legal/datenschutz");
  });

  test("without legalLinks → no legal footer (app opt-in)", () => {
    renderWithProviders(<LoginScreen />);
    expect(screen.queryByTestId("login-legal-links")).toBeNull();
  });

  // Resend flow: when email_not_verified occurs, LoginScreen offers a
  // "Send verification email again" link in the error banner.
  describe("resend verification on email_not_verified", () => {
    const RESEND = "Send verification email again";

    async function loginUntilAlert(): Promise<void> {
      submitLogin("demo@example.com", "secret");
      await waitFor(() => {
        screen.getByRole("alert");
      });
    }

    async function renderUnverified(): Promise<void> {
      renderWithProviders(<LoginScreen />, { session: failingSession("email_not_verified") });
      await loginUntilAlert();
    }

    test("renders resend button only after email_not_verified failure", async () => {
      renderWithProviders(<LoginScreen />, { session: failingSession("email_not_verified") });
      expect(screen.queryByRole("button", { name: RESEND })).toBeNull();
      await loginUntilAlert();
      screen.getByRole("button", { name: RESEND });
    });

    test("click → calls requestEmailVerification with form email and shows success banner", async () => {
      requestEmailVerificationMock.mockResolvedValueOnce({ ok: true });
      await renderUnverified();

      fireEvent.click(screen.getByRole("button", { name: RESEND }));

      await waitFor(() => {
        expect(requestEmailVerificationMock).toHaveBeenCalledWith("demo@example.com");
      });
      // A banner with variant="info" has no role, so find it by text
      await waitFor(() => {
        screen.getByText("We've sent you a new verification email.");
      });
      expect(screen.queryByRole("alert")).toBeNull();
    });

    test("rate_limited → inline hint instead of success", async () => {
      requestEmailVerificationMock.mockResolvedValueOnce({
        ok: false,
        error: { reason: "rate_limited" },
      });
      await renderUnverified();

      fireEvent.click(screen.getByRole("button", { name: RESEND }));

      await expectAlert("Please wait a moment and try again");
      // The original error remains visible
      await expectAlert("Email address not yet verified");
    });

    test("network/unknown error → generischer inline hint", async () => {
      requestEmailVerificationMock.mockRejectedValueOnce(new Error("offline"));
      await renderUnverified();

      fireEvent.click(screen.getByRole("button", { name: RESEND }));

      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toMatch(/Could not send. Please try again/);
      });
    });

    test("Email change after failure → resend button disappears (anti-typo trap)", async () => {
      await renderUnverified();
      screen.getByRole("button", { name: RESEND });

      // Otherwise a corrected input could silently send to the mistyped address.
      typeEmail("typo@example.com");

      expect(screen.queryByRole("button", { name: RESEND })).toBeNull();
    });

    test("invalid_credentials → no resend button (only for email_not_verified)", async () => {
      renderWithProviders(<LoginScreen />, { session: failingSession("invalid_credentials") });
      await loginUntilAlert();
      expect(screen.queryByRole("button", { name: RESEND })).toBeNull();
    });
  });

  test("account_locked without retry → unlock link when href set", async () => {
    renderWithProviders(<LoginScreen unlockAccountHref="/unlock" />, {
      session: failingSession("account_locked"),
    });

    submitLogin();

    await expectAlert("temporarily locked");
    expect(hrefOfLink(UNLOCK)).toBe("/unlock");
  });

  function loginOptionsDispatcher(data: { passwordReset: boolean; accountUnlock: boolean }) {
    return createMockDispatcher({
      query: async () => ({ isSuccess: true, data }),
    });
  }
  const allOptions = () => loginOptionsDispatcher({ passwordReset: true, accountUnlock: true });

  test.each<[string, string | undefined, string, string]>([
    ["default paths", undefined, "/forgot-password", "/unlock-account"],
    ["carrying the app base path", "/admin", "/admin/forgot-password", "/admin/unlock-account"],
  ])(
    "login-options true → forgot and, after a lockout, unlock link at %s",
    async (_case, basePath, forgotHref, unlockHref) => {
      renderWithProviders(<LoginScreen />, {
        session: failingSession("account_locked"),
        basePath,
        dispatcher: allOptions(),
      });
      const forgot = await screen.findByRole("link", { name: FORGOT });
      expect(forgot.getAttribute("href")).toBe(forgotHref);

      submitLogin();

      const unlock = await screen.findByRole("link", { name: UNLOCK });
      expect(unlock.getAttribute("href")).toBe(unlockHref);
    },
  );

  test("login-options false → neither link", async () => {
    renderWithProviders(<LoginScreen />, {
      session: failingSession("account_locked"),
      dispatcher: loginOptionsDispatcher({ passwordReset: false, accountUnlock: false }),
    });

    submitLogin();

    await expectAlert("temporarily locked");
    expect(screen.queryByRole("link", { name: FORGOT })).toBeNull();
    expect(screen.queryByRole("link", { name: UNLOCK })).toBeNull();
  });

  test("explicit hrefs win over login-options, null suppresses the link", async () => {
    renderWithProviders(<LoginScreen forgotPasswordHref="/pw" unlockAccountHref={null} />, {
      dispatcher: allOptions(),
    });
    expect(hrefOfLink(FORGOT)).toBe("/pw");
    renderWithProviders(<LoginScreen forgotPasswordHref={null} />, { dispatcher: allOptions() });
    await waitFor(() => {
      expect(screen.getAllByRole("link", { name: FORGOT })).toHaveLength(1);
    });
  });
});
