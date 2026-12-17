import { afterAll, afterEach, describe, expect, mock, spyOn, test } from "bun:test";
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

const INFO_ROUTE = "/api/auth/login-link-info";

// The info route answers with `info` (or is down when null); the exchange fails like a dead link.
function linkFetch(info: unknown) {
  const fetchMock = mock(async (url: string) => {
    if (url === INFO_ROUTE) {
      return info === null
        ? new Response("{}", { status: 404 })
        : new Response(JSON.stringify({ isSuccess: true, data: info }));
    }
    if (url === "/api/auth/request-login-link") return new Response(null, { status: 200 });
    return new Response(JSON.stringify({ error: { details: { reason: "invalid_login_link" } } }), {
      status: 422,
    });
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function deadLinkFetch() {
  return linkFetch(null);
}

// The button is disabled while the link lookup is running.
async function enabledSignInButton(): Promise<HTMLElement> {
  return waitFor(() => {
    const button = screen.getByRole("button", { name: "Sign in" });
    expect(button.hasAttribute("disabled")).toBe(false);
    return button;
  });
}

function callsOtherThanInfo(fetchMock: ReturnType<typeof linkFetch>): number {
  return fetchMock.mock.calls.filter((call) => (call as unknown[])[0] !== INFO_ROUTE).length;
}

function exchangeCalls(fetchMock: ReturnType<typeof linkFetch>): number {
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

    expect(callsOtherThanInfo(fetchMock)).toBe(0);
  });

  test("one click is one call, a double click included", async () => {
    const fetchMock = deadLinkFetch();

    renderWithProviders(<LoginLinkScreen token="one-time" />);
    const button = await enabledSignInButton();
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
    fireEvent.click(await enabledSignInButton());

    await waitFor(() => screen.getByText("This link is no longer valid"));
    screen.getByRole("button", { name: "Send new link" });
  });

  test("an empty token shows the form without any request", () => {
    const fetchMock = deadLinkFetch();

    renderWithProviders(<LoginLinkScreen token="" />);

    screen.getByText("Sign in by email");
    screen.getByRole("button", { name: "Send link" });
    expect(screen.queryByText("This link is no longer valid")).toBeNull();
    expect(callsOtherThanInfo(fetchMock)).toBe(0);
  });
});

describe("LoginLinkScreen with the link peek", () => {
  const validInfo = {
    isSuccess: true,
    data: {
      state: "valid",
      appName: "Acme Cars",
      accountName: "Northside Motors",
      expiresAt: "2027-01-10T20:00:00Z",
      reasonKey: "auth.loginLink.reason",
    },
  } as const;
  const endedInfo = {
    isSuccess: true,
    data: {
      state: "expired",
      appName: "Acme Cars",
      maskedEmail: "d***@a***.es",
      reasonKey: "auth.loginLink.reason",
    },
  } as const;

  test("a live link names the app and the account and offers one password-free button, without using the link", async () => {
    const fetchMock = linkFetch(validInfo.data);
    renderWithProviders(<LoginLinkScreen token="live" />);

    await screen.findByText("Acme Cars");
    screen.getByText("You are signing in as Northside Motors");
    screen.getByText("You opened the sign-in link from your email.");
    screen.getByText("No password needed");
    expect(screen.getByText(/The link works once, until/).textContent).toContain("until");
    expect(screen.getAllByRole("button", { name: "Sign in" })).toHaveLength(1);
    expect(callsOtherThanInfo(fetchMock)).toBe(0);
  });

  test("an ended link says so and sends a new one to the masked address without typing", async () => {
    const fetchMock = linkFetch(endedInfo.data);
    renderWithProviders(<LoginLinkScreen token="ended" />);

    fireEvent.click(await screen.findByRole("button", { name: "Email me a new link" }));

    await screen.findByText("We sent it to d***@a***.es; check your spam folder too.");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/request-login-link",
      expect.objectContaining({ body: JSON.stringify({ token: "ended" }) }),
    );
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
  });

  test("an ended link without a mask keeps the old form that asks for the address", async () => {
    linkFetch({ state: "expired", reasonKey: "auth.loginLink.reason" });
    renderWithProviders(<LoginLinkScreen token="gone" />);

    await screen.findByLabelText(/^Email/);
    screen.getByRole("button", { name: "Send new link" });
  });
});

describe("LoginLinkScreen when the link peek fails", () => {
  const failures: ReadonlyArray<readonly [string, () => Promise<Response>]> = [
    ["404", async () => new Response("{}", { status: 404 })],
    ["429", async () => new Response("{}", { status: 429 })],
    ["500", async () => new Response("{}", { status: 500 })],
    [
      "a network error",
      async () => {
        throw new TypeError("network down");
      },
    ],
  ];

  for (const [name, answerInfo] of failures) {
    test(`${name} leaves the plain sign-in button, and the click redeems the link`, async () => {
      const fetchMock = mock(async (url: string) =>
        url === INFO_ROUTE
          ? answerInfo()
          : new Response(JSON.stringify({ error: { details: { reason: "invalid_login_link" } } }), {
              status: 422,
            }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      renderWithProviders(<LoginLinkScreen token="one-time" />);
      fireEvent.click(await enabledSignInButton());

      await waitFor(() => screen.getByText("This link is no longer valid"));
      expect(exchangeCalls(fetchMock)).toBe(1);
    });
  }

  test("a lookup that never answers is cut off after 5 seconds and leaves the plain sign-in button", async () => {
    const lookupDeadline = new AbortController();
    const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(lookupDeadline.signal);
    try {
      const fetchMock = mock((url: string, init?: RequestInit) => {
        if (url !== INFO_ROUTE) {
          return Promise.resolve(
            new Response(JSON.stringify({ error: { details: { reason: "invalid_login_link" } } }), {
              status: 422,
            }),
          );
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("timed out", "TimeoutError")),
          );
        });
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      renderWithProviders(<LoginLinkScreen token="one-time" />);
      expect(screen.getByRole("button", { name: "Sign in" }).hasAttribute("disabled")).toBe(true);

      lookupDeadline.abort();
      fireEvent.click(await enabledSignInButton());

      await waitFor(() => screen.getByText("This link is no longer valid"));
      expect(timeout).toHaveBeenCalledWith(5000);
      expect(exchangeCalls(fetchMock)).toBe(1);
    } finally {
      timeout.mockRestore();
    }
  });
});

describe("LoginLinkScreen prefilled from its own URL", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  function openAt(url: string): void {
    window.history.replaceState(null, "", url);
  }

  function emailField(): HTMLInputElement {
    return screen.getByLabelText(/email/i) as HTMLInputElement;
  }

  function requestBodies(fetchMock: ReturnType<typeof linkFetch>): unknown[] {
    return fetchMock.mock.calls
      .filter((call) => (call as unknown[])[0] === "/api/auth/request-login-link")
      .map((call) => JSON.parse(((call as unknown[])[1] as { body: string }).body));
  }

  test("the fragment fills the field and nothing is sent until the click", async () => {
    const fetchMock = deadLinkFetch();
    openAt("/login/link#email=dealer%40example.com");

    renderWithProviders(<LoginLinkScreen token="" />);

    expect(emailField().value).toBe("dealer@example.com");
    expect(callsOtherThanInfo(fetchMock)).toBe(0);
  });

  test("the query is the fallback, the fragment wins when both are there", () => {
    deadLinkFetch();
    openAt("/login/link?email=query%40example.com");
    const first = renderWithProviders(<LoginLinkScreen token="" />);
    expect(emailField().value).toBe("query@example.com");
    first.unmount();

    openAt("/login/link?email=query%40example.com#email=fragment%40example.com");
    renderWithProviders(<LoginLinkScreen token="" />);
    expect(emailField().value).toBe("fragment@example.com");
  });

  test("an unencoded plus survives", () => {
    deadLinkFetch();
    openAt("/login/link#email=dealer+offers@example.com");

    renderWithProviders(<LoginLinkScreen token="" />);

    expect(emailField().value).toBe("dealer+offers@example.com");
  });

  test("an invalid or overlong address leaves the field empty", () => {
    deadLinkFetch();
    openAt("/login/link#email=not-an-address");
    const first = renderWithProviders(<LoginLinkScreen token="" />);
    expect(emailField().value).toBe("");
    first.unmount();

    openAt(`/login/link#email=${"a".repeat(250)}%40example.com`);
    renderWithProviders(<LoginLinkScreen token="" />);
    expect(emailField().value).toBe("");
  });

  test("the field stays editable", () => {
    deadLinkFetch();
    openAt("/login/link#email=dealer%40example.com");
    renderWithProviders(<LoginLinkScreen token="" />);

    fireEvent.change(emailField(), { target: { value: "other@example.com" } });

    expect(emailField().value).toBe("other@example.com");
  });

  test("the click sends the address with the source", async () => {
    const fetchMock = deadLinkFetch();
    openAt("/login/link?src=weekly-46#email=dealer%40example.com");
    renderWithProviders(<LoginLinkScreen token="" />);

    fireEvent.click(screen.getByRole("button", { name: "Send link" }));

    await waitFor(() => expect(requestBodies(fetchMock)).toHaveLength(1));
    expect(requestBodies(fetchMock)[0]).toEqual({
      email: "dealer@example.com",
      source: "weekly-46",
    });
  });

  test("an invalid source is left out of the request", async () => {
    const fetchMock = deadLinkFetch();
    openAt("/login/link?src=bad%20value#email=dealer%40example.com");
    renderWithProviders(<LoginLinkScreen token="" />);

    fireEvent.click(screen.getByRole("button", { name: "Send link" }));

    await waitFor(() => expect(requestBodies(fetchMock)).toHaveLength(1));
    expect(requestBodies(fetchMock)[0]).toEqual({ email: "dealer@example.com" });
  });

  test("a new link by the dead token carries the source", async () => {
    const fetchMock = linkFetch({
      state: "expired",
      appName: "Acme Cars",
      maskedEmail: "d***@a***.es",
      reasonKey: "auth.loginLink.reason",
    });
    openAt("/login/link?src=weekly-46");
    renderWithProviders(<LoginLinkScreen token="dead" />);

    fireEvent.click(await screen.findByRole("button", { name: "Email me a new link" }));

    await waitFor(() => expect(requestBodies(fetchMock)).toHaveLength(1));
    expect(requestBodies(fetchMock)[0]).toEqual({ token: "dead", source: "weekly-46" });
  });
});
