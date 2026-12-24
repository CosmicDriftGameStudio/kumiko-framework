import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { SignupScreen } from "../signup-screen.tsx";
import { renderWithProviders } from "./test-utils.tsx";

const realFetch = globalThis.fetch;

beforeEach(() => {
  globalThis.fetch = mock(
    async () => new Response(null, { status: 200 }),
  ) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

function fillEmail(value: string): void {
  fireEvent.change(document.getElementById("signup-email") as HTMLInputElement, {
    target: { value },
  });
}

describe("SignupScreen", () => {
  test("rendert title + email-input + submit-button (de)", () => {
    renderWithProviders(<SignupScreen />);
    screen.getByText("Create account");
    expect(document.getElementById("signup-email")).toBeTruthy();
    screen.getByRole("button", { name: "Send activation link" });
  });

  test("submit calls /api/auth/signup-request with the email", async () => {
    const fetchMock = mock(async () => new Response(null, { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<SignupScreen />);
    fillEmail("new@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send activation link" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/signup-request",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ email: "new@example.com" }),
        }),
      );
    });
  });

  test("after successful submit: success banner + Resend", async () => {
    renderWithProviders(<SignupScreen />);
    fillEmail("new@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send activation link" }));

    await waitFor(() => {
      screen.getByText("Email sent");
    });
    screen.getByRole("button", { name: /Send email again/i });
  });

  test("a failed resend shows the error and leaves the button usable", async () => {
    renderWithProviders(<SignupScreen />);
    fillEmail("new@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send activation link" }));
    const resend = await screen.findByRole("button", { name: /Send email again/i });

    globalThis.fetch = mock(
      async () => new Response(null, { status: 500 }),
    ) as unknown as typeof fetch;
    fireEvent.click(resend);

    expect((await screen.findByRole("alert")).textContent).toContain("wrong");
    await waitFor(() => expect((resend as HTMLButtonElement).disabled).toBe(false));
  });

  test("rate_limited with retryAfterSeconds → interpolated minutes", async () => {
    const errBody = JSON.stringify({
      error: { code: "rate_limited", details: { retryAfterSeconds: 120 } },
    });
    globalThis.fetch = mock(
      async () => new Response(errBody, { status: 429 }),
    ) as unknown as typeof fetch;

    renderWithProviders(<SignupScreen />);
    fillEmail("new@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send activation link" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/2/);
    });
    expect(screen.queryByText("Email sent")).toBeNull();
  });

  test("server 5xx → error banner instead of Success state", async () => {
    globalThis.fetch = mock(
      async () => new Response(null, { status: 500 }),
    ) as unknown as typeof fetch;

    renderWithProviders(<SignupScreen />);
    fillEmail("new@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send activation link" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("wrong");
    });
    expect(screen.queryByText("Email sent")).toBeNull();
  });
});

describe("SignupScreen registration status", () => {
  function statusDispatcher(enabled: boolean): Dispatcher {
    return createMockDispatcher({ query: async () => ({ isSuccess: true, data: { enabled } }) });
  }

  test("enabled: the form shows", async () => {
    renderWithProviders(<SignupScreen />, { dispatcher: statusDispatcher(true) });
    await screen.findByRole("button", { name: "Send activation link" });
  });

  test("disabled: closed notice and login link, no form, nothing is sent", async () => {
    const fetchMock = mock(async () => new Response(null, { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    renderWithProviders(<SignupScreen />, { dispatcher: statusDispatcher(false) });
    await screen.findByText("Sign-up is currently by invitation only.");
    expect(document.getElementById("signup-email")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send activation link" })).toBeNull();
    screen.getByText("Already have an account?");
    screen.getByRole("link", { name: "Sign in" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("SignupScreen in a passwordless app", () => {
  function passwordlessDispatcher() {
    return createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { passwordReset: false, accountUnlock: false, loginMethods: ["code"] },
      }),
    });
  }

  test("talks about confirming the account, not about a password", async () => {
    renderWithProviders(<SignupScreen />, { dispatcher: passwordlessDispatcher() });

    await screen.findByText("Enter your email. We'll send you a link to confirm your account.");
    expect(screen.queryByText(/password/i)).toBeNull();

    fillEmail("new@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send activation link" }));

    const notice = await screen.findByText(/We've sent a link to/);
    expect(notice.textContent).toBe(
      "We've sent a link to new@example.com. Click it to confirm your account and sign in.",
    );
  });
});

describe("SignupScreen marketing consent", () => {
  function consentDispatcher(withConsent: boolean, labelKey = "auth.signup.marketingConsent") {
    return createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          enabled: true,
          ...(withConsent && { marketingConsent: { labelKey } }),
        },
      }),
    });
  }

  test("without the option there is no checkbox", async () => {
    renderWithProviders(<SignupScreen />, { dispatcher: consentDispatcher(false) });
    await screen.findByRole("button", { name: "Send activation link" });
    expect(document.getElementById("signup-marketing-consent")).toBeNull();
  });

  test("the checkbox shows the text of the server's labelKey", async () => {
    renderWithProviders(<SignupScreen />, {
      dispatcher: consentDispatcher(true, "shop.signup.promoConsent"),
    });
    await screen.findByText("shop.signup.promoConsent");
  });

  test("with the option the checkbox shows unticked and a tick is sent with source web", async () => {
    const fetchMock = mock(async () => new Response(null, { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    renderWithProviders(<SignupScreen />, { dispatcher: consentDispatcher(true) });
    await screen.findByText("Tips and offers by email (optional, unsubscribe any time)");
    const box = document.getElementById("signup-marketing-consent") as HTMLElement;
    expect(box.getAttribute("aria-checked")).toBe("false");

    fillEmail("new@example.com");
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Send activation link" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/signup-request",
        expect.objectContaining({
          body: JSON.stringify({ email: "new@example.com", marketingConsent: true, source: "web" }),
          // The locale the form is shown in travels as the header the consent proof is stored from.
          headers: expect.objectContaining({ "X-Locale": expect.any(String) }),
        }),
      );
    });
  });
});
