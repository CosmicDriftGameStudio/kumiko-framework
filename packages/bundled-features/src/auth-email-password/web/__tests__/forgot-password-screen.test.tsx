import { afterAll, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ForgotPasswordScreen } from "../forgot-password-screen.tsx";
import { installFetchMock } from "./fetch-mock.ts";
import { renderWithProviders } from "./test-utils.tsx";

// Tests below replace globalThis.fetch; restore it so later files in the shared DOM run get the real one.
const originalFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
});

installFetchMock();

describe("ForgotPasswordScreen", () => {
  test("rendert title + email-input + submit-button (de)", () => {
    renderWithProviders(<ForgotPasswordScreen />);
    screen.getByText("Reset password");
    screen.getByLabelText(/^Email/);
    screen.getByRole("button", { name: "Request link" });
  });

  test("first=1 shows the set-your-password wording, the same request follows", () => {
    renderWithProviders(<ForgotPasswordScreen firstTime />);
    screen.getByRole("heading", { name: "Set your password" });
    screen.getByText(/link to set your password/i);
    expect(screen.queryByText("Reset password")).toBeNull();
  });

  test("the ?first=1 link from the sign-in page switches the wording without a prop", () => {
    window.history.pushState({}, "", "/forgot-password?first=1");
    try {
      renderWithProviders(<ForgotPasswordScreen />);
      screen.getByRole("heading", { name: "Set your password" });
    } finally {
      window.history.pushState({}, "", "/");
    }
  });

  test("submit calls /api/auth/request-password-reset with the email", async () => {
    const fetchMock = mock(async () => new Response(null, { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<ForgotPasswordScreen />);
    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Request link" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/request-password-reset",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ email: "user@example.com" }),
        }),
      );
    });
  });

  test("after successful submit: success banner + 'Back to login' link", async () => {
    renderWithProviders(<ForgotPasswordScreen />);
    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Request link" }));

    await waitFor(() => {
      screen.getByText("Email sent");
    });
    screen.getByRole("link", { name: /Back to sign in/i });
  });

  test("server 5xx → error banner instead of success state", async () => {
    globalThis.fetch = mock(
      async () => new Response(null, { status: 500 }),
    ) as unknown as typeof fetch;

    renderWithProviders(<ForgotPasswordScreen />);
    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Request link" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("wrong");
    });
    expect(screen.queryByText("Email sent")).toBeNull();
  });

  test("429 with retryAfterSeconds → throttled-request text, not the account-locked text", async () => {
    globalThis.fetch = mock(
      async () =>
        new Response(JSON.stringify({ error: { details: { retryAfterSeconds: 180 } } }), {
          status: 429,
        }),
    ) as unknown as typeof fetch;

    renderWithProviders(<ForgotPasswordScreen />);
    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Request link" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(
        "Too many requests. Try again in 3 minutes.",
      );
    });
  });
});
