import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { screen, waitFor } from "@testing-library/react";
import type { LoginCodeRequestResult, LoginResult } from "../auth-client.ts";
import { LoginCodeForm } from "../login-code-form.tsx";
import { rememberLoginCodeRequest } from "../login-code-request-memory.ts";
import { STATIC_NETWORK_REASON } from "../static-client.ts";
import {
  clickButton,
  fieldValue,
  fillIn,
  isDisabled,
  openAddress,
  renderWithProviders,
  signedOutSession,
} from "./test-utils.tsx";

const requestLoginCode = mock<() => Promise<LoginCodeRequestResult>>(async () => ({
  ok: true,
  requestId: "request-id-1",
}));
const loginWithCode = mock<(req: { requestId: string; code: string }) => Promise<LoginResult>>(
  async () => ({ kind: "failure", error: { reason: "invalid_login_code" } }),
);
mockModuleForFile(
  fileURLToPath(new URL("../auth-client.ts", import.meta.url)),
  await import("../auth-client.ts"),
  { requestLoginCode, loginWithCode },
);

const CODE = /^Code/;

beforeEach(() => {
  requestLoginCode.mockClear();
  loginWithCode.mockClear();
});

async function openCodeStep(props: Parameters<typeof LoginCodeForm>[0] = {}): Promise<void> {
  renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" {...props} />);
  clickButton("Send code");
  await screen.findByLabelText(CODE);
}

describe("the address step", () => {
  test("a typed address → code field → login with the requestId of the request", async () => {
    loginWithCode.mockImplementationOnce(async () => ({
      kind: "success",
      data: { token: "t", user: { id: "u1", tenantId: "t1", roles: [] } },
    }));
    renderWithProviders(<LoginCodeForm />, { session: signedOutSession() });

    fillIn(/^Email/, "demo@example.com");
    clickButton("Send code");

    const codeInput = await screen.findByLabelText(CODE);
    expect(requestLoginCode).toHaveBeenCalledTimes(1);
    expect(codeInput.getAttribute("autocomplete")).toBe("one-time-code");
    fillIn(CODE, "123456");

    await waitFor(() =>
      expect(loginWithCode).toHaveBeenCalledWith({ requestId: "request-id-1", code: "123456" }),
    );
  });

  test("sendOnMount requests the code for the typed address without a click", async () => {
    renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" sendOnMount />);

    await screen.findByLabelText(CODE);
    expect(requestLoginCode).toHaveBeenCalledTimes(1);
  });

  test("a rate limit names no duration and blocks sending with a countdown", async () => {
    requestLoginCode.mockImplementationOnce(async () => ({
      ok: false,
      error: { reason: "rate_limited", retryAfterSeconds: 600 },
    }));
    renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" />);

    clickButton("Send code");

    await screen.findByText("Too many attempts. Please wait until you can request a code again.");
    expect(isDisabled(/^Send code \(\d+:\d{2}\)$/)).toBe(true);
  });
});

describe("the code step", () => {
  test("names the address and offers a new code only after the wait", async () => {
    await openCodeStep();

    screen.getByText(/We sent a code to/);
    screen.getByText("demo");
    screen.getByText("@example.com");
    screen.getByText("No email? Check your spam folder too.");
    expect(isDisabled(/Send a new code \(\d+ s\)/)).toBe(true);
  });

  test("a wrong code shows the generic invalid-code message and empties the field", async () => {
    await openCodeStep();
    fillIn(CODE, "000000");

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The code is wrong or has expired. Check the digits or request a new code.",
    );
    expect(fieldValue(CODE)).toBe("");
  });

  test("a network failure keeps the typed code for the retry", async () => {
    loginWithCode.mockImplementationOnce(async () => ({
      kind: "failure",
      error: { reason: STATIC_NETWORK_REASON },
    }));
    await openCodeStep();
    fillIn(CODE, "123456");

    expect((await screen.findByRole("alert")).textContent).toBe("Login failed.");
    expect(fieldValue(CODE)).toBe("123456");
    expect(isDisabled("Sign in")).toBe(false);
  });

  test("an MFA challenge is handed to onMfaChallenge", async () => {
    loginWithCode.mockImplementationOnce(async () => ({
      kind: "mfa-challenge",
      challengeToken: "challenge-1",
    }));
    const onMfaChallenge = mock<(challengeToken: string) => void>();
    await openCodeStep({ onMfaChallenge });
    fillIn(CODE, "654321");

    await waitFor(() => expect(onMfaChallenge).toHaveBeenCalledWith("challenge-1"));
  });

  test("an incomplete code leaves sign-in enabled; the click names the problem only", async () => {
    await openCodeStep();
    fillIn(CODE, "123");

    expect(isDisabled("Sign in")).toBe(false);
    clickButton("Sign in");

    await screen.findByText("Please enter all 6 digits.");
    expect(loginWithCode).not.toHaveBeenCalled();
  });

  test("the way back to the address step clears the error", async () => {
    await openCodeStep();
    fillIn(CODE, "000000");
    await screen.findByRole("alert");

    clickButton("Use a different address");

    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("after the way back a code can go to a new address without a reload", async () => {
    await openCodeStep();

    clickButton("Use a different address");
    fillIn(/^Email/, "other@example.com");

    expect(isDisabled("Send code")).toBe(false);
    clickButton("Send code");
    await waitFor(() => expect(requestLoginCode).toHaveBeenCalledTimes(2));
  });
});

describe("opened from the link in the mail", () => {
  const TAKEN_OVER = "Code taken over from your email.";

  beforeEach(() => {
    openAddress("/login?requestId=link-request-1#code=654321");
  });

  test("pre-fills the code, does not sign in by itself, and the button sends it", async () => {
    rememberLoginCodeRequest("link-request-1");
    renderWithProviders(<LoginCodeForm />);

    await screen.findByLabelText(CODE);
    expect(fieldValue(CODE)).toBe("654321");
    expect(loginWithCode).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
    screen.getByText(TAKEN_OVER);

    clickButton("Sign in");

    await waitFor(() =>
      expect(loginWithCode).toHaveBeenCalledWith({ requestId: "link-request-1", code: "654321" }),
    );
  });

  test("a request this browser did not start: the requestId counts, not the code", async () => {
    renderWithProviders(<LoginCodeForm />);

    await screen.findByLabelText(CODE);
    expect(fieldValue(CODE)).toBe("");
    expect(screen.queryByText(TAKEN_OVER)).toBeNull();
    screen.getByText(/opened the link on another device/);
    expect(screen.queryByText(/we have emailed/)).toBeNull();
    expect(loginWithCode).not.toHaveBeenCalled();
  });
});
