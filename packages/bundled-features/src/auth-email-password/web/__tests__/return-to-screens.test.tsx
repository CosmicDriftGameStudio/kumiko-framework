import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ForgotPasswordScreen } from "../forgot-password-screen.tsx";
import { LoginScreen } from "../login-screen.tsx";
import { ResetPasswordScreen } from "../reset-password-screen.tsx";
import { SignupCompleteScreen } from "../signup-complete-screen.tsx";
import { SignupScreen } from "../signup-screen.tsx";
import { installFetchMock } from "./fetch-mock.ts";
import { renderWithProviders } from "./test-utils.tsx";

const originalFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
});
installFetchMock();

function openPage(search: string): void {
  window.history.replaceState(null, "", `http://localhost/page${search}`);
}

function stubFetch(response: () => Response) {
  const fetchMock = mock(async () => response());
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function lastRequestBody(fetchMock: ReturnType<typeof stubFetch>): unknown {
  const call = fetchMock.mock.calls.at(-1) as unknown as [string, { body: string }] | undefined;
  return JSON.parse(call?.[1].body ?? "null");
}

afterEach(() => {
  openPage("");
});

const ok = () => new Response(null, { status: 200 });

function type(label: RegExp, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function linkHref(name?: string | RegExp): string | null {
  return screen.getByRole("link", name === undefined ? {} : { name }).getAttribute("href");
}

describe("ForgotPasswordScreen returnTo", () => {
  const email = "user@example.com";

  test.each<[string, string, object]>([
    ["sends a safe", "?returnTo=%2Fa%2Fsettings", { email, returnTo: "/a/settings" }],
    ["does not send an unsafe", "?returnTo=%2F%2Fevil.example", { email }],
  ])("%s returnTo from the page URL with the request", async (_name, search, sent) => {
    openPage(search);
    const fetchMock = stubFetch(ok);

    renderWithProviders(<ForgotPasswordScreen />);
    type(/^Email/, email);
    fireEvent.click(screen.getByRole("button", { name: "Request link" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(lastRequestBody(fetchMock)).toEqual(sent);
  });
});

describe("SignupScreen returnTo", () => {
  test("sends a safe returnTo from the page URL with the request", async () => {
    openPage("?returnTo=%2Fa%2Fstart");
    const fetchMock = stubFetch(ok);

    renderWithProviders(<SignupScreen />);
    type(/^Email/, "new@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Send|Sign up|Continue|Create|Register/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(lastRequestBody(fetchMock)).toEqual({ email: "new@example.com", returnTo: "/a/start" });
  });
});

describe("ResetPasswordScreen returnTo", () => {
  test.each<[string, string, string]>([
    ["a safe returnTo rides as next", "?returnTo=%2Fa%2Fsettings", "/login?next=%2Fa%2Fsettings"],
    ["an unsafe returnTo leaves it plain", "?returnTo=https%3A%2F%2Fevil.example", "/login"],
  ])("login link after success: %s", async (_name, search, href) => {
    openPage(search);
    stubFetch(ok);

    renderWithProviders(<ResetPasswordScreen token="url-independent-token" />);
    type(/^New password/, "validpass1");
    type(/^Confirm password/, "validpass1");
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));

    await waitFor(() => screen.getByText("Password set"));
    expect(linkHref()).toBe(href);
  });
});

describe("SignupCompleteScreen returnTo", () => {
  const user = { id: "u1", tenantId: "t1", roles: ["User"] };
  const jsonResponse = (extra: object) => () =>
    new Response(JSON.stringify({ user, tenantKey: "acme", ...extra }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  const landing = { landingPath: "/acme/start" };
  const handover = { handover: { entityType: "run", id: "run-1" } };
  type LoggedInHref = Parameters<typeof SignupCompleteScreen>[0]["loggedInHref"];
  const toHandover: LoggedInHref = (args) =>
    args.handover !== undefined
      ? `/${args.tenantKey}/${args.handover.entityType}/${args.handover.id}`
      : "/";

  test.each<[string, string, object, LoggedInHref, string]>([
    ["a safe returnTo beats landingPath", "%2Fa%2Fstart", landing, undefined, "/a/start"],
    ["a handover beats returnTo", "%2Fa%2Fstart", handover, toHandover, "/acme/run/run-1"],
    ["unsafe returnTo → landingPath", "%2F%2Fevil.example", landing, undefined, "/acme/start"],
  ])("%s", async (_name, returnTo, extra, loggedInHref, href) => {
    openPage(`?returnTo=${returnTo}`);
    stubFetch(jsonResponse(extra));

    renderWithProviders(<SignupCompleteScreen token="abc-token" loggedInHref={loggedInHref} />);
    for (const id of ["signup-password", "signup-confirm-password"]) {
      fireEvent.change(document.getElementById(id) as HTMLInputElement, {
        target: { value: "validpass1" },
      });
    }
    fireEvent.click(screen.getByRole("button", { name: "Activate account" }));
    await waitFor(() => screen.getByRole("link", { name: "Continue" }));

    expect(linkHref("Continue")).toBe(href);
  });
});

describe("LoginScreen returnTo", () => {
  function openLogin(next: string): void {
    openPage(`?next=${next}`);
    renderWithProviders(<LoginScreen forgotPasswordHref="/forgot-password" signupHref="/signup" />);
  }

  test("a safe next rides along on the forgot-password and signup links", () => {
    openLogin("%2Fa%2Fsettings");
    expect(linkHref(/Forgot password/i)).toBe("/forgot-password?returnTo=%2Fa%2Fsettings");
    expect(linkHref("Create account")).toBe("/signup?returnTo=%2Fa%2Fsettings");
  });

  test("an unsafe next is not passed on", () => {
    openLogin("%2F%2Fevil.example");
    expect(linkHref(/Forgot password/i)).toBe("/forgot-password");
  });
});
