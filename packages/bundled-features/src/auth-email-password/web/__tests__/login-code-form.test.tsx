import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { LoginCodeRequestResult, LoginResult } from "../auth-client.ts";
import { LoginCodeForm } from "../login-code-form.tsx";
import { rememberLoginCodeRequest } from "../login-code-request-memory.ts";
import { LoginScreen } from "../login-screen.tsx";
import { STATIC_NETWORK_REASON } from "../static-client.ts";
import { makeSessionApi, renderWithProviders } from "./test-utils.tsx";

const requestLoginCodeMock = mock<() => Promise<LoginCodeRequestResult>>(async () => ({
  ok: true,
  requestId: "request-id-1",
}));
const loginWithCodeMock = mock<(req: { requestId: string; code: string }) => Promise<LoginResult>>(
  async () => ({ kind: "failure", error: { reason: "invalid_login_code" } }),
);
mockModuleForFile(
  fileURLToPath(new URL("../auth-client.ts", import.meta.url)),
  await import("../auth-client.ts"),
  { requestLoginCode: requestLoginCodeMock, loginWithCode: loginWithCodeMock },
);

describe("LoginCodeForm", () => {
  beforeEach(() => {
    requestLoginCodeMock.mockClear();
    loginWithCodeMock.mockClear();
  });

  test("address -> code field -> login-with-code with the requestId from the request", async () => {
    loginWithCodeMock.mockImplementationOnce(async () => ({
      kind: "success",
      data: { token: "t", user: { id: "u1", tenantId: "t1", roles: [] } },
    }));
    const session = makeSessionApi({ status: "unauthenticated", user: null });
    renderWithProviders(<LoginCodeForm />, { session });

    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "demo@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));

    const codeInput = await screen.findByLabelText(/^Code/);
    expect(requestLoginCodeMock).toHaveBeenCalledTimes(1);
    expect(codeInput.getAttribute("autocomplete")).toBe("one-time-code");
    fireEvent.change(codeInput, { target: { value: "123456" } });

    await waitFor(() =>
      expect(loginWithCodeMock).toHaveBeenCalledWith({ requestId: "request-id-1", code: "123456" }),
    );
  });

  test("a wrong code shows the generic invalid-code message", async () => {
    renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" />);

    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    const codeInput = await screen.findByLabelText(/^Code/);
    fireEvent.change(codeInput, { target: { value: "000000" } });

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "The code is wrong or has expired. Check the digits or request a new code.",
      ),
    );
    expect((screen.getByLabelText(/^Code/) as HTMLInputElement).value).toBe("");
  });

  test("a network failure keeps the typed code for the retry", async () => {
    loginWithCodeMock.mockImplementationOnce(async () => ({
      kind: "failure",
      error: { reason: STATIC_NETWORK_REASON },
    }));
    renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" />);

    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText(/^Code/), { target: { value: "123456" } });

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Login failed."));
    expect((screen.getByLabelText(/^Code/) as HTMLInputElement).value).toBe("123456");
    expect(screen.getByRole("button", { name: "Sign in" }).hasAttribute("disabled")).toBe(false);
  });

  test("the code step names the address and offers a new code only after the wait", async () => {
    renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" />);

    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByLabelText(/^Code/);

    screen.getByText(/We sent a code to/);
    screen.getByText("demo");
    screen.getByText("@example.com");
    screen.getByText("No email? Check your spam folder too.");
    const resend = screen.getByRole("button", { name: /Send a new code \(\d+ s\)/ });
    expect((resend as HTMLButtonElement).disabled).toBe(true);
  });

  test("the way back to the address step clears the error", async () => {
    renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" />);

    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText(/^Code/), { target: { value: "000000" } });
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Use a different address" }));

    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("sendOnMount requests the code for the typed address without a click", async () => {
    requestLoginCodeMock.mockClear();
    renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" sendOnMount />);

    await screen.findByLabelText(/^Code/);
    expect(requestLoginCodeMock).toHaveBeenCalledTimes(1);
  });

  test("a rate limit names no duration and blocks sending with a countdown until then", async () => {
    requestLoginCodeMock.mockImplementationOnce(async () => ({
      ok: false,
      error: { reason: "rate_limited", retryAfterSeconds: 600 },
    }));
    renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" />);

    fireEvent.click(screen.getByRole("button", { name: "Send code" }));

    await screen.findByText("Too many attempts. Please wait until you can request a code again.");
    const blocked = screen.getByRole("button", { name: /^Send code \(\d+:\d{2}\)$/ });
    expect((blocked as HTMLButtonElement).disabled).toBe(true);
  });

  test("an MFA challenge is handed to onMfaChallenge", async () => {
    loginWithCodeMock.mockImplementationOnce(async () => ({
      kind: "mfa-challenge",
      challengeToken: "challenge-1",
    }));
    const onMfaChallenge = mock((_token: string): void => {});
    renderWithProviders(
      <LoginCodeForm initialEmail="demo@example.com" onMfaChallenge={onMfaChallenge} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText(/^Code/), { target: { value: "654321" } });

    await waitFor(() => expect(onMfaChallenge).toHaveBeenCalledWith("challenge-1"));
  });
});

describe("LoginScreen with loginMethods", () => {
  test('["code"] shows only the code way: no password field', () => {
    renderWithProviders(<LoginScreen loginMethods={["code"]} />);
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    screen.getByRole("button", { name: "Send code" });
  });

  test('["password", "code"] offers the code way next to the password form', () => {
    renderWithProviders(<LoginScreen loginMethods={["password", "code"]} />);
    screen.getByLabelText(/^Password/);
    screen.getByText("or");

    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in code" }));

    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    screen.getByRole("button", { name: "Send code" });
  });

  test('["password"] has no code way', () => {
    renderWithProviders(<LoginScreen loginMethods={["password"]} />);
    expect(screen.queryByRole("button", { name: "Email me a sign-in code" })).toBeNull();
  });
});

describe("LoginCodeForm mail link", () => {
  beforeEach(() => {
    loginWithCodeMock.mockClear();
    window.localStorage.clear();
    window.history.replaceState(null, "", "/login?requestId=link-request-1#code=654321");
  });

  test("pre-fills the code, does not sign in by itself, and the button sends it", async () => {
    rememberLoginCodeRequest("link-request-1");
    renderWithProviders(<LoginCodeForm />);

    const codeInput = await screen.findByLabelText(/^Code/);
    expect((codeInput as HTMLInputElement).value).toBe("654321");
    expect(loginWithCodeMock).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
    screen.getByText("Code taken over from your email.");

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() =>
      expect(loginWithCodeMock).toHaveBeenCalledWith({
        requestId: "link-request-1",
        code: "654321",
      }),
    );
  });

  test("a link whose request this browser did not start takes the requestId but not the code", async () => {
    renderWithProviders(<LoginCodeForm />);

    const codeInput = await screen.findByLabelText(/^Code/);
    expect((codeInput as HTMLInputElement).value).toBe("");
    expect(screen.queryByText("Code taken over from your email.")).toBeNull();
    screen.getByText(/opened the link on another device/);
    expect(screen.queryByText(/we have emailed/)).toBeNull();
    expect(loginWithCodeMock).not.toHaveBeenCalled();
  });
});

describe("LoginCodeForm buttons", () => {
  beforeEach(() => {
    requestLoginCodeMock.mockClear();
    loginWithCodeMock.mockClear();
  });

  test("sign-in stays enabled with an incomplete code; clicking names the problem and sends nothing", async () => {
    renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" />);
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    const codeInput = await screen.findByLabelText(/^Code/);
    fireEvent.change(codeInput, { target: { value: "123" } });

    const signIn = screen.getByRole("button", { name: "Sign in" });
    expect((signIn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(signIn);

    await screen.findByText("Please enter all 6 digits.");
    expect(loginWithCodeMock).not.toHaveBeenCalled();
  });

  test("after 'Use a different address' sending a code to a new address is possible without a reload", async () => {
    renderWithProviders(<LoginCodeForm initialEmail="demo@example.com" />);
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByLabelText(/^Code/);

    fireEvent.click(screen.getByRole("button", { name: "Use a different address" }));
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "other@example.com" } });

    const send = screen.getByRole("button", { name: "Send code" });
    expect((send as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(send);
    await waitFor(() => expect(requestLoginCodeMock).toHaveBeenCalledTimes(2));
  });
});
