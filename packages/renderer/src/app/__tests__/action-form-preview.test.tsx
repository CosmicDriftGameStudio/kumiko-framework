// The preview panel of an action form: its list columns, its banner and the submit lock.

import { afterEach, describe, expect, test } from "bun:test";
import type { ActionFormPreview } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ComponentProps } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createMockDispatcher, render, waitFor } from "../../web/__tests__/test-utils.tsx";
import { ActionFormPreviewPanel, type PreviewSubmitGate } from "../action-form-preview.tsx";

type PanelProps = Partial<ComponentProps<typeof ActionFormPreviewPanel>>;
type Answer = (payload: Readonly<Record<string, unknown>>) => object | Promise<object>;

/** Renders the panel over one query; `gates` collects every submit lock it reports. */
function openPreview(preview: ActionFormPreview, answer: Answer, props: PanelProps = {}) {
  const gates: (PreviewSubmitGate | undefined)[] = [];
  const dispatcher = createMockDispatcher({
    query: async (_type: string, payload: unknown) => ({
      isSuccess: true,
      data: await answer(Object(payload)),
    }),
  });
  const panel = (changed: PanelProps) => (
    <DispatcherProvider dispatcher={dispatcher}>
      <ActionFormPreviewPanel
        preview={preview}
        fields={{}}
        values={{}}
        translate={(key) => key}
        locale="de-DE"
        onSubmitGate={(gate) => gates.push(gate)}
        {...props}
        {...changed}
      />
    </DispatcherProvider>
  );
  const view = render(panel({}));
  return { ...view, gates, change: (changed: PanelProps) => view.rerender(panel(changed)) };
}

type PreviewColumns = NonNullable<ActionFormPreview["list"]>["columns"];
const listOf = (...columns: PreviewColumns): ActionFormPreview => ({
  query: "app:query:draft",
  list: { field: "rows", columns },
});

describe("list columns", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("a file column shows the file name as a download link", async () => {
    const fileId = "bbbbbbbb-2222-4333-8444-666666666666";
    const files = [{ id: fileId, fileName: "invoice.pdf", mimeType: "application/pdf", size: 1 }];
    globalThis.fetch = Object.assign(async () => Response.json({ files }), {
      preconnect: realFetch.preconnect,
    });
    const columns = listOf(
      { field: "name", label: "k.name" },
      { field: "document", label: "k.document", type: "file" },
    );
    const { findByText, container } = openPreview(columns, () => ({
      rows: [{ name: "Row one", document: fileId }],
    }));
    const link = await findByText("invoice.pdf");
    expect(link.closest("a")?.getAttribute("href")).toContain(`/api/files/${fileId}`);
    expect(container.textContent).toContain("Row one");
  });

  test.each<[string, { multiline?: true }, string, string]>([
    ["a multiline column wraps and keeps", { multiline: true }, "whitespace-pre-line", "truncate"],
    ["any other column truncates at", {}, "truncate", "whitespace-pre-line"],
  ])("%s the line break", async (_what, multiline, applied, absent) => {
    const { findAllByRole } = openPreview(
      listOf({ field: "note", label: "k.note", ...multiline }),
      () => ({ rows: [{ note: "a\nb" }] }),
    );
    const [cell] = await findAllByRole("cell");
    expect(cell?.textContent).toBe("a\nb");
    expect(cell?.className).toContain(applied);
    expect(cell?.className).not.toContain(absent);
  });

  test("a select column shows the translated option, an unknown value does not break it", async () => {
    const options = [
      { value: "investigating", label: "k.investigating", tone: "warn" as const },
      { value: "resolved", label: "k.resolved", tone: "ok" as const },
    ];
    const incident = listOf(
      { field: "status", label: "k.status", type: "select", options },
      { field: "postedAt", label: "k.postedAt", type: "timestamp" },
      { field: "body", label: "k.body", multiline: true },
    );
    const rows = [
      { status: "investigating", postedAt: "2026-12-01T10:00:00Z", body: "Looking" },
      { status: "mystery", postedAt: "2026-12-01T11:00:00Z", body: "Fixed it" },
    ];
    const translate = (key: string) => `T(${key})`;
    const { container } = openPreview(incident, () => ({ rows }), { translate });
    await waitFor(() => expect(container.textContent).toContain("Looking"));
    expect(container.textContent).toContain("T(k.investigating)");
    expect(container.textContent).toContain("Fixed it");
  });
});

describe("banner and submit lock", () => {
  const preview: ActionFormPreview = {
    query: "app:query:draft",
    facts: [{ field: "total", label: "k.total" }],
    fields: ["amount"],
    bannerField: "banner",
    submitDisabledField: "blocked",
    submitDisabledReasonField: "blockedReason",
  };
  const locked = { total: 5, blocked: true, blockedReason: "k.reason" };
  const open = { total: 1, blocked: false };
  /** An answer the test lets go when it has seen the state before it. */
  const heldAnswer = () => Promise.withResolvers<object>();

  test("shows the translated banner and reports the lock with its reason", async () => {
    const banner = { tone: "warn", text: "Fallback", i18nKey: "k.banner", params: { days: 3 } };
    const { findByTestId, gates } = openPreview(preview, () => ({ ...locked, banner }), {
      translate: (key, params) => (key === "k.banner" ? `Ends in ${params?.["days"]} days` : key),
    });
    const drawn = await findByTestId("action-form-preview-banner");
    expect(drawn.textContent).toContain("Ends in 3 days");
    await waitFor(() => expect(gates.at(-1)).toEqual({ reason: "k.reason" }));
  });

  test("a concealed preview shows nothing but still locks the submit", async () => {
    const banner = { tone: "warn", text: "Skipped" };
    const answer = () => ({ ...locked, banner });
    const { container, gates } = openPreview(preview, answer, { concealed: true });
    await waitFor(() => expect(gates.at(-1)).toEqual({ reason: "k.reason" }));
    expect(container.textContent).toBe("");
  });

  test("a reload asks again and locks the submit until that answer arrives", async () => {
    const reload = heldAnswer();
    let asked = 0;
    const { gates, change } = openPreview(preview, () => {
      asked += 1;
      return asked === 1 ? open : reload.promise;
    });
    await waitFor(() => expect(asked).toBe(1));
    await waitFor(() => expect(gates.at(-1)).toBeUndefined());
    change({ reloadCount: 1 });
    await waitFor(() => expect(asked).toBe(2));
    expect(gates.at(-1)).toEqual({});
    reload.resolve(open);
    await waitFor(() => expect(gates.at(-1)).toBeUndefined());
  });

  test("a changed value locks the submit until the answer for the new value arrives", async () => {
    const second = heldAnswer();
    const asked: unknown[] = [];
    const answer: Answer = ({ amount }) => {
      asked.push(amount);
      return amount === "2" ? second.promise : open;
    };
    const { gates, change } = openPreview(preview, answer, { values: { amount: "1" } });
    await waitFor(() => expect(asked).toEqual(["1"]));
    await waitFor(() => expect(gates.at(-1)).toBeUndefined());
    change({ values: { amount: "2" } });
    // Debounce window and request in flight: the old answer (not blocked) must not unlock.
    await waitFor(() => expect(gates.at(-1)).toEqual({}));
    await waitFor(() => expect(asked).toEqual(["1", "2"]));
    expect(gates.at(-1)).toEqual({});
    second.resolve(locked);
    await waitFor(() => expect(gates.at(-1)).toEqual({ reason: "k.reason" }));
  });
});
