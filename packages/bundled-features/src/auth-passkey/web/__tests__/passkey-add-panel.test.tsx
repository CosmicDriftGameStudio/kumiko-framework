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
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher, type MockWriteHandler } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, defaultTokens } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { AuthPasskeyHandlers } from "../constants.ts";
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

function renderPanel(writes: Write[]) {
  const write: MockWriteHandler = async (type, payload) => {
    writes.push({ type, payload });
    return {
      isSuccess: true,
      data: type === AuthPasskeyHandlers.registerOptions ? { options: {} } : {},
    };
  };
  const dispatcher = createMockDispatcher({
    write,
    query: async () => ({ isSuccess: true, data: null }),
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
            <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
          </LiveEventsProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>
  );
  return render(<PasskeyAddPanel />, { wrapper });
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
    const input = view.getByLabelText(/^Name/);
    fireEvent.change(input, { target: { value: "Work laptop" } });
    fireEvent.click(view.getByRole("button", { name: "Add passkey" }));
    await waitFor(() => {
      expect(writes.map((w) => w.type)).toEqual([
        AuthPasskeyHandlers.registerOptions,
        AuthPasskeyHandlers.registerVerify,
      ]);
    });
    expect(writes[1]?.payload).toMatchObject({ name: "Work laptop", response: { id: "cred-1" } });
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
