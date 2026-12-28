// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// The record picker the editor opens in its modal: a fake Dispatcher answers records and preview-record,
// the rest (primitives, locale, query hook) is the real renderer wiring.

import { describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher, DispatcherStatus } from "@cosmicdrift/kumiko-renderer/headless";
import { createStore } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { TemplateRecordPreviewQueries, type TemplateRecordsResult } from "../../constants.ts";
import { TEMPLATE_RECORD_PREVIEW_I18N } from "../../i18n.ts";
import { useTemplateRecordPicker } from "../picker-provider.tsx";
import { TemplateRecordPicker } from "../record-picker.tsx";

const SLUG = "invoicing:notify:invoice-issued";
const INVOICE_ID = "0b1c5d7e-3f4a-4b6c-8d9e-1a2b3c4d5e6f";
const VARIABLES = { number: "RE-2026-0142", amount: 129900, dueDate: "2026-11-14" };

type Call = { readonly type: string; readonly payload: unknown };

function fakeDispatcher(
  records: TemplateRecordsResult,
  previewResult: { readonly isSuccess: boolean } = { isSuccess: true },
) {
  const calls: Call[] = [];
  const dispatcher = {
    query: (async (type: string, payload: unknown) => {
      calls.push({ type, payload });
      if (type === TemplateRecordPreviewQueries.records) {
        return { isSuccess: true, data: records };
      }
      if (type === TemplateRecordPreviewQueries.recordVariables) {
        return previewResult.isSuccess
          ? { isSuccess: true, data: { entity: "invoice", variables: VARIABLES } }
          : { isSuccess: false, error: { code: "not_found", message: "x", details: {} } };
      }
      throw new Error(`unexpected query in test: ${type}`);
    }) as Dispatcher["query"],
    write: (async () => ({ isSuccess: true, data: {} })) as Dispatcher["write"],
    batch: (async () => ({ isSuccess: true, results: [] })) as Dispatcher["batch"],
    statusStore: createStore<DispatcherStatus>("online"),
    pendingWrites: () => [],
    pendingFiles: () => [],
    // Test stub: the picker only reads query and the status store.
  } as unknown as Dispatcher;
  return { dispatcher, calls };
}

const TRANSLATIONS = translationsByLocaleFromKeys(TEMPLATE_RECORD_PREVIEW_I18N);

function wrapperFor(dispatcher: Dispatcher) {
  return ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations, TRANSLATIONS]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

function englishText(key: string): string {
  const text = TEMPLATE_RECORD_PREVIEW_I18N[key]?.en;
  if (text === undefined) throw new Error(`no English text for ${key}`);
  return text;
}

describe("TemplateRecordPicker", () => {
  test("lists the records and hands the mapped variables of the clicked one to onPick", async () => {
    const { dispatcher, calls } = fakeDispatcher({
      mapped: true,
      entity: "invoice",
      records: [{ id: INVOICE_ID, label: "RE-2026-0142" }],
    });
    const onPick = mock();
    render(<TemplateRecordPicker slug={SLUG} locale="de" onPick={onPick} />, {
      wrapper: wrapperFor(dispatcher),
    });

    const row = await screen.findByTestId(`template-record-picker-row-${INVOICE_ID}`);
    expect(row.textContent).toBe("RE-2026-0142");
    screen.getByTestId("template-record-picker-search");

    fireEvent.click(row);
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    expect(onPick).toHaveBeenCalledWith(VARIABLES);
    expect(
      calls.find((call) => call.type === TemplateRecordPreviewQueries.recordVariables)?.payload,
    ).toEqual({ slug: SLUG, recordId: INVOICE_ID });
    expect(calls.some((call) => call.type === TemplateRecordPreviewQueries.previewRecord)).toBe(
      false,
    );
  });

  test("a failed preview shows a plain message and picks nothing", async () => {
    const { dispatcher } = fakeDispatcher(
      { mapped: true, entity: "invoice", records: [{ id: INVOICE_ID, label: "RE-2026-0142" }] },
      { isSuccess: false },
    );
    const onPick = mock();
    render(<TemplateRecordPicker slug={SLUG} locale="de" onPick={onPick} />, {
      wrapper: wrapperFor(dispatcher),
    });

    fireEvent.click(await screen.findByTestId(`template-record-picker-row-${INVOICE_ID}`));
    await screen.findByText(englishText("template-record-preview.previewFailed"));
    expect(onPick).not.toHaveBeenCalled();
  });

  test("a failed record query keeps the search field so another term can be tried", async () => {
    const { dispatcher } = fakeDispatcher({ mapped: false });
    const failing = {
      ...dispatcher,
      query: (async () => ({
        isSuccess: false,
        error: {
          code: "unavailable",
          httpStatus: 503,
          i18nKey: "errors.unavailable",
          message: "x",
          details: {},
        },
      })) as Dispatcher["query"],
    } as Dispatcher;
    render(<TemplateRecordPicker slug={SLUG} locale="de" onPick={mock()} />, {
      wrapper: wrapperFor(failing),
    });

    await screen.findByText(englishText("template-record-preview.loadFailed"));
    screen.getByTestId("template-record-picker-search");
    expect(screen.queryByText(englishText("template-record-preview.loading"))).toBeNull();
  });

  test("a template without a data type explains why there is nothing to choose", async () => {
    const { dispatcher } = fakeDispatcher({ mapped: false });
    render(<TemplateRecordPicker slug={SLUG} locale="de" onPick={mock()} />, {
      wrapper: wrapperFor(dispatcher),
    });

    const text = await screen.findByTestId("template-record-picker-unmapped");
    expect(text.textContent).toBe(englishText("template-record-preview.unmapped"));
    expect(screen.queryByTestId("template-record-picker-search")).toBeNull();
  });

  test("an empty list says so", async () => {
    const { dispatcher } = fakeDispatcher({ mapped: true, entity: "invoice", records: [] });
    render(<TemplateRecordPicker slug={SLUG} locale="de" onPick={mock()} />, {
      wrapper: wrapperFor(dispatcher),
    });

    const text = await screen.findByTestId("template-record-picker-empty");
    expect(text.textContent).toBe(englishText("template-record-preview.empty"));
  });
});

describe("useTemplateRecordPicker", () => {
  test("offers the editor a translated label and the picker", async () => {
    const { dispatcher } = fakeDispatcher({ mapped: false });
    const { result } = renderHook(() => useTemplateRecordPicker(), {
      wrapper: wrapperFor(dispatcher),
    });

    expect(result.current.label).toBe(englishText("template-record-preview.pick"));
    render(result.current.renderPicker({ slug: SLUG, locale: "de", onPick: mock() }), {
      wrapper: wrapperFor(dispatcher),
    });
    await screen.findByTestId("template-record-picker-unmapped");
  });
});
