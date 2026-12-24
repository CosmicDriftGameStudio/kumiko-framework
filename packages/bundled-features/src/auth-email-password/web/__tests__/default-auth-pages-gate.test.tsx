import { describe, expect, test } from "bun:test";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { screen } from "@testing-library/react";
import { DefaultAuthPagesGate, makeDefaultAuthPagesGate } from "../default-auth-pages-gate.tsx";
import { installFetchMock } from "./fetch-mock.ts";
import {
  hrefOfLink,
  openAddress,
  renderWithProviders,
  setCsrfCookie,
  signedOutSession,
} from "./test-utils.tsx";

installFetchMock();

type RenderAtOptions = {
  readonly Gate?: typeof DefaultAuthPagesGate;
  readonly basePath?: string;
  readonly dispatcher?: Dispatcher;
};

function renderAt(
  address: string,
  { Gate = DefaultAuthPagesGate, ...options }: RenderAtOptions = {},
): void {
  openAddress(address);
  renderWithProviders(
    <Gate>
      <div data-testid="app">APP</div>
    </Gate>,
    { session: signedOutSession(), ...options },
  );
}

const customPath = makeDefaultAuthPagesGate({ paths: { resetPassword: "/de/passwort-neu" } });
const localePath = makeDefaultAuthPagesGate({
  paths: { resetPassword: (locale) => `/${locale}/reset` },
});

describe("addresses with a framework screen", () => {
  test.each<[string, string, RenderAtOptions]>([
    ["/forgot-password", "/forgot-password", {}],
    ["/unlock-account without a token", "/unlock-account", {}],
    ["a page below the app's base path", "/admin/forgot-password", { basePath: "/admin" }],
    ["/signup without a dispatcher", "/signup", {}],
    ["/signup/ with a trailing slash", "/signup/", {}],
  ])("%s asks for the email", (_case, address, options) => {
    renderAt(address, options);
    expect(screen.queryByTestId("app")).toBeNull();
    screen.getByLabelText(/^Email/);
  });

  test("/unlock-account with a token confirms instead of asking for the email", () => {
    renderAt("/unlock-account?token=abc");
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
    expect(screen.queryByTestId("app")).toBeNull();
  });

  test.each<[string, RenderAtOptions]>([
    ["/verify-email?token=abc", {}],
    ["/signup/complete?token=abc", {}],
    ["/invite/accept?token=abc", {}],
    ["/admin/unlock-account?token=abc", { basePath: "/admin" }],
    ["/de/passwort-neu?token=abc", { Gate: customPath }],
    ["/en/reset?token=abc", { Gate: localePath }],
  ])("%s hides the app", (address, options) => {
    renderAt(address, options);
    expect(screen.queryByTestId("app")).toBeNull();
  });

  test("/signup/complete keeps the mail-link screen despite a stale session cookie", () => {
    setCsrfCookie("stale");
    renderAt("/signup/complete?token=abc");
    expect(screen.queryByTestId("app")).toBeNull();
  });

  test("the login link points under the app base path", () => {
    renderAt("/app/forgot-password", { basePath: "/app" });
    expect(hrefOfLink(/sign in|back to/i)).toBe("/app/login");
  });
});

describe("addresses that stay with the app", () => {
  test.each<[string, string, RenderAtOptions]>([
    ["other paths", "/dashboard", {}],
    ["/reset-password without a token", "/reset-password", {}],
    ["an auth path outside the app's base path", "/forgot-password", { basePath: "/admin" }],
    ["the default path once a custom one is set", "/reset-password?token=a", { Gate: customPath }],
  ])("%s", (_case, address, options) => {
    renderAt(address, options);
    screen.getByTestId("app");
  });

  test.each(["/signup", "/signup/"])("%s with a session cookie", (address) => {
    setCsrfCookie("x");
    renderAt(address);
    screen.getByTestId("app");
  });
});

describe("/signup asks the server for the registration status", () => {
  test("open → the form", async () => {
    const query = async () => ({ isSuccess: true, data: { enabled: true } }) as const;
    renderAt("/signup", { dispatcher: createMockDispatcher({ query }) });
    await screen.findByLabelText(/^Email/);
    expect(screen.queryByTestId("app")).toBeNull();
  });

  test("no such query on the server → the app", async () => {
    const error = {
      code: "not_found",
      httpStatus: 404,
      i18nKey: "errors.notFound",
      message: "unknown query",
    };
    const query = async () => ({ isSuccess: false, error }) as const;
    renderAt("/signup", { dispatcher: createMockDispatcher({ query }) });
    await screen.findByTestId("app");
  });
});
