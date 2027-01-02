// The actionForm screen: values handed over by the opener, where the submit goes, what happens
// after it, and totals derived while typing. Hosted as a page and in a drawer.

import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import type { WriteResult } from "../../headless/index.ts";
import type { FieldProps, KeyValueListProps } from "../../primitives.tsx";
import { act, fireEvent, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { ActionFormBody } from "../action-form-body.tsx";
import { type ActionNotice, ActionNoticeProvider } from "../client-actions.tsx";
import { useNavigateWithInitialValues } from "../nav.tsx";
import {
  browser,
  failedWrite,
  input,
  press,
  type ScreenSetup,
  settle,
  shown,
  showScreen,
} from "./_screen-stage.tsx";

type FormOverrides = Partial<ActionFormScreenDefinition>;
const compose = (overrides: FormOverrides = {}): ActionFormScreenDefinition => ({
  id: "compose",
  type: "actionForm",
  handler: "app:write:compose",
  fields: { subject: { type: "text" }, note: { type: "text" } },
  layout: { sections: [{ columns: 1, fields: ["subject", "note"] }] },
  ...overrides,
});

/** Every field of the current form, by test id. */
let drawnFields: Record<string, FieldProps> = {};
const RecordingField = (props: FieldProps): ReactNode => {
  drawnFields[String(props.testId)] = props;
  return props.children;
};
const PlainKeyValueList = ({ rows }: KeyValueListProps): ReactNode =>
  rows.map(({ key, label, value }) => (
    <span key={key}>
      {label}: {value}
    </span>
  ));
const primitives = { Field: RecordingField, KeyValueList: PlainKeyValueList };

type OfferOptions = Parameters<ReturnType<typeof useNavigateWithInitialValues>>[2];
type Offer = {
  readonly target?: string;
  readonly values?: Record<string, unknown>;
  readonly options?: OfferOptions;
};
function OpenedByOffer({
  target = "compose",
  values = { subject: "Hello" },
  options,
  children,
}: Offer & { readonly children: ReactNode }): ReactNode {
  const navigateWithInitialValues = useNavigateWithInitialValues();
  const [isOpen, setIsOpen] = useState(false);
  const open = () => {
    navigateWithInitialValues({ screenId: target }, values, options);
    setIsOpen(true);
  };
  return isOpen ? children : <button type="button" data-testid="open" onClick={open} />;
}

type FormSetup = Offer &
  Pick<ScreenSetup, "answers"> & {
    readonly overrides?: FormOverrides;
    readonly drawer?: boolean;
    readonly saved?: WriteResult;
  };

/** Opens `compose` the way another screen does, with values handed over. */
async function openForm(setup: FormSetup = {}) {
  const { overrides, drawer = false, saved = { isSuccess: true, data: {} }, answers } = setup;
  const definition = compose(overrides);
  const notices: ActionNotice[] = [];
  const drawerCloses: true[] = [];
  drawnFields = {};
  const { dispatcher, queries } = showScreen(definition, {
    primitives,
    screens: [{ id: "detail", type: "entityEdit", entity: "item", layout: { sections: [] } }],
    server: { write: async () => saved },
    ...(answers && { answers }),
    frame: (view, schema) => (
      <ActionNoticeProvider notify={(notice) => notices.push(notice)}>
        <OpenedByOffer {...setup}>
          {drawer ? (
            <ActionFormBody
              schema={schema}
              screen={definition}
              {...(setup.values && { initialOverrides: setup.values })}
              onSuccess={() => drawerCloses.push(true)}
            />
          ) : (
            view
          )}
        </OpenedByOffer>
      </ActionNoticeProvider>
    ),
  });
  await press("open");
  await input("subject");
  return {
    sent: dispatcher.sent,
    queries,
    notices,
    drawerCloses,
    previewCount: () => queries.filter(({ type }) => type === "app:query:draft").length,
  };
}

const submit = () => act(async () => shown.form?.onSubmit?.());
const submitButton = () => screen.getByTestId<HTMLButtonElement>("render-edit-submit");
const pageText = () => document.body.textContent;
async function type(name: string, value: string) {
  const text = await input(name);
  if (text.kind !== "text") throw new Error(`${name} is no text input`);
  await act(async () => text.onChange(value));
}

const submitThrough = {
  handler: "ai:write:execute-dialog-step",
  wrap: { planId: "p1", actionId: "a1" },
  valuesKey: "values",
} as const;
const throughWrapper = { options: { submitThrough } };

describe("where the submit goes", () => {
  test.each<{ what: string; setup: FormSetup; type: string; payload: object }>([
    {
      what: "submitThrough nests the values for the wrapper handler",
      setup: throughWrapper,
      type: "ai:write:execute-dialog-step",
      payload: { planId: "p1", actionId: "a1", values: { subject: "Hello" } },
    },
    {
      what: "without submitThrough the screen handler gets the plain values",
      setup: {},
      type: "app:write:compose",
      payload: { subject: "Hello" },
    },
    {
      what: "a handoff for another screen does not apply",
      setup: { ...throughWrapper, target: "other" },
      type: "app:write:compose",
      payload: {},
    },
    {
      what: "a write-excluded field stays out, a wrap key of the same name survives",
      setup: {
        overrides: { writeExcludedFields: ["note"] },
        values: { subject: "Hello", note: "display only" },
        options: { submitThrough: { ...submitThrough, wrap: { note: "keep" } } },
      },
      type: "ai:write:execute-dialog-step",
      payload: { note: "keep", values: { subject: "Hello" } },
    },
  ])("$what", async ({ setup, type: handler, payload }) => {
    const { sent } = await openForm(setup);
    await submit();
    expect(sent).toEqual([{ type: handler, payload }]);
  });

  test("submitThrough holds for one submit, the next goes to the screen handler", async () => {
    const { sent } = await openForm({ ...throughWrapper, overrides: { resetOnSuccess: true } });
    await submit();
    await submit();
    expect(sent.map(({ type: handler }) => handler)).toEqual([
      "ai:write:execute-dialog-step",
      "app:write:compose",
    ]);
  });

  test.each<[string, FormOverrides, RegExp]>([
    ["keeps its answer", {}, /may already have arrived/],
    ["returns a secret", { returnsSecret: true }, /check your connection/],
  ])("a lost answer of a handler that %s says what can be promised", async (_, overrides, text) => {
    const error = {
      code: "network_error",
      httpStatus: 0,
      i18nKey: "dispatcher.errors.network",
      message: "offline",
    };
    await openForm({ overrides, saved: { isSuccess: false, error } });
    await submit();
    // The test Form does not draw the banner slot.
    const banner = render(<div>{shown.form?.errorBanner}</div>);
    expect(banner.container.textContent).toMatch(text);
  });

  test("a server issue under values.subject shows at the field subject", async () => {
    const path = "values.subject";
    const fields = [{ path, code: "too_small", i18nKey: "errors.validation" }];
    const error = { ...failedWrite.error, code: "validation_error", details: { fields } };
    await openForm({ ...throughWrapper, saved: { isSuccess: false, error } });
    await submit();
    const issuesOf = (name: string) =>
      (drawnFields[`field-${name}`]?.issues ?? []).map((issue) => issue.path);
    expect(issuesOf("subject")).toEqual(["subject"]);
    expect(issuesOf("note")).toEqual([]);
  });

  const hiddenRequired: FormOverrides = {
    fields: { ...compose().fields, token: { type: "text", required: true } },
    layout: {
      sections: [{ columns: 1, fields: ["subject", "note", { field: "token", visible: false }] }],
    },
  };
  test.each<[string, FormSetup, boolean]>([
    ["with submitThrough is open without an edit", throughWrapper, false],
    ["without submitThrough waits for an edit", {}, true],
    [
      "waits while a hidden required field is empty",
      { ...throughWrapper, overrides: hiddenRequired },
      true,
    ],
  ])("the submit of a prefilled form %s", async (_what, setup, isLocked) => {
    await openForm(setup);
    expect(submitButton().disabled).toBe(isLocked);
  });
});

describe("the handed-over values reach the queries of the form", () => {
  const load = { query: "app:query:prefill", singleton: true, passPrefill: true } as const;

  test("load.passPrefill sends them with the load query", async () => {
    const { queries } = await openForm({ ...throughWrapper, overrides: { load } });
    expect(queries).toContainEqual({ type: "app:query:prefill", payload: { subject: "Hello" } });
  });

  test("aiAssist sends them with its own params", async () => {
    const chips = [{ label: "Shorter", params: { style: "short" } }];
    const aiAssist = { query: "app:query:assist", resultField: "message", chips };
    const fields = ["subject", { field: "note", aiAssist }];
    const layout = { sections: [{ columns: 1 as const, fields }] };
    const { queries } = await openForm({ ...throughWrapper, overrides: { load, layout } });
    const shorter = await screen.findByText("Shorter");
    await act(async () => void fireEvent.click(shorter));
    expect(queries).toContainEqual({
      type: "app:query:assist",
      payload: { subject: "Hello", style: "short" },
    });
  });
});

describe("after a successful submit", () => {
  const saved = { isSuccess: true, data: { id: "rec-7", count: 917, actionId: "a1" } } as const;
  const redirect = { screen: "detail", idFrom: "id" };
  const onlyWithId = { ...redirect, onlyWith: "id" };
  const successMessage = "msg.sent";
  const toast: ActionNotice = { tone: "success", text: successMessage };

  test("the redirect reads its id from the wrapper handler's data", async () => {
    await openForm({ ...throughWrapper, saved, overrides: { redirect } });
    await submit();
    const target = browser.navigations.at(-1)?.target;
    expect(target).toMatchObject({ screenId: "detail", entityId: "rec-7" });
  });

  test("successFacts read their value from the wrapper handler's data", async () => {
    const successFacts = [{ field: "count", label: "fact.count" }];
    await openForm({ ...throughWrapper, saved, overrides: { successFacts } });
    await submit();
    expect(pageText()).toContain("fact.count: 917");
  });

  test.each<[string, FormSetup, number]>([
    ["a page that redirects", { overrides: { successMessage, redirect: onlyWithId } }, 0],
    ["a drawer that closes", { drawer: true, overrides: { successMessage } }, 1],
    [
      "a drawer that closes into a redirect",
      { drawer: true, overrides: { successMessage, redirect: onlyWithId } },
      1,
    ],
  ])("%s toasts the success message exactly once", async (_what, setup, closes) => {
    const { notices, drawerCloses } = await openForm({ ...setup, saved });
    await submit();
    await waitFor(() => expect(notices).toEqual([toast]));
    expect(drawerCloses).toHaveLength(closes);
  });

  test("a failing lookup for the message's placeholders still toasts it", async () => {
    let failedLookups = 0;
    let isSubmitted = false;
    const customer = { type: "reference", entity: "customer" } as const;
    const fields = { ...compose().fields, customer };
    const layout = { sections: [{ columns: 1 as const, fields: ["subject", "customer"] }] };
    const { notices } = await openForm({
      drawer: true,
      saved,
      values: { subject: "Hello", customer: "c1" },
      overrides: { successMessage, fields, layout },
      answers: {
        "app:query:customer:list": () => {
          if (!isSubmitted) return [{ id: "c1" }];
          failedLookups += 1;
          throw new Error("lookup failed");
        },
      },
    });
    isSubmitted = true;
    await submit();
    await waitFor(() => expect(notices).toEqual([toast]));
    expect(failedLookups).toBe(1);
  });

  test("a skipped onlyWith redirect keeps the success box and sends no notice", async () => {
    const { notices } = await openForm({ overrides: { successMessage, redirect: onlyWithId } });
    await submit();
    expect(pageText()).toContain("msg.sent");
    expect(notices).toEqual([]);
  });
});

describe("the preview after a successful submit", () => {
  const preview = { query: "app:query:draft", facts: [{ field: "total", label: "fact.total" }] };

  test.each<[string, FormSetup, number]>([
    ["is asked again while the form stays open", {}, 2],
    // The remount asks once; a reload request on top would make it three.
    ["is only remounted by resetOnSuccess", { overrides: { resetOnSuccess: true } }, 2],
    [
      "is not reloaded before a redirect",
      { overrides: { redirect: { screen: "detail", idFrom: "id" } } },
      1,
    ],
    ["is not reloaded in a drawer that closes", { drawer: true }, 1],
  ])("%s", async (_what, setup, asked) => {
    const form = await openForm({ ...setup, overrides: { preview, ...setup.overrides } });
    await waitFor(() => expect(form.previewCount()).toBe(1));
    await submit();
    await settle();
    await waitFor(() => expect(form.previewCount()).toBe(asked));
    expect(form.sent).toHaveLength(1);
    expect(form.drawerCloses).toHaveLength(setup.drawer ? 1 : 0);
  });

  test("hides behind the success box while the submit stays locked, an edit brings it back", async () => {
    // The submit itself makes the previewed offer unavailable, so only answers after it lock.
    let isSubmitted = false;
    const banner = { tone: "warn", text: "Preview banner" };
    await openForm({
      overrides: {
        successMessage: "msg.sent",
        submitPrefilled: true,
        preview: { ...preview, bannerField: "banner", submitDisabledField: "blocked" },
      },
      answers: { "app:query:draft": () => ({ total: 1, banner, blocked: isSubmitted }) },
    });
    await waitFor(() => expect(pageText()).toContain("Preview banner"));
    await waitFor(() => expect(submitButton().disabled).toBe(false));

    isSubmitted = true;
    await submit();
    await waitFor(() => expect(pageText()).toContain("msg.sent"));
    await waitFor(() => expect(submitButton().disabled).toBe(true));
    expect(pageText()).not.toContain("Preview banner");

    await type("subject", "Changed");
    await waitFor(() => expect(pageText()).toContain("Preview banner"));
    expect(pageText()).not.toContain("msg.sent");
  });
});

// A native sheet asks before it drops input, although this form has no footer status.
test("the form reports unsaved input once a field was typed into, and not before", async () => {
  await openForm({ drawer: true, values: {} });
  expect(shown.form?.hasUnsavedChanges).toBeUndefined();
  await type("subject", "Test incident");
  expect(shown.form?.hasUnsavedChanges).toBe(true);
});

test.each<[string, FormOverrides, string, string]>([
  [
    "the screen's own fieldLabels",
    { fieldLabels: { subject: "app:compose.subject" } },
    "app:compose.subject",
    "app:entity:__action-form__:field:note",
  ],
  [
    "the form convention by default",
    {},
    "app:entity:__action-form__:field:subject",
    "app:entity:__action-form__:field:note",
  ],
  [
    "labelEntity for the fields that entity declares",
    { labelEntity: "order", labelEntityFields: ["subject"] },
    "app:entity:order:field:subject",
    "app:entity:__action-form__:field:note",
  ],
])("field labels come from %s", async (_what, overrides, subject, note) => {
  await openForm({ overrides });
  expect(drawnFields["field-subject"]?.label).toBe(subject);
  expect(drawnFields["field-note"]?.label).toBe(note);
});

// Net, VAT and gross follow the line items, are read-only while derived and become inputs once
// the list is empty.
describe("derive", () => {
  const euro = { kind: "literal", code: "EUR" } as const;
  const total = { type: "money", currency: euro } as const;
  const receive: ActionFormScreenDefinition = {
    id: "receive",
    type: "actionForm",
    handler: "app:write:receive",
    fields: {
      lines: {
        type: "embedded",
        multiple: true,
        schema: {
          amount: { type: "money", required: true },
          vatRate: { type: "decimal", scale: 2, required: true },
          vatAmount: { type: "money" },
        },
        derived: { vatAmount: { op: "percent", from: ["amount", "vatRate"] } },
      },
      netTotal: total,
      vatRate: { type: "decimal", precision: 5, scale: 2 },
      vatTotal: total,
      grossTotal: total,
    },
    derive: {
      netTotal: { op: "listSum", list: "lines", cell: "amount" },
      vatTotal: {
        op: "listSum",
        list: "lines",
        cell: "vatAmount",
        whenEmpty: { op: "percent", from: ["netTotal", "vatRate"] },
      },
      grossTotal: { op: "sum", from: ["netTotal", "vatTotal"] },
    },
    layout: {
      sections: [
        { columns: 1, fields: ["lines", "netTotal", "vatRate", "vatTotal", "grossTotal"] },
      ],
    },
  };
  // A locked field is drawn as text, an open one as input.
  const texts = (...names: readonly string[]) =>
    names.map((name) => screen.queryByTestId(`field-value-${name}`)?.textContent);
  function addLine(row: number, amount: number, vatRate: number) {
    act(() => shown.embeddedList?.onAddRow());
    act(() => shown.embeddedList?.onCellChange(row, "amount", amount));
    act(() => shown.embeddedList?.onCellChange(row, "vatRate", vatRate));
  }

  test("line amounts update net, VAT and gross live and lock them", async () => {
    showScreen(receive);
    await input("netTotal");
    addLine(0, 1005, 19);
    addLine(1, 2000, 7);
    // 19% of 10.05 = 1.91 (rounded), 7% of 20.00 = 1.40
    // Two rates leave the single VAT rate empty.
    await waitFor(() =>
      expect(texts("netTotal", "vatRate", "vatTotal", "grossTotal")).toEqual([
        "€30.05",
        "—",
        "€3.31",
        "€33.36",
      ]),
    );
  });

  test("without lines the net is typed, VAT follows the rate and gross follows both", async () => {
    showScreen(receive);
    await input("netTotal");
    addLine(0, 1000, 19);
    await waitFor(() => expect(texts("netTotal")).toEqual(["€10.00"]));
    act(() => shown.embeddedList?.onRemoveRow(0));
    await waitFor(() => expect(texts("netTotal")).toEqual([undefined]));

    const net = await input("netTotal");
    if (net.kind !== "money") throw new Error("netTotal is no money input");
    act(() => net.onChange(20000));
    const rate = await input("vatRate");
    if (rate.kind !== "number") throw new Error("vatRate is no number input");
    act(() => rate.onChange(10));
    await waitFor(() => expect(texts("vatTotal", "grossTotal")).toEqual(["€20.00", "€220.00"]));
  });
});
