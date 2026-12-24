// secretMint shows a one-time secret out of its write handler's own answer: mint form, reveal,
// optional confirm step, done. Only the declared reveal fields may ever reach the page.

import { describe, expect, spyOn, test } from "bun:test";
import type { SecretMintScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { TENANT_CURRENCY_CONFIG_KEY } from "@cosmicdrift/kumiko-types/fields";
import type { ReactNode } from "react";
import type { TranslationsByLocale } from "../../i18n.tsx";
import type {
  CardProps,
  FieldProps,
  PageHeaderProps,
  SecretRevealProps,
  SectionProps,
} from "../../primitives.tsx";
import {
  fireEvent,
  precedes,
  screen,
  waitFor,
  withPageHeader,
} from "../../web/__tests__/test-utils.tsx";
import { browser, press, type ScreenSetup, showScreen } from "./_screen-stage.tsx";
import { isDisabled, typedForm, typedInput, typeText } from "./_typed-form-stage.tsx";

const MINT = "app:write:token:mint";
const CONFIRM = "app:write:token:confirm";
const SUBMIT = "render-edit-submit";
const CLOSE = "kumiko-screen-secret-mint-confirm";
const DONE = "kumiko-screen-secret-mint-done";
const REVEAL = "kumiko-screen-secret-mint-reveal";
const TICK = "secret-mint-acknowledge";
const SECRET = "kpat_secret";

type MintOverrides = Partial<SecretMintScreenDefinition>;
const tokenReveal = { fields: [{ field: "token", label: "Token" }] };
const mintScreen = (overrides: MintOverrides = {}): SecretMintScreenDefinition => ({
  id: "mint-token",
  type: "secretMint",
  handler: MINT,
  fields: { label: { type: "text" } },
  layout: { sections: [{ title: "Mint", fields: ["label"] }] },
  reveal: tokenReveal,
  ...overrides,
});
const confirmStep = {
  confirm: {
    handler: CONFIRM,
    fields: { code: { type: "text", autoComplete: "one-time-code" } },
    layout: { sections: [{ title: "Confirm", fields: ["code"] }] },
    carry: ["setupToken"],
  },
} satisfies MintOverrides;
const tickFirst = { reveal: { ...tokenReveal, acknowledge: "I saved it" } };

let cards: CardProps["options"][] = [];
const RecordingCard = ({ options, children }: CardProps): ReactNode => {
  cards.push(options);
  return children;
};
const ExplainedField = ({ children, description, issues }: FieldProps): ReactNode => (
  <div>
    <span>{description}</span>
    {children}
    {issues?.map(({ i18nKey }) => (
      <span key={i18nKey}>{i18nKey}</span>
    ))}
  </div>
);
const MarkedSection = ({ testId, children }: SectionProps): ReactNode => (
  <div data-testid={testId}>{children}</div>
);
const PlainSecretReveal = ({ values, testId }: SecretRevealProps): ReactNode => (
  <ul data-testid={testId}>
    {values.map(({ label, value, qr }) => (
      <li key={label} data-qr={qr === true}>
        {label}: {value}
      </li>
    ))}
  </ul>
);
const PlainPageHeader = ({ title }: PageHeaderProps): ReactNode => <h1>{title}</h1>;

function openMint(definition: SecretMintScreenDefinition, setup: ScreenSetup = {}) {
  cards = [];
  return showScreen(definition, {
    locale: "en-US",
    ...setup,
    primitives: {
      ...typedForm,
      Card: RecordingCard,
      Field: ExplainedField,
      Section: MarkedSection,
      SecretReveal: PlainSecretReveal,
      PageHeader: PlainPageHeader,
    },
  });
}

const answering = (answer: unknown): ScreenSetup["server"] => ({
  write: async (type) => ({ isSuccess: true, data: type === MINT ? answer : {} }),
});
const fullAnswer = { token: SECRET, id: "internal-id", setupToken: "stok_123" };

/** Opens the screen, fills the mint form and submits it; the answer is on the page afterwards. */
async function mint(overrides: MintOverrides = {}, answer: unknown = fullAnswer, setup = {}) {
  const view = openMint(mintScreen(overrides), { server: answering(answer), ...setup });
  typeText("label", "My token");
  await press(SUBMIT);
  return view;
}
const pageText = () => document.body.textContent;
/** The close button ignores clicks right after the reveal; wait until it takes one. */
async function close() {
  await waitFor(() => expect(isDisabled(CLOSE)).toBe(false));
  await press(CLOSE);
}
async function confirmWithCode() {
  typeText("code", "123456");
  await waitFor(() => expect(isDisabled(SUBMIT)).toBe(false));
  await press(SUBMIT);
}
const revealedRows = () =>
  [...screen.getByTestId(REVEAL).children].map((row) => [
    row.textContent,
    row.getAttribute("data-qr"),
  ]);

describe("the reveal", () => {
  test("only the declared field of the answer appears, after the submit and without a query", async () => {
    const view = openMint(mintScreen(), { server: answering(fullAnswer) });
    expect(pageText()).not.toContain(SECRET);
    typeText("label", "My token");
    await press(SUBMIT);
    expect(revealedRows()).toEqual([[`Token: ${SECRET}`, "false"]]);
    expect(pageText()).not.toContain("internal-id");
    expect(view.queries).toEqual([]);
  });

  type RevealFields = SecretMintScreenDefinition["reveal"]["fields"];
  test.each<[string, RevealFields, object, string[][]]>([
    [
      "an app path and an instant as a date, a missing one leaves no row",
      [
        { field: "path", label: "Address", display: "appUrl" },
        { field: "until", label: "Valid until", display: "date", copyable: false },
        { field: "absent", label: "Absent", display: "appUrl" },
      ],
      { path: "/api/mcp", until: "2027-03-16T09:00:00Z" },
      [
        ["Address: /api/mcp", "false"],
        ["Valid until: March 16, 2027", "false"],
      ],
    ],
    [
      "an unreadable date as it came, never hiding the secret",
      [
        { field: "token", label: "Token" },
        { field: "until", label: "Valid until", display: "date" },
      ],
      { token: SECRET, until: "soon" },
      [
        [`Token: ${SECRET}`, "false"],
        ["Valid until: soon", "false"],
      ],
    ],
    [
      "a QR field as QR code",
      [{ field: "token", label: "Token", display: "qr" }],
      { token: "otpauth://totp/x?secret=ABC" },
      [["Token: otpauth://totp/x?secret=ABC", "true"]],
    ],
  ])("shows %s", async (_what, fields, answer, rows) => {
    await mint({ reveal: { fields } }, answer);
    expect(revealedRows()).toEqual(rows);
  });

  test("a hint shows an info banner instead of the warning", async () => {
    await mint({ reveal: { ...tokenReveal, hint: "We sent a code" } });
    const hint = screen.getByTestId("kumiko-screen-secret-mint-hint");
    expect(hint.getAttribute("data-variant")).toBe("primary");
    expect(hint.textContent).toBe("We sent a code");
    expect(screen.queryByTestId("kumiko-screen-secret-mint-warning")).toBeNull();
  });

  test("the app shell shows the reveal title in the page header", async () => {
    await mint({ reveal: { ...tokenReveal, title: "app:token.created" } }, fullAnswer, {
      frame: withPageHeader,
      translations: { en: { "app:token.created": "Token created" } },
    });
    expect(screen.getByRole("heading").textContent).toBe("Token created");
  });

  test("an answer without any declared field shows an error, not an empty reveal", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      await mint({}, { id: "x" });
      expect(String(logged.mock.calls[0]?.[0])).toContain("token");
    } finally {
      logged.mockRestore();
    }
    expect(screen.getByTestId("kumiko-screen-secret-mint-missing").textContent).toBe(
      "Something went wrong.",
    );
    expect(screen.queryByTestId("kumiko-screen-secret-mint-card")).toBeNull();
    expect(screen.queryByTestId(SUBMIT)).toBeNull();
  });
});

describe("closing the reveal", () => {
  test("drops the secret and shows the done banner as the screen body", async () => {
    await mint();
    expect(cards).toStrictEqual([]);
    await close();
    expect(pageText()).not.toContain(SECRET);
    expect(screen.queryByTestId(DONE)).not.toBeNull();
    expect(cards.at(-1)).toEqual({ screenBody: true });
    expect(browser.navigations).toEqual([]);
  });

  test("the second half of a double-click on the mint button does not close it", async () => {
    await mint();
    fireEvent.click(screen.getByTestId(CLOSE));
    expect(pageText()).toContain(SECRET);
    expect(screen.queryByTestId(DONE)).toBeNull();
    await close();
    expect(pageText()).not.toContain(SECRET);
  });

  test("a redirect navigates instead of showing the done banner", async () => {
    await mint({ redirect: "after-mint" });
    await close();
    expect(browser.navigations).toEqual([{ target: { screenId: "after-mint" } }]);
    expect(screen.queryByTestId(DONE)).toBeNull();
  });

  test("with an acknowledgement the button waits for the tick", async () => {
    await mint(tickFirst);
    expect(isDisabled(CLOSE)).toBe(true);
    fireEvent.click(typedInput(TICK));
    expect(isDisabled(CLOSE)).toBe(false);
  });

  test("submitting without the tick keeps the secret and says what is missing", async () => {
    await mint(tickFirst);
    const form = screen.getByTestId(CLOSE).closest("form");
    if (form === null) throw new Error("the closing button is not inside a form");
    fireEvent.submit(form);
    expect(pageText()).toContain(SECRET);
    expect(pageText()).toContain("kumiko.validation.required");
    fireEvent.click(typedInput(TICK));
    expect(pageText()).not.toContain("kumiko.validation.required");
    await close();
    expect(pageText()).not.toContain(SECRET);
  });
});

describe("the confirm step", () => {
  test("takes the place of the close button and sends its code with the carried field", async () => {
    const { dispatcher } = await mint(confirmStep);
    expect(pageText()).toContain(SECRET);
    expect(pageText()).not.toContain("stok_123");
    expect(screen.queryByTestId(CLOSE)).toBeNull();
    expect(typedInput("code").getAttribute("autocomplete")).toBe("one-time-code");
    expect(isDisabled(SUBMIT)).toBe(true);
    await press(SUBMIT);
    expect(dispatcher.sent.map(({ type }) => type)).toEqual([MINT]);
    await confirmWithCode();
    expect(dispatcher.sent).toEqual([
      { type: MINT, payload: { label: "My token" } },
      { type: CONFIRM, payload: { code: "123456", setupToken: "stok_123" } },
    ]);
    expect(screen.queryByTestId(DONE)).not.toBeNull();
    expect(pageText()).not.toContain(SECRET);
  });

  test("an acknowledgement blocks the submit until ticked and never reaches the payload", async () => {
    const { dispatcher } = await mint({ ...confirmStep, ...tickFirst });
    typeText("code", "123456");
    expect(isDisabled(SUBMIT)).toBe(true);
    await press(SUBMIT);
    expect(dispatcher.sent.map(({ type }) => type)).toEqual([MINT]);
    fireEvent.click(typedInput(TICK));
    await confirmWithCode();
    expect(dispatcher.sent.at(-1)).toEqual({
      type: CONFIRM,
      payload: { code: "123456", setupToken: "stok_123" },
    });
  });

  test("is one form: the reveal leads the code field, with no nested card", async () => {
    await mint(confirmStep);
    expect(document.querySelectorAll("form")).toHaveLength(1);
    const lead = screen.getByTestId("kumiko-screen-secret-mint-card");
    const code = typedInput("code");
    // happy-dom wraps <form> in a proxy, so compare by lookup, not by identity.
    const leadInForm = "[data-testid=kumiko-screen-secret-mint-card]";
    expect(code.closest("form")?.querySelector(leadInForm)).not.toBeNull();
    for (const testId of ["kumiko-screen-secret-mint-warning", REVEAL]) {
      const part = screen.getByTestId(testId);
      expect(lead.contains(part)).toBe(true);
      expect(precedes(part, code)).toBe(true);
    }
    expect(lead.contains(code)).toBe(false);
    expect(cards).toStrictEqual([]);
  });

  test.each<[string, TranslationsByLocale, string]>([
    [
      "the mint screen's title",
      { "en-US": { "screen:mint-token.title": "Mint a token" } },
      "Mint a token",
    ],
    ["the mint screen's id without a translation", {}, "mint-token"],
  ])("the shell header shows %s, not the synthetic confirm id", async (_what, texts, title) => {
    await mint(confirmStep, fullAnswer, { frame: withPageHeader, translations: texts });
    expect(screen.getByRole("heading").textContent).toBe(title);
    expect(pageText()).not.toContain(":confirm");
  });

  test("cancelling restarts at the mint form and drops the secret", async () => {
    await mint(confirmStep);
    await press("render-edit-cancel");
    expect(pageText()).not.toContain(SECRET);
    expect(screen.queryByLabelText("label")).not.toBeNull();
    expect(screen.queryByTestId(DONE)).toBeNull();
  });

  test("cancelling to a cancelTarget drops the secret although the screen stays mounted", async () => {
    await mint({ ...confirmStep, cancelTarget: "token-list" });
    await press("render-edit-cancel");
    expect(browser.navigations).toEqual([{ target: { screenId: "token-list" } }]);
    expect(pageText()).not.toContain(SECRET);
  });
});

describe("the mint form", () => {
  test("without fields it can be submitted right away", async () => {
    const noFields = mintScreen({ fields: {}, layout: { sections: [] } });
    const { dispatcher } = openMint(noFields, { server: answering(fullAnswer) });
    expect(isDisabled(SUBMIT)).toBe(false);
    await press(SUBMIT);
    expect(pageText()).toContain(SECRET);
    expect(dispatcher.sent).toEqual([{ type: MINT, payload: {} }]);
  });

  test("waits for the tenant currency of a money field", async () => {
    const config = Promise.withResolvers<unknown>();
    openMint(
      mintScreen({
        fields: { limit: { type: "money", currency: { kind: "tenant" } } },
        layout: { sections: [{ title: "Mint", fields: ["limit"] }] },
      }),
      { answers: { "config:query:values": () => config.promise } },
    );
    expect(screen.queryByTestId("kumiko-screen-loading")).not.toBeNull();
    expect(screen.queryByTestId(SUBMIT)).toBeNull();
    config.resolve({ [TENANT_CURRENCY_CONFIG_KEY]: { value: "CHF" } });
    await waitFor(() => expect(screen.queryByTestId(SUBMIT)).not.toBeNull());
  });

  const text = { type: "text" } as const;
  const loadingScreen = (overrides: MintOverrides = {}) =>
    mintScreen({
      fields: {
        label: text,
        runtime: { type: "text", default: "10" },
        notify: { type: "boolean" },
        code: { type: "text", required: true },
      },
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
      fieldDescriptions: { label: "app.help.label" },
      load: { query: "app:query:token-defaults" },
      ...overrides,
    });
  const openLoading = async (defaults: Record<string, unknown>, overrides: MintOverrides = {}) => {
    const view = openMint(loadingScreen(overrides), {
      server: answering(fullAnswer),
      answers: { "app:query:token-defaults": defaults },
      translations: { "en-US": { "app.help.label": "Name of the token" } },
    });
    await screen.findByLabelText("label");
    return view;
  };

  test("does not appear before its load answered", () => {
    openMint(loadingScreen(), { server: { query: () => new Promise(() => {}) } });
    expect(screen.queryByLabelText("label")).toBeNull();
  });

  test("shows the help text, and a loaded value wins over the field default", async () => {
    await openLoading({ runtime: "30", notAField: "x" });
    expect(screen.queryByText("Name of the token")).not.toBeNull();
    expect(typedInput("runtime").value).toBe("30");
  });

  test("a loaded flag shows the conditional field", async () => {
    await openLoading({ notify: true });
    expect(screen.queryByLabelText("code")).not.toBeNull();
  });

  test("a hidden required field neither shows, blocks the submit nor is sent", async () => {
    const { dispatcher } = await openLoading({});
    expect(screen.queryByLabelText("code")).toBeNull();
    typeText("label", "n");
    await press(SUBMIT);
    expect(dispatcher.sent).toEqual([
      { type: MINT, payload: { label: "n", runtime: "10", notify: false } },
    ]);
  });

  test("a field with submit: false is not sent", async () => {
    const fields = ["label", { field: "runtime", submit: false }, "notify"] as const;
    const { dispatcher } = await openLoading({}, { layout: { sections: [{ fields }] } });
    typeText("runtime", "5");
    typeText("label", "n");
    await press(SUBMIT);
    expect(dispatcher.sent).toEqual([{ type: MINT, payload: { label: "n", notify: false } }]);
  });
});
