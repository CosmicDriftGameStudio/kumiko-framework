// Screens that take an address and send a mail: forgot password, unlock account, sign up.

import { describe, expect, test } from "bun:test";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { ForgotPasswordScreen } from "../forgot-password-screen.tsx";
import { RequestAccountUnlockScreen } from "../request-account-unlock-screen.tsx";
import { SignupScreen } from "../signup-screen.tsx";
import {
  answerWith,
  emptyResponse,
  type FetchAnswer,
  installFetchMock,
  jsonResponse,
  networkFailure,
  postOf,
} from "./fetch-mock.ts";
import {
  alertText,
  clickButton,
  fillIn,
  hrefOfLink,
  isDisabled,
  openAddress,
  renderWithProviders,
} from "./test-utils.tsx";

installFetchMock();

const FORGOT_ROUTE = "/api/auth/request-password-reset";
const UNLOCK_ROUTE = "/api/auth/request-account-unlock";
const SIGNUP_ROUTE = "/api/auth/signup-request";
const REQUEST_LINK = "Request link";
const ACTIVATE = "Send activation link";
const RESEND = /Send email again/i;
const email = "user@example.com";

function requestMail(button: string): void {
  fillIn(/^Email/, email);
  clickButton(button);
}

describe.each<[string, ComponentType, string, string, string]>([
  ["ForgotPasswordScreen", ForgotPasswordScreen, "Reset password", REQUEST_LINK, FORGOT_ROUTE],
  [
    "RequestAccountUnlockScreen",
    RequestAccountUnlockScreen,
    "Unlock account",
    REQUEST_LINK,
    UNLOCK_ROUTE,
  ],
  ["SignupScreen", SignupScreen, "Create account", ACTIVATE, SIGNUP_ROUTE],
])("%s", (_name, Screen, title, button, route) => {
  test("shows title, email field and button", () => {
    renderWithProviders(<Screen />);
    screen.getByText(title);
    screen.getByLabelText(/^Email/);
    screen.getByRole("button", { name: button });
  });

  test("submit posts the email and confirms that a mail was sent", async () => {
    const server = answerWith();
    renderWithProviders(<Screen />);

    requestMail(button);

    await screen.findByText("Email sent");
    expect(server).toHaveBeenCalledWith(route, postOf({ email }));
  });

  test.each<[string, FetchAnswer, string]>([
    [
      "429 with a wait → the minutes, not the account-locked text",
      () => jsonResponse({ error: { details: { retryAfterSeconds: 180 } } }, 429),
      "Too many requests. Try again in 3 minutes.",
    ],
    [
      "429 without a wait → the generic text",
      emptyResponse(429),
      "Too many login attempts. Please wait briefly.",
    ],
    ["500", emptyResponse(500), "Something went wrong. Please try again."],
    ["an unreachable server", networkFailure, "Something went wrong. Please try again."],
  ])("%s: error banner, the form stays", async (_case, answer, text) => {
    answerWith(answer);
    renderWithProviders(<Screen />);

    requestMail(button);

    await waitFor(() => expect(alertText()).toBe(text));
    expect(screen.queryByText("Email sent")).toBeNull();
    screen.getByLabelText(/^Email/);
  });
});

describe("the page to come back to", () => {
  test.each<[string, ComponentType, string, string, string, object]>([
    [
      "forgot password sends a safe returnTo",
      ForgotPasswordScreen,
      "%2Fa%2Fsettings",
      REQUEST_LINK,
      FORGOT_ROUTE,
      { email, returnTo: "/a/settings" },
    ],
    [
      "forgot password drops an unsafe returnTo",
      ForgotPasswordScreen,
      "%2F%2Fevil.example",
      REQUEST_LINK,
      FORGOT_ROUTE,
      { email },
    ],
    [
      "signup sends a safe returnTo",
      SignupScreen,
      "%2Fa%2Fstart",
      ACTIVATE,
      SIGNUP_ROUTE,
      { email, returnTo: "/a/start" },
    ],
  ])("%s", async (_case, Screen, returnTo, button, route, body) => {
    openAddress(`/page?returnTo=${returnTo}`);
    const server = answerWith();
    renderWithProviders(<Screen />);

    requestMail(button);

    await waitFor(() => expect(server).toHaveBeenCalledWith(route, postOf(body)));
  });
});

describe("forgot password and unlock", () => {
  test.each<[string, ComponentType<{ readonly loginHref?: string }>, object, string]>([
    ["forgot password", ForgotPasswordScreen, {}, "/login"],
    ["forgot password with loginHref", ForgotPasswordScreen, { loginHref: "/signin" }, "/signin"],
    ["unlock", RequestAccountUnlockScreen, {}, "/login"],
    ["unlock with loginHref", RequestAccountUnlockScreen, { loginHref: "/signin" }, "/signin"],
  ])("%s: after sending, a link leads back to the sign-in", async (_name, Screen, props, href) => {
    renderWithProviders(<Screen {...props} />);

    requestMail(REQUEST_LINK);

    await screen.findByText("Email sent");
    expect(hrefOfLink(/Back to sign in/i)).toBe(href);
  });

  test("firstTime shows the set-your-password wording", () => {
    renderWithProviders(<ForgotPasswordScreen firstTime />);
    screen.getByRole("heading", { name: "Set your password" });
    screen.getByText(/link to set your password/i);
    expect(screen.queryByText("Reset password")).toBeNull();
  });

  test("the ?first=1 link from the sign-in page switches the wording without a prop", () => {
    openAddress("/forgot-password?first=1");
    renderWithProviders(<ForgotPasswordScreen />);
    screen.getByRole("heading", { name: "Set your password" });
  });

  test("a custom title replaces the default", () => {
    renderWithProviders(<RequestAccountUnlockScreen title="Custom Unlock" />);
    screen.getByText("Custom Unlock");
  });
});

describe("signup", () => {
  const answering = (data: object) =>
    createMockDispatcher({ query: async () => ({ isSuccess: true, data }) });
  const consentBox = () => document.getElementById("signup-marketing-consent");

  test("a failed resend shows the error and leaves the button usable", async () => {
    renderWithProviders(<SignupScreen />);
    requestMail(ACTIVATE);
    await screen.findByRole("button", { name: RESEND });

    answerWith(emptyResponse(500));
    clickButton(RESEND);

    await waitFor(() => expect(alertText()).toContain("wrong"));
    await waitFor(() => expect(isDisabled(RESEND)).toBe(false));
  });

  test("open registration without a consent option: the form, no checkbox", async () => {
    renderWithProviders(<SignupScreen />, { dispatcher: answering({ enabled: true }) });
    await screen.findByRole("button", { name: ACTIVATE });
    expect(consentBox()).toBeNull();
  });

  test("closed registration: notice and login link, no form, nothing is sent", async () => {
    const server = answerWith();
    renderWithProviders(<SignupScreen />, { dispatcher: answering({ enabled: false }) });
    await screen.findByText("Sign-up is currently by invitation only.");
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
    expect(screen.queryByRole("button", { name: ACTIVATE })).toBeNull();
    screen.getByText("Already have an account?");
    screen.getByRole("link", { name: "Sign in" });
    expect(server).not.toHaveBeenCalled();
  });

  test("a passwordless app talks about confirming the account, not a password", async () => {
    renderWithProviders(<SignupScreen />, {
      dispatcher: answering({ passwordReset: false, accountUnlock: false, loginMethods: ["code"] }),
    });
    await screen.findByText("Enter your email. We'll send you a link to confirm your account.");
    expect(screen.queryByText(/password/i)).toBeNull();

    requestMail(ACTIVATE);

    expect((await screen.findByText(/We've sent a link to/)).textContent).toBe(
      `We've sent a link to ${email}. Click it to confirm your account and sign in.`,
    );
  });

  test("the consent checkbox shows the text of the server's labelKey", async () => {
    const marketingConsent = { labelKey: "shop.signup.promoConsent" };
    renderWithProviders(<SignupScreen />, {
      dispatcher: answering({ enabled: true, marketingConsent }),
    });
    await screen.findByText("shop.signup.promoConsent");
  });

  test("the consent checkbox starts unticked; a tick is sent with source web", async () => {
    const server = answerWith();
    const marketingConsent = { labelKey: "auth.signup.marketingConsent" };
    renderWithProviders(<SignupScreen />, {
      dispatcher: answering({ enabled: true, marketingConsent }),
    });
    await screen.findByText("Tips and offers by email (optional, unsubscribe any time)");
    const box = consentBox();
    if (box === null) throw new Error("no consent checkbox");
    expect(box.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(box);
    requestMail(ACTIVATE);

    // The locale the form is shown in travels as the header the consent proof is stored from.
    const withConsent = postOf(
      { email, marketingConsent: true, source: "web" },
      { "X-Locale": expect.any(String) },
    );
    await waitFor(() => expect(server).toHaveBeenCalledWith(SIGNUP_ROUTE, withConsent));
  });
});
