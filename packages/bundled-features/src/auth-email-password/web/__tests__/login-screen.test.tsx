import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { screen, waitFor } from "@testing-library/react";
import { type LoginResult, login } from "../auth-client.ts";
import { LoginScreen } from "../login-screen.tsx";
import {
  PasskeyLoginCapabilityProvider,
  type PasskeyLoginResult,
} from "../passkey-login-capability.tsx";
import { answerWith, installFetchMock, jsonResponse, networkFailure } from "./fetch-mock.ts";
import {
  alertText,
  clickButton,
  fillIn,
  hrefOfLink,
  installLocationMocks,
  isDisabled,
  openAddress,
  renderWithProviders,
  signedOutSession,
} from "./test-utils.tsx";

const requestEmailVerification = mock<() => Promise<unknown>>();
mockModuleForFile(
  fileURLToPath(new URL("../auth-client.ts", import.meta.url)),
  await import("../auth-client.ts"),
  { requestEmailVerification },
);

installFetchMock();
const pageLoads = installLocationMocks();

const FORGOT = /Forgot password/i;
const UNLOCK = /Account locked/i;

const sessionReturning = (result: LoginResult) => signedOutSession(mock(async () => result));
const failingSession = (reason: string) => sessionReturning({ kind: "failure", error: { reason } });

function submitLogin(email = "a@b.c", password = "x"): void {
  fillIn(/^Email/, email);
  fillIn(/^Password/, password);
  clickButton("Sign in");
}

describe("the password form", () => {
  test("shows the translated title, email, password and button", () => {
    renderWithProviders(<LoginScreen />);
    screen.getByRole("heading", { name: "Sign in" });
    screen.getByLabelText(/^Email/);
    screen.getByLabelText(/^Password/);
    screen.getByRole("button", { name: "Sign in" });
  });

  test("submit calls session.login with the form values", async () => {
    const { session } = renderWithProviders(<LoginScreen />, { session: signedOutSession() });

    submitLogin("demo@example.com", "secret");

    await waitFor(() =>
      expect(session.login).toHaveBeenCalledWith({ email: "demo@example.com", password: "secret" }),
    );
  });

  test("the server's landingPath wins after a successful login", async () => {
    const user = { id: "u1", tenantId: "t1", roles: [] };
    const session = sessionReturning({
      kind: "success",
      data: { token: "t", user, landingPath: "/app/home" },
    });
    renderWithProviders(<LoginScreen />, { session });

    submitLogin("demo@example.com", "secret");

    await waitFor(() => expect(pageLoads.replace).toHaveBeenCalledWith("/app/home"));
  });

  test("an unreachable server shows an error and leaves the form usable", async () => {
    answerWith(networkFailure);
    renderWithProviders(<LoginScreen />, { session: signedOutSession(login) });

    submitLogin();

    await waitFor(() => expect(alertText()).toContain("Login failed."));
    expect(isDisabled("Sign in")).toBe(false);
  });

  test("invalid_credentials → exactly the translated message, no resend button", async () => {
    renderWithProviders(<LoginScreen />, { session: failingSession("invalid_credentials") });

    submitLogin("wrong@example.com");

    expect((await screen.findByRole("alert")).textContent).toBe("Invalid email or password.");
    expect(screen.queryByRole("button", { name: /Send verification email again/ })).toBeNull();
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

    await waitFor(() => expect(alertText()).toContain(text));
  });

  test("mfa-challenge with onMfaChallenge hands over the token", async () => {
    const onMfaChallenge = mock<(challengeToken: string) => void>();
    const session = sessionReturning({ kind: "mfa-challenge", challengeToken: "chal-1" });
    renderWithProviders(<LoginScreen onMfaChallenge={onMfaChallenge} />, { session });

    submitLogin();

    await waitFor(() => expect(onMfaChallenge).toHaveBeenCalledWith("chal-1"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("mfa-setup-required with onMfaSetupRequired hands over token and account", async () => {
    const onMfaSetupRequired = mock<(preauthSetupToken: string, accountLabel: string) => void>();
    const session = sessionReturning({
      kind: "mfa-setup-required",
      preauthSetupToken: "setup-token-value",
    });
    renderWithProviders(<LoginScreen onMfaSetupRequired={onMfaSetupRequired} />, { session });

    submitLogin();

    await waitFor(() =>
      expect(onMfaSetupRequired).toHaveBeenCalledWith("setup-token-value", "a@b.c"),
    );
  });
});

describe("resend verification on email_not_verified", () => {
  const RESEND = "Send verification email again";

  beforeEach(() => {
    requestEmailVerification.mockReset();
    renderWithProviders(<LoginScreen />, { session: failingSession("email_not_verified") });
  });

  async function loginUnverified(): Promise<void> {
    submitLogin("demo@example.com", "secret");
    await screen.findByRole("alert");
  }

  test("the button appears only after the failure", async () => {
    expect(screen.queryByRole("button", { name: RESEND })).toBeNull();
    await loginUnverified();
    screen.getByRole("button", { name: RESEND });
  });

  test("click → requests the mail for the form's email and confirms it", async () => {
    requestEmailVerification.mockResolvedValueOnce({ ok: true });
    await loginUnverified();

    clickButton(RESEND);

    await waitFor(() => expect(requestEmailVerification).toHaveBeenCalledWith("demo@example.com"));
    // A banner with variant="info" has no role, so find it by text
    await screen.findByText("We've sent you a new verification email.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("rate_limited → inline hint next to the original error", async () => {
    requestEmailVerification.mockResolvedValueOnce({
      ok: false,
      error: { reason: "rate_limited" },
    });
    await loginUnverified();

    clickButton(RESEND);

    await waitFor(() => expect(alertText()).toContain("Please wait a moment and try again"));
    await waitFor(() => expect(alertText()).toContain("Email address not yet verified"));
  });

  test("an unknown error → generic inline hint", async () => {
    requestEmailVerification.mockRejectedValueOnce(new Error("offline"));
    await loginUnverified();

    clickButton(RESEND);

    await waitFor(() => expect(alertText()).toMatch(/Could not send. Please try again/));
  });

  test("changing the email after the failure removes the button (anti-typo trap)", async () => {
    await loginUnverified();
    screen.getByRole("button", { name: RESEND });

    // Otherwise a corrected input could silently send to the mistyped address.
    fillIn(/^Email/, "typo@example.com");

    expect(screen.queryByRole("button", { name: RESEND })).toBeNull();
  });
});

describe("links below the form", () => {
  test("forgotPasswordHref → the forgot link and one for first-time visitors", () => {
    renderWithProviders(<LoginScreen forgotPasswordHref="/forgot-password" />);
    expect(hrefOfLink(FORGOT)).toBe("/forgot-password");
    expect(hrefOfLink(/First time here\? Set your password/)).toBe("/forgot-password?first=1");
  });

  test("with self-signup there is no first-time link", () => {
    renderWithProviders(<LoginScreen forgotPasswordHref="/forgot-password" signupHref="/signup" />);
    expect(hrefOfLink(FORGOT)).toBe("/forgot-password");
    expect(screen.queryByRole("link", { name: /First time here/ })).toBeNull();
  });

  test("signupHref → the signup link", () => {
    renderWithProviders(<LoginScreen signupHref="/signup" />);
    expect(hrefOfLink("Create account")).toBe("/signup");
  });

  // The login screen is often the only public page of an admin domain, which without an
  // accessible legal notice violates legal-notice requirements.
  test("legalLinks → a legal footer with these links", () => {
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

  test("without any of them the login stays minimal", () => {
    renderWithProviders(<LoginScreen />);
    expect(screen.queryByRole("link", { name: FORGOT })).toBeNull();
    expect(screen.queryByTestId("login-legal-links")).toBeNull();
  });

  test("a safe next rides along on the forgot-password and signup links", () => {
    openAddress("/page?next=%2Fa%2Fsettings");
    renderWithProviders(<LoginScreen forgotPasswordHref="/forgot-password" signupHref="/signup" />);
    expect(hrefOfLink(FORGOT)).toBe("/forgot-password?returnTo=%2Fa%2Fsettings");
    expect(hrefOfLink("Create account")).toBe("/signup?returnTo=%2Fa%2Fsettings");
  });

  test("an unsafe next is not passed on", () => {
    openAddress("/page?next=%2F%2Fevil.example");
    renderWithProviders(<LoginScreen forgotPasswordHref="/forgot-password" signupHref="/signup" />);
    expect(hrefOfLink(FORGOT)).toBe("/forgot-password");
  });

  test("the unlock link sits there before any failed attempt when its href is set", async () => {
    renderWithProviders(<LoginScreen unlockAccountHref="/unlock" />, {
      session: failingSession("account_locked"),
    });

    expect(hrefOfLink(UNLOCK)).toBe("/unlock");
  });
});

describe("links the server offers through login-options", () => {
  const optionsDispatcher = (offered: boolean) =>
    createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { passwordReset: offered, accountUnlock: offered },
      }),
    });

  test.each<[string, string | undefined, string, string]>([
    ["default paths", undefined, "/forgot-password", "/unlock-account"],
    ["carrying the app base path", "/admin", "/admin/forgot-password", "/admin/unlock-account"],
  ])("offered → forgot and unlock link at %s", async (_case, basePath, forgotHref, unlockHref) => {
    renderWithProviders(<LoginScreen />, {
      session: failingSession("account_locked"),
      basePath,
      dispatcher: optionsDispatcher(true),
    });
    await screen.findByRole("link", { name: FORGOT });
    expect(hrefOfLink(FORGOT)).toBe(forgotHref);
    expect(hrefOfLink(UNLOCK)).toBe(unlockHref);
  });

  test("not offered → neither link", async () => {
    renderWithProviders(<LoginScreen />, {
      session: failingSession("account_locked"),
      dispatcher: optionsDispatcher(false),
    });

    // The order of the ways is the server's answer, so the form waits for it.
    await screen.findByLabelText(/^Password/);
    submitLogin();

    await waitFor(() => expect(alertText()).toContain("temporarily locked"));
    expect(screen.queryByRole("link", { name: FORGOT })).toBeNull();
    expect(screen.queryByRole("link", { name: UNLOCK })).toBeNull();
  });

  test("explicit hrefs win over login-options, null suppresses the link", async () => {
    renderWithProviders(<LoginScreen forgotPasswordHref="/pw" unlockAccountHref={null} />, {
      dispatcher: optionsDispatcher(true),
    });
    await screen.findByRole("link", { name: FORGOT });
    expect(hrefOfLink(FORGOT)).toBe("/pw");
    renderWithProviders(<LoginScreen forgotPasswordHref={null} />, {
      dispatcher: optionsDispatcher(true),
    });
    await waitFor(() => expect(screen.getAllByRole("link", { name: FORGOT })).toHaveLength(1));
  });
});

describe("loginMethods", () => {
  const CODE_WAY = "Email me a sign-in code";

  test('["code"] offers only the code way: no password field and no password links', () => {
    renderWithProviders(
      <LoginScreen
        loginMethods={["code"]}
        forgotPasswordHref="/forgot-password"
        unlockAccountHref="/unlock"
      />,
    );

    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    expect(screen.queryByText("Forgot password?")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in with password instead" })).toBeNull();
    screen.getByRole("button", { name: "Send code" });
  });

  test("an app that lists the code first opens on the code way", async () => {
    renderWithProviders(<LoginScreen />, {
      dispatcher: createMockDispatcher({
        query: async () => ({ isSuccess: true, data: { loginMethods: ["code", "password"] } }),
      }),
    });

    await screen.findByRole("button", { name: "Send code" });
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
  });

  test('["password", "code"] offers the code way next to the password form', () => {
    renderWithProviders(<LoginScreen loginMethods={["password", "code"]} />);
    screen.getByLabelText(/^Password/);
    screen.getByText("or");

    clickButton(CODE_WAY);

    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    screen.getByRole("button", { name: "Send code" });
  });

  test('["password"] has no code way', () => {
    renderWithProviders(<LoginScreen loginMethods={["password"]} />);
    expect(screen.queryByRole("button", { name: CODE_WAY })).toBeNull();
  });
});

describe("passkey", () => {
  const PASSKEY_BUTTON = "Sign in with a passkey";
  const isSupported = mock<() => boolean>();
  const signIn = mock<() => Promise<PasskeyLoginResult>>();

  beforeEach(() => {
    isSupported.mockReset();
    isSupported.mockImplementation(() => true);
    signIn.mockReset();
    signIn.mockImplementation(async () => ({ kind: "cancelled" }));
  });

  const renderWithPasskey = (screenProps: Parameters<typeof LoginScreen>[0]) =>
    renderWithProviders(
      <PasskeyLoginCapabilityProvider capability={{ isSupported, signIn }}>
        <LoginScreen {...screenProps} />
      </PasskeyLoginCapabilityProvider>,
      { session: signedOutSession() },
    );

  test.each([
    ["shown when the server offers it and the browser supports it", true, true, 1],
    ["hidden in a browser without support", true, false, 0],
    ["hidden when the server does not offer it", false, true, 0],
  ])("the button is %s", (_case, passkey, supported, buttonCount) => {
    isSupported.mockImplementation(() => supported);
    renderWithPasskey({ passkey });
    expect(screen.queryAllByRole("button", { name: PASSKEY_BUTTON })).toHaveLength(buttonCount);
  });

  test("no button without a passkey capability, even if the server offers it", () => {
    renderWithProviders(<LoginScreen passkey />);
    expect(screen.queryByRole("button", { name: PASSKEY_BUTTON })).toBeNull();
  });

  test("the address field carries the webauthn autofill token", () => {
    renderWithPasskey({ passkey: true });
    expect(screen.getByLabelText(/^Email/).getAttribute("autocomplete")).toBe("username webauthn");
  });

  test("the button signs in and refreshes the session on success", async () => {
    signIn.mockImplementation(async () => ({
      kind: "success",
      data: { token: "t", user: { id: "u1", tenantId: "t1", roles: [] } },
    }));
    const { session } = renderWithPasskey({ passkey: true });

    clickButton(PASSKEY_BUTTON);

    await waitFor(() => expect(session.refresh).toHaveBeenCalledTimes(1));
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  test("a dismissed prompt is no error", async () => {
    renderWithPasskey({ passkey: true });

    clickButton(PASSKEY_BUTTON);

    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("a failed sign-in shows the passkey error", async () => {
    signIn.mockImplementation(async () => ({
      kind: "failure",
      error: { reason: "passkey_login_failed" },
    }));
    renderWithPasskey({ passkey: true });

    clickButton(PASSKEY_BUTTON);

    expect((await screen.findByRole("alert")).textContent).toBe("Passkey sign-in failed.");
  });

  test("the button stays on the address step and is gone once the code was sent", async () => {
    answerWith(() => jsonResponse({ requestId: "request-id-1" }));
    renderWithPasskey({ passkey: true, loginMethods: ["password", "code"] });
    screen.getByRole("button", { name: PASSKEY_BUTTON });

    clickButton("Email me a sign-in code");
    screen.getByRole("button", { name: PASSKEY_BUTTON });
    fillIn(/^Email/, "a@example.com");
    clickButton("Send code");

    await screen.findByLabelText(/^Code/);
    expect(screen.queryByRole("button", { name: PASSKEY_BUTTON })).toBeNull();
  });
});
