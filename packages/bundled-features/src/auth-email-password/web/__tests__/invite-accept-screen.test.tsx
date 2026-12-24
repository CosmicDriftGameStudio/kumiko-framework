// InviteAcceptScreen is a public route — anon invite-links are the
// documented use case (no <SessionProvider> ancestor). Regression 632/1:
// useSession() throws without a provider, so any consumer mounting this
// screen on a public route outside SessionAuthGate crashed at runtime.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { defaultTranslations } from "../i18n.ts";
import { InviteAcceptScreen } from "../invite-accept-screen.tsx";
import { makeSessionApi, renderWithProviders } from "./test-utils.tsx";

const resolver = createStaticLocaleResolver({ locale: "en" });

type ScreenProps = Parameters<typeof InviteAcceptScreen>[0];
type LoggedInHref = ScreenProps["loggedInHref"];

function answer(response: () => Response) {
  const fetchMock = mock(async () => response());
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function answerJson(body: unknown) {
  return answer(() => new Response(JSON.stringify(body), { status: 200 }));
}

function errorResponse(status: number, reason: string): Response {
  return new Response(
    JSON.stringify({ isSuccess: false, error: { code: "unprocessable", details: { reason } } }),
    { status },
  );
}

function submitPassword(password: string): void {
  fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Accept + sign in" }));
}

function submitAnonExisting(password: string): void {
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@example.com" } });
  submitPassword(password);
}

function switchToSignup(): void {
  fireEvent.click(screen.getByRole("button", { name: "I don't have an account yet" }));
}

function renderWithoutSessionProvider(token: string, props: Omit<ScreenProps, "token"> = {}) {
  return render(
    <PrimitivesProvider value={defaultPrimitives}>
      <LocaleProvider resolver={resolver} fallbackBundles={[defaultTranslations]}>
        <InviteAcceptScreen token={token} {...props} />
      </LocaleProvider>
    </PrimitivesProvider>,
  );
}

function renderAuthenticated(token = "tok-123", loggedInHref?: LoggedInHref) {
  renderWithProviders(<InviteAcceptScreen token={token} loggedInHref={loggedInHref} />, {
    session: makeSessionApi({ status: "authenticated" }),
  });
}

async function expectAlert(text: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByRole("alert").textContent).toContain(text);
  });
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  answerJson({ tenantId: "tenant-new" });
});

// Capture once — afterEach must restore the real Location, not `{...location}`
// (plain objects break `new URL(window.location.href)` in useUrlToken → ResetPasswordScreen).
const originalLocation = window.location;

function stubLocationAssign() {
  const assign = mock<(url: string) => void>();
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: { href: originalLocation.href, search: originalLocation.search, assign },
  });
  return assign;
}

afterEach(() => {
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: originalLocation,
  });
  globalThis.fetch = originalFetch;
});

describe("InviteAcceptScreen — no <SessionProvider> ancestor (632/1)", () => {
  test("renders the anonymous accept-form instead of throwing", () => {
    renderWithoutSessionProvider("tok-123");
    screen.getByText("Accept invitation");
    screen.getByLabelText(/^Password/);
    // Anon default mode is "anon-existing" — email field is shown too.
    screen.getByLabelText(/^Email/);
  });

  test("missing token still renders (no session access needed for that branch)", () => {
    renderWithoutSessionProvider("");
    screen.getByText("The invitation link is missing or invalid.");
    expect(screen.getByRole("link", { name: "Go to sign in" }).getAttribute("href")).toBe("/login");
  });
});

describe("InviteAcceptScreen — logged-in branch", () => {
  test("authenticated session shows 1-click accept form", () => {
    renderAuthenticated();
    screen.getByText(/user@example.com/);
    screen.getByRole("button", { name: "Accept" });
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
  });

  test.each<[string, Record<string, unknown>, LoggedInHref, string]>([
    [
      "accept success redirects via loggedInHref function",
      { tenantId: "tenant-new" },
      ({ tenantId }) => `/${tenantId}/home`,
      "/tenant-new/home",
    ],
    [
      "loggedInHref function receives the role from the invite-accept response",
      { tenantId: "tenant-new", role: "Dealer", alreadyMember: false },
      ({ tenantId, roles }) =>
        roles.includes("SystemAdmin") ? "/a/waitlist-list" : `/${tenantId}/vehicle-start`,
      "/tenant-new/vehicle-start",
    ],
    [
      "server landingPath takes precedence over loggedInHref",
      {
        tenantId: "tenant-new",
        role: "Dealer",
        alreadyMember: false,
        landingPath: "/a/vehicle-create",
      },
      ({ tenantId }) => `/${tenantId}/home`,
      "/a/vehicle-create",
    ],
    [
      "String form remains valid unchanged",
      { tenantId: "tenant-new" },
      "/fixed-landing",
      "/fixed-landing",
    ],
  ])("%s", async (_case, response, loggedInHref, target) => {
    answerJson(response);
    const assign = stubLocationAssign();
    renderAuthenticated("tok-123", loggedInHref);

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(target);
    });
  });

  test("accept logged-in failure with invalid_invite_token shows the translated banner", async () => {
    answer(() => errorResponse(422, "invalid_invite_token"));
    renderAuthenticated("bad");

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));

    await expectAlert("invitation link is invalid");
    expect(document.body.textContent).not.toContain("auth.errors.");
  });

  test("use other account switches to anon-existing form", () => {
    renderAuthenticated();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with a different account" }));
    screen.getByLabelText(/^Email/);
  });
});

describe("InviteAcceptScreen — anonymous branches", () => {
  test("anon-existing submit posts invite-accept-with-login", async () => {
    const fetchMock = answerJson({ tenantId: "t1" });
    renderWithoutSessionProvider("tok-123");

    submitAnonExisting("secret123");

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/invite-accept-with-login",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ token: "tok-123", email: "a@example.com", password: "secret123" }),
        }),
      );
    });
  });

  test("toggle to anon-new hides email and posts invite-signup-complete", async () => {
    const fetchMock = answerJson({ tenantId: "t1" });
    renderWithoutSessionProvider("tok-123");
    switchToSignup();
    expect(screen.queryByLabelText(/^Email/)).toBeNull();

    submitPassword("newpass123");

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/invite-signup-complete",
        expect.objectContaining({
          body: JSON.stringify({ token: "tok-123", password: "newpass123" }),
        }),
      );
    });
  });

  test("Session roles from user.roles take precedence over the invitation role", async () => {
    answerJson({
      token: "jwt",
      user: { id: "u1", tenantId: "t1", roles: ["Dealer"] },
      tenantId: "t1",
      role: "SystemAdmin",
    });
    const assign = stubLocationAssign();
    renderWithoutSessionProvider("tok-123", {
      loggedInHref: ({ tenantId, roles }) => `/${tenantId}/${roles.join("+")}`,
    });

    submitAnonExisting("secret123");

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith("/t1/Dealer");
    });
  });

  test("MFA challenge (200 without session) redirects to the login screen, not a tenant URL", async () => {
    answerJson({ mfaRequired: true, challengeToken: "ch" });
    const assign = stubLocationAssign();
    const loggedInHref = mock(() => "/tenant-url");
    renderWithoutSessionProvider("tok-123", { loggedInHref, loginHref: "/login" });

    submitAnonExisting("secret123");

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith("/login");
    });
    expect(loggedInHref).not.toHaveBeenCalled();
  });

  test.each<[string, () => Response, string, string]>([
    [
      "invalid_credentials → that text, not the invite-token error",
      () => errorResponse(422, "invalid_credentials"),
      "wrongpass1",
      "Invalid email or password.",
    ],
    [
      "429 → rate-limit text",
      () => new Response(null, { status: 429 }),
      "secret123",
      "Too many login attempts",
    ],
    [
      "unreadable error body → generic error, never invalidInviteToken",
      () => new Response("oops", { status: 500 }),
      "secret123",
      "Something went wrong",
    ],
    [
      "invite_email_mismatch is translated",
      () => errorResponse(422, "invite_email_mismatch"),
      "secret123",
      "different email address",
    ],
  ])("%s", async (_case, response, password, text) => {
    answer(response);
    renderWithoutSessionProvider("tok-123");

    submitAnonExisting(password);

    await expectAlert(text);
    expect(document.body.textContent).not.toContain("auth.errors.");
  });
});

describe("InviteAcceptScreen — validation_error mapping", () => {
  test("login path: validation_error is generic invalid input, not a password rejection", async () => {
    answer(() => errorResponse(422, "validation_error"));
    renderWithoutSessionProvider("tok-123");

    submitAnonExisting("secret123");

    await expectAlert("Invalid input.");
    expect(document.body.textContent).not.toContain("password was rejected");
  });

  test("signup path: validation_error means the new password was rejected", async () => {
    answer(() => errorResponse(422, "validation_error"));
    renderWithoutSessionProvider("tok-123");
    switchToSignup();

    submitPassword("weak");

    await expectAlert("password was rejected");
  });
});

describe("InviteAcceptScreen — invite-info lookup", () => {
  function inviteInfoDispatcher(result: ReturnType<typeof infoOk> | ReturnType<typeof infoError>) {
    return createMockDispatcher({ query: async () => result });
  }
  const infoOk = (email: string, hasAccount: boolean) =>
    ({ isSuccess: true, data: { email, hasAccount } }) as const;
  const infoError = (status: number, reason: string) =>
    ({
      isSuccess: false,
      error: {
        code: "unprocessable",
        httpStatus: status,
        i18nKey: "auth.errors.invalidInviteToken",
        message: "x",
        details: { reason },
      },
    }) as const;

  function renderLookup(result: ReturnType<typeof infoOk> | ReturnType<typeof infoError>) {
    renderWithProviders(<InviteAcceptScreen token="tok-123" />, {
      session: makeSessionApi({ status: "unauthenticated", user: null }),
      dispatcher: inviteInfoDispatcher(result),
    });
  }
  const emailValue = () => (screen.getByLabelText(/^Email/) as HTMLInputElement).value;
  const buttonType = (name: string) => screen.getByRole("button", { name }).getAttribute("type");

  test("hasAccount=false selects signup mode and shows the invited email locked", async () => {
    renderLookup(infoOk("new@example.com", false));
    await waitFor(() => {
      expect(screen.getByLabelText(/^Email/).hasAttribute("disabled")).toBe(true);
    });
    expect(emailValue()).toBe("new@example.com");
    expect(buttonType("I already have an account")).toBe("button");
    expect(screen.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("new-password");
  });

  test("hasAccount=true keeps login mode with the invited email prefilled", async () => {
    renderLookup(infoOk("old@example.com", true));
    await waitFor(() => {
      expect(emailValue()).toBe("old@example.com");
    });
    expect(buttonType("I don't have an account yet")).toBe("button");
  });

  test("invalid_invite_token shows an error card instead of the form", async () => {
    renderLookup(infoError(422, "invalid_invite_token"));
    await expectAlert("invitation link is invalid");
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    expect(document.body.textContent).not.toContain("auth.errors.");
  });

  test("other lookup failures keep the default form", async () => {
    renderLookup(infoError(429, "rate_limited"));
    await waitFor(() => {
      expect(screen.getByLabelText(/^Password/).getAttribute("type")).toBe("password");
    });
    expect(buttonType("I don't have an account yet")).toBe("button");
  });
});

describe("InviteAcceptScreen: request that never reaches the server", () => {
  test("shows a message and releases the button for another try", async () => {
    globalThis.fetch = mock(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    renderAuthenticated();

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));

    await expectAlert("Something went wrong. Please try again.");
    expect(screen.getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false);
  });
});
