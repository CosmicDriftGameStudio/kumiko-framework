import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { LoginScreen } from "../login-screen.tsx";
import type { SessionApi } from "../session.tsx";
import { makeSessionApi, renderWithProviders } from "./test-utils.tsx";

const requestEmailVerificationMock = mock<() => Promise<unknown>>(() => Promise.resolve());
mockModuleForFile(
  fileURLToPath(new URL("../auth-client.ts", import.meta.url)),
  await import("../auth-client.ts"),
  { requestEmailVerification: requestEmailVerificationMock },
);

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

    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: "demo@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^Password/), {
      target: { value: "secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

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
      const session = makeSessionApi({
        status: "unauthenticated",
        user: null,
        login: mock<SessionApi["login"]>(async () => ({
          kind: "success",
          data: {
            token: "t",
            user: { id: "u1", tenantId: "t1", roles: [] },
            landingPath: "/app/home",
          },
        })),
      });
      renderWithProviders(<LoginScreen />, { session });

      fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "demo@example.com" } });
      fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "secret" } });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

      await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/app/home"));
    } finally {
      window.location.replace = originalReplace;
    }
  });

  test("invalid_credentials → renders translated error message", async () => {
    const session = makeSessionApi({
      status: "unauthenticated",
      user: null,
      login: mock<SessionApi["login"]>(async () => ({
        kind: "failure",
        error: { reason: "invalid_credentials" },
      })),
    });
    renderWithProviders(<LoginScreen />, { session });

    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: "wrong@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^Password/), {
      target: { value: "x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      screen.getByRole("alert");
      expect(screen.getByRole("alert").textContent).toBe("Invalid email or password.");
    });
  });

  test("account_locked with retryAfterSeconds renders interpolated minutes", async () => {
    const session = makeSessionApi({
      status: "unauthenticated",
      user: null,
      login: mock<SessionApi["login"]>(async () => ({
        kind: "failure",
        error: { reason: "account_locked", retryAfterSeconds: 540 },
      })),
    });
    renderWithProviders(<LoginScreen />, { session });

    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: "x@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^Password/), {
      target: { value: "x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      // 540s → 9 minutes (Math.ceil)
      expect(screen.getByRole("alert").textContent).toMatch(/9 minutes/);
    });
  });

  test("forgotPasswordHref prop → Link renders with the correct href", () => {
    renderWithProviders(<LoginScreen forgotPasswordHref="/forgot-password" />);
    const link = screen.getByRole("link", { name: /Forgot password/i });
    expect(link).toBeTruthy();
    expect(link.getAttribute("href")).toBe("/forgot-password");
  });

  test("forgotPasswordHref prop → second link for first-time visitors points at ?first=1", () => {
    renderWithProviders(<LoginScreen forgotPasswordHref="/forgot-password" />);
    const link = screen.getByRole("link", { name: /First time here\? Set your password/ });
    expect(link.getAttribute("href")).toBe("/forgot-password?first=1");
  });

  test("without forgotPasswordHref → no link (login remains minimal)", () => {
    renderWithProviders(<LoginScreen />);
    expect(screen.queryByRole("link", { name: /Forgot password/i })).toBeNull();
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
    const nav = screen.getByTestId("login-legal-links");
    expect(nav).toBeTruthy();
    const imprint = screen.getByRole("link", { name: "Impressum" });
    expect(imprint.getAttribute("href")).toBe("/legal/impressum");
    const privacy = screen.getByRole("link", { name: "Datenschutz" });
    expect(privacy.getAttribute("href")).toBe("/legal/datenschutz");
  });

  test("without legalLinks → no legal footer (app opt-in)", () => {
    renderWithProviders(<LoginScreen />);
    expect(screen.queryByTestId("login-legal-links")).toBeNull();
  });

  // Resend flow: when email_not_verified occurs, LoginScreen offers a
  // "Send verification email again" link in the error banner.
  describe("resend verification on email_not_verified", () => {
    async function loginUntilEmailNotVerified(): Promise<void> {
      fireEvent.change(screen.getByLabelText(/^Email/), {
        target: { value: "demo@example.com" },
      });
      fireEvent.change(screen.getByLabelText(/^Password/), {
        target: { value: "secret" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => {
        screen.getByRole("alert");
      });
    }

    function unverifiedSession() {
      return makeSessionApi({
        status: "unauthenticated",
        user: null,
        login: mock<SessionApi["login"]>(async () => ({
          kind: "failure",
          error: { reason: "email_not_verified" },
        })),
      });
    }

    test("renders resend button only after email_not_verified failure", async () => {
      renderWithProviders(<LoginScreen />, { session: unverifiedSession() });
      // No resend trigger is available before submission
      expect(screen.queryByRole("button", { name: /erneut senden/i })).toBeNull();
      await loginUntilEmailNotVerified();
      screen.getByRole("button", { name: "Send verification email again" });
    });

    test("click → calls requestEmailVerification with form email and shows success banner", async () => {
      requestEmailVerificationMock.mockResolvedValueOnce({ ok: true });
      renderWithProviders(<LoginScreen />, { session: unverifiedSession() });
      await loginUntilEmailNotVerified();

      fireEvent.click(screen.getByRole("button", { name: "Send verification email again" }));

      await waitFor(() => {
        expect(requestEmailVerificationMock).toHaveBeenCalledWith("demo@example.com");
      });
      // A banner with variant="info" has no role, so find it by text
      await waitFor(() => {
        screen.getByText("We've sent you a new verification email.");
      });
      // The error banner (role=alert) is gone, and the success banner is present
      expect(screen.queryByRole("alert")).toBeNull();
    });

    test("rate_limited → inline hint instead of success", async () => {
      requestEmailVerificationMock.mockResolvedValueOnce({
        ok: false,
        error: { reason: "rate_limited" },
      });
      renderWithProviders(<LoginScreen />, { session: unverifiedSession() });
      await loginUntilEmailNotVerified();

      fireEvent.click(screen.getByRole("button", { name: "Send verification email again" }));

      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toMatch(/Please wait a moment and try again/);
      });
      // The original error remains visible
      expect(screen.getByRole("alert").textContent).toMatch(/Email address not yet verified/);
    });

    test("network/unknown error → generischer inline hint", async () => {
      requestEmailVerificationMock.mockRejectedValueOnce(new Error("offline"));
      renderWithProviders(<LoginScreen />, { session: unverifiedSession() });
      await loginUntilEmailNotVerified();

      fireEvent.click(screen.getByRole("button", { name: "Send verification email again" }));

      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toMatch(/Could not send. Please try again/);
      });
    });

    test("Email change after failure → resend button disappears (anti-typo trap)", async () => {
      renderWithProviders(<LoginScreen />, { session: unverifiedSession() });
      await loginUntilEmailNotVerified();
      screen.getByRole("button", { name: "Send verification email again" });

      // The user corrects the email input — the resend button must no longer be
      // visible, preventing a silent send to a mistyped address
      fireEvent.change(screen.getByLabelText(/^Email/), {
        target: { value: "typo@example.com" },
      });
      expect(screen.queryByRole("button", { name: /erneut senden/i })).toBeNull();
    });

    test("invalid_credentials → no resend button (only for email_not_verified)", async () => {
      const session = makeSessionApi({
        status: "unauthenticated",
        user: null,
        login: mock<SessionApi["login"]>(async () => ({
          kind: "failure",
          error: { reason: "invalid_credentials" },
        })),
      });
      renderWithProviders(<LoginScreen />, { session });
      await loginUntilEmailNotVerified();
      expect(screen.queryByRole("button", { name: /erneut senden/i })).toBeNull();
    });
  });

  test("account_locked without retry → unlock link when href set", async () => {
    const session = makeSessionApi({
      status: "unauthenticated",
      user: null,
      login: mock<SessionApi["login"]>(async () => ({
        kind: "failure",
        error: { reason: "account_locked" },
      })),
    });
    renderWithProviders(<LoginScreen unlockAccountHref="/unlock" />, { session });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@b.c" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("temporarily locked");
    });
    expect(screen.getByRole("link", { name: /Unlock account/i }).getAttribute("href")).toBe(
      "/unlock",
    );
  });

  function loginOptionsDispatcher(data: { passwordReset: boolean; accountUnlock: boolean }) {
    return createMockDispatcher({
      query: async () => ({ isSuccess: true, data }),
    });
  }

  test("login-options true → forgot link and, after a lockout, unlock link at the default paths", async () => {
    const session = makeSessionApi({
      status: "unauthenticated",
      user: null,
      login: mock<SessionApi["login"]>(async () => ({
        kind: "failure",
        error: { reason: "account_locked" },
      })),
    });
    renderWithProviders(<LoginScreen />, {
      session,
      dispatcher: loginOptionsDispatcher({ passwordReset: true, accountUnlock: true }),
    });
    const forgot = await screen.findByRole("link", { name: /Forgot password/i });
    expect(forgot.getAttribute("href")).toBe("/forgot-password");
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@b.c" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const unlock = await screen.findByRole("link", { name: /Unlock account/i });
    expect(unlock.getAttribute("href")).toBe("/unlock-account");
  });

  test("default forgot and unlock links carry the app base path", async () => {
    const session = makeSessionApi({
      status: "unauthenticated",
      user: null,
      login: mock<SessionApi["login"]>(async () => ({
        kind: "failure",
        error: { reason: "account_locked" },
      })),
    });
    renderWithProviders(<LoginScreen />, {
      session,
      basePath: "/admin",
      dispatcher: loginOptionsDispatcher({ passwordReset: true, accountUnlock: true }),
    });
    const forgot = await screen.findByRole("link", { name: /Forgot password/i });
    expect(forgot.getAttribute("href")).toBe("/admin/forgot-password");
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@b.c" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const unlock = await screen.findByRole("link", { name: /Unlock account/i });
    expect(unlock.getAttribute("href")).toBe("/admin/unlock-account");
  });

  test("login-options false → neither link", async () => {
    const session = makeSessionApi({
      status: "unauthenticated",
      user: null,
      login: mock<SessionApi["login"]>(async () => ({
        kind: "failure",
        error: { reason: "account_locked" },
      })),
    });
    renderWithProviders(<LoginScreen />, {
      session,
      dispatcher: loginOptionsDispatcher({ passwordReset: false, accountUnlock: false }),
    });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@b.c" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("temporarily locked");
    });
    expect(screen.queryByRole("link", { name: /Forgot password/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /Unlock account/i })).toBeNull();
  });

  test("explicit hrefs win over login-options, null suppresses the link", async () => {
    renderWithProviders(<LoginScreen forgotPasswordHref="/pw" unlockAccountHref={null} />, {
      dispatcher: loginOptionsDispatcher({ passwordReset: true, accountUnlock: true }),
    });
    expect(screen.getByRole("link", { name: /Forgot password/i }).getAttribute("href")).toBe("/pw");
    renderWithProviders(<LoginScreen forgotPasswordHref={null} />, {
      dispatcher: loginOptionsDispatcher({ passwordReset: true, accountUnlock: true }),
    });
    await waitFor(() => {
      expect(screen.getAllByRole("link", { name: /Forgot password/i })).toHaveLength(1);
    });
  });

  test("reasonToKey covers no_membership, rate_limited, invalid_body, default", async () => {
    const cases: Array<{ reason: string; needle: string }> = [
      { reason: "no_membership", needle: "no tenant access" },
      { reason: "rate_limited", needle: "Too many login attempts" },
      { reason: "invalid_body", needle: "Invalid input" },
      { reason: "weird_unknown", needle: "Login failed" },
      { reason: "mfa_setup_required", needle: "Two-step verification required" },
    ];
    for (const { reason, needle } of cases) {
      const session = makeSessionApi({
        status: "unauthenticated",
        user: null,
        login: mock<SessionApi["login"]>(async () => ({
          kind: "failure",
          error: { reason },
        })),
      });
      const { unmount } = renderWithProviders(<LoginScreen />, { session });
      fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@b.c" } });
      fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "x" } });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain(needle);
      });
      unmount();
    }
  });

  test("mfa-challenge with onMfaChallenge fires token", async () => {
    const onMfaChallenge = mock<(t: string) => void>();
    const session = makeSessionApi({
      status: "unauthenticated",
      user: null,
      login: mock<SessionApi["login"]>(async () => ({
        kind: "mfa-challenge",
        challengeToken: "chal-1",
      })),
    });
    renderWithProviders(<LoginScreen onMfaChallenge={onMfaChallenge} />, { session });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@b.c" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(onMfaChallenge).toHaveBeenCalledWith("chal-1");
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("mfa-challenge without callback → mfa_not_supported", async () => {
    const session = makeSessionApi({
      status: "unauthenticated",
      user: null,
      login: mock<SessionApi["login"]>(async () => ({
        kind: "mfa-challenge",
        challengeToken: "chal-1",
      })),
    });
    renderWithProviders(<LoginScreen />, { session });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@b.c" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "doesn't support two-step verification",
      );
    });
  });

  test("mfa-setup-required with and without onMfaSetupRequired", async () => {
    const onMfaSetupRequired = mock<(preauthSetupToken: string, accountLabel: string) => void>();
    const sessionOk = makeSessionApi({
      status: "unauthenticated",
      user: null,
      login: mock<SessionApi["login"]>(async () => ({
        kind: "mfa-setup-required",
        preauthSetupToken: "setup-token-value",
      })),
    });
    const { unmount } = renderWithProviders(
      <LoginScreen onMfaSetupRequired={onMfaSetupRequired} />,
      { session: sessionOk },
    );
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@b.c" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(onMfaSetupRequired).toHaveBeenCalledWith("setup-token-value", "a@b.c");
    });
    unmount();

    const sessionBare = makeSessionApi({
      status: "unauthenticated",
      user: null,
      login: mock<SessionApi["login"]>(async () => ({
        kind: "mfa-setup-required",
        preauthSetupToken: "setup-token-value",
      })),
    });
    renderWithProviders(<LoginScreen />, { session: sessionBare });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@b.c" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Two-step verification required");
    });
  });

  test("signupHref renders signup link", () => {
    renderWithProviders(<LoginScreen signupHref="/signup" />);
    const link = screen.getByRole("link", { name: "Create account" });
    expect(link.getAttribute("href")).toBe("/signup");
  });
});
