import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { LoginLinkScreen } from "../login-link-screen.tsx";
import {
  answerWith,
  emptyResponse,
  type FetchAnswer,
  installFetchMock,
  jsonResponse,
  networkFailure,
  sentRequests,
} from "./fetch-mock.ts";
import {
  clickButton,
  fieldValue,
  fillIn,
  isDisabled,
  openAddress,
  renderWithProviders,
} from "./test-utils.tsx";

installFetchMock();

const INFO_ROUTE = "/api/auth/login-link-info";
const EXCHANGE_ROUTE = "/api/auth/session-exchange";
const NEW_LINK_ROUTE = "/api/auth/request-login-link";
const LINK_IS_DEAD = "This link is no longer valid";
const DEALER = "dealer@example.com";

const liveLink = {
  state: "valid",
  appName: "Acme Cars",
  accountName: "Northside Motors",
  expiresAt: "2027-01-10T20:00:00Z",
  reasonKey: "auth.loginLink.reason",
};
const endedLink = {
  state: "expired",
  appName: "Acme Cars",
  maskedEmail: "d***@a***.es",
  reasonKey: "auth.loginLink.reason",
};

let server: ReturnType<typeof answerWith>;

/** The lookup answers as given; using the link always fails like a dead one. */
function serveLink(answerInfo: FetchAnswer): void {
  const answers: Record<string, FetchAnswer> = {
    [INFO_ROUTE]: answerInfo,
    [NEW_LINK_ROUTE]: emptyResponse(200),
    [EXCHANGE_ROUTE]: () =>
      jsonResponse({ error: { details: { reason: "invalid_login_link" } } }, 422),
  };
  server = answerWith((path, init) => (answers[path] ?? emptyResponse(422))(path, init));
}

const describeLinkAs = (info: object) =>
  serveLink(() => jsonResponse({ isSuccess: true, data: info }));

beforeEach(() => serveLink(() => jsonResponse({}, 404)));

const bodiesSentTo = (route: string) =>
  sentRequests(server).flatMap(({ path, body }) => (path === route ? [body] : []));

function expectOnlyLookedUp(): void {
  expect(sentRequests(server).filter(({ path }) => path !== INFO_ROUTE)).toEqual([]);
}

/** The button is disabled while the lookup is running. */
const lookupFinished = () => waitFor(() => expect(isDisabled("Sign in")).toBe(false));

describe("using the link", () => {
  test("opening the page does not use it", async () => {
    renderWithProviders(
      <StrictMode>
        <LoginLinkScreen token="one-time" />
      </StrictMode>,
    );
    await screen.findByRole("button", { name: "Sign in" });

    expectOnlyLookedUp();
  });

  test("a double click is one call; a dead token leads to the form for a new link", async () => {
    renderWithProviders(<LoginLinkScreen token="one-time" />);
    await lookupFinished();
    const button = screen.getByRole("button", { name: "Sign in" });
    fireEvent.click(button);
    fireEvent.click(button);

    await screen.findByText(LINK_IS_DEAD);
    screen.getByRole("button", { name: "Send new link" });
    expect(bodiesSentTo(EXCHANGE_ROUTE)).toEqual([
      { method: "login-link", payload: { token: "one-time" } },
    ]);
  });

  test("an empty token shows the form without any request", () => {
    renderWithProviders(<LoginLinkScreen token="" />);

    screen.getByText("Sign in by email");
    screen.getByRole("button", { name: "Send link" });
    expect(screen.queryByText(LINK_IS_DEAD)).toBeNull();
    expectOnlyLookedUp();
  });
});

describe("what the lookup says about the link", () => {
  test("live: names app and account, offers one password-free button, uses nothing", async () => {
    describeLinkAs(liveLink);
    renderWithProviders(<LoginLinkScreen token="live" />);

    await screen.findByText("Acme Cars");
    screen.getByText("You are signing in as Northside Motors");
    screen.getByText("You opened the sign-in link from your email.");
    screen.getByText("No password needed");
    screen.getByText(/The link works once, until/);
    expect(screen.getAllByRole("button", { name: "Sign in" })).toHaveLength(1);
    expectOnlyLookedUp();
  });

  test("ended: sends a new one to the masked address without typing", async () => {
    describeLinkAs(endedLink);
    renderWithProviders(<LoginLinkScreen token="ended" />);

    await screen.findByRole("button", { name: "Email me a new link" });
    clickButton("Email me a new link");

    await screen.findByText("We sent it to d***@a***.es; check your spam folder too.");
    expect(bodiesSentTo(NEW_LINK_ROUTE)).toEqual([{ token: "ended" }]);
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
  });

  test("ended without a mask: keeps the form that asks for the address", async () => {
    describeLinkAs({ state: "expired", reasonKey: "auth.loginLink.reason" });
    renderWithProviders(<LoginLinkScreen token="gone" />);

    await screen.findByLabelText(/^Email/);
    screen.getByRole("button", { name: "Send new link" });
  });
});

describe("a link issued to be used on opening", () => {
  test("is used once while loading, without a button; a refusal shows the dead-link page", async () => {
    describeLinkAs({ ...liveLink, redeemOnOpen: true });
    renderWithProviders(
      <StrictMode>
        <LoginLinkScreen token="redirected" />
      </StrictMode>,
    );

    await screen.findByText("One moment…");
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    await screen.findByText(LINK_IS_DEAD);
    expect(bodiesSentTo(EXCHANGE_ROUTE)).toEqual([
      { method: "login-link", payload: { token: "redirected" } },
    ]);
  });
});

describe("the lookup fails", () => {
  async function expectClickRedeemsLink(): Promise<void> {
    await lookupFinished();
    clickButton("Sign in");
    await screen.findByText(LINK_IS_DEAD);
    expect(bodiesSentTo(EXCHANGE_ROUTE)).toHaveLength(1);
  }

  test.each<[string, FetchAnswer]>([
    ["404", () => jsonResponse({}, 404)],
    ["429", () => jsonResponse({}, 429)],
    ["500", () => jsonResponse({}, 500)],
    ["a network error", networkFailure],
  ])("%s leaves the plain button, and the click redeems the link", async (_name, answerInfo) => {
    serveLink(answerInfo);
    renderWithProviders(<LoginLinkScreen token="one-time" />);

    await expectClickRedeemsLink();
  });

  test("no answer at all is cut off after 5 seconds and leaves the plain button", async () => {
    const lookupDeadline = new AbortController();
    const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(lookupDeadline.signal);
    try {
      serveLink((_path, init) => {
        const { promise, reject } = Promise.withResolvers<Response>();
        const timedOut = new DOMException("timed out", "TimeoutError");
        init?.signal?.addEventListener("abort", () => reject(timedOut));
        return promise;
      });
      renderWithProviders(<LoginLinkScreen token="one-time" />);
      expect(isDisabled("Sign in")).toBe(true);

      lookupDeadline.abort();

      await expectClickRedeemsLink();
      expect(timeout).toHaveBeenCalledWith(5000);
    } finally {
      timeout.mockRestore();
    }
  });
});

describe("the address is prefilled from the page URL", () => {
  const EMAIL = /email/i;

  test.each([
    ["the fragment fills the field", "#email=dealer%40example.com", DEALER],
    ["the query is the fallback", "?email=query%40example.com", "query@example.com"],
    ["the fragment wins", "?email=query%40example.com#email=dealer%40example.com", DEALER],
    ["an unencoded plus survives", "#email=dealer+offers@example.com", "dealer+offers@example.com"],
    ["an invalid address leaves it empty", "#email=not-an-address", ""],
    ["an overlong one too", `#email=${"a".repeat(250)}%40example.com`, ""],
  ])("%s, and nothing is sent", (_case, prefill, expected) => {
    openAddress(`/login/link${prefill}`);
    renderWithProviders(<LoginLinkScreen token="" />);

    expect(fieldValue(EMAIL)).toBe(expected);
    expectOnlyLookedUp();
  });

  test("the field stays editable", () => {
    openAddress("/login/link#email=dealer%40example.com");
    renderWithProviders(<LoginLinkScreen token="" />);

    fillIn(EMAIL, "other@example.com");

    expect(fieldValue(EMAIL)).toBe("other@example.com");
  });

  test.each([
    ["sends the address with the source", "weekly-46", { email: DEALER, source: "weekly-46" }],
    ["leaves an invalid source out", "bad%20value", { email: DEALER }],
  ])("the click %s", async (_case, source, sent) => {
    openAddress(`/login/link?src=${source}#email=dealer%40example.com`);
    renderWithProviders(<LoginLinkScreen token="" />);

    clickButton("Send link");

    await waitFor(() => expect(bodiesSentTo(NEW_LINK_ROUTE)).toEqual([sent]));
  });

  test("a new link by the dead token carries the source", async () => {
    describeLinkAs(endedLink);
    openAddress("/login/link?src=weekly-46");
    renderWithProviders(<LoginLinkScreen token="dead" />);

    await screen.findByRole("button", { name: "Email me a new link" });
    clickButton("Email me a new link");

    await waitFor(() =>
      expect(bodiesSentTo(NEW_LINK_ROUTE)).toEqual([{ token: "dead", source: "weekly-46" }]),
    );
  });
});
