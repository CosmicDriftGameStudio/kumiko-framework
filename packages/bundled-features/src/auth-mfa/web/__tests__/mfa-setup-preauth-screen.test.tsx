import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { defaultTranslations } from "../i18n.ts";

// Tests below replace globalThis.fetch; restore it so later files in the shared DOM run get the real one.
const originalFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
});

mockModuleForFile("qrcode/lib/browser.js", await import("qrcode/lib/browser.js"), {
  default: { toString: mock(async () => "<svg></svg>") },
});

const { MfaSetupPreauthScreen } = await import("../mfa-setup-preauth-screen.tsx");

function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <PrimitivesProvider value={defaultPrimitives}>
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[defaultTranslations]}
      >
        {children}
      </LocaleProvider>
    </PrimitivesProvider>
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

const startBody = {
  isSuccess: true,
  setupToken: "setup-token-1",
  otpauthUri: "otpauth://totp/App:user@example.com?secret=ABCD1234&issuer=App",
  recoveryCodes: ["code-1", "code-2"],
};
const confirmBody = {
  isSuccess: true,
  token: "t",
  user: { id: "u1", tenantId: "t1", roles: [] },
};

// Fetch double of the two preauth endpoints; `confirm` is what preauth-confirm answers.
function stubFetch(confirm: unknown = confirmBody) {
  const fetchMock = mock(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("preauth-enable-start")) return jsonResponse(startBody);
    if (url.includes("preauth-confirm")) return jsonResponse(confirm);
    return jsonResponse({ isSuccess: false, error: "unexpected_url" }, 500);
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function stubReply(body: unknown) {
  const fetchMock = mock(async () => jsonResponse(body));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

beforeEach(() => {
  stubFetch();
});

function renderScreen(
  handlers: { readonly onSuccess?: () => void; readonly onCancel?: () => void } = {},
): void {
  render(
    <Wrapper>
      <MfaSetupPreauthScreen
        preauthSetupToken="preauth-1"
        accountLabel="user@example.com"
        {...handlers}
      />
    </Wrapper>,
  );
}

async function clickStart(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Start setup" }));
}

async function startSetup(): Promise<void> {
  await clickStart();
  await waitFor(() => {
    screen.getByText("ABCD1234");
  });
}

const codeInput = () => screen.getByLabelText(/^Code from your authenticator app/);
const queryCodeInput = () => screen.queryByLabelText(/^Code from your authenticator app/);

function acknowledgeRecoveryCodes(): void {
  fireEvent.click(screen.getByLabelText("I've saved my recovery codes."));
}

function typeCode(value: string): void {
  fireEvent.change(codeInput(), { target: { value } });
}

async function submitCode(code: string): Promise<void> {
  await startSetup();
  acknowledgeRecoveryCodes();
  typeCode(code);
}

async function findText(text: string): Promise<void> {
  await waitFor(() => {
    screen.getByText(text);
  });
}

describe("MfaSetupPreauthScreen", () => {
  test("renders title + Start button, no setup section before starting", async () => {
    renderScreen();
    screen.getByText("Set up two-step verification");
    await screen.findByRole("button", { name: "Start setup" });
    expect(queryCodeInput()).toBeNull();
  });

  test("Clicking Start → posts preauthSetupToken+accountLabel, then QR + recovery codes", async () => {
    const fetchMock = stubReply(startBody);
    renderScreen();
    await clickStart();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/mfa/preauth-enable-start",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            preauthSetupToken: "preauth-1",
            accountLabel: "user@example.com",
          }),
        }),
      );
    });
    await findText("ABCD1234");
    screen.getByText(/code-1/);
    screen.getByText(/code-2/);
  });

  test("key and recovery codes can be copied, a phone cannot scan its own screen", async () => {
    const writeText = mock(async () => undefined);
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      renderScreen();
      await clickStart();

      fireEvent.click(await screen.findByRole("button", { name: "Copy key" }));
      fireEvent.click(screen.getByRole("button", { name: "Copy recovery codes" }));

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
      expect(writeText).toHaveBeenNthCalledWith(1, "ABCD1234");
      expect(writeText).toHaveBeenNthCalledWith(2, "code-1\ncode-2");
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  test("Confirm waits for the recovery-code ack; incomplete code is reported on click", async () => {
    renderScreen();
    await startSetup();
    expect(screen.queryByText(/Choose how you get it/)).toBeNull();

    const confirm = screen.getByRole("button", { name: "Complete setup" });
    expect(confirm).toHaveProperty("disabled", true);
    expect(codeInput()).toHaveProperty("disabled", true);

    acknowledgeRecoveryCodes();
    expect(confirm).toHaveProperty("disabled", false);
    expect(document.activeElement).toBe(codeInput());

    const fetchMock = stubReply(confirmBody);
    typeCode("12345");
    expect(confirm).toHaveProperty("disabled", false);
    fireEvent.click(confirm);
    await screen.findByText("Please enter all 6 digits.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("sixth digit automatically confirms → posts setupToken+code, then onSuccess", async () => {
    const onSuccess = mock(() => {});
    const fetchMock = stubFetch();
    renderScreen({ onSuccess });
    await submitCode("123456");

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/mfa/preauth-confirm",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ setupToken: "setup-token-1", code: "123456" }),
        }),
      );
    });
    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
  });

  test("enable-start fails → translated error banner, no setup section", async () => {
    stubReply({ isSuccess: false, error: "mfa_already_enabled" });
    renderScreen();
    await clickStart();

    await findText("Two-step verification is already enabled.");
    expect(screen.queryByText("ABCD1234")).toBeNull();
  });

  test("onCancel set → 'Back to sign in' button present, click calls onCancel", () => {
    const onCancel = mock(() => {});
    renderScreen({ onCancel });
    fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));
    expect(onCancel).toHaveBeenCalled();
  });

  test("without onCancel → no 'Back to sign in' button", () => {
    renderScreen();
    expect(screen.queryByRole("button", { name: "Back to sign in" })).toBeNull();
  });

  test("invalid_totp_code → banner, onSuccess NOT called, form remains usable", async () => {
    const onSuccess = mock(() => {});
    stubFetch({ isSuccess: false, error: "invalid_totp_code" });
    renderScreen({ onSuccess });
    await submitCode("000000");

    await findText("Invalid code. Please try again.");
    expect(onSuccess).not.toHaveBeenCalled();
    // Form stays usable — QR/recovery section is still there, a retry is possible.
    screen.getByText("ABCD1234");
    const input = codeInput();
    expect(input).toHaveProperty("value", "");
    expect(input).toHaveProperty("disabled", false);
    // useFocusOnMount focuses in a passive effect, which can run after the banner render.
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
  });

  // Without the intro block returning, the user is stuck until a reload, which loses the
  // preauthSetupToken entirely.
  test("invalid_setup_token → restart path: Start button returns", async () => {
    stubFetch({ isSuccess: false, error: "invalid_setup_token" });
    renderScreen();
    await submitCode("123456");

    await findText("Setup expired. Please start again.");
    screen.getByRole("button", { name: "Start setup" });
    expect(screen.queryByText("ABCD1234")).toBeNull();
  });

  test("invalid_challenge_token → restart path too", async () => {
    stubFetch({ isSuccess: false, error: "invalid_challenge_token" });
    renderScreen();
    await submitCode("123456");

    await waitFor(() => {
      screen.getByRole("button", { name: "Start setup" });
    });
  });

  // Pins that the retryAfterSeconds from error.details actually reach the UI.
  test("too_many_attempts → banner shows retryAfterSeconds", async () => {
    stubFetch({
      isSuccess: false,
      error: { code: "too_many_attempts", details: { retryAfterSeconds: 42 } },
    });
    renderScreen();
    await submitCode("123456");

    await findText("Too many failed attempts. Try again in 42 seconds, or sign in again.");
  });

  // Server validates z.string().length(6): a 7th pasted digit is cut off instead of
  // reaching the server as invalid_body.
  test("7-digit paste is truncated to 6 digits and sent that way", async () => {
    const fetchMock = stubFetch();
    renderScreen();
    await submitCode("1234567");

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/mfa/preauth-confirm",
        expect.objectContaining({
          body: JSON.stringify({ setupToken: "setup-token-1", code: "123456" }),
        }),
      );
    });
  });
});
