// Screens opened from a link in a mail: confirm an address, unlock, set a password, activate.

import { beforeEach, describe, expect, test } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { ConfirmAccountUnlockScreen } from "../confirm-account-unlock-screen.tsx";
import { ResetPasswordScreen } from "../reset-password-screen.tsx";
import { SignupCompleteScreen } from "../signup-complete-screen.tsx";
import { VerifyEmailScreen } from "../verify-email-screen.tsx";
import {
  answerWith,
  installFetchMock,
  jsonResponse,
  networkFailure,
  postOf,
  rejection,
} from "./fetch-mock.ts";
import {
  alertText,
  clickButton,
  fillIn,
  hrefOfLink,
  installLocationMocks,
  openAddress,
  renderWithProviders,
} from "./test-utils.tsx";

installFetchMock();
const pageLoads = installLocationMocks();

type LinkScreen = ComponentType<{ readonly token?: string; readonly loginHref?: string }>;

describe.each<[string, LinkScreen, string, string, string, string]>([
  [
    "VerifyEmailScreen",
    VerifyEmailScreen,
    "/api/auth/verify-email",
    "Email verified",
    "Verification failed",
    "invalid_verification_token",
  ],
  [
    "ConfirmAccountUnlockScreen",
    ConfirmAccountUnlockScreen,
    "/api/auth/confirm-account-unlock",
    "Account unlocked",
    "Unlock failed",
    "invalid_unlock_token",
  ],
])("%s", (_name, Screen, route, successTitle, failureTitle, reason) => {
  test("without a token: says so and links to the sign-in", () => {
    renderWithProviders(<Screen />);
    screen.getByText(/missing a token/i);
    expect(hrefOfLink("Go to sign in")).toBe("/login");
  });

  test("submits the token by itself and confirms", async () => {
    const server = answerWith();
    renderWithProviders(<Screen token="mail-token" loginHref="/home" />);

    await screen.findByText(successTitle);
    expect(server).toHaveBeenCalledWith(route, postOf({ token: "mail-token" }));
    expect(hrefOfLink("Go to sign in")).toBe("/home");
  });

  test("a rejected token shows the failure and the sign-in link", async () => {
    answerWith(rejection(reason));
    renderWithProviders(<Screen token="bad" />);

    await screen.findByText(failureTitle);
    screen.getByRole("link", { name: "Go to sign in" });
  });
});

test("a custom title also replaces the failure title of the missing-token page", () => {
  renderWithProviders(<ConfirmAccountUnlockScreen title="Unlock kaputt" />);
  screen.getByText("Unlock kaputt");
  expect(screen.queryByText("Unlock failed")).toBeNull();
});

describe("VerifyEmailScreen with the link that moves the account to a new address", () => {
  const TOKEN = "email-change.abc";
  const changed = () => jsonResponse({ isSuccess: true, data: { kind: "email-changed" } });

  test("signed in → the new address applies", async () => {
    const server = answerWith(changed);
    renderWithProviders(<VerifyEmailScreen token={TOKEN} />);
    await screen.findByText("Your new email address applies");
    expect(server).toHaveBeenCalledTimes(1);
    const type = "auth-email-password:write:confirm-email-change";
    expect(server).toHaveBeenCalledWith("/api/write", postOf({ type, payload: { token: TOKEN } }));
  });

  test("signed out → sign in first, then back to this link", async () => {
    answerWith(() => jsonResponse({ error: { code: "missing_token" } }, 401));
    openAddress(`/a/verify-email?token=${TOKEN}`);
    renderWithProviders(<VerifyEmailScreen loginHref="/a/login" />);
    await screen.findByRole("link", { name: "Sign in" });
    expect(window.location.search).toBe("");
    const target = new URL(hrefOfLink("Sign in") ?? "", "https://app.example");
    expect(target.pathname).toBe("/a/login");
    expect(target.searchParams.get("next")).toBe(`/a/verify-email?token=${TOKEN}`);
  });

  test("used, expired or of another account → how to get a new link", async () => {
    answerWith(() => jsonResponse({ isSuccess: false, error: { code: "unprocessable" } }, 422));
    renderWithProviders(<VerifyEmailScreen token={TOKEN} />);
    await screen.findByText("Email address not changed");
  });

  test("a dropped connection offers another attempt with the same link", async () => {
    const offline = answerWith(networkFailure);
    renderWithProviders(<VerifyEmailScreen token={TOKEN} />);
    await screen.findByText("Email address not confirmed yet");
    expect(screen.queryByText("Email address not changed")).toBeNull();
    expect(offline).toHaveBeenCalledTimes(1);

    const online = answerWith(changed);
    clickButton("Try again");

    await screen.findByText("Your new email address applies");
    expect(online).toHaveBeenCalledTimes(1);
  });
});

const NEW_PASSWORD = /^New password/;
const SAVE = "Save password";
const PASSWORD = /^Password/;
const ACTIVATE = "Activate account";

function submitPasswords(
  field: RegExp,
  button: string,
  password = "validpass1",
  confirmation = password,
): void {
  fillIn(field, password);
  fillIn(/^Confirm password/, confirmation);
  clickButton(button);
}

describe.each<[string, LinkScreen, RegExp, string, string]>([
  ["ResetPasswordScreen", ResetPasswordScreen, NEW_PASSWORD, SAVE, "invalid_reset_token"],
  ["SignupCompleteScreen", SignupCompleteScreen, PASSWORD, ACTIVATE, "invalid_signup_token"],
])("%s", (_name, Screen, field, button, reason) => {
  test("without a token in the URL and without the prop → missing-token page", () => {
    renderWithProviders(<Screen />);
    screen.getByText(/missing a token/i);
  });

  test("with a token: password, confirmation and button", () => {
    renderWithProviders(<Screen token="mail-token" />);
    screen.getByLabelText(field);
    screen.getByLabelText(/^Confirm password/);
    screen.getByRole("button", { name: button });
  });

  test.each([
    ["shorter than 8 characters", "short", "short", "8 characters"],
    ["different from its confirmation", "validpass1", "differentpass", "do not match"],
  ])("a password %s is refused without a request", async (_case, password, confirmation, text) => {
    const server = answerWith();
    renderWithProviders(<Screen token="mail-token" />);

    submitPasswords(field, button, password, confirmation);

    await waitFor(() => expect(alertText()).toContain(text));
    expect(server).not.toHaveBeenCalled();
  });

  test("a rejected token shows the translated error and keeps the form", async () => {
    answerWith(rejection(reason));
    renderWithProviders(<Screen token="bad" />);

    submitPasswords(field, button);

    await waitFor(() => expect(alertText()).toContain("invalid"));
    expect(screen.queryByRole("link", { name: "Continue" })).toBeNull();
    screen.getByLabelText(field);
  });
});

describe("ResetPasswordScreen after saving", () => {
  test("sends token and new password and confirms", async () => {
    const server = answerWith();
    renderWithProviders(<ResetPasswordScreen token="abc-token" />);

    submitPasswords(NEW_PASSWORD, SAVE);

    await screen.findByText("Password set");
    expect(server).toHaveBeenCalledWith(
      "/api/auth/reset-password",
      postOf({ token: "abc-token", newPassword: "validpass1" }),
    );
  });

  test.each([
    ["a safe returnTo rides as next", "%2Fa%2Fsettings", "/login?next=%2Fa%2Fsettings"],
    ["an unsafe returnTo leaves it plain", "https%3A%2F%2Fevil.example", "/login"],
  ])("login link: %s", async (_case, returnTo, href) => {
    openAddress(`/page?returnTo=${returnTo}`);
    renderWithProviders(<ResetPasswordScreen token="url-independent-token" />);

    submitPasswords(NEW_PASSWORD, SAVE);

    await screen.findByText("Password set");
    expect(screen.getByRole("link").getAttribute("href")).toBe(href);
  });
});

describe("SignupCompleteScreen after activating", () => {
  type LoggedInHref = Parameters<typeof SignupCompleteScreen>[0]["loggedInHref"];

  const user = { id: "u1", tenantId: "t1", roles: ["User"] };
  const confirmed = { user, tenantKey: "acme" };
  const landing = { ...confirmed, landingPath: "/acme/start" };
  const withRole = (role: string) => ({ ...confirmed, user: { ...user, roles: [role] } });
  const withHandover = { ...confirmed, handover: { entityType: "run", id: "run-1" } };
  const mfaPending = { isSuccess: true, mfaSetupRequired: true, preauthSetupToken: "setup-token" };

  const tenantHome: LoggedInHref = ({ tenantKey }) => `/${tenantKey}/`;
  const byRole: LoggedInHref = ({ tenantKey, roles }) =>
    roles.includes("SystemAdmin") ? "/a/waitlist-list" : `/${tenantKey}/vehicle-start`;
  const byHandover: LoggedInHref = ({ tenantKey, handover }) =>
    handover === undefined ? "/" : `/${tenantKey}/${handover.entityType}/${handover.id}`;

  beforeEach(() => {
    answerWith(() => jsonResponse(confirmed));
  });

  async function activate(): Promise<void> {
    submitPasswords(PASSWORD, ACTIVATE);
    await screen.findByRole("link", { name: "Continue" });
  }

  test("confirms instead of redirecting, Continue targets loggedInHref", async () => {
    const server = answerWith(() => jsonResponse(confirmed));
    renderWithProviders(<SignupCompleteScreen token="abc-token" loggedInHref={tenantHome} />);

    await activate();

    expect(server).toHaveBeenCalledWith(
      "/api/auth/signup-confirm",
      postOf({ token: "abc-token", password: "validpass1" }),
    );
    screen.getByText("Your account is active and you're signed in.");
    expect(pageLoads.assign).not.toHaveBeenCalled();
    expect(hrefOfLink("Continue")).toBe("/acme/");
  });

  test("a required second factor: notice without a session, on to loginHref", async () => {
    answerWith(() => jsonResponse(mfaPending));
    renderWithProviders(
      <SignupCompleteScreen token="abc-token" loginHref="/sign-in" loggedInHref={tenantHome} />,
    );

    await activate();

    screen.getByText("Your account is active. Sign in to set up two-step verification.");
    expect(hrefOfLink("Continue")).toBe("/sign-in");
  });

  test.each<[string, string, object, LoggedInHref, string]>([
    [
      "second factor pending, with a landing path → login with it as next",
      "/",
      { ...mfaPending, landingPath: "/acme/start" },
      undefined,
      "/login?next=%2Facme%2Fstart",
    ],
    ["second factor pending, without one → bare login", "/", mfaPending, undefined, "/login"],
    ["the function gets the roles", "/", withRole("Dealer"), byRole, "/acme/vehicle-start"],
    ["the same function, SystemAdmin", "/", withRole("SystemAdmin"), byRole, "/a/waitlist-list"],
    ["a string ignores the roles", "/", confirmed, "/fixed-landing", "/fixed-landing"],
    ["the function gets the handover", "/", withHandover, byHandover, "/acme/run/run-1"],
    ["the server's landingPath wins", "/", landing, tenantHome, "/acme/start"],
    [
      "a safe returnTo beats landingPath",
      "/page?returnTo=%2Fa%2Fstart",
      landing,
      undefined,
      "/a/start",
    ],
    [
      "a handover beats returnTo",
      "/page?returnTo=%2Fa%2Fstart",
      withHandover,
      byHandover,
      "/acme/run/run-1",
    ],
    [
      "an unsafe returnTo → landingPath",
      "/page?returnTo=%2F%2Fevil.example",
      landing,
      undefined,
      "/acme/start",
    ],
  ])("Continue: %s", async (_case, address, answer, loggedInHref, href) => {
    openAddress(address);
    answerWith(() => jsonResponse(answer));
    renderWithProviders(<SignupCompleteScreen token="abc-token" loggedInHref={loggedInHref} />);

    await activate();

    expect(hrefOfLink("Continue")).toBe(href);
  });

  test("without a handover the loggedInHref arguments lack its key", async () => {
    let receivedArgs: object | undefined;
    const recordArgs: LoggedInHref = (args) => {
      receivedArgs = args;
      return `/${args.tenantKey}/`;
    };
    renderWithProviders(<SignupCompleteScreen token="abc-token" loggedInHref={recordArgs} />);

    await activate();

    expect(hrefOfLink("Continue")).toBe("/acme/");
    expect(receivedArgs).toStrictEqual({ tenantKey: "acme", roles: ["User"] });
  });
});
