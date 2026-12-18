import { afterAll, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { VerifyEmailScreen } from "../verify-email-screen.tsx";
import { installFetchMock } from "./fetch-mock.ts";
import { renderWithProviders } from "./test-utils.tsx";

// Tests below replace globalThis.fetch; restore it so later files in the shared DOM run get the real one.
const originalFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
});

installFetchMock();

describe("VerifyEmailScreen", () => {
  test("without a token → missing-token page", () => {
    renderWithProviders(<VerifyEmailScreen />);
    screen.getByText(/missing a token/i);
  });

  test("with a token + 200 → success state after auto-submit", async () => {
    const fetchMock = mock(async () => new Response(null, { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<VerifyEmailScreen token="t-abc" />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/verify-email",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ token: "t-abc" }),
        }),
      );
      screen.getByText("Email verified");
    });
  });

  test("with a token + 422 → error state", async () => {
    const errBody = JSON.stringify({
      error: {
        code: "invalid_verification_token",
        details: { reason: "invalid_verification_token" },
      },
    });
    globalThis.fetch = mock(
      async () => new Response(errBody, { status: 422 }),
    ) as unknown as typeof fetch;

    renderWithProviders(<VerifyEmailScreen token="bad" />);

    await waitFor(() => {
      screen.getByText("Verification failed");
    });
  });

  describe("with the link that moves the account to a new address", () => {
    const TOKEN = "email-change.abc";
    const respond = (status: number, body: unknown) => {
      const fetchMock = mock(async () => new Response(JSON.stringify(body), { status }));
      globalThis.fetch = fetchMock as unknown as typeof fetch;
      return fetchMock;
    };

    test("signed in → the new address applies", async () => {
      const fetchMock = respond(200, { isSuccess: true, data: { kind: "email-changed" } });
      renderWithProviders(<VerifyEmailScreen token={TOKEN} />);
      await screen.findByText("Your new email address applies");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/write",
        expect.objectContaining({
          body: JSON.stringify({
            type: "auth-email-password:write:confirm-email-change",
            payload: { token: TOKEN },
          }),
        }),
      );
    });

    test("signed out → sign in first, then back to this link", async () => {
      respond(401, { error: { code: "missing_token" } });
      window.history.replaceState(null, "", `/a/verify-email?token=${TOKEN}`);
      renderWithProviders(<VerifyEmailScreen loginHref="/a/login" />);
      const signIn = await screen.findByRole("link", { name: "Sign in" });
      expect(window.location.search).toBe("");
      const target = new URL(signIn.getAttribute("href") ?? "", "https://app.example");
      expect(target.pathname).toBe("/a/login");
      expect(target.searchParams.get("next")).toBe(`/a/verify-email?token=${TOKEN}`);
    });

    test("used, expired or of another account → how to get a new link", async () => {
      respond(422, { isSuccess: false, error: { code: "unprocessable" } });
      renderWithProviders(<VerifyEmailScreen token={TOKEN} />);
      await screen.findByText("Email address not changed");
    });

    test("a dropped connection offers another attempt with the same link", async () => {
      let calls = 0;
      const fetchMock = mock(async () => {
        calls += 1;
        if (calls === 1) throw new TypeError("network down");
        return new Response(JSON.stringify({ isSuccess: true, data: { kind: "email-changed" } }), {
          status: 200,
        });
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      renderWithProviders(<VerifyEmailScreen token={TOKEN} />);
      await screen.findByText("Email address not confirmed yet");
      expect(screen.queryByText("Email address not changed")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Try again" }));

      await screen.findByText("Your new email address applies");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
