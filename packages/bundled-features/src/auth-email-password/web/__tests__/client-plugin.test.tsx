// emailPasswordClient() and the frames it puts around the auth cards and the app.

import { describe, expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { ToastProvider } from "@cosmicdrift/kumiko-renderer/web";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { AuthCard, AuthShellProvider } from "../auth-form-primitives.tsx";
import { ForgotPasswordScreen } from "../forgot-password-screen.tsx";
import { LoginScreen } from "../login-screen.tsx";
import { rememberWelcomeToast, WelcomeToastProvider } from "../welcome-toast.tsx";
import { installFetchMock } from "./fetch-mock.ts";
import { openAddress, renderWithProviders } from "./test-utils.tsx";

installFetchMock();

// mock.module is process-wide in bun, so a stub would replace the gate for every
// DOM test file in the same run; the spy records and delegates to the real module.
const realAuthGate = { ...(await import("../auth-gate.tsx")) };
const makeSessionAuthGate = mock(realAuthGate.makeSessionAuthGate);
mockModuleForFile(fileURLToPath(new URL("../auth-gate.tsx", import.meta.url)), realAuthGate, {
  makeSessionAuthGate,
});
const { emailPasswordClient } = await import("../client-plugin.ts");

const CustomMfaSetup = () => null;

const AppForgotGate = ({ children }: { readonly children: ReactNode }) =>
  window.location.pathname === "/forgot-password" ? <p>APP FORGOT</p> : children;

describe("emailPasswordClient", () => {
  test("hands mfaSetupScreen to the session gate", () => {
    makeSessionAuthGate.mockClear();

    emailPasswordClient({ mfaSetupScreen: CustomMfaSetup });

    expect(makeSessionAuthGate).toHaveBeenCalledTimes(1);
    expect(makeSessionAuthGate.mock.calls[0]?.[0]?.mfaSetupScreen).toBe(CustomMfaSetup);
  });

  test("authShell mounts one provider that wraps the auth cards", () => {
    const { providers } = emailPasswordClient({
      authShell: (card) => <div data-testid="brand-shell">{card}</div>,
    });
    expect(providers).toHaveLength(2);
    const Provider = providers[1];
    if (!Provider) throw new Error("expected a provider");
    renderWithProviders(
      <Provider>
        <ForgotPasswordScreen />
      </Provider>,
    );
    screen.getByTestId("brand-shell");
  });

  test("without authShell only the welcome toast provider is mounted", () => {
    expect(emailPasswordClient().providers).toHaveLength(1);
  });

  test("defaultAuthPages: false drops the gate of the default pages", () => {
    expect(emailPasswordClient({ defaultAuthPages: false }).gates).toHaveLength(1);
    expect(emailPasswordClient().gates).toHaveLength(2);
    expect(emailPasswordClient({ defaultAuthPages: { paths: {} } }).gates).toHaveLength(2);
  });

  test("an app gate listed before it wins on the same path", () => {
    openAddress("/forgot-password");
    const [DefaultPages, SessionGate] = emailPasswordClient().gates;
    if (!DefaultPages || !SessionGate) throw new Error("expected two gates");
    render(
      <AppForgotGate>
        <DefaultPages>
          <SessionGate>APP</SessionGate>
        </DefaultPages>
      </AppForgotGate>,
    );
    screen.getByText("APP FORGOT");
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
  });
});

describe("AuthCard", () => {
  const FULLSCREEN = ".min-h-screen";
  const content = <div data-testid="body">body</div>;
  const renderCard = (props: Omit<Parameters<typeof AuthCard>[0], "children"> = {}) =>
    renderWithProviders(
      <AuthCard title="Login" {...props}>
        {content}
      </AuthCard>,
    ).container;

  test("without an app shell it fills the screen", () => {
    const container = renderCard();
    expect(container.querySelector(FULLSCREEN)).not.toBeNull();
    expect(container.querySelector(".max-w-sm")).not.toBeNull();
    screen.getByTestId("body");
  });

  test("an app shell replaces the fullscreen wrapper and keeps the card", () => {
    const { container } = renderWithProviders(
      <AuthShellProvider shell={(card) => <div data-testid="apex-chrome">{card}</div>}>
        <AuthCard title="Login">{content}</AuthCard>
      </AuthShellProvider>,
    );
    screen.getByTestId("apex-chrome");
    expect(container.querySelector(FULLSCREEN)).toBeNull();
    expect(container.querySelector(".max-w-sm")).not.toBeNull();
    screen.getByTestId("body");
  });

  test("className, headerClassName, titleClassName, bodyClassName land on their elements", () => {
    const container = renderCard({
      className: "card-x",
      headerClassName: "header-x",
      titleClassName: "title-x",
      bodyClassName: "body-x",
    });
    expect(container.querySelector(".card-x")?.className).toContain("max-w-sm");
    expect(container.querySelector(".header-x h1.title-x")).not.toBeNull();
    expect(container.querySelector(".card-x .body-x [data-testid=body]")).not.toBeNull();
  });

  test("bodyClassName is tailwind-merged over the default padding", () => {
    renderCard({ bodyClassName: "pt-2 pb-4" });
    expect(screen.getByTestId("body").parentElement?.className).toBe(
      "p-6 flex flex-col gap-4 pt-2 pb-4",
    );
  });

  test("LoginScreen renders the default body wrapper exactly once", () => {
    const { container } = renderWithProviders(<LoginScreen />);
    expect(container.querySelectorAll(".p-6.pt-0.flex.flex-col.gap-4").length).toBe(1);
  });
});

describe("WelcomeToastProvider", () => {
  const WELCOME = "Welcome! Your account is active.";
  const mountWelcome = () =>
    renderWithProviders(
      <ToastProvider>
        <WelcomeToastProvider>app</WelcomeToastProvider>
      </ToastProvider>,
    );

  test("a remembered activation shows the welcome once after the page load", async () => {
    rememberWelcomeToast();
    mountWelcome();
    await screen.findByText(WELCOME);
    expect(window.sessionStorage.length).toBe(0);
  });

  test("without a remembered activation nothing is shown", () => {
    mountWelcome();
    expect(screen.queryByText(WELCOME)).toBeNull();
  });
});
