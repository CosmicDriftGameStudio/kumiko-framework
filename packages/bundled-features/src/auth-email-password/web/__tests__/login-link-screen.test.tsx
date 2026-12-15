import { afterAll, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { LoginLinkScreen } from "../login-link-screen.tsx";
import { installFetchMock } from "./fetch-mock.ts";
import { renderWithProviders } from "./test-utils.tsx";

const originalFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
});

installFetchMock();

function deadLinkFetch() {
  const fetchMock = mock(
    async () =>
      new Response(JSON.stringify({ error: { details: { reason: "invalid_login_link" } } }), {
        status: 422,
      }),
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function exchangeCalls(fetchMock: ReturnType<typeof deadLinkFetch>): number {
  return fetchMock.mock.calls.filter(
    (call) => (call as unknown[])[0] === "/api/auth/session-exchange",
  ).length;
}

describe("LoginLinkScreen", () => {
  test("opening the page does not use the link", async () => {
    const fetchMock = deadLinkFetch();

    renderWithProviders(
      <StrictMode>
        <LoginLinkScreen token="one-time" />
      </StrictMode>,
    );
    await screen.findByRole("button", { name: "Sign in" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("one click is one call, a double click included", async () => {
    const fetchMock = deadLinkFetch();

    renderWithProviders(<LoginLinkScreen token="one-time" />);
    const button = await screen.findByRole("button", { name: "Sign in" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => screen.getByText("This link is no longer valid"));

    expect(exchangeCalls(fetchMock)).toBe(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/session-exchange",
      expect.objectContaining({
        body: JSON.stringify({ method: "login-link", payload: { token: "one-time" } }),
      }),
    );
  });

  test("a dead token after the click falls back to the form that requests a new link", async () => {
    deadLinkFetch();

    renderWithProviders(<LoginLinkScreen token="dead" />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));

    await waitFor(() => screen.getByText("This link is no longer valid"));
    screen.getByRole("button", { name: "Send new link" });
  });

  test("an empty token shows the form without any request", () => {
    const fetchMock = deadLinkFetch();

    renderWithProviders(<LoginLinkScreen token="" />);

    screen.getByText("This link is no longer valid");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
