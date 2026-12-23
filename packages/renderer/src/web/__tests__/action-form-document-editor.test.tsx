import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { Dispatcher } from "../../headless/index.ts";
import {
  type ContentEditorProps,
  ContentEditorsProvider,
  DispatcherProvider,
  KumikoScreen,
  NavProvider,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { createMockDispatcher, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

const form: ActionFormScreenDefinition = {
  id: "new-message",
  type: "actionForm",
  handler: "mail:write:send",
  fields: {
    recipient: { type: "text", required: true },
    body: { type: "longText" },
  },
  layout: {
    sections: [
      { id: "recipients", title: "Recipients", fields: ["recipient"] },
      { id: "message", title: "Message", fields: [{ field: "body", editor: "document" }] },
    ],
  },
  preview: {
    query: "mail:query:preview",
    section: "recipients",
    facts: [{ field: "count", label: "Recipients" }],
  },
};

const assistedBody = (extra: { contextFields?: string[]; autoRun?: boolean } = {}) => ({
  field: "body",
  editor: "document" as const,
  aiAssist: {
    query: "mail:query:draft",
    resultField: "message",
    chips: [{ label: "Shorter", params: { style: "short" } }],
    ...extra,
  },
});

const memoryNav = createStubNav({ route: { screenId: "new-message" } });

function FakeDocumentEditor({ id, value, onChange }: ContentEditorProps) {
  return (
    <div data-testid="fake-document-editor" id={id}>
      <button type="button" onClick={() => onChange(`${value}<p>x</p>`)}>
        edit
      </button>
    </div>
  );
}

const seen: string[] = [];

function RecordingEditor({ value }: ContentEditorProps) {
  seen.push(value);
  return <div data-testid="fake-document-editor" />;
}

const previewDispatcher = createMockDispatcher({
  query: async () => ({ isSuccess: true, data: { count: 3 } }),
});

function renderForm(
  screenDefinition: ActionFormScreenDefinition,
  {
    editor,
    dispatcher = previewDispatcher,
    entityId,
  }: {
    editor?: (props: ContentEditorProps) => ReactNode;
    dispatcher?: Dispatcher;
    entityId?: string;
  } = {},
) {
  return render(
    <DispatcherProvider dispatcher={dispatcher}>
      <NavProvider value={memoryNav}>
        <ContentEditorsProvider value={editor ? { document: editor } : {}}>
          <KumikoScreen
            schema={{ featureName: "mail", entities: {}, screens: [screenDefinition] }}
            qn="mail:screen:new-message"
            {...(entityId !== undefined && { entityId })}
          />
        </ContentEditorsProvider>
      </NavProvider>
    </DispatcherProvider>,
  );
}

async function previewForRecipient(): Promise<HTMLElement> {
  renderForm(form);
  fireEvent.change(document.querySelector("#kumiko-edit-recipient") as HTMLInputElement, {
    target: { value: "a@example.com" },
  });
  return waitFor(() => screen.getByTestId("action-form-preview"));
}

const clickShorterChip = () => fireEvent.click(screen.getByTestId("field-ai-chip-body-0"));

describe("actionForm field editor document", () => {
  test("renders the registered document editor instead of a textarea", () => {
    renderForm(form, { editor: FakeDocumentEditor });
    screen.getByTestId("fake-document-editor");
    expect(document.querySelector("textarea")).toBeNull();
  });

  test("falls back to the textarea without a registered editor", () => {
    renderForm(form);
    expect(screen.queryByTestId("fake-document-editor")).toBeNull();
    expect(document.querySelector("textarea")).not.toBeNull();
  });
});

describe("actionForm preview section", () => {
  test("renders at the end of the named section, not below the form", async () => {
    const preview = await previewForRecipient();
    const position = preview.compareDocumentPosition(screen.getByText("Message"));
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("a preview without title renders no title row", async () => {
    const preview = await previewForRecipient();
    expect(preview.querySelector("h1, h2, h3, h4, [data-banner-title]")).toBeNull();
  });
});

describe("document field with aiAssist", () => {
  test("shows the assist chips and writes the result as html paragraphs", async () => {
    seen.length = 0;
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: { message: "Dear <you>,\n\nsecond\nline" } }),
    });
    const assistForm: ActionFormScreenDefinition = {
      ...form,
      preview: undefined as never,
      layout: { sections: [{ id: "message", fields: [assistedBody()] }] },
    };
    renderForm(assistForm, { editor: RecordingEditor, dispatcher });

    screen.getByTestId("fake-document-editor");
    clickShorterChip();
    await waitFor(() => expect(seen.at(-1)).toBe("<p>Dear &lt;you&gt;,</p><p>second<br>line</p>"));
  });
});

describe("document field with aiAssist and no registered editor", () => {
  test("the textarea shows plain text while the submitted value stays html", async () => {
    const writes: { type: string; payload: unknown }[] = [];
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: { message: "Dear <you>,\n\nsecond" } }),
      write: async (type: string, payload: unknown) => {
        writes.push({ type, payload });
        return { isSuccess: true, data: {} };
      },
    });
    const assistForm: ActionFormScreenDefinition = {
      id: "new-message",
      type: "actionForm",
      handler: "mail:write:send",
      fields: { body: { type: "longText" } },
      layout: { sections: [{ fields: [assistedBody()] }] },
    };
    renderForm(assistForm, { dispatcher });

    clickShorterChip();
    const textarea = await waitFor(() => {
      const element = document.querySelector("textarea");
      if (element === null || element.value === "") throw new Error("assist text not written yet");
      return element;
    });
    expect(textarea.value).toBe("Dear <you>,\n\nsecond");
    fireEvent.click(screen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toEqual({ body: "<p>Dear &lt;you&gt;,</p><p>second</p>" });
  });
});

describe("actionForm field width in a columns section", () => {
  test.each([
    ["flow: false lets the field fill its grid cell", { columns: 2, flow: false }, false],
    ["columns alone keep the flow width", { columns: 2 }, true],
    ["without columns the field keeps its type width", {}, true],
  ])("%s", (_name, section, keepsTypeWidth) => {
    renderForm({
      id: "new-message",
      type: "actionForm",
      handler: "mail:write:send",
      fields: { subject: { type: "text" } },
      layout: { sections: [{ ...section, fields: ["subject"] }] },
    });
    const input = document.querySelector("#kumiko-edit-subject") as HTMLElement;
    const cellClass = input.closest("div.max-w-full")?.className ?? "";
    expect(cellClass.includes("sm:w-60")).toBe(keepsTypeWidth);
  });
});

describe("document field as aiAssist context", () => {
  test("another document field named in contextFields is sent as plain text", async () => {
    const payloads: unknown[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type: string, payload: unknown) => {
        if (type === "mail:query:load") {
          return { isSuccess: true, data: { quote: "<p>Hi <strong>Anna</strong></p>", body: "" } };
        }
        payloads.push(payload);
        return { isSuccess: true, data: { message: "ok" } };
      },
    });
    const body = assistedBody({ contextFields: ["quote"], autoRun: false });
    const contextForm: ActionFormScreenDefinition = {
      id: "new-message",
      type: "actionForm",
      handler: "mail:write:send",
      fields: { quote: { type: "longText" }, body: { type: "longText" } },
      load: { query: "mail:query:load" },
      layout: { sections: [{ fields: [{ field: "quote", editor: "document" }, body] }] },
    };
    renderForm(contextForm, { editor: FakeDocumentEditor, dispatcher, entityId: "r1" });

    fireEvent.click(await screen.findByTestId("field-ai-chip-body-0"));
    await waitFor(() => expect(payloads).toHaveLength(1));
    expect(payloads[0]).toMatchObject({ quote: "Hi Anna", style: "short" });
  });
});
