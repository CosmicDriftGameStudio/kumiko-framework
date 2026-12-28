import { afterEach, describe, expect, test } from "bun:test";
import { ConfigQueries } from "@cosmicdrift/kumiko-bundled-features/config/web";
import { textBlocksClient } from "@cosmicdrift/kumiko-bundled-features/template-resolver/web";
import {
  AppFeaturesProvider,
  ContentPreviewsProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  kumikoDefaultTranslations,
  LocaleProvider,
  mergeTranslations,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
  requestLeave,
  setLeaveConfirmer,
  UserRolesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { type Dispatcher, formatMoney } from "@cosmicdrift/kumiko-renderer/headless";
import {
  createMockDispatcher,
  createStubNav,
  type MockDispatcherOptions,
} from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { TENANT_CURRENCY_CONFIG_KEY } from "@cosmicdrift/kumiko-types/fields";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { documentDesignerClient } from "../client-plugin.tsx";
import { TENANT_MAIL_SENDING_SCREEN_ID } from "../constants.ts";
import { MailEditor } from "../mail-editor.tsx";
import { PreviewRecordPickerProvider } from "../preview-record-picker.tsx";

const SLUG = "billing:notify:invoice-issued";

const overviewRow = {
  id: `mail|${SLUG}`,
  slug: SLUG,
  kind: "mail",
  kindGroup: "mail",
  title: "Rechnung versendet",
  origin: "tenant",
  locales: ["de"],
  status: "draft",
  version: 4,
  systemVersion: 5,
  layoutSlug: "default",
  modifiedAt: "2026-10-14T10:00:00.000Z",
  usedBy: [
    {
      qualifiedName: "billing:notification:invoice-issued",
      feature: "billing",
      notification: "invoice-issued",
      trigger: null,
    },
  ],
  usedByCount: 1,
};

const STORED_META = { subject: "Ihre Rechnung", category: "transactional" };

function storedRow(
  status: string,
  meta: Readonly<Record<string, string>> = STORED_META,
): Record<string, unknown> {
  return {
    id: "t-1",
    version: 4,
    tenantId: "tenant-1",
    slug: SLUG,
    kind: "mail",
    locale: "de",
    scope: "tenant",
    status,
    contentFormat: "html",
    content: "<p>Hallo</p>",
    variableSchema: "{}",
    linkedResources: "{}",
    meta: JSON.stringify(meta),
    modifiedAt: "2026-10-14T10:00:00.000Z",
  };
}

type ValidationIssue = { path: string; code: string; i18nKey: string };

type ValidationAnswer = {
  canSave: boolean;
  canPublish: boolean;
  issues: ValidationIssue[];
  publishIssues: ValidationIssue[];
  used: string[];
  unknown: string[];
  missingRequired: string[];
  warnings: ValidationIssue[];
  variables: Record<string, { type: string; label: string; required?: boolean }>;
  systemPlaceholders: string[];
};

const validation: ValidationAnswer = {
  canSave: true,
  canPublish: false,
  issues: [],
  publishIssues: [
    {
      path: "content",
      code: "required_placeholder_missing",
      i18nKey: "templateResolver.errors.requiredMissing",
    },
  ],
  used: ["invoiceNumber"],
  unknown: [],
  missingRequired: ["dueDate"],
  warnings: [],
  variables: {
    invoiceNumber: { type: "text", label: "Invoice number", required: true },
    dueDate: { type: "date", label: "Due date", required: true },
  },
  systemPlaceholders: ["tenantName"],
};

const previewSampleValues: Record<string, unknown> = { invoiceNumber: "RE-1" };

const preview = {
  kind: "mail",
  subject: "Ihre Rechnung",
  previewText: null,
  html: "<p>Hallo</p>",
  displayHtml: '<p>Hallo</p><b data-testid="leak">injected</b>',
  text: "Hallo",
  attachments: [{ kind: "file", name: "agb.pdf", sizeBytes: 2048 }],
  layout: { slug: "default", scope: "system" },
  sampleValues: previewSampleValues,
  checks: [{ code: "text_present", ok: true, i18nKey: "templateResolver.checks.textPresent" }],
  validation,
};

type Call = { readonly type: string; readonly payload: unknown };

function fakeDispatcher(
  status: string,
  calls: Call[],
  validationAnswer = validation,
  previewAnswer = preview,
  storedMeta: Readonly<Record<string, string>> = STORED_META,
  sendTestStatus: unknown = { canSend: true, reason: null },
): Dispatcher {
  const answer = (type: string, payload: unknown): unknown => {
    switch (type) {
      case "template-resolver:query:overview":
        return { rows: [overviewRow], nextCursor: null, total: 1 };
      case "template-resolver:query:list": {
        const asked = (payload as { locale?: string } | undefined)?.locale;
        if (asked !== undefined && asked !== "de") return [];
        return [
          {
            id: "t-1",
            slug: SLUG,
            kind: "mail",
            locale: "de",
            scope: "tenant",
            status,
            modifiedAt: "x",
          },
        ];
      }
      case "template-resolver:query:find-by-id":
        return storedRow(status, storedMeta);
      case "template-resolver:query:validate":
        return validationAnswer;
      case "template-resolver:query:preview":
        return previewAnswer;
      case "template-resolver:query:usage":
        return { usedBy: [] };
      case "template-resolver:query:send-test-status":
        return sendTestStatus;
      case "user:query:user:me":
        return { email: "editor@example.org" };
      case ConfigQueries.values:
        return { [TENANT_CURRENCY_CONFIG_KEY]: { value: "CHF" } };
      default:
        return undefined;
    }
  };
  return createMockDispatcher({
    write: async (type: string, payload: unknown) => {
      calls.push({ type, payload });
      return { isSuccess: true, data: { id: "t-1", version: 4 } };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
    query: async (type: string, payload: unknown) => {
      calls.push({ type, payload });
      const data = answer(type, payload);
      return data === undefined
        ? {
            isSuccess: false,
            error: { code: "not_found", httpStatus: 404, i18nKey: "x", message: "" },
          }
        : { isSuccess: true, data };
    },
  });
}

// The base dispatcher with single calls answered differently.
function dispatcherOver(
  base: Dispatcher,
  over: Pick<MockDispatcherOptions, "query" | "write">,
): Dispatcher {
  return createMockDispatcher({
    query: over.query ?? ((type, payload, opts) => base.query(type, payload, opts)),
    write: over.write ?? ((type, payload, opts) => base.write(type, payload, opts)),
    batch: (commands, opts) => base.batch(commands, opts),
  });
}

// Stores what was written and holds the reload after a save until the test releases it.
function withHeldReload(calls: Call[]): { dispatcher: Dispatcher; release: () => void } {
  const base = fakeDispatcher("active", calls);
  let written: Readonly<Record<string, string>> | null = null;
  const { held, release } = heldPromise();
  const dispatcher = dispatcherOver(base, {
    query: async (type, payload, opts) => {
      if (type !== "template-resolver:query:find-by-id" || written === null) {
        return base.query(type, payload, opts);
      }
      await held;
      return { isSuccess: true, data: { ...storedRow("draft", written), version: 5 } };
    },
    write: (type, payload, opts) => {
      written = (payload as { meta: Readonly<Record<string, string>> }).meta;
      return base.write(type, payload, opts);
    },
  });
  return { dispatcher, release };
}

type FakeRow = ReturnType<typeof storedRow>;

// A server whose shown row can change: `writes` maps a write type to the row shown afterwards.
function withRows(
  calls: Call[],
  first: FakeRow | null,
  writes: Readonly<Record<string, FakeRow>>,
  options: { held?: Promise<void>; refused?: string; validation?: ValidationAnswer } = {},
): Dispatcher {
  const base = fakeDispatcher("draft", calls, options.validation);
  let row = first;
  return dispatcherOver(base, {
    query: async (type, payload, opts) => {
      if (type === "template-resolver:query:list") {
        const asked = (payload as { locale: string }).locale;
        return {
          isSuccess: true,
          data: row === null || row["locale"] !== asked ? [] : [row],
        };
      }
      if (type !== "template-resolver:query:find-by-id") return base.query(type, payload, opts);
      const answer = row;
      if (answer !== first) await options.held;
      return { isSuccess: true, data: answer };
    },
    write: async (type, payload, opts) => {
      const result = await base.write(type, payload, opts);
      if (type === options.refused) {
        return {
          isSuccess: false,
          error: { code: "nope", httpStatus: 400, i18nKey: "x", message: "Refused" },
        };
      }
      const next = writes[type];
      if (next === undefined) return result;
      row = next;
      return { isSuccess: true, data: { id: next["id"], version: next["version"] } };
    },
  });
}

function rowOf(id: string, sender: string, extra: Readonly<Record<string, unknown>> = {}): FakeRow {
  return { ...storedRow("draft", { ...STORED_META, senderName: sender }), id, ...extra };
}

const UPSERT = "template-resolver:write:upsert-tenant";
const SEND_TEST = "template-resolver:write:send-test";
const writesOf = (calls: Call[], type: string): number =>
  calls.filter((call) => call.type === type).length;
const isDisabled = (testId: string): boolean => screen.getByTestId(testId).hasAttribute("disabled");

function heldPromise(): { held: Promise<void>; release: () => void } {
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release };
}

async function typeSenderAndSave(value: string): Promise<HTMLElement> {
  fireEvent.change(await screen.findByTestId("mail-sender"), { target: { value } });
  const save = screen.getByTestId("document-designer-save");
  await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  fireEvent.click(save);
  return save;
}

// The origin bar leaves "Active since" once the reloaded draft row has arrived.
async function finishReload(release: () => void): Promise<void> {
  expect(textOf("mail-origin-bar")).toContain("Active since");
  release();
  await waitFor(() => expect(textOf("mail-origin-bar")).not.toContain("Active since"));
}

const senderValue = (): string | null => screen.getByTestId("mail-sender").getAttribute("value");

function withTenantTransportUsage(base: Dispatcher): Dispatcher {
  const usedBy = [{ feature: "billing", notification: "invoice-issued", tenantTransport: true }];
  return dispatcherOver(base, {
    query: async (type, payload, opts) =>
      type === "template-resolver:query:usage"
        ? { isSuccess: true, data: { usedBy } }
        : base.query(type, payload, opts),
  });
}

// Only the screen list matters to the sender hint's link check.
const FILES_FEATURE = { featureName: "files", screens: [] } as unknown as FeatureSchema;

const AUDIT_FEATURE = { featureName: "audit", screens: [] } as unknown as FeatureSchema;

const MAIL_SENDING_FEATURE = {
  name: "mail-foundation",
  screens: [{ id: TENANT_MAIL_SENDING_SCREEN_ID }],
} as unknown as FeatureSchema;

const nav = createStubNav({ hrefFor: () => "#", searchParams: { slug: SLUG, kind: "mail" } });

const translations = mergeTranslations(
  mergeTranslations(kumikoDefaultTranslations, textBlocksClient().translations ?? {}),
  documentDesignerClient().translations ?? {},
);
const OCCASION_TRANSLATIONS = {
  en: { "billing:notify.invoice-issued.when": "Goes out when an invoice is issued." },
};
const APP_LOCALES = ["de", "en"] as const;
const englishNav: NavApi = { ...nav, searchParams: { ...nav.searchParams, locale: "en" } };

function renderEditor(
  dispatcher: Dispatcher,
  wrapper?: (children: ReactNode) => ReactNode,
  navApi: NavApi = nav,
): void {
  const editor = <MailEditor appLocales={APP_LOCALES} />;
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[translations, OCCASION_TRANSLATIONS]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <UserRolesProvider roles={["TenantAdmin"]}>
          <PrimitivesProvider value={defaultPrimitives}>
            <ContentPreviewsProvider value={documentDesignerClient().contentPreviews ?? {}}>
              <NavProvider value={navApi}>
                {wrapper === undefined ? editor : wrapper(editor)}
              </NavProvider>
            </ContentPreviewsProvider>
          </PrimitivesProvider>
        </UserRolesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

async function openPreview(): Promise<void> {
  await screen.findByTestId("mail-preview-iframe");
}

async function chooseOption(select: HTMLElement, label: string): Promise<void> {
  fireEvent.click(select);
  const option = (await screen.findAllByText(label)).find(
    (node) => node.closest("[role=option], [cmdk-item]") !== null,
  );
  if (option === undefined) throw new Error(`option ${label} not found`);
  fireEvent.click(option);
}

async function makeDirty(): Promise<void> {
  await chooseOption(await screen.findByTestId("combobox-mail-category"), "Marketing");
}

const textOf = (testId: string): string => screen.getByTestId(testId).textContent ?? "";

function changeField(testId: string, value: string): void {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

async function clickWhenEnabled(testId = "document-designer-save"): Promise<void> {
  await waitFor(() => expect(isDisabled(testId)).toBe(false));
  fireEvent.click(screen.getByTestId(testId));
}

async function writtenPayload(calls: Call[], type = UPSERT): Promise<unknown> {
  await waitFor(() => expect(writesOf(calls, type)).toBeGreaterThan(0));
  return calls.find((call) => call.type === type)?.payload;
}

async function confirmDialog(openTestId: string, confirm: string): Promise<void> {
  fireEvent.click(await screen.findByTestId(openTestId));
  fireEvent.click(await screen.findByRole("button", { name: confirm }));
}

function openMore(): HTMLDetailsElement {
  const more = screen.getByTestId("mail-more") as HTMLDetailsElement;
  const summary = more.querySelector("summary");
  if (summary === null) throw new Error("summary not found");
  fireEvent.click(summary);
  return more;
}

// A record picker that offers one button, which picks the given values.
function withPicker(values: Record<string, unknown>): (children: ReactNode) => ReactNode {
  return (children) => (
    <PreviewRecordPickerProvider
      value={{
        label: "Pick invoice",
        renderPicker: ({ onPick }) => (
          <button type="button" data-testid="fake-pick" onClick={() => onPick(values)}>
            pick
          </button>
        ),
      }}
    >
      {children}
    </PreviewRecordPickerProvider>
  );
}

async function pickRecord(): Promise<void> {
  fireEvent.click(await screen.findByTestId("mail-record-picker-open"));
  fireEvent.click(await screen.findByTestId("fake-pick"));
}

const previewCallsOf = (calls: Call[]): Call[] =>
  calls.filter((call) => call.type === "template-resolver:query:preview");

async function leaveQuestionsDuring(run: (asked: string[]) => Promise<void>): Promise<void> {
  const asked: string[] = [];
  const stop = setLeaveConfirmer(() => asked.push("asked"));
  try {
    await run(asked);
  } finally {
    stop();
  }
}

// Stands for the browser history: the same mounted editor gets another slug.
function HistoryBack(props: { readonly slug: string; readonly children: ReactNode }): ReactNode {
  const [slug, setSlug] = useState(SLUG);
  return (
    <NavProvider value={{ ...nav, searchParams: { ...nav.searchParams, slug } }}>
      <button type="button" data-testid="history-back" onClick={() => setSlug(props.slug)}>
        back
      </button>
      {props.children}
    </NavProvider>
  );
}

async function chooseEnglish(): Promise<void> {
  fireEvent.click(await screen.findByTestId("combobox-mail-locale"));
  const english = await screen.findByTestId("combobox-mail-locale-option-en");
  expect(english.textContent).toContain("English");
  fireEvent.click(english);
}

afterEach(cleanup);

describe("MailEditor", () => {
  test("a language without a version shows an empty state and no editor, subject or raw parser text", async () => {
    renderEditor(fakeDispatcher("draft", []), undefined, englishNav);
    const canvas = await screen.findByTestId("mail-missing-locale");
    expect(canvas.textContent).toContain(
      "There is no version for English yet. Recipients with language en get the German version.",
    );
    expect(textOf("mail-copy-locale")).toBe("Copy from German");
    screen.getByTestId("mail-create-blank");
    expect(screen.queryByTestId("mail-subject")).toBeNull();
    expect(screen.queryByTestId("mail-meta-preview-text")).toBeNull();
    screen.getByTestId("mail-sender");
    // The placeholder rail comes from the validate query, which settles independently
    // of the missing-locale canvas, so it has to be awaited on its own.
    expect(
      (await screen.findByTestId("mail-placeholder-dueDate")).getAttribute("data-bad"),
    ).toBeNull();
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("Too small");
    expect(text).not.toContain("expected string");
  });

  test("a missing subject is reported in plain words at the field, never as parser text", async () => {
    const withIssue = {
      ...validation,
      canSave: false,
      issues: [
        {
          path: "meta.subject",
          code: "invalid_meta",
          i18nKey: "templateResolver.errors.template.meta.subject.required",
        },
      ],
    };
    renderEditor(fakeDispatcher("draft", [], withIssue));
    await waitFor(() => {
      const text = document.body.textContent ?? "";
      expect(text).toContain("The subject is missing.");
    });
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("Too small");
    expect(text).not.toContain("expected string");
  });

  test("publishing is disabled while a required placeholder is missing", async () => {
    renderEditor(fakeDispatcher("draft", []));
    const row = await screen.findByTestId("mail-placeholder-dueDate");
    expect(row.getAttribute("data-bad")).toBe("true");
    expect(isDisabled("document-designer-publish")).toBe(true);
    await waitFor(() => expect(textOf("mail-editor-footer-message")).toContain("Due date"));
  });

  test("saving writes a draft with the overview title and document content", async () => {
    const calls: Call[] = [];
    renderEditor(fakeDispatcher("draft", calls));
    await makeDirty();
    await clickWhenEnabled();
    expect(await writtenPayload(calls)).toMatchObject({
      slug: SLUG,
      kind: "mail",
      locale: "de",
      title: "Rechnung versendet",
      contentFormat: "html",
      status: "draft",
      content: "<p>Hallo</p>",
      meta: { subject: "Ihre Rechnung", category: "marketing" },
    });
  });

  test("the preview stands beside the text and the footer alone saves", async () => {
    const calls: Call[] = [];
    renderEditor(fakeDispatcher("draft", calls));
    await makeDirty();
    expect(screen.queryByTestId("document-designer-header-save")).toBeNull();
    expect(screen.queryByTestId("mail-mode-switch")).toBeNull();
    await screen.findByTestId("mail-preview-iframe");
    screen.getByTestId("mail-test-send");
    const save = screen.getByTestId("document-designer-save");
    await waitFor(() => expect(isDisabled("document-designer-save")).toBe(false));
    expect(textOf("document-designer-editor-origin")).not.toBe("");
    fireEvent.click(save);
    await writtenPayload(calls);
  });

  test("saving keeps the editor mounted and more settings open", async () => {
    const { dispatcher, release } = withHeldReload([]);
    renderEditor(dispatcher);
    expect((await screen.findByTestId("mail-occasion")).textContent).toBe(
      "Goes out when an invoice is issued.",
    );
    const more = screen.getByTestId("mail-more") as HTMLDetailsElement;
    const styleSelect = await screen.findByTestId("combobox-mail-body-paragraph-style");
    expect(more.contains(styleSelect)).toBe(true);
    const before = screen.getByTestId("mail-editor-center");
    await typeSenderAndSave("Nordlicht");
    openMore();
    await waitFor(() => expect(more.open).toBe(true));
    await finishReload(release);
    expect(screen.getByTestId("mail-editor-center")).toBe(before);
    expect(screen.getByTestId("mail-more")).toBe(more);
    expect(more.open).toBe(true);
  });

  test("text typed while a save is reloading stays and counts as unsaved", async () => {
    const { dispatcher, release } = withHeldReload([]);
    renderEditor(dispatcher);
    await typeSenderAndSave("Nordlicht");
    await waitFor(() => expect(isDisabled("document-designer-save")).toBe(true));
    changeField("mail-sender", "Nordlicht Immobilien");
    await finishReload(release);
    expect(senderValue()).toBe("Nordlicht Immobilien");
    await waitFor(() => expect(isDisabled("document-designer-save")).toBe(false));
  });

  test("after a save nothing is unsaved and discarding returns to the saved state", async () => {
    const { dispatcher, release } = withHeldReload([]);
    renderEditor(dispatcher);
    await typeSenderAndSave("Nordlicht");
    await waitFor(() => expect(isDisabled("document-designer-save")).toBe(true));
    await finishReload(release);
    expect(isDisabled("document-designer-save")).toBe(true);
    changeField("mail-sender", "Other");
    fireEvent.click(screen.getByTestId("document-designer-discard"));
    fireEvent.click(await screen.findByTestId("mail-discard-dialog-confirm"));
    await waitFor(() => expect(senderValue()).toBe("Nordlicht"));
  });

  test("the version history is loaded again after a save", async () => {
    const calls: Call[] = [];
    const { dispatcher, release } = withHeldReload(calls);
    renderEditor(dispatcher, (editor) => (
      <AppFeaturesProvider features={[AUDIT_FEATURE]}>{editor}</AppFeaturesProvider>
    ));
    const historyLoads = (): number =>
      calls.filter((call) => call.type === "audit:query:list").length;
    await screen.findByTestId("mail-editor-versions");
    await waitFor(() => expect(historyLoads()).toBe(1));
    await typeSenderAndSave("Nordlicht");
    release();
    await waitFor(() => expect(historyLoads()).toBe(2));
  });

  test("the first save over a system template keeps the editor and saves again into the new row", async () => {
    const calls: Call[] = [];
    const { held, release } = heldPromise();
    const system = rowOf("s-1", "System", { scope: "system", status: "active" });
    renderEditor(withRows(calls, system, { [UPSERT]: rowOf("t-1", "Nordlicht") }, { held }));
    const before = await screen.findByTestId("mail-editor-center");
    const more = openMore();
    await typeSenderAndSave("Nordlicht");
    await waitFor(() => expect(writesOf(calls, UPSERT)).toBe(1));
    changeField("mail-sender", "Nordlicht Immobilien");
    await clickWhenEnabled();
    await waitFor(() => expect(writesOf(calls, UPSERT)).toBe(2));
    const [one, two] = calls.filter((call) => call.type === UPSERT);
    const key = { slug: SLUG, kind: "mail", locale: "de" };
    expect(one?.payload).toMatchObject(key);
    expect(two?.payload).toMatchObject(key);
    expect(screen.getByTestId("mail-editor-center")).toBe(before);
    release();
    await waitFor(() => expect(textOf("mail-origin-bar")).toContain("Not published"));
    expect(screen.getByTestId("mail-editor-center")).toBe(before);
    expect(more.open).toBe(true);
    expect(senderValue()).toBe("Nordlicht Immobilien");
  });

  test("a late reload of the first save does not overwrite the second one", async () => {
    const calls: Call[] = [];
    const firstRow = heldPromise();
    const secondList = heldPromise();
    const base = fakeDispatcher("draft", calls);
    let writes = 0;
    let rowReads = 0;
    const storedAfter = (count: number): FakeRow =>
      rowOf("t-1", "Mandant", {
        version: 4 + count,
        content: ["<p>Hallo</p>", "<p>Eins</p>", "<p>Zwei</p>"][count],
      });
    const dispatcher = dispatcherOver(base, {
      query: async (type, payload, opts) => {
        if (type === "template-resolver:query:list" && writes === 2) await secondList.held;
        if (type !== "template-resolver:query:find-by-id") return base.query(type, payload, opts);
        const data = storedAfter(writes);
        rowReads += 1;
        if (rowReads === 2) await firstRow.held;
        return { isSuccess: true, data };
      },
      write: async (type, payload, opts) => {
        await base.write(type, payload, opts);
        writes += 1;
        return { isSuccess: true, data: { id: "t-1", version: 4 + writes } };
      },
    });
    renderEditor(dispatcher);
    await typeSenderAndSave("Eins");
    await waitFor(() => expect(rowReads).toBe(2));
    await typeSenderAndSave("Zwei");
    await waitFor(() => expect(writes).toBe(2));
    firstRow.release();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(textOf("mail-content")).not.toContain("Eins");
    secondList.release();
    await waitFor(() => expect(textOf("mail-content")).toContain("Zwei"));
    expect(senderValue()).toBe("Zwei");
  });

  test("switching to another template loads and saves that template's text", async () => {
    const calls: Call[] = [];
    const otherSlug = "billing:notify:reminder";
    const rows = [
      rowOf("t-1", "Mandant"),
      rowOf("t-2", "Mahnwesen", { slug: otherSlug, content: "<p>Mahnung</p>" }),
    ];
    const base = fakeDispatcher("draft", calls);
    const dispatcher = dispatcherOver(base, {
      query: async (type, payload, opts) => {
        // Both templates are in the overview, so the shown language stays the same across the switch.
        if (type === "template-resolver:query:overview") {
          const listed = [
            overviewRow,
            { ...overviewRow, id: `mail|${otherSlug}`, slug: otherSlug },
          ];
          return { isSuccess: true, data: { rows: listed, nextCursor: null, total: 2 } };
        }
        if (type === "template-resolver:query:list") return { isSuccess: true, data: rows };
        if (type !== "template-resolver:query:find-by-id") return base.query(type, payload, opts);
        const { id } = payload as { id: string };
        return { isSuccess: true, data: rows.find((row) => row["id"] === id) };
      },
    });
    renderEditor(dispatcher, (children) => <HistoryBack slug={otherSlug}>{children}</HistoryBack>);
    await waitFor(() => expect(senderValue()).toBe("Mandant"));
    fireEvent.click(screen.getByTestId("history-back"));
    await waitFor(() => expect(senderValue()).toBe("Mahnwesen"));
    expect(textOf("mail-content")).toContain("Mahnung");
    await typeSenderAndSave("Buchhaltung");
    expect(await writtenPayload(calls)).toMatchObject({
      slug: otherSlug,
      content: "<p>Mahnung</p>",
      meta: { senderName: "Buchhaltung" },
    });
  });

  test("the first save of a new language keeps the editor and leaves nothing unsaved", async () => {
    const created = rowOf("t-en", "Nordlicht", { locale: "en" });
    renderEditor(withRows([], null, { [UPSERT]: created }), undefined, englishNav);
    fireEvent.click(await screen.findByTestId("mail-create-blank"));
    const before = screen.getByTestId("mail-editor-center");
    await typeSenderAndSave("Nordlicht");
    await waitFor(() => expect(textOf("mail-origin-bar")).toContain("Not published"));
    expect(screen.getByTestId("mail-editor-center")).toBe(before);
    expect(isDisabled("document-designer-save")).toBe(true);
  });

  test("resetting to the system template remounts with the system row", async () => {
    const system = rowOf("s-1", "System", { scope: "system", status: "active" });
    renderEditor(
      withRows([], rowOf("t-1", "Mandant"), { "template-resolver:write:reset-to-system": system }),
    );
    const before = await screen.findByTestId("mail-editor-center");
    await confirmDialog("document-designer-reset-open", "Restore");
    await waitFor(() => expect(senderValue()).toBe("System"));
    expect(screen.getByTestId("mail-editor-center")).not.toBe(before);
  });

  test("copying another language mounts the editor with the copied row", async () => {
    const copied = rowOf("t-en", "Kopie", { locale: "en" });
    renderEditor(
      withRows([], null, { "template-resolver:write:copy-locale": copied }),
      undefined,
      englishNav,
    );
    fireEvent.click(await screen.findByTestId("mail-copy-locale"));
    await waitFor(() => expect(senderValue()).toBe("Kopie"));
  });

  test("publishing shows the published state without remounting", async () => {
    const published = rowOf("t-1", "Mandant", { status: "active" });
    renderEditor(
      withRows(
        [],
        rowOf("t-1", "Mandant"),
        { [UPSERT]: published },
        { validation: { ...validation, canPublish: true } },
      ),
    );
    const before = await screen.findByTestId("mail-editor-center");
    await waitFor(() => expect(isDisabled("document-designer-publish")).toBe(false));
    fireEvent.click(screen.getByTestId("document-designer-publish"));
    await waitFor(() => expect(textOf("mail-origin-bar")).toContain("Active since"));
    expect(screen.getByTestId("mail-editor-center")).toBe(before);
    expect(isDisabled("document-designer-publish")).toBe(true);
    expect(isDisabled("document-designer-save")).toBe(true);
  });

  const linked = JSON.stringify({ terms: { kind: "file", fileRefId: "f", fileName: "t.pdf" } });
  test.each([
    ["attachment", "resource-remove", "mail-attachment-remove-terms", "Remove", "resource"],
    ["reset", "reset-to-system", "document-designer-reset-open", "Restore", "reset"],
  ])("a successful save removes the %s error banner", async (_, write, open, confirm, banner) => {
    const row = rowOf("t-1", "Mandant", { linkedResources: linked });
    const refused = `template-resolver:write:${write}`;
    renderEditor(withRows([], row, {}, { refused }));
    await confirmDialog(open, confirm);
    await screen.findByTestId(`mail-${banner}-error`);
    await typeSenderAndSave("Nordlicht");
    await waitFor(() => expect(screen.queryByTestId(`mail-${banner}-error`)).toBeNull());
  });

  test("a body rewritten by the server on save is shown and not counted as unsaved", async () => {
    const rewritten = rowOf("t-1", "Nordlicht", { content: "<p>Sauber</p>" });
    renderEditor(withRows([], rowOf("t-1", "Mandant"), { [UPSERT]: rewritten }));
    await typeSenderAndSave("Nordlicht");
    await waitFor(() => expect(textOf("mail-content")).toContain("Sauber"));
    expect(isDisabled("document-designer-save")).toBe(true);
  });

  test("sender name and reply-to are part of the saved meta", async () => {
    const calls: Call[] = [];
    renderEditor(fakeDispatcher("draft", calls));
    await screen.findByTestId("mail-sender");
    changeField("mail-sender", "Nordlicht Immobilien");
    changeField("mail-reply-to", "buchhaltung@example.org");
    await clickWhenEnabled();
    expect(await writtenPayload(calls)).toMatchObject({
      meta: { senderName: "Nordlicht Immobilien", replyTo: "buchhaltung@example.org" },
    });
  });

  test("the rail keeps the stored header chip and footer note, and a changed tone is previewed and saved", async () => {
    const calls: Call[] = [];
    const chromeValidation = {
      ...validation,
      variables: {
        ...validation.variables,
        eventLabel: { type: "text", label: "Event name" },
        tone: { type: "text", label: "Incident colour" },
      },
    };
    renderEditor(
      fakeDispatcher("draft", calls, chromeValidation, preview, {
        ...STORED_META,
        headerChip: "{{eventLabel}}",
        tone: "{{tone}}",
        footerNote: "Sie erhalten diese Mail als Kunde.",
      }),
    );
    const chrome = await screen.findByTestId("mail-editor-chrome");
    expect(chrome.textContent).toContain("Label in the header");
    // The rail names placeholders by their label only, never by the raw name.
    await waitFor(() => expect(chrome.textContent).toContain("Event name"));
    expect(chrome.textContent).not.toContain("eventLabel");
    expect(chrome.textContent).not.toContain("{{");
    const toneSelect = await screen.findByTestId("combobox-mail-tone");
    // A placeholder tone is kept as its own option instead of being reset to the default.
    await waitFor(() =>
      expect(toneSelect.textContent).toContain("From placeholder: Incident colour"),
    );
    await chooseOption(toneSelect, "Warning (amber)");
    // The preview renders the unsaved draft, so the tone shows before saving.
    await openPreview();
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.type === "template-resolver:query:preview" &&
            JSON.stringify(call.payload).includes('"tone":"warning"'),
        ),
      ).toBe(true),
    );
    await clickWhenEnabled();
    expect(await writtenPayload(calls)).toMatchObject({
      meta: {
        headerChip: "{{eventLabel}}",
        tone: "warning",
        footerNote: "Sie erhalten diese Mail als Kunde.",
      },
    });
  });

  test("choosing the accent tone stores no tone, the renderer default", async () => {
    const calls: Call[] = [];
    renderEditor(
      fakeDispatcher("draft", calls, validation, preview, { ...STORED_META, tone: "danger" }),
    );
    const toneSelect = await screen.findByTestId("combobox-mail-tone");
    await waitFor(() => expect(toneSelect.textContent).toContain("Danger (red)"));
    await chooseOption(toneSelect, "Accent colour (default)");
    await clickWhenEnabled();
    const upsert = (await writtenPayload(calls)) as { meta?: Record<string, unknown> } | undefined;
    const meta = upsert?.meta;
    expect(meta).toBeDefined();
    expect(meta?.["tone"]).toBeUndefined();
  });

  test("saving an active row writes a draft without asking", async () => {
    const calls: Call[] = [];
    renderEditor(fakeDispatcher("active", calls));
    await makeDirty();
    await clickWhenEnabled();
    expect(await writtenPayload(calls)).toMatchObject({ status: "draft" });
  });

  test("switching the language with unsaved changes asks first", async () => {
    renderEditor(fakeDispatcher("draft", []));
    await makeDirty();
    await chooseEnglish();
    await screen.findByText("Unsaved changes");
  });

  test("discarding in the own locale dialog does not trigger the global leave confirmation", () =>
    leaveQuestionsDuring(async (asked) => {
      renderEditor(fakeDispatcher("draft", []));
      await makeDirty();
      await chooseEnglish();
      fireEvent.click(await screen.findByTestId("mail-leave-discard"));
      await waitFor(() => expect(screen.queryByTestId("mail-leave-dialog")).toBeNull());
      expect(asked).toEqual([]);
    }));

  test("global navigation asks before leaving a dirty draft and not before the edit", () =>
    leaveQuestionsDuring(async (asked) => {
      renderEditor(fakeDispatcher("draft", []));
      await screen.findByTestId("combobox-mail-locale");
      let left = 0;
      requestLeave(() => (left += 1));
      expect(left).toBe(1);
      await makeDirty();
      requestLeave(() => (left += 1));
      expect(left).toBe(1);
      expect(asked).toEqual(["asked"]);
    }));

  test("the preview renders the mail in a sandboxed iframe and never as innerHTML", async () => {
    renderEditor(fakeDispatcher("draft", []));
    const frame = await screen.findByTestId("mail-preview-iframe");
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain('data-testid="leak"');
    expect(screen.queryByTestId("leak")).toBeNull();
    expect(textOf("mail-preview-attachments")).toContain("agb.pdf");
  });

  test("the test mail goes to the own address and can leave the attachments out", async () => {
    const calls: Call[] = [];
    renderEditor(fakeDispatcher("draft", calls));
    await openPreview();
    await waitFor(() =>
      expect((screen.getByTestId("mail-test-recipient") as HTMLInputElement).value).toBe(
        "editor@example.org",
      ),
    );
    expect(textOf("mail-preview-to")).toBe("editor@example.org");
    fireEvent.click(screen.getByTestId("mail-test-send"));
    expect(await writtenPayload(calls, SEND_TEST)).toMatchObject({ includeAttachments: true });

    const attachments = document.getElementById("mail-test-attachments");
    if (attachments === null) throw new Error("attachment checkbox not found");
    fireEvent.click(attachments);
    fireEvent.click(screen.getByTestId("mail-test-send"));
    await waitFor(() => expect(writesOf(calls, SEND_TEST)).toBe(2));
    expect(calls.filter((call) => call.type === SEND_TEST)[1]?.payload).toMatchObject({
      includeAttachments: false,
    });
  });

  test("the German sample values show money and dates the way the rendered mail does", async () => {
    const formattedValidation = {
      ...validation,
      missingRequired: [],
      variables: {
        ...validation.variables,
        total: { type: "money", label: "Invoice total" },
        fee: { type: "money", label: "Late fee" },
      },
    };
    const dispatcher = fakeDispatcher("draft", [], formattedValidation, {
      ...preview,
      sampleValues: {
        invoiceNumber: "RE-1",
        dueDate: "2026-01-15",
        total: { amount: 128450, currency: "EUR" },
        fee: 500,
      },
    });
    renderEditor(dispatcher);
    await openPreview();

    expect((await screen.findByTestId("mail-sample-total")).textContent).toContain(
      formatMoney(128450, "EUR", { locale: "de" }),
    );
    await waitFor(() =>
      expect(textOf("mail-sample-fee")).toContain(formatMoney(500, "CHF", { locale: "de" })),
    );
    expect(textOf("mail-sample-dueDate")).toContain("15. Januar 2026");
    const bar = screen.getByTestId("mail-preview-side").textContent ?? "";
    expect(bar).not.toContain("128450");
    expect(bar).not.toContain("2026-01-15");
  });

  test("a template without attachments says so instead of offering the checkbox", async () => {
    renderEditor(fakeDispatcher("draft", [], validation, { ...preview, attachments: [] }));
    await openPreview();
    await screen.findByTestId("mail-test-no-attachments");
    expect(document.getElementById("mail-test-attachments")).toBeNull();
  });

  test("the sender hint names the platform for a platform-sent mail and the tenant's email sending, with a link, for a tenant-routed one", async () => {
    renderEditor(fakeDispatcher("draft", []));
    await screen.findByText("The address comes from the platform's mail delivery.");
    cleanup();

    const navigated: unknown[] = [];
    const recordingNav: NavApi = { ...nav, navigate: (target) => navigated.push(target) };
    renderEditor(
      withTenantTransportUsage(fakeDispatcher("draft", [])),
      (children) => (
        <AppFeaturesProvider features={[MAIL_SENDING_FEATURE]}>{children}</AppFeaturesProvider>
      ),
      recordingNav,
    );
    await screen.findByText(/The address comes from your organization's email sending settings\./);
    const link = await screen.findByTestId("mail-sender-settings-link");
    expect(link.textContent).toBe("Open email sending");
    fireEvent.click(link);
    expect(navigated).toEqual([{ screenId: TENANT_MAIL_SENDING_SCREEN_ID }]);
    cleanup();

    renderEditor(withTenantTransportUsage(fakeDispatcher("draft", [])));
    await screen.findByText(/The address comes from your organization's email sending settings\./);
    expect(screen.queryByTestId("mail-sender-settings-link")).toBeNull();
  });

  test("the record picker link only shows with a provider", async () => {
    const open = openPreview;
    renderEditor(fakeDispatcher("draft", []));
    await open();
    expect(screen.queryByTestId("mail-record-picker-open")).toBeNull();
    cleanup();

    renderEditor(fakeDispatcher("draft", []), (children) => (
      <PreviewRecordPickerProvider value={{ label: "Pick invoice", renderPicker: () => null }}>
        {children}
      </PreviewRecordPickerProvider>
    ));
    await open();
    expect((await screen.findByTestId("mail-record-picker-open")).textContent).toContain(
      "Pick invoice",
    );
  });

  test("picked record values go into the preview query and the test mail, and not before", async () => {
    const calls: Call[] = [];
    const pickedValues = { invoiceNumber: "RE-PICKED-1" };
    renderEditor(fakeDispatcher("draft", calls), withPicker(pickedValues));
    await openPreview();
    await waitFor(() => expect(previewCallsOf(calls).length).toBeGreaterThan(0));
    expect(previewCallsOf(calls).every((call) => !("variables" in (call.payload as object)))).toBe(
      true,
    );

    await pickRecord();
    await waitFor(() =>
      expect(previewCallsOf(calls).at(-1)?.payload).toMatchObject({ variables: pickedValues }),
    );

    fireEvent.click(screen.getByTestId("mail-test-send"));
    expect(await writtenPayload(calls, SEND_TEST)).toMatchObject({ variables: pickedValues });
  });

  test("a picked value for a variable the template does not declare is not sent along", async () => {
    const calls: Call[] = [];
    const picked = { invoiceNumber: "RE-PICKED-2", removedVariable: "stale" };
    const declared = { variables: { invoiceNumber: "RE-PICKED-2" } };
    renderEditor(fakeDispatcher("draft", calls), withPicker(picked));
    await openPreview();
    await pickRecord();
    await waitFor(() =>
      expect(previewCallsOf(calls).at(-1)?.payload).toEqual(expect.objectContaining(declared)),
    );

    fireEvent.click(screen.getByTestId("mail-test-send"));
    expect(await writtenPayload(calls, SEND_TEST)).toEqual(expect.objectContaining(declared));
  });

  test("a pick is dropped when the declared variables change and is not revived by a re-added one", async () => {
    const calls: Call[] = [];
    const { invoiceNumber: _removed, ...withoutInvoiceNumber } = validation.variables;
    const answer = { ...validation, variables: { ...validation.variables } };
    renderEditor(fakeDispatcher("draft", calls, answer), withPicker({ invoiceNumber: "RE-STALE" }));
    await openPreview();
    await pickRecord();
    const lastPreview = (): unknown => previewCallsOf(calls).at(-1)?.payload;
    await waitFor(() =>
      expect(lastPreview()).toMatchObject({ variables: { invoiceNumber: "RE-STALE" } }),
    );

    const validateCalls = (): number =>
      calls.filter((call) => call.type === "template-resolver:query:validate").length;
    const changeSender = async (sender: string): Promise<void> => {
      const before = validateCalls();
      fireEvent.change(await screen.findByTestId("mail-sender"), { target: { value: sender } });
      await waitFor(() => expect(validateCalls()).toBeGreaterThan(before));
    };

    for (const [variables, senderName] of [
      [withoutInvoiceNumber, "Neue Absenderin"],
      [validation.variables, "Noch eine Absenderin"],
    ] as const) {
      answer.variables = variables;
      await changeSender(senderName);
      await waitFor(() => expect(lastPreview()).toMatchObject({ meta: { senderName } }));
      expect(lastPreview()).not.toHaveProperty("variables");
    }
  });

  test("the test mail button stays off with a hint when the server has no address for the user", async () => {
    const noAddress = { canSend: false, reason: "no_address" };
    renderEditor(fakeDispatcher("draft", [], validation, preview, STORED_META, noAddress));
    await openPreview();
    await screen.findByText("No email address is stored for you, so no test mail can be sent.");
    expect(isDisabled("mail-test-send")).toBe(true);
    const footer = textOf("mail-editor-footer-message");
    expect(footer).toContain("you cannot publish");
    expect(footer).not.toContain("test mail");
  });

  test("the test mail button is enabled when the server can send", async () => {
    renderEditor(fakeDispatcher("draft", []));
    await openPreview();
    await waitFor(() => expect(isDisabled("mail-test-send")).toBe(false));
  });

  test("upload is disabled with a hint when the files feature is not mounted", async () => {
    renderEditor(fakeDispatcher("draft", []));
    const upload = await screen.findByTestId("mail-resource-upload-open");
    expect((upload as HTMLButtonElement).disabled).toBe(true);
    screen.getByText("Uploads need the files feature, which this app has not mounted.");
    cleanup();

    renderEditor(fakeDispatcher("draft", []), (children) => (
      <AppFeaturesProvider features={[FILES_FEATURE]}>{children}</AppFeaturesProvider>
    ));
    await waitFor(() => expect(isDisabled("mail-resource-upload-open")).toBe(false));
    expect(screen.queryByText(/Uploads need the files feature/)).toBeNull();
  });
});
