import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { LoginScreen } from "../login-screen.tsx";
import {
  type PasskeyLoginCapability,
  PasskeyLoginCapabilityProvider,
  type PasskeyLoginResult,
} from "../passkey-login-capability.tsx";
import { makeSessionApi, renderWithProviders } from "./test-utils.tsx";

const isPasskeySupportedMock = mock<() => boolean>(() => true);
const signInWithPasskeyMock = mock<(options?: unknown) => Promise<PasskeyLoginResult>>(
  async () => ({
    kind: "cancelled",
  }),
);
const capability: PasskeyLoginCapability = {
  isSupported: isPasskeySupportedMock,
  signIn: signInWithPasskeyMock,
};

function renderWithPasskey(
  ui: ReactElement,
  options?: Parameters<typeof renderWithProviders>[1],
): ReturnType<typeof renderWithProviders> {
  return renderWithProviders(
    <PasskeyLoginCapabilityProvider capability={capability}>{ui}</PasskeyLoginCapabilityProvider>,
    options,
  );
}

const PASSKEY_BUTTON = "Sign in with a passkey";

beforeEach(() => {
  isPasskeySupportedMock.mockReset();
  isPasskeySupportedMock.mockImplementation(() => true);
  signInWithPasskeyMock.mockReset();
  signInWithPasskeyMock.mockImplementation(async () => ({ kind: "cancelled" }));
});

describe("LoginScreen without a password login method", () => {
  test("offers only the code way: no password field and no password links", () => {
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
});

describe("LoginScreen passkey", () => {
  test("shows the passkey button only when the server offers it and the browser supports it", () => {
    const { unmount } = renderWithPasskey(<LoginScreen passkey />);
    screen.getByRole("button", { name: PASSKEY_BUTTON });
    unmount();

    isPasskeySupportedMock.mockImplementation(() => false);
    const unsupported = renderWithPasskey(<LoginScreen passkey />);
    expect(screen.queryByRole("button", { name: PASSKEY_BUTTON })).toBeNull();
    unsupported.unmount();

    isPasskeySupportedMock.mockImplementation(() => true);
    renderWithPasskey(<LoginScreen passkey={false} />);
    expect(screen.queryByRole("button", { name: PASSKEY_BUTTON })).toBeNull();
  });

  test("no passkey button without a passkey capability, even if the server offers it", () => {
    renderWithProviders(<LoginScreen passkey />);
    expect(screen.queryByRole("button", { name: PASSKEY_BUTTON })).toBeNull();
  });

  test("the address field carries the webauthn autofill token", () => {
    renderWithPasskey(<LoginScreen passkey />);
    expect(screen.getByLabelText(/^Email/).getAttribute("autocomplete")).toBe("username webauthn");
  });

  test("the button signs in with a passkey and refreshes the session on success", async () => {
    signInWithPasskeyMock.mockImplementation(async () => ({
      kind: "success",
      data: { token: "t", user: { id: "u1", tenantId: "t1", roles: [] } },
    }));
    const session = makeSessionApi({ status: "unauthenticated", user: null });
    renderWithPasskey(<LoginScreen passkey />, { session });

    fireEvent.click(screen.getByRole("button", { name: PASSKEY_BUTTON }));

    await waitFor(() => expect(session.refresh).toHaveBeenCalledTimes(1));
    expect(signInWithPasskeyMock).toHaveBeenCalledTimes(1);
  });

  test("a dismissed prompt is no error", async () => {
    renderWithPasskey(<LoginScreen passkey />);

    fireEvent.click(screen.getByRole("button", { name: PASSKEY_BUTTON }));

    await waitFor(() => expect(signInWithPasskeyMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("a failed passkey sign-in shows the passkey error", async () => {
    signInWithPasskeyMock.mockImplementation(async () => ({
      kind: "failure",
      error: { reason: "passkey_login_failed" },
    }));
    renderWithPasskey(<LoginScreen passkey />);

    fireEvent.click(screen.getByRole("button", { name: PASSKEY_BUTTON }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Passkey sign-in failed."),
    );
  });
});

describe("LoginScreen code way next to the password", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("the passkey button stays on the address step and is gone once the code was sent", async () => {
    globalThis.fetch = mock(async () =>
      Response.json({ requestId: "request-id-1" }),
    ) as unknown as typeof fetch;
    renderWithPasskey(<LoginScreen loginMethods={["password", "code"]} passkey />);
    screen.getByRole("button", { name: PASSKEY_BUTTON });

    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in code" }));
    screen.getByRole("button", { name: PASSKEY_BUTTON });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));

    await screen.findByLabelText(/^Code/);
    expect(screen.queryByRole("button", { name: PASSKEY_BUTTON })).toBeNull();
  });
});
