import { afterAll, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, type RenderResult, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { installFetchMock } from "../../../auth-email-password/web/__tests__/fetch-mock.ts";
import { makeSessionApi } from "../../../auth-email-password/web/__tests__/test-utils.tsx";
import { SessionContext } from "../../../auth-email-password/web/session.tsx";
import { AuthMfaQueries } from "../constants.ts";
import { defaultTranslations } from "../i18n.ts";
import { MfaVerifyScreen } from "../mfa-verify-screen.tsx";

// Tests below replace globalThis.fetch; restore it so later files in the shared DOM run get the real one.
const originalFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
});

function renderScreen(ui: ReactElement, session = makeSessionApi()): RenderResult {
  return render(
    <PrimitivesProvider value={defaultPrimitives}>
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[defaultTranslations]}
      >
        <SessionContext.Provider value={session}>{ui}</SessionContext.Provider>
      </LocaleProvider>
    </PrimitivesProvider>,
  );
}

installFetchMock();

// The screen first asks which prompt the challenge needs; that call is answered here so the mock
// only sees (and counts) the verify requests a test is about.
function stubFetch(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  const verifyCalls = mock(handler);
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(init?.body).includes(AuthMfaQueries.challengeInfo)) {
      return Response.json({ data: { method: "totp" } });
    }
    return verifyCalls(url, init);
  }) as unknown as typeof fetch;
  return verifyCalls;
}

describe("MfaVerifyScreen", () => {
  test("rendert Titel + Code-Feld + Submit-Button (de)", async () => {
    void renderScreen(<MfaVerifyScreen challengeToken="challenge-1" />);
    await screen.findByLabelText(/^Code/);
    screen.getByText("Two-step verification");
    screen.getByRole("button", { name: "Verify" });
  });

  test("an e-mail challenge shows the masked address; the query answers { data } without isSuccess", async () => {
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      if (String(init?.body).includes(AuthMfaQueries.challengeInfo)) {
        return Response.json({ data: { method: "email", maskedEmail: "m•••@example.com" } });
      }
      return Response.json({ isSuccess: false, error: "unexpected_call" }, { status: 500 });
    }) as unknown as typeof fetch;

    void renderScreen(<MfaVerifyScreen challengeToken="challenge-1" />);

    await screen.findByText(/We sent a 6-digit code to/);
    screen.getByText("m•••");
    screen.getByText("@example.com");
    screen.getByLabelText(/^Code from the e-mail/);
  });

  test("richtiger Code → ruft session.refresh() + onSuccess()", async () => {
    stubFetch(
      async () =>
        new Response(
          JSON.stringify({
            isSuccess: true,
            token: "t",
            user: { id: "u1", tenantId: "t1", roles: [] },
          }),
          { status: 200 },
        ),
    );
    const session = makeSessionApi();
    const onSuccess = mock(() => {});
    void renderScreen(
      <MfaVerifyScreen challengeToken="challenge-1" onSuccess={onSuccess} />,
      session,
    );

    fireEvent.change(await screen.findByLabelText(/^Code/), { target: { value: "123456" } });

    await waitFor(() => {
      expect(session.refresh).toHaveBeenCalled();
      expect(onSuccess).toHaveBeenCalled();
    });
  });

  test("invalid code (invalid_totp_code) → Banner with translated text", async () => {
    stubFetch(
      async () =>
        new Response(JSON.stringify({ isSuccess: false, error: "invalid_totp_code" }), {
          status: 200,
        }),
    );
    void renderScreen(<MfaVerifyScreen challengeToken="challenge-1" />);

    fireEvent.change(await screen.findByLabelText(/^Code/), { target: { value: "000000" } });

    await waitFor(() => {
      screen.getByText("Invalid code. Please try again.");
    });
    const input = screen.getByLabelText(/^Code/);
    expect(input).toHaveProperty("value", "");
    // useFocusOnMount focuses in a passive effect, which can run after the
    // banner commit that ended the waitFor above.
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
  });

  test("the sixth digit triggers exactly one submit, non-digits are discarded", async () => {
    const fetchMock = stubFetch(
      async () =>
        new Response(JSON.stringify({ isSuccess: false, error: "invalid_totp_code" }), {
          status: 200,
        }),
    );
    void renderScreen(<MfaVerifyScreen challengeToken="challenge-1" />);

    fireEvent.change(await screen.findByLabelText(/^Code/), { target: { value: "12345" } });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^Code/), { target: { value: "123 456" } });

    await waitFor(() => {
      screen.getByText("Invalid code. Please try again.");
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      code: "123456",
    });
  });

  test("Recovery mode: text field, no auto-submit, submit button sends the code", async () => {
    const fetchMock = stubFetch(
      async () =>
        new Response(JSON.stringify({ isSuccess: false, error: "invalid_recovery_code" }), {
          status: 200,
        }),
    );
    void renderScreen(<MfaVerifyScreen challengeToken="challenge-1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Use a recovery code instead" }));
    const input = screen.getByLabelText(/^Recovery code/);
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "abcd-efgh" } });
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      code: "abcd-efgh",
    });
  });

  test("Recovery mode: surrounding whitespace of a pasted code is not sent", async () => {
    const fetchMock = stubFetch(
      async () =>
        new Response(JSON.stringify({ isSuccess: false, error: "invalid_recovery_code" }), {
          status: 200,
        }),
    );
    void renderScreen(<MfaVerifyScreen challengeToken="challenge-1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Use a recovery code instead" }));
    fireEvent.change(screen.getByLabelText(/^Recovery code/), {
      target: { value: " abcd-efgh\n" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      code: "abcd-efgh",
    });
  });

  test("onCancel gesetzt → 'Back to sign in'-Button vorhanden, klick ruft onCancel", async () => {
    const onCancel = mock(() => {});
    void renderScreen(<MfaVerifyScreen challengeToken="challenge-1" onCancel={onCancel} />);

    fireEvent.click(await screen.findByRole("button", { name: "Back to sign in" }));
    expect(onCancel).toHaveBeenCalled();
  });

  test("without onCancel → no 'Back to sign in' button", async () => {
    void renderScreen(<MfaVerifyScreen challengeToken="challenge-1" />);
    await screen.findByLabelText(/^Code/);
    expect(screen.queryByRole("button", { name: "Back to sign in" })).toBeNull();
  });
});

describe("MfaVerifyScreen incomplete code", () => {
  test("the submit button stays enabled; clicking with too few digits names the problem and sends nothing", async () => {
    const fetchMock = stubFetch(async () => new Response("{}", { status: 200 }));
    void renderScreen(<MfaVerifyScreen challengeToken="challenge-1" />);

    const input = await screen.findByLabelText(/^Code/);
    fireEvent.change(input, { target: { value: "123" } });
    const verify = screen.getByRole("button", { name: "Verify" });
    expect(verify).toHaveProperty("disabled", false);
    fireEvent.click(verify);

    await screen.findByText("Please enter all 6 digits.");
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "1234" } });
    expect(screen.queryByText("Please enter all 6 digits.")).toBeNull();
  });
});

describe("MfaVerifyScreen: request that never reaches the server", () => {
  test("shows a message and releases the form for another try", async () => {
    stubFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    void renderScreen(<MfaVerifyScreen challengeToken="challenge-1" />);
    fireEvent.change(await screen.findByLabelText(/^Code/), { target: { value: "123456" } });

    await screen.findByText("Verification failed.");
    expect(screen.getByRole("button", { name: "Verify" }).hasAttribute("disabled")).toBe(false);
  });
});
