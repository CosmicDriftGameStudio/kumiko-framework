import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { screen, waitFor } from "@testing-library/react";
import { InviteAcceptScreen } from "../invite-accept-screen.tsx";
import {
  answerWith,
  emptyResponse,
  type FetchAnswer,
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
  isDisabled,
  renderUi,
  renderWithProviders,
  signedOutSession,
} from "./test-utils.tsx";

type ScreenProps = Parameters<typeof InviteAcceptScreen>[0];
type LoggedInHref = ScreenProps["loggedInHref"];

installFetchMock();
const pageLoads = installLocationMocks();

const EMAIL = /^Email/;
const PASSWORD = /^Password/;
const NEW_PASSWORD = /^New password/;
const NEW_HERE = "I don't have an account yet";
const HAVE_ACCOUNT = "I already have an account";

beforeEach(() => {
  answerWith(() => jsonResponse({ tenantId: "tenant-new" }));
});

// Anonymous invite links are the normal case and have no SessionProvider above the screen, where
// useSession() would throw.
const renderAnonymous = (props: ScreenProps = { token: "tok-123" }) =>
  renderUi(<InviteAcceptScreen {...props} />);

const renderSignedIn = (loggedInHref?: LoggedInHref) =>
  renderWithProviders(<InviteAcceptScreen token="tok-123" loggedInHref={loggedInHref} />);

function submitPassword(password: string): void {
  fillIn(PASSWORD, password);
  clickButton("Sign in and accept");
}

function submitNewPassword(password: string): void {
  fillIn(NEW_PASSWORD, password);
  clickButton("Accept invitation");
}

function submitLogin(password = "secret123"): void {
  clickButton(HAVE_ACCOUNT);
  fillIn(EMAIL, "a@example.com");
  submitPassword(password);
}

const expectNoRawTextKey = () => expect(document.body.textContent).not.toContain("auth.errors.");

describe("opened without a session", () => {
  test("asks first whether the person is new, then shows the matching form", () => {
    renderAnonymous();
    screen.getByText("Accept invitation");
    screen.getByRole("button", { name: NEW_HERE });
    expect(screen.queryByLabelText(PASSWORD)).toBeNull();
    clickButton(HAVE_ACCOUNT);
    screen.getByLabelText(PASSWORD);
    screen.getByLabelText(EMAIL);
  });

  test("without a token: says so, names the inviter as the way on and still links to the sign-in", () => {
    renderAnonymous({ token: "" });
    screen.getByText("This link is incomplete");
    screen.getByText(/ask the person who invited you/);
    expect(hrefOfLink(HAVE_ACCOUNT)).toBe("/login");
  });

  test("an existing account signs in and accepts in one request", async () => {
    const server = answerWith(() => jsonResponse({ tenantId: "t1" }));
    renderAnonymous();

    submitLogin();

    const accepted = postOf({ token: "tok-123", email: "a@example.com", password: "secret123" });
    await waitFor(() =>
      expect(server).toHaveBeenCalledWith("/api/auth/invite-accept-with-login", accepted),
    );
  });

  test("without an account: no email field, the new password completes the signup", async () => {
    const server = answerWith(() => jsonResponse({ tenantId: "t1" }));
    renderAnonymous();
    clickButton(NEW_HERE);
    expect(screen.queryByLabelText(EMAIL)).toBeNull();

    submitNewPassword("newpass123");

    const completed = postOf({ token: "tok-123", password: "newpass123" });
    await waitFor(() =>
      expect(server).toHaveBeenCalledWith("/api/auth/invite-signup-complete", completed),
    );
  });

  test("the session's roles take precedence over the invitation role", async () => {
    const user = { id: "u1", tenantId: "t1", roles: ["Dealer"] };
    answerWith(() => jsonResponse({ token: "jwt", user, tenantId: "t1", role: "SystemAdmin" }));
    renderAnonymous({
      token: "tok-123",
      loggedInHref: ({ tenantId, roles }) => `/${tenantId}/${roles.join("+")}`,
    });

    submitLogin();

    await waitFor(() => expect(pageLoads.assign).toHaveBeenCalledWith("/t1/Dealer"));
  });

  test("an MFA challenge (200 without session) leads to the login, not a tenant URL", async () => {
    answerWith(() => jsonResponse({ mfaRequired: true, challengeToken: "ch" }));
    const loggedInHref = mock(() => "/tenant-url");
    renderAnonymous({ token: "tok-123", loggedInHref, loginHref: "/login" });

    submitLogin();

    await waitFor(() => expect(pageLoads.assign).toHaveBeenCalledWith("/login"));
    expect(loggedInHref).not.toHaveBeenCalled();
  });

  test.each<[string, FetchAnswer, string]>([
    [
      "invalid_credentials → that text, not the invite-token error",
      rejection("invalid_credentials"),
      "Invalid email or password.",
    ],
    ["429 → rate-limit text", emptyResponse(429), "Too many login attempts"],
    [
      "unreadable error body → generic error, never invalidInviteToken",
      () => new Response("oops", { status: 500 }),
      "Something went wrong",
    ],
    [
      "invite_email_mismatch is translated",
      rejection("invite_email_mismatch"),
      "different email address",
    ],
    [
      "validation_error is generic invalid input, not a password rejection",
      rejection("validation_error"),
      "Invalid input.",
    ],
  ])("%s", async (_case, answer, text) => {
    answerWith(answer);
    renderAnonymous();

    submitLogin();

    await waitFor(() => expect(alertText()).toContain(text));
    expect(document.body.textContent).not.toContain("password was rejected");
    expectNoRawTextKey();
  });

  test("on the signup path validation_error means the new password was rejected", async () => {
    answerWith(rejection("validation_error"));
    renderAnonymous();
    clickButton(NEW_HERE);

    submitNewPassword("too-common-pass");

    await waitFor(() => expect(alertText()).toContain("password was rejected"));
  });
});

describe("opened while signed in", () => {
  test("offers to accept with one click", () => {
    renderSignedIn();
    screen.getByText(/user@example.com/);
    screen.getByRole("button", { name: "Accept" });
    expect(screen.queryByLabelText(EMAIL)).toBeNull();
  });

  const accepted = { tenantId: "tenant-new" };
  const asDealer = { ...accepted, role: "Dealer", alreadyMember: false };
  const tenantHome: LoggedInHref = ({ tenantId }) => `/${tenantId}/home`;
  const byRole: LoggedInHref = ({ tenantId, roles }) =>
    roles.includes("SystemAdmin") ? "/a/waitlist-list" : `/${tenantId}/vehicle-start`;

  test.each<[string, object, LoggedInHref, string]>([
    ["the loggedInHref function", accepted, tenantHome, "/tenant-new/home"],
    ["it gets the role of the response", asDealer, byRole, "/tenant-new/vehicle-start"],
    [
      "the server's landingPath wins",
      { ...asDealer, landingPath: "/a/vehicle-create" },
      tenantHome,
      "/a/vehicle-create",
    ],
    ["a string is used unchanged", accepted, "/fixed-landing", "/fixed-landing"],
  ])("where accepting leads: %s", async (_case, answer, loggedInHref, target) => {
    answerWith(() => jsonResponse(answer));
    renderSignedIn(loggedInHref);

    clickButton("Accept");

    await waitFor(() => expect(pageLoads.assign).toHaveBeenCalledWith(target));
  });

  test("a dead invitation shows the translated banner", async () => {
    answerWith(rejection("invalid_invite_token"));
    renderSignedIn();

    clickButton("Accept");

    await waitFor(() => expect(alertText()).toContain("invitation has expired"));
    expectNoRawTextKey();
  });

  test("an unreachable server shows a message and releases the button", async () => {
    answerWith(networkFailure);
    renderSignedIn();

    clickButton("Accept");

    await waitFor(() => expect(alertText()).toContain("Something went wrong. Please try again."));
    expect(isDisabled("Accept")).toBe(false);
  });

  test("another account can be used instead", () => {
    renderSignedIn();
    clickButton("Sign in with a different account");
    screen.getByLabelText(EMAIL);
  });
});

describe("what the server knows about the invitation", () => {
  const renderLookup = (dispatcher: ReturnType<typeof createMockDispatcher>) =>
    renderWithProviders(<InviteAcceptScreen token="tok-123" />, {
      session: signedOutSession(),
      dispatcher,
    });

  const renderInvited = (data: {
    email: string;
    hasAccount?: boolean;
    role: string;
    companyName?: string;
  }) => renderLookup(createMockDispatcher({ query: async () => ({ isSuccess: true, data }) }));

  const renderFailedLookup = (httpStatus: number, reason: string) =>
    renderLookup(
      createMockDispatcher({
        query: async () => ({
          isSuccess: false,
          error: {
            code: "unprocessable",
            httpStatus,
            i18nKey: "auth.errors.invalidInviteToken",
            message: "x",
            details: { reason },
          },
        }),
      }),
    );

  const buttonType = (name: string) => screen.getByRole("button", { name }).getAttribute("type");

  test("no account yet: says who invites into what and preselects the signup form", async () => {
    renderInvited({
      email: "new@example.com",
      hasAccount: false,
      role: "Editor",
      companyName: "Acme",
    });
    await waitFor(() => screen.getByText(/You have been invited to Acme\./));
    screen.getByText("Your account: new@example.com");
    expect(screen.queryByLabelText(EMAIL)).toBeNull();
    expect(buttonType(HAVE_ACCOUNT)).toBe("button");
    expect(screen.getByLabelText(/^New password/).getAttribute("autocomplete")).toBe(
      "new-password",
    );
  });

  test("an account exists: preselects the login form", async () => {
    renderInvited({ email: "old@example.com", hasAccount: true, role: "Editor" });
    await waitFor(() => screen.getByText("Your account: old@example.com"));
    expect(buttonType(NEW_HERE)).toBe("button");
  });

  test("an answer without hasAccount lets the person choose", async () => {
    renderInvited({ email: "new@example.com", role: "Editor" });
    await waitFor(() => screen.getByRole("button", { name: NEW_HERE }));
    expect(screen.queryByLabelText(PASSWORD)).toBeNull();

    clickButton(NEW_HERE);
    screen.getByText("Your account: new@example.com");
  });

  test("a dead invitation shows an error card instead of the form", async () => {
    renderFailedLookup(422, "invalid_invite_token");
    await waitFor(() => screen.getByText("This link no longer works"));
    screen.getByText(/invitation has expired/);
    expect(screen.queryByLabelText(PASSWORD)).toBeNull();
    expectNoRawTextKey();
  });

  test("other lookup failures keep the default form", async () => {
    renderFailedLookup(429, "rate_limited");
    await waitFor(() => screen.getByRole("button", { name: NEW_HERE }));
    clickButton(HAVE_ACCOUNT);
    expect(screen.getByLabelText(PASSWORD).getAttribute("type")).toBe("password");
  });
});

describe("an app that offers the code next to the password", () => {
  test("does not ask a new person to choose a password", async () => {
    renderWithProviders(<InviteAcceptScreen token="tok-123" />, {
      session: signedOutSession(),
      dispatcher: createMockDispatcher({
        query: async () => ({ isSuccess: true, data: { loginMethods: ["password", "code"] } }),
      }),
    });

    await screen.findByRole("button", { name: NEW_HERE });
    clickButton(NEW_HERE);

    expect(screen.queryByLabelText(NEW_PASSWORD)).toBeNull();
    screen.getByRole("button", { name: "Accept invitation" });
  });
});
