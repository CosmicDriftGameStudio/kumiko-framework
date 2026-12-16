// secretMint mints a one-time secret from a write-handler's own
// success payload. This renders the real path (KumikoScreen → SecretMintBody
// → RenderEdit) under a stub dispatcher, proving: (1) the secret is absent
// before submit, (2) only the whitelisted reveal.fields survive the submit —
// a stray "id" in the payload never leaks, (3) confirming clears the reveal
// from the DOM, (4) no query call ever runs that could reload the secret.

import { describe, expect, test } from "bun:test";
import type {
  SecretMintScreenDefinition,
  TextFieldDef,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { TENANT_CURRENCY_CONFIG_KEY } from "@cosmicdrift/kumiko-types/fields";
import { fireEvent, render, screen as rtlScreen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  type TranslationsByLocale,
} from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { PageHeaderSlotAvailableProvider } from "../../page-header-slot.ts";
import {
  type BannerProps,
  type ButtonProps,
  type CardProps,
  type FormProps,
  type InputProps,
  type PageHeaderProps,
  PrimitivesProvider,
  type SecretRevealProps,
  type SectionProps,
  type TextProps,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import { NavProvider, type NavTarget } from "../nav.tsx";

const cardOptionsSeen: Array<CardProps["options"]> = [];

const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;
const noop = () => null;

const testButton: ComponentType<ButtonProps> = ({ children, onClick, testId, type, disabled }) => (
  <button type={type ?? "button"} data-testid={testId} onClick={onClick} disabled={disabled}>
    {children}
  </button>
);

const testForm: ComponentType<FormProps> = ({ children, actions, secondaryActions, onSubmit }) => (
  <form
    onSubmit={(e) => {
      e.preventDefault();
      onSubmit();
    }}
  >
    {children}
    {secondaryActions}
    {actions}
  </form>
);

const testInput: ComponentType<InputProps> = (props) => {
  if (props.kind === "boolean") {
    return (
      <input
        type="checkbox"
        aria-label={props.name}
        data-testid={`input-${props.name}`}
        checked={props.value}
        onChange={(e) => props.onChange(e.target.checked)}
      />
    );
  }
  if (props.kind === "text") {
    return (
      <input
        aria-label={props.name}
        data-testid={`input-${props.name}`}
        value={props.value}
        autoComplete={props.autoComplete}
        onChange={(e) => props.onChange(e.target.value)}
      />
    );
  }
  return null;
};

const testSection: ComponentType<SectionProps> = ({ testId, children }) => (
  <div data-testid={testId}>{children}</div>
);
const testBanner: ComponentType<BannerProps> = ({ children, testId, variant }) => (
  <div data-testid={testId} data-variant={variant}>
    {children}
  </div>
);
const testText: ComponentType<TextProps> = ({ children, testId }) => (
  <span data-testid={testId}>{children}</span>
);
// Renders every value's raw text plus a `data-qr` marker — lets tests assert
// both DOM-leak absence (no query needed to find rendered text) and that
// display: "qr" reaches the primitive as `qr: true`.
const testSecretReveal: ComponentType<SecretRevealProps> = ({ values, testId }) => (
  <div data-testid={testId}>
    {values.map((v) => (
      <div key={v.label} data-testid={`secret-value-${v.label}`} data-qr={String(v.qr === true)}>
        {v.value}
      </div>
    ))}
  </div>
);

const testPageHeader: ComponentType<PageHeaderProps> = ({ title }) => (
  <div data-testid="test-page-header-title">{title}</div>
);

const testPrimitives = createStubPrimitives({
  Button: testButton,
  Banner: testBanner,
  Field: ({
    children,
    description,
    issues,
  }: {
    children?: ReactNode;
    description?: ReactNode;
    issues?: readonly { readonly i18nKey: string }[];
  }) => (
    <div>
      {description}
      {children}
      {issues?.map((issue) => issue.i18nKey)}
    </div>
  ),
  Input: testInput,
  DataTable: noop,
  Form: testForm,
  Section: testSection,
  Card: ({ children, options }: CardProps) => {
    cardOptionsSeen.push(options);
    return children;
  },
  Grid: passChildren,
  GridCell: passChildren,
  Text: testText,
  Heading: passChildren,
  Dialog: noop,
  Modal: noop,
  Lightbox: noop,
  ConfigSourceBadge: noop,
  ConfigCascadeView: noop,
  Link: noop,
  SecretReveal: testSecretReveal,
});

const mintScreen: SecretMintScreenDefinition = {
  id: "mint-token",
  type: "secretMint",
  handler: "shop:write:token:mint",
  fields: { label: { type: "text" } as TextFieldDef },
  layout: { sections: [{ title: "Mint", fields: ["label"] }] },
  reveal: { fields: [{ field: "token", label: "Token" }] },
};

function buildSchema(screen: SecretMintScreenDefinition): FeatureSchema {
  return {
    featureName: "shop",
    entities: {},
    screens: [screen],
  } as FeatureSchema;
}

function stubDispatcher(writeData: unknown): {
  dispatcher: Dispatcher;
  queryCalls: unknown[];
} {
  const queryCalls: unknown[] = [];
  const dispatcher: Dispatcher = createMockDispatcher({
    write: async () => ({ isSuccess: true, data: writeData }),
    query: async (type: string, payload: unknown) => {
      queryCalls.push({ type, payload });
      return { isSuccess: true, data: {} };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  return { dispatcher, queryCalls };
}

// Keyed stub — one write-response per handler QN, and every write call
// recorded with its full payload — for scenarios with more than one
// write-handler in play (mint + confirm).
function stubMultiWriteDispatcher(responses: Readonly<Record<string, unknown>>): {
  dispatcher: Dispatcher;
  writeCalls: Array<{ readonly command: string; readonly payload: unknown }>;
} {
  const writeCalls: Array<{ readonly command: string; readonly payload: unknown }> = [];
  const dispatcher: Dispatcher = createMockDispatcher({
    write: async (command: string, payload: unknown) => {
      writeCalls.push({ command, payload });
      return { isSuccess: true, data: responses[command] ?? {} };
    },
    query: async () => ({ isSuccess: true, data: {} }),
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  return { dispatcher, writeCalls };
}

function renderMintScreen(
  dispatcher: Dispatcher,
  screen: SecretMintScreenDefinition = mintScreen,
  navigate: (target: NavTarget) => void = () => {},
  shellHeader?: { readonly translations: TranslationsByLocale },
) {
  const qn = `shop:screen:${screen.id}`;
  const primitives =
    shellHeader !== undefined ? { ...testPrimitives, PageHeader: testPageHeader } : testPrimitives;
  const screenBody = <KumikoScreen schema={buildSchema(screen)} qn={qn} />;
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[shellHeader?.translations ?? {}, kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <NavProvider
          value={{
            route: { screenId: qn },
            navigate,
            replace: () => {},
            hrefFor: () => "",
            searchParams: {},
            setSearchParams: () => {},
          }}
        >
          <PrimitivesProvider value={primitives}>
            {shellHeader !== undefined ? (
              <PageHeaderSlotAvailableProvider value={true}>
                {screenBody}
              </PageHeaderSlotAvailableProvider>
            ) : (
              screenBody
            )}
          </PrimitivesProvider>
        </NavProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

async function closeReveal(): Promise<void> {
  const button = rtlScreen.getByTestId<HTMLButtonElement>("kumiko-screen-secret-mint-confirm");
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

describe("SecretMintBody", () => {
  test("before submit: the secret is not in the DOM", () => {
    const { dispatcher } = stubDispatcher({ token: "kpat_secret", id: "x" });
    renderMintScreen(dispatcher);
    expect(rtlScreen.queryByText("kpat_secret")).toBeNull();
  });

  test("after a successful submit: only the whitelisted reveal field appears — not the payload's other fields", async () => {
    const { dispatcher } = stubDispatcher({ token: "kpat_secret", id: "x" });
    renderMintScreen(dispatcher);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());
    expect(rtlScreen.queryByText("x")).toBeNull();
  });

  test("an app path reaches the reveal, an instant is shown as a date; a missing one leaves no row", async () => {
    const { dispatcher } = stubDispatcher({
      token: "kpat_secret",
      path: "/api/mcp",
      until: "2027-03-16T09:00:00Z",
    });
    renderMintScreen(dispatcher, {
      ...mintScreen,
      reveal: {
        fields: [
          { field: "token", label: "Token" },
          { field: "path", label: "Address", display: "appUrl" },
          { field: "until", label: "Valid until", display: "date", copyable: false },
          { field: "absent", label: "Absent", display: "appUrl" },
        ],
      },
    });

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));

    const reveal = await rtlScreen.findByTestId("kumiko-screen-secret-mint-reveal");
    expect(reveal.textContent).toContain("/api/mcp");
    expect(reveal.textContent).toContain("March 16, 2027");
    expect(reveal.textContent).not.toContain("Absent");
  });

  test("an unreadable date is shown as it came and never hides the secret", async () => {
    const { dispatcher } = stubDispatcher({ token: "kpat_secret", until: "soon" });
    renderMintScreen(dispatcher, {
      ...mintScreen,
      reveal: {
        fields: [
          { field: "token", label: "Token" },
          { field: "until", label: "Valid until", display: "date" },
        ],
      },
    });

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));

    const reveal = await rtlScreen.findByTestId("kumiko-screen-secret-mint-reveal");
    expect(reveal.textContent).toContain("kpat_secret");
    expect(reveal.textContent).toContain("soon");
  });

  test("confirming the reveal clears the secret from the DOM", async () => {
    const { dispatcher } = stubDispatcher({ token: "kpat_secret", id: "x" });
    renderMintScreen(dispatcher);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    await closeReveal();
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).toBeNull());
  });

  test("the second half of a double-click on the mint button does not close the reveal", async () => {
    const { dispatcher } = stubDispatcher({ token: "kpat_secret", id: "x" });
    renderMintScreen(dispatcher);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    fireEvent.click(rtlScreen.getByTestId("kumiko-screen-secret-mint-confirm"));
    expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull();
    expect(rtlScreen.queryByTestId("kumiko-screen-secret-mint-done")).toBeNull();
    await closeReveal();
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).toBeNull());
  });

  test("the app shell shows the reveal title in the page header", async () => {
    const { dispatcher } = stubDispatcher({ token: "kpat_secret", id: "x" });
    renderMintScreen(
      dispatcher,
      { ...mintScreen, reveal: { ...mintScreen.reveal, title: "shop:token.created" } },
      () => {},
      { translations: { en: { "shop:token.created": "Token created" } } },
    );

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());
    expect(rtlScreen.getByTestId("test-page-header-title").textContent).toBe("Token created");
  });

  test("the secret is never fetched via a query — it only ever comes from the write result", async () => {
    const { dispatcher, queryCalls } = stubDispatcher({ token: "kpat_secret", id: "x" });
    renderMintScreen(dispatcher);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    expect(queryCalls.length).toBe(0);
  });

  test("the reveal is a form screen without a card, the done phase is the screen body", async () => {
    cardOptionsSeen.length = 0;
    const { dispatcher } = stubDispatcher({ token: "kpat_secret", id: "x" });
    renderMintScreen(dispatcher);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());
    expect(cardOptionsSeen).toEqual([]);

    await closeReveal();
    await waitFor(() =>
      expect(rtlScreen.queryByTestId("kumiko-screen-secret-mint-done")).not.toBeNull(),
    );
    expect(cardOptionsSeen.at(-1)).toEqual({ screenBody: true });
  });

  test("acknowledging without a confirm step and without a redirect shows the done banner", async () => {
    const { dispatcher } = stubDispatcher({ token: "kpat_secret", id: "x" });
    renderMintScreen(dispatcher);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    await closeReveal();
    await waitFor(() =>
      expect(rtlScreen.queryByTestId("kumiko-screen-secret-mint-done")).not.toBeNull(),
    );
  });

  test("acknowledging with a redirect navigates instead of showing the done banner", async () => {
    const { dispatcher } = stubDispatcher({ token: "kpat_secret", id: "x" });
    const navigateCalls: NavTarget[] = [];
    renderMintScreen(dispatcher, { ...mintScreen, redirect: "after-mint" }, (target) =>
      navigateCalls.push(target),
    );

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    await closeReveal();
    await waitFor(() => expect(navigateCalls.length).toBe(1));
    expect(navigateCalls[0]).toEqual({ screenId: "after-mint" });
    expect(rtlScreen.queryByTestId("kumiko-screen-secret-mint-done")).toBeNull();
  });

  test("a reveal with a hint shows an info banner and no warning banner", async () => {
    const hintScreen: SecretMintScreenDefinition = {
      ...mintScreen,
      reveal: { fields: [{ field: "token", label: "Token" }], hint: "We sent a code" },
    };
    const { dispatcher } = stubDispatcher({ token: "abc", id: "x" });
    renderMintScreen(dispatcher, hintScreen);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));

    const hint = await rtlScreen.findByTestId("kumiko-screen-secret-mint-hint");
    expect(hint.getAttribute("data-variant")).toBe("primary");
    expect(hint.textContent).toBe("We sent a code");
    expect(rtlScreen.queryByTestId("kumiko-screen-secret-mint-warning")).toBeNull();
  });

  test("a reveal field with display 'qr' reaches the SecretReveal primitive with qr: true", async () => {
    const qrScreen: SecretMintScreenDefinition = {
      ...mintScreen,
      reveal: { fields: [{ field: "token", label: "Token", display: "qr" }] },
    };
    const { dispatcher } = stubDispatcher({ token: "otpauth://totp/x?secret=ABC", id: "x" });
    renderMintScreen(dispatcher, qrScreen);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));

    await waitFor(() =>
      expect(rtlScreen.getByTestId("secret-value-Token").getAttribute("data-qr")).toBe("true"),
    );
  });

  test("an input-less secretMint (no fields) has an active submit button and dispatches the mint handler on click", async () => {
    const inputLessScreen: SecretMintScreenDefinition = {
      id: "mint-token",
      type: "secretMint",
      handler: "shop:write:token:mint",
      fields: {},
      layout: { sections: [] },
      reveal: { fields: [{ field: "token", label: "Token" }] },
    };
    const { dispatcher, writeCalls } = stubMultiWriteDispatcher({
      "shop:write:token:mint": { token: "kpat_secret" },
    });
    renderMintScreen(dispatcher, inputLessScreen);

    const submit = rtlScreen.getByTestId("render-edit-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());
    expect(writeCalls.map((c) => c.command)).toEqual(["shop:write:token:mint"]);
  });
});

describe("SecretMintBody tenant-declared money currency", () => {
  const moneyMintScreen: SecretMintScreenDefinition = {
    id: "mint-token",
    type: "secretMint",
    handler: "shop:write:token:mint",
    fields: {
      limit: { type: "money", currency: { kind: "tenant" } } as unknown as TextFieldDef,
    },
    layout: { sections: [{ title: "Mint", fields: ["limit"] }] },
    reveal: { fields: [{ field: "token", label: "Token" }] },
  };

  test("holds the mint form until the tenant currency landed, then renders it", async () => {
    let releaseConfig: (() => void) | undefined;
    const configLanded = new Promise<void>((resolve) => {
      releaseConfig = resolve;
    });
    const dispatcher = createMockDispatcher({
      write: async () => ({ isSuccess: true, data: { token: "kpat_secret" } }),
      query: async () => {
        await configLanded;
        return {
          isSuccess: true,
          data: { [TENANT_CURRENCY_CONFIG_KEY]: { value: "CHF" } },
        };
      },
    });
    renderMintScreen(dispatcher, moneyMintScreen);

    expect(rtlScreen.queryByTestId("kumiko-screen-loading")).not.toBeNull();
    expect(rtlScreen.queryByTestId("render-edit-submit")).toBeNull();

    releaseConfig?.();
    await waitFor(() => expect(rtlScreen.queryByTestId("render-edit-submit")).not.toBeNull());
  });
});

describe("SecretMintBody missing reveal fields", () => {
  test("a write result without any declared reveal field shows an error instead of an empty reveal card", async () => {
    const { dispatcher } = stubDispatcher({ id: "x" });
    const loggedErrors: unknown[][] = [];
    // biome-ignore lint/suspicious/noConsole: capturing the logged diagnostic
    const originalConsoleError = console.error;
    console.error = (...args: unknown[]) => {
      loggedErrors.push(args);
    };
    try {
      renderMintScreen(dispatcher);
      fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
      fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));

      await waitFor(() =>
        expect(rtlScreen.queryByTestId("kumiko-screen-secret-mint-missing")).not.toBeNull(),
      );
    } finally {
      console.error = originalConsoleError;
    }
    expect(rtlScreen.queryByTestId("kumiko-screen-secret-mint-card")).toBeNull();
    expect(rtlScreen.queryByTestId("render-edit-submit")).toBeNull();
    expect(String(loggedErrors[0]?.[0])).toContain("token");
  });
});

describe("SecretMintBody confirm step", () => {
  const mintScreenWithConfirm: SecretMintScreenDefinition = {
    ...mintScreen,
    confirm: {
      handler: "shop:write:token:confirm",
      fields: { code: { type: "text" } as TextFieldDef },
      layout: { sections: [{ title: "Confirm", fields: ["code"] }] },
      carry: ["setupToken"],
    },
  };

  // The submit is disabled until the code is entered; wait for it to enable before clicking.
  async function enterConfirmCodeAndSubmit(code: string): Promise<void> {
    fireEvent.change(rtlScreen.getByLabelText(/code/i), { target: { value: code } });
    await waitFor(() =>
      expect(rtlScreen.getByTestId<HTMLButtonElement>("render-edit-submit").disabled).toBe(false),
    );
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
  }

  test("renders the confirm form instead of the acknowledge button, and submits the confirm form's own values merged with the carried mint-payload field", async () => {
    const { dispatcher, writeCalls } = stubMultiWriteDispatcher({
      "shop:write:token:mint": { token: "kpat_secret", id: "x", setupToken: "stok_123" },
      "shop:write:token:confirm": {},
    });
    renderMintScreen(dispatcher, mintScreenWithConfirm);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    // No bare acknowledge button — the confirm form takes its place.
    expect(rtlScreen.queryByTestId("kumiko-screen-secret-mint-confirm")).toBeNull();

    await enterConfirmCodeAndSubmit("123456");

    await waitFor(() =>
      expect(writeCalls.some((c) => c.command === "shop:write:token:confirm")).toBe(true),
    );
    const confirmCall = writeCalls.find((c) => c.command === "shop:write:token:confirm");
    expect(confirmCall?.payload).toEqual({ code: "123456", setupToken: "stok_123" });
  });

  test("the confirm submit stays disabled until the code is entered; a click before that dispatches nothing", async () => {
    const { dispatcher, writeCalls } = stubMultiWriteDispatcher({
      "shop:write:token:mint": { token: "kpat_secret", id: "x", setupToken: "stok_123" },
      "shop:write:token:confirm": {},
    });
    renderMintScreen(dispatcher, mintScreenWithConfirm);
    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    const submit = rtlScreen.getByTestId<HTMLButtonElement>("render-edit-submit");
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(writeCalls.map((c) => c.command)).toEqual(["shop:write:token:mint"]);

    await enterConfirmCodeAndSubmit("123456");
    await waitFor(() =>
      expect(writeCalls.map((c) => c.command)).toEqual([
        "shop:write:token:mint",
        "shop:write:token:confirm",
      ]),
    );
  });

  describe("shell title of the confirm form", () => {
    async function revealWithConfirm(translations: TranslationsByLocale): Promise<void> {
      const { dispatcher } = stubMultiWriteDispatcher({
        "shop:write:token:mint": { token: "kpat_secret", setupToken: "stok_123" },
      });
      renderMintScreen(dispatcher, mintScreenWithConfirm, () => {}, { translations });
      fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
      fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
      await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());
    }

    test("resolves the parent screen's translated title, not the synthetic confirm id", async () => {
      await revealWithConfirm({ "en-US": { "screen:mint-token.title": "Mint a token" } });

      expect(rtlScreen.getByTestId("test-page-header-title").textContent).toBe("Mint a token");
      expect(document.body.textContent).not.toContain(":confirm");
    });

    test("without a translation it falls back to the parent screen id", async () => {
      await revealWithConfirm({});

      expect(rtlScreen.getByTestId("test-page-header-title").textContent).toBe("mint-token");
      expect(document.body.textContent).not.toContain(":confirm");
    });
  });

  test("the reveal phase is one screen form: reveal content leads the code field, with no nested card", async () => {
    cardOptionsSeen.length = 0;
    const { dispatcher } = stubMultiWriteDispatcher({
      "shop:write:token:mint": { token: "kpat_secret", setupToken: "stok_123" },
    });
    renderMintScreen(dispatcher, mintScreenWithConfirm);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    expect(document.querySelectorAll("form").length).toBe(1);
    const lead = rtlScreen.getByTestId("kumiko-screen-secret-mint-card");
    const codeField = rtlScreen.getByLabelText(/code/i);
    // happy-dom wraps <form> in a proxy, so compare by lookup, not identity or contains().
    const form = codeField.closest("form");
    expect(form).not.toBeNull();
    expect(form?.querySelector("[data-testid=kumiko-screen-secret-mint-card]")).not.toBeNull();
    for (const id of ["kumiko-screen-secret-mint-warning", "kumiko-screen-secret-mint-reveal"]) {
      const part = rtlScreen.getByTestId(id);
      expect(lead.contains(part)).toBe(true);
      expect(part.compareDocumentPosition(codeField) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
        0,
      );
    }
    expect(lead.contains(codeField)).toBe(false);
    expect(cardOptionsSeen.length).toBe(0);
  });

  test("a carried field that is not in reveal.fields never appears in the DOM", async () => {
    const { dispatcher } = stubMultiWriteDispatcher({
      "shop:write:token:mint": { token: "kpat_secret", id: "x", setupToken: "stok_123" },
    });
    renderMintScreen(dispatcher, mintScreenWithConfirm);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    expect(rtlScreen.queryByText("stok_123")).toBeNull();
  });

  test("without a redirect, a successful confirm shows the done banner", async () => {
    const { dispatcher } = stubMultiWriteDispatcher({
      "shop:write:token:mint": { token: "kpat_secret", id: "x", setupToken: "stok_123" },
      "shop:write:token:confirm": {},
    });
    renderMintScreen(dispatcher, mintScreenWithConfirm);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    await enterConfirmCodeAndSubmit("123456");

    await waitFor(() =>
      expect(rtlScreen.queryByTestId("kumiko-screen-secret-mint-done")).not.toBeNull(),
    );
    expect(rtlScreen.queryByText("kpat_secret")).toBeNull();
  });

  test("without redirect or cancelTarget, cancelling the confirm step restarts at the mint form and drops the secret", async () => {
    const { dispatcher } = stubMultiWriteDispatcher({
      "shop:write:token:mint": { token: "kpat_secret", id: "x", setupToken: "stok_123" },
    });
    renderMintScreen(dispatcher, mintScreenWithConfirm);

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    fireEvent.click(rtlScreen.getByTestId("render-edit-cancel"));

    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).toBeNull());
    expect(rtlScreen.queryByLabelText(/label/i)).not.toBeNull();
    expect(rtlScreen.queryByTestId("kumiko-screen-secret-mint-done")).toBeNull();
  });

  test("with a cancelTarget, cancelling navigates away and drops the secret from a screen that stays mounted", async () => {
    const { dispatcher } = stubMultiWriteDispatcher({
      "shop:write:token:mint": { token: "kpat_secret", id: "x", setupToken: "stok_123" },
    });
    const navigateCalls: NavTarget[] = [];
    renderMintScreen(
      dispatcher,
      { ...mintScreenWithConfirm, cancelTarget: "token-list" },
      (target) => navigateCalls.push(target),
    );

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());

    fireEvent.click(rtlScreen.getByTestId("render-edit-cancel"));

    expect(navigateCalls).toEqual([{ screenId: "token-list" }]);
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).toBeNull());
  });
});

describe("SecretMintBody reveal.acknowledge gate", () => {
  const gatedMintScreen: SecretMintScreenDefinition = {
    ...mintScreen,
    reveal: { ...mintScreen.reveal, acknowledge: "I saved it" },
  };
  const gatedConfirmScreen: SecretMintScreenDefinition = {
    ...gatedMintScreen,
    confirm: {
      handler: "shop:write:token:confirm",
      fields: { code: { type: "text", autoComplete: "one-time-code" } as TextFieldDef },
      layout: { sections: [{ title: "Confirm", fields: ["code"] }] },
      carry: ["setupToken"],
    },
  };

  async function mintUntilReveal(screen: SecretMintScreenDefinition, writes: unknown) {
    const { dispatcher, writeCalls } = stubMultiWriteDispatcher({
      "shop:write:token:mint": writes,
      "shop:write:token:confirm": {},
    });
    renderMintScreen(dispatcher, screen);
    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull());
    return writeCalls;
  }

  test("the acknowledge button stays disabled until the checkbox is ticked", async () => {
    await mintUntilReveal(gatedMintScreen, { token: "kpat_secret" });

    const button = rtlScreen.getByTestId<HTMLButtonElement>("kumiko-screen-secret-mint-confirm");
    expect(button.disabled).toBe(true);
    fireEvent.click(rtlScreen.getByTestId("input-secret-mint-acknowledge"));
    expect(button.disabled).toBe(false);
  });

  test("submitting without the tick keeps the secret and says what is missing", async () => {
    await mintUntilReveal(gatedMintScreen, { token: "kpat_secret" });

    const button = rtlScreen.getByTestId("kumiko-screen-secret-mint-confirm");
    const form = button.closest("form");
    if (form === null) throw new Error("the closing button is not inside a form");
    fireEvent.submit(form);
    expect(rtlScreen.queryByText("kpat_secret")).not.toBeNull();
    expect(rtlScreen.queryByText("kumiko.validation.required")).not.toBeNull();

    fireEvent.click(rtlScreen.getByTestId("input-secret-mint-acknowledge"));
    expect(rtlScreen.queryByText("kumiko.validation.required")).toBeNull();
    await closeReveal();
    await waitFor(() => expect(rtlScreen.queryByText("kpat_secret")).toBeNull());
  });

  test("the confirm submit is blocked until ticked, and the tick never reaches the payload", async () => {
    const writeCalls = await mintUntilReveal(gatedConfirmScreen, {
      token: "kpat_secret",
      setupToken: "stok_123",
    });

    fireEvent.change(rtlScreen.getByLabelText(/code/i), { target: { value: "123456" } });
    const submit = rtlScreen.getByTestId<HTMLButtonElement>("render-edit-submit");
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(writeCalls.map((c) => c.command)).toEqual(["shop:write:token:mint"]);

    fireEvent.click(rtlScreen.getByTestId("input-secret-mint-acknowledge"));
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);

    await waitFor(() =>
      expect(writeCalls.some((c) => c.command === "shop:write:token:confirm")).toBe(true),
    );
    const confirmCall = writeCalls.find((c) => c.command === "shop:write:token:confirm");
    expect(confirmCall?.payload).toEqual({ code: "123456", setupToken: "stok_123" });
  });

  test("a text field's autoComplete reaches the input", async () => {
    await mintUntilReveal(gatedConfirmScreen, { token: "kpat_secret", setupToken: "stok_123" });

    expect(rtlScreen.getByLabelText(/code/i).getAttribute("autocomplete")).toBe("one-time-code");
  });
});

describe("SecretMintBody help text, load and conditional fields", () => {
  const tokenFields = {
    label: { type: "text" } as TextFieldDef,
    runtime: { type: "text" } as TextFieldDef,
    notify: { type: "boolean" },
    code: { type: "text", required: true } as TextFieldDef,
  } as SecretMintScreenDefinition["fields"];
  const richScreen: SecretMintScreenDefinition = {
    id: "mint-rich",
    type: "secretMint",
    handler: "shop:write:token:mint",
    fields: tokenFields,
    layout: {
      sections: [
        {
          title: "Mint",
          fields: [
            "label",
            "runtime",
            "notify",
            { field: "code", visible: { field: "notify", eq: true } },
          ],
        },
      ],
    },
    fieldDescriptions: { label: "shop.help.label" },
    load: { query: "shop:query:token-defaults" },
    reveal: { fields: [{ field: "token", label: "Token" }] },
  };

  function renderRich(screen: SecretMintScreenDefinition = richScreen, defaults: unknown = {}) {
    const writeCalls: unknown[] = [];
    const dispatcher: Dispatcher = createMockDispatcher({
      write: async (_command: string, payload: unknown) => {
        writeCalls.push(payload);
        return { isSuccess: true, data: { token: "kpat_secret" } };
      },
      query: async () => ({ isSuccess: true, data: defaults }),
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    renderMintScreen(dispatcher, screen, undefined, {
      translations: { "en-US": { "shop.help.label": "Name of the token" } },
    });
    return writeCalls;
  }

  test("the help text appears under the field", async () => {
    renderRich();
    await waitFor(() => expect(rtlScreen.queryByText("Name of the token")).not.toBeNull());
  });

  test("load fills the start values and wins over the field default", async () => {
    renderRich(
      {
        ...richScreen,
        fields: { ...tokenFields, runtime: { type: "text", default: "10" } as TextFieldDef },
      },
      { runtime: "30", notAField: "x" },
    );
    await waitFor(() =>
      expect((rtlScreen.getByLabelText(/runtime/i) as HTMLInputElement).value).toBe("30"),
    );
  });

  test("the form does not appear before the load answered", () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      query: () => new Promise(() => {}),
    });
    renderMintScreen(dispatcher, richScreen);
    expect(rtlScreen.queryByLabelText(/label/i)).toBeNull();
  });

  test("a conditional field shows only while its condition holds, and a hidden required field does not block submit", async () => {
    const writeCalls = renderRich();
    await waitFor(() => expect(rtlScreen.queryByLabelText(/label/i)).not.toBeNull());
    expect(rtlScreen.queryByTestId("input-code")).toBeNull();

    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "n" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(writeCalls).toHaveLength(1));

    expect(writeCalls[0]).not.toHaveProperty("code");
  });

  test("a loaded flag shows the conditional field", async () => {
    renderRich(richScreen, { notify: true });
    await waitFor(() => expect(rtlScreen.queryByTestId("input-code")).not.toBeNull());
  });

  test("a field with submit: false is not in the payload", async () => {
    const writeCalls = renderRich({
      ...richScreen,
      layout: {
        sections: [
          { title: "Mint", fields: ["label", { field: "runtime", submit: false }, "notify"] },
        ],
      },
    });
    await waitFor(() => expect(rtlScreen.queryByLabelText(/runtime/i)).not.toBeNull());
    fireEvent.change(rtlScreen.getByLabelText(/runtime/i), { target: { value: "5" } });
    fireEvent.change(rtlScreen.getByLabelText(/label/i), { target: { value: "n" } });
    fireEvent.click(rtlScreen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(writeCalls).toHaveLength(1));

    expect(writeCalls[0]).toMatchObject({ label: "n" });
    expect(writeCalls[0]).not.toHaveProperty("runtime");
  });
});
