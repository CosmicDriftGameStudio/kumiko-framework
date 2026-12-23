import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { SignupCompleteScreen } from "../signup-complete-screen.tsx";
import { renderWithProviders } from "./test-utils.tsx";

type ScreenProps = Parameters<typeof SignupCompleteScreen>[0];
type LoggedInHref = ScreenProps["loggedInHref"];

const realFetch = globalThis.fetch;
const user = { id: "u1", tenantId: "t1", roles: ["User"] };
const confirmed = { user, tenantKey: "acme" };
const mfaPending = { isSuccess: true, mfaSetupRequired: true };
const tenantHome: LoggedInHref = ({ tenantKey }) => `/${tenantKey}/`;

function stubFetch(body: unknown, status = 200) {
  const fetchMock = mock(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

beforeEach(() => {
  stubFetch(confirmed);
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

function submitPasswords(password = "validpass1", confirm = password): void {
  fireEvent.change(document.getElementById("signup-password") as HTMLInputElement, {
    target: { value: password },
  });
  fireEvent.change(document.getElementById("signup-confirm-password") as HTMLInputElement, {
    target: { value: confirm },
  });
  fireEvent.click(screen.getByRole("button", { name: "Activate account" }));
}

function continueHref(): string | null {
  return screen.getByRole("link", { name: "Continue" }).getAttribute("href");
}

async function expectContinueHref(href: string): Promise<void> {
  await waitFor(() => {
    expect(continueHref()).toBe(href);
  });
}

describe("SignupCompleteScreen", () => {
  test("without a token in the URL and without a token prop → missing-token page", () => {
    renderWithProviders(<SignupCompleteScreen />);
    screen.getByText(/missing a token/i);
  });

  test("with token prop → form renders", () => {
    renderWithProviders(<SignupCompleteScreen token="abc-token" />);
    expect(document.getElementById("signup-password")).toBeTruthy();
    expect(document.getElementById("signup-confirm-password")).toBeTruthy();
    screen.getByRole("button", { name: "Activate account" });
  });

  test.each<[string, string, string, string]>([
    ["Password < 8 characters", "short", "short", "8 characters"],
    ["mismatch", "validpass1", "differentpass", "do not match"],
  ])("%s → client-side error, no fetch call", async (_name, password, confirm, error) => {
    const fetchMock = stubFetch({});
    renderWithProviders(<SignupCompleteScreen token="abc" />);
    submitPasswords(password, confirm);

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(error);
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("happy path: confirmation instead of redirect, Continue targets loggedInHref", async () => {
    const assignMock = mock((_url: string | URL): void => {});
    const assignOrig = window.location.assign.bind(window.location);
    window.location.assign = assignMock as typeof window.location.assign;
    const fetchMock = stubFetch(confirmed);

    try {
      renderWithProviders(<SignupCompleteScreen token="abc-token" loggedInHref={tenantHome} />);
      submitPasswords();

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/auth/signup-confirm",
          expect.objectContaining({
            method: "POST",
            body: JSON.stringify({ token: "abc-token", password: "validpass1" }),
          }),
        );
        screen.getByText("Your account is active and you're signed in.");
      });

      // No automatic redirect: the form is gone, but nothing navigated us away.
      expect(assignMock).not.toHaveBeenCalled();
      expect(continueHref()).toBe("/acme/");
    } finally {
      window.location.assign = assignOrig;
    }
  });

  test.each<[string, object, string]>([
    [
      "with landing path → login with it as next",
      { ...mfaPending, preauthSetupToken: "setup-token", landingPath: "/acme/start" },
      "/login?next=%2Facme%2Fstart",
    ],
    ["without landing path → bare login", { ...mfaPending, preauthSetupToken: "t" }, "/login"],
  ])("MFA-pending %s", async (_name, body, href) => {
    stubFetch(body);
    renderWithProviders(<SignupCompleteScreen token="abc-token" />);
    submitPasswords();
    await expectContinueHref(href);
  });

  test("mfaSetupRequired → notice without a session, Continue leads to loginHref", async () => {
    stubFetch({ ...mfaPending, preauthSetupToken: "p" });
    renderWithProviders(
      <SignupCompleteScreen token="abc-token" loginHref="/sign-in" loggedInHref={tenantHome} />,
    );
    submitPasswords();

    await waitFor(() => {
      screen.getByText("Your account is active. Sign in to set up two-step verification.");
    });
    expect(continueHref()).toBe("/sign-in");
  });

  const byRole: LoggedInHref = ({ tenantKey, roles }) =>
    roles.includes("SystemAdmin") ? "/a/waitlist-list" : `/${tenantKey}/vehicle-start`;
  const byHandover: LoggedInHref = ({ tenantKey, handover }) =>
    handover !== undefined
      ? `/${tenantKey}/${handover.entityType}/${handover.id}`
      : `/${tenantKey}/`;
  const handover = { entityType: "run", id: "run-1" };

  test.each<[string, object, LoggedInHref, string]>([
    [
      "function receives the roles of the response",
      { user: { ...user, roles: ["Dealer"] }, tenantKey: "acme" },
      byRole,
      "/acme/vehicle-start",
    ],
    [
      "same function, SystemAdmin role → other target",
      { user: { ...user, roles: ["SystemAdmin"] }, tenantKey: "acme" },
      byRole,
      "/a/waitlist-list",
    ],
    [
      "string form stays valid and ignores the roles",
      confirmed,
      "/fixed-landing",
      "/fixed-landing",
    ],
    ["function receives the handover", { ...confirmed, handover }, byHandover, "/acme/run/run-1"],
    [
      "server landingPath takes precedence",
      { ...confirmed, landingPath: "/a/vehicle-create" },
      tenantHome,
      "/a/vehicle-create",
    ],
  ])("loggedInHref: %s", async (_name, body, loggedInHref, href) => {
    stubFetch(body);
    renderWithProviders(<SignupCompleteScreen token="abc-token" loggedInHref={loggedInHref} />);
    submitPasswords();
    await expectContinueHref(href);
  });

  test("without handover → loggedInHref arguments lack the handover key", async () => {
    let receivedArgs:
      | { tenantKey: string; roles: readonly string[]; handover?: unknown }
      | undefined;
    renderWithProviders(
      <SignupCompleteScreen
        token="abc-token"
        loggedInHref={(args) => {
          receivedArgs = args;
          return `/${args.tenantKey}/`;
        }}
      />,
    );
    submitPasswords();

    await expectContinueHref("/acme/");
    expect(receivedArgs).toStrictEqual({ tenantKey: "acme", roles: ["User"] });
  });

  test("server invalid_signup_token → mapped i18n-error in the UI", async () => {
    const reason = "invalid_signup_token";
    stubFetch({ error: { code: reason, details: { reason } } }, 422);
    renderWithProviders(<SignupCompleteScreen token="bad" />);
    submitPasswords();

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/invalid|expired/i);
    });
    // Error path stays on the form — no confirmation, no continue link.
    expect(screen.queryByRole("link", { name: "Continue" })).toBeNull();
    expect(document.getElementById("signup-password")).toBeTruthy();
  });
});
