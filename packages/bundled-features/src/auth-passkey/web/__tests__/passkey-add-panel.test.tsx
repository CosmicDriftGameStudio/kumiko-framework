import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  PrimitivesProvider,
  TokensProvider,
  useQuery,
  useReloadQueries,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher, type MockWriteHandler } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, defaultTokens, ToastProvider } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { AuthPasskeyHandlers, AuthPasskeyQueries } from "../constants.ts";
import { defaultTranslations } from "../i18n.ts";
import { PasskeyAddPanel, suggestPasskeyName } from "../passkey-add-panel.tsx";

const stubLiveEvents: LiveEventSubscriber = () => () => {};
const stubTokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};

type Write = { type: string; payload: unknown };

type ListRow = { readonly id: string; readonly name: string };

// Stands for the declarative passkey list on the same screen: its own page payload, its own hook.
function ListProbe(): ReactNode {
  const list = useQuery<{ rows: readonly ListRow[] }>(AuthPasskeyQueries.list, { limit: 50 });
  return (
    <ul>
      {(list.data?.rows ?? []).map((row) => (
        <li key={row.id}>{row.name}</li>
      ))}
    </ul>
  );
}

function ReloadListAction(): ReactNode {
  const reloadQueries = useReloadQueries();
  return (
    <button type="button" onClick={() => void reloadQueries(AuthPasskeyQueries.list)}>
      reload list
    </button>
  );
}

type Confirmation = {
  readonly password: boolean;
  readonly mfa: boolean;
  readonly mailCode: boolean;
};

function renderPanel(
  writes: Write[],
  verifyErrorCode?: string,
  confirmation: Confirmation = { password: true, mfa: true, mailCode: false },
  list?: { readonly rows: () => readonly ListRow[]; readonly asked: number[] },
) {
  const write: MockWriteHandler = async (type, payload) => {
    writes.push({ type, payload });
    if (type === AuthPasskeyHandlers.registerVerify && verifyErrorCode !== undefined) {
      return {
        isSuccess: false,
        error: {
          code: verifyErrorCode,
          message: verifyErrorCode,
          i18nKey: `errors.${verifyErrorCode}`,
          httpStatus: 400,
        },
      };
    }
    if (type === AuthPasskeyHandlers.registerCodeRequest) {
      return { isSuccess: true, data: { requestId: "request-1" } };
    }
    return {
      isSuccess: true,
      data: type === AuthPasskeyHandlers.registerOptions ? { options: {} } : {},
    };
  };
  const dispatcher = createMockDispatcher({
    write,
    query: async (type) => {
      if (type !== AuthPasskeyQueries.list) return { isSuccess: true, data: confirmation };
      list?.asked.push(Date.now());
      return { isSuccess: true, data: { rows: list?.rows() ?? [] } };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <TokensProvider value={stubTokens}>
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[defaultTranslations, kumikoDefaultTranslations]}
      >
        <PrimitivesProvider value={defaultPrimitives}>
          <LiveEventsProvider value={stubLiveEvents}>
            <DispatcherProvider dispatcher={dispatcher}>
              <ToastProvider>{children}</ToastProvider>
            </DispatcherProvider>
          </LiveEventsProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>
  );
  return render(
    <>
      <PasskeyAddPanel />
      {list !== undefined && <ListProbe />}
      {list !== undefined && <ReloadListAction />}
    </>,
    { wrapper },
  );
}

// Minimal WebAuthn surface so the real registerPasskey runs end to end.
class FakePublicKeyCredential {
  static parseCreationOptionsFromJSON(options: unknown): unknown {
    return options;
  }
  static parseRequestOptionsFromJSON(options: unknown): unknown {
    return options;
  }
  toJSON(): unknown {
    return { id: "cred-1" };
  }
}

const originalCredential = Object.getOwnPropertyDescriptor(globalThis, "PublicKeyCredential");
const originalCredentials = Object.getOwnPropertyDescriptor(navigator, "credentials");

beforeEach(() => {
  Object.defineProperty(globalThis, "PublicKeyCredential", {
    value: FakePublicKeyCredential,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(navigator, "credentials", {
    value: { create: async () => new FakePublicKeyCredential() },
    configurable: true,
  });
});

afterEach(() => {
  if (originalCredential)
    Object.defineProperty(globalThis, "PublicKeyCredential", originalCredential);
  else Reflect.deleteProperty(globalThis, "PublicKeyCredential");
  if (originalCredentials) Object.defineProperty(navigator, "credentials", originalCredentials);
  else Reflect.deleteProperty(navigator, "credentials");
});

describe("PasskeyAddPanel", () => {
  test("registers a passkey under the name the user typed", async () => {
    const writes: Write[] = [];
    const view = renderPanel(writes);
    await view.findByLabelText(/^Password/);
    const input = view.getByLabelText(/^Name/);
    fireEvent.change(input, { target: { value: "Work laptop" } });
    fireEvent.change(view.getByLabelText(/^Password/), { target: { value: "my-password" } });
    fireEvent.change(view.getByLabelText(/^Code from your app/), { target: { value: "123456" } });
    fireEvent.click(view.getByRole("button", { name: "Add passkey" }));
    await waitFor(() => {
      expect(writes.map((w) => w.type)).toEqual([
        AuthPasskeyHandlers.registerOptions,
        AuthPasskeyHandlers.registerVerify,
      ]);
    });
    expect(writes[1]?.payload).toMatchObject({
      name: "Work laptop",
      response: { id: "cred-1" },
      currentPassword: "my-password",
      mfaCode: "123456",
    });
  });

  test("the list on the same screen is asked again after a passkey was added and shows the new row", async () => {
    const rows: ListRow[] = [];
    const asked: number[] = [];
    const write: Write[] = [];
    const view = renderPanel(
      write,
      undefined,
      { password: true, mfa: false, mailCode: false },
      { rows: () => rows, asked },
    );
    await waitFor(() => expect(asked.length).toBe(1));
    fireEvent.change(await view.findByLabelText(/^Password/), { target: { value: "my-password" } });
    const listAsksBefore = asked.length;
    // the server stores the passkey while register-verify runs
    rows.push({ id: "p1", name: "Chrome 159" });
    fireEvent.click(view.getByRole("button", { name: "Add passkey" }));
    await view.findByText("Chrome 159", { selector: "li" });
    expect(asked.length).toBeGreaterThan(listAsksBefore);
  });

  test("after adding, the form folds to an add-another button and a toast confirms it; the button reopens it", async () => {
    const view = renderPanel([], undefined, { password: true, mfa: false, mailCode: false });
    fireEvent.change(await view.findByLabelText(/^Password/), { target: { value: "my-password" } });
    fireEvent.click(view.getByRole("button", { name: "Add passkey" }));

    await view.findByText(
      "On this device you can now sign in with fingerprint, face or device PIN.",
    );
    expect(view.queryByLabelText(/^Password/)).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Add another passkey" }));
    await view.findByLabelText(/^Password/);
  });

  test("an account that already has passkeys starts with the folded form", async () => {
    const view = renderPanel(
      [],
      undefined,
      { password: true, mfa: false, mailCode: false },
      { rows: () => [{ id: "p1", name: "Chrome 159" }], asked: [] },
    );
    await view.findByRole("button", { name: "Add another passkey" });
    expect(view.queryByLabelText(/^Password/)).toBeNull();
  });

  test("deleting the last passkey opens the form again with the first-passkey wording", async () => {
    let rows: readonly ListRow[] = [{ id: "p1", name: "Chrome 159" }];
    const view = renderPanel(
      [],
      undefined,
      { password: true, mfa: false, mailCode: false },
      { rows: () => rows, asked: [] },
    );
    await view.findByRole("button", { name: "Add another passkey" });

    rows = [];
    fireEvent.click(view.getByRole("button", { name: "reload list" }));

    await view.findByLabelText(/^Password/);
    view.getByRole("button", { name: "Add passkey" });
    expect(view.queryByRole("button", { name: "Add another passkey" })).toBeNull();
  });

  test("while the browser asks for the device the name stays and the user is told what to do", async () => {
    Object.defineProperty(navigator, "credentials", {
      value: { create: () => new Promise(() => {}) },
      configurable: true,
    });
    const view = renderPanel([], undefined, { password: true, mfa: false, mailCode: false });
    const password = await view.findByLabelText(/^Password/);
    fireEvent.change(view.getByLabelText(/^Name/), { target: { value: "Work laptop" } });
    fireEvent.change(password, { target: { value: "my-password" } });
    fireEvent.click(view.getByRole("button", { name: "Add passkey" }));

    await view.findByText("Follow your device's instructions (fingerprint, face or PIN).");
    const name = view.getByLabelText(/^Name/) as HTMLInputElement;
    expect(name.value).toBe("Work laptop");
    expect(name.disabled).toBe(false);
  });

  test("the name field explains itself and the button area says what the device asks next", async () => {
    const view = renderPanel([], undefined, { password: true, mfa: false, mailCode: false });
    await view.findByLabelText(/^Password/);
    const help = view.getByText(
      "This is how you recognize this passkey in the list later. You can keep the suggestion.",
    );
    const name = view.getByLabelText(/^Name/);
    expect(name.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    view.getByText("Your device will then ask for your fingerprint, face or PIN.");
    expect(
      view.queryByText("Follow your device's instructions (fingerprint, face or PIN)."),
    ).toBeNull();
  });

  test("an empty password is reported on click, not by a disabled button", async () => {
    const view = renderPanel([], undefined, { password: true, mfa: false, mailCode: false });
    await view.findByLabelText(/^Password/);
    const add = view.getByRole("button", { name: "Add passkey" });
    expect(view.queryByLabelText(/^Code from your app/)).toBeNull();
    expect(add.hasAttribute("disabled")).toBe(false);
    fireEvent.click(add);
    view.getByText("Please fill in this field.");
    fireEvent.change(view.getByLabelText(/^Password/), { target: { value: "my-password" } });
    expect(view.queryByText("Please fill in this field.")).toBeNull();
  });

  test("an account without password and second factor asks for a code from the mailbox", async () => {
    const writes: Write[] = [];
    const view = renderPanel(writes, undefined, { password: false, mfa: false, mailCode: true });
    await view.findByRole("button", { name: "Send code by e-mail" });
    expect(view.queryByLabelText(/^Password/)).toBeNull();
    const add = view.getByRole("button", { name: "Add passkey" });
    expect(add.hasAttribute("disabled")).toBe(false);
    fireEvent.click(add);
    view.getByText("Send the code by e-mail first.");
    expect(writes).toEqual([]);

    fireEvent.click(view.getByRole("button", { name: "Send code by e-mail" }));
    fireEvent.change(await view.findByLabelText(/^Code from the e-mail/), {
      target: { value: "123456" },
    });
    fireEvent.change(view.getByLabelText(/^Code from the e-mail/), { target: { value: "12345" } });
    fireEvent.click(add);
    view.getByText("Please enter all 6 digits.");
    fireEvent.change(view.getByLabelText(/^Code from the e-mail/), { target: { value: "123456" } });
    fireEvent.click(add);

    await waitFor(() => {
      expect(writes.map((w) => w.type)).toEqual([
        AuthPasskeyHandlers.registerCodeRequest,
        AuthPasskeyHandlers.registerOptions,
        AuthPasskeyHandlers.registerVerify,
      ]);
    });
    expect(writes[2]?.payload).toMatchObject({ emailRequestId: "request-1", emailCode: "123456" });
    expect(writes[2]?.payload).not.toHaveProperty("currentPassword");
  });

  test("a wrong password shows the confirmation error", async () => {
    const view = renderPanel([], "passkey_reauth_required", {
      password: true,
      mfa: false,
      mailCode: false,
    });
    fireEvent.change(await view.findByLabelText(/^Password/), { target: { value: "wrong" } });
    fireEvent.click(view.getByRole("button", { name: "Add passkey" }));
    await waitFor(() => {
      view.getByText("The password or the code from your app is not correct.");
    });
  });

  test("suggests a name from the device", () => {
    expect(
      suggestPasskeyName(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
      ),
    ).toContain("Safari");
    expect(suggestPasskeyName(null)).toBeNull();
  });
});
