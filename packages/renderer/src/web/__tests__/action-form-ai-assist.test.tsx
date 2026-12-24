// aiAssist on a field, chips as multiSelect, and the document editor with its textarea fallback.
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  FieldAiAssist,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import {
  type ContentEditorProps,
  ContentEditorsProvider,
  DispatcherProvider,
  REFERENCE_SEARCH_DEBOUNCE_MS,
  RenderEdit,
} from "../../index.ts";
import { type FormSetup, type FormSpec, load, showForm, submit } from "./_action-form-stage.tsx";
import {
  act,
  click,
  createMockDispatcher,
  inputOf,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const draft = "demo:query:draft";
const chips = [{ label: "Shorter", params: { style: "short" } }];
const assist = { query: draft, resultField: "message", chips };
const textareaValue = () => document.querySelector("textarea")?.value;

const DocumentEditor = ({ value }: ContentEditorProps) => (
  <div data-testid="document-editor">{value}</div>
);

describe("aiAssist on an entity form", () => {
  const entity = {
    fields: {
      note: { type: "longText" },
      kinds: { type: "multiSelect", options: ["front", "back", "label"], display: "chips" },
    },
  } as unknown as EntityDefinition;

  /** The chips `kinds` above the assisted `note`; returns the AI queries. */
  function showAsk(
    initial: Record<string, unknown>,
    extra: Partial<FieldAiAssist> = { contextFields: ["kinds"] },
    answer: (call: number) => unknown = () => ({ message: "Draft" }),
  ) {
    const note = { field: "note", aiAssist: { ...assist, ...extra } };
    const ask: EntityEditScreenDefinition = {
      id: "demo:screen:ask",
      type: "entityEdit",
      entity: "ask",
      layout: { sections: [{ title: "Ask", fields: ["kinds", note] }] },
    };
    const asked: { type: string; payload: unknown }[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type, payload) => {
        asked.push({ type, payload });
        return { isSuccess: true, data: answer(asked.length) };
      },
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <RenderEdit
          screen={ask}
          entity={entity}
          featureName="demo"
          initial={initial}
          writeCommand="ask:create"
        />
      </DispatcherProvider>,
    );
    return asked;
  }
  const chip = (name: RegExp) => screen.getByRole("button", { name });
  const isChecked = (name: RegExp) => chip(name).querySelector("svg") !== null;

  test("a chip toggle shows a check and asks again with the new selection", async () => {
    const answer = (call: number) => ({ message: `Draft ${call}` });
    const asked = showAsk({ note: "", kinds: ["front"] }, undefined, answer);
    expect(isChecked(/front/)).toBe(true);
    expect(isChecked(/back/)).toBe(false);
    expect(chip(/front/).textContent).not.toContain("✓");
    expect(asked).toEqual([]);
    await click(chip(/back/));
    await waitFor(() =>
      expect(asked).toEqual([{ type: draft, payload: { kinds: ["front", "back"] } }]),
    );
    expect(isChecked(/back/)).toBe(true);
    await waitFor(() => expect(textareaValue()).toBe("Draft 1"));
  });

  test("a stored value outside the options survives a chip click", async () => {
    const asked = showAsk({ note: "", kinds: ["legacy", "front"] });
    await click(chip(/back/));
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]?.payload).toEqual({ kinds: ["front", "back", "legacy"] });
  });

  test("the noteField text shows under the field until a result comes without one", async () => {
    showAsk({ note: "", kinds: [] }, { noteField: "hint" }, (call) =>
      call === 1 ? { message: "Draft", hint: "Could not rewrite" } : { message: "Draft 2" },
    );
    await click(screen.getByTestId("field-ai-chip-note-0"));
    const note = await screen.findByTestId("field-ai-note-note");
    expect(note.textContent).toBe("Could not rewrite");
    await click(screen.getByTestId("field-ai-chip-note-0"));
    await waitFor(() => expect(screen.queryByTestId("field-ai-note-note")).toBeNull());
  });

  describe("once the debounce has passed", () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });
    const fakeTimerUser = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    async function changeContext() {
      await fakeTimerUser().click(chip(/back/));
      await waitFor(() => expect(isChecked(/back/)).toBe(true));
      act(() => {
        jest.advanceTimersByTime(REFERENCE_SEARCH_DEBOUNCE_MS + 150);
      });
    }

    test("a changed context never replaces text the user wrote", async () => {
      const asked = showAsk({ note: "my own text", kinds: ["front"] });
      await changeContext();
      expect(asked).toEqual([]);
      expect(textareaValue()).toBe("my own text");
    });

    test("a null note counts as empty, a changed context asks once", async () => {
      const asked = showAsk({ note: null, kinds: ["front"] });
      await changeContext();
      await waitFor(() => expect(asked).toHaveLength(1));
      expect(asked[0]?.payload).toEqual({ kinds: ["front", "back"] });
    });

    test("with autoRun false only the typed instruction asks, with the context", async () => {
      const prompt = { param: "instruction" };
      const manual = { contextFields: ["kinds"], autoRun: false, prompt };
      const asked = showAsk({ note: "", kinds: ["front"] }, manual);
      await changeContext();
      expect(asked).toEqual([]);
      const user = fakeTimerUser();
      await user.type(screen.getByTestId("field-ai-prompt-note"), "friendlier");
      await user.keyboard("{Enter}");
      await waitFor(() => expect(asked).toHaveLength(1));
      expect(asked[0]?.payload).toEqual({ kinds: ["front", "back"], instruction: "friendlier" });
    });
  });
});

describe("editor document", () => {
  const longText = { type: "longText" } as const;
  const assistedBody = { field: "body", editor: "document", aiAssist: assist } as const;
  const withEditor: FormSetup = {
    frame: (form) => (
      <ContentEditorsProvider value={{ document: DocumentEditor }}>{form}</ContentEditorsProvider>
    ),
  };
  const showBody = (setup: FormSetup, extra: Partial<FormSpec> = {}) =>
    showForm(
      { fields: { body: longText }, layout: { sections: [{ fields: [assistedBody] }] }, ...extra },
      setup,
    );
  const draftAnswer = (message: string) => ({ answers: { [draft]: { message } } });
  const askShorter = async () => click(await screen.findByTestId("field-ai-chip-body-0"));

  test("the registered editor stands in for the textarea and takes the draft as html", async () => {
    showBody({ ...withEditor, ...draftAnswer("Dear <you>,\n\nsecond\nline") });
    expect(textareaValue()).toBeUndefined();
    await askShorter();
    await waitFor(() =>
      expect(screen.getByTestId("document-editor").textContent).toBe(
        "<p>Dear &lt;you&gt;,</p><p>second<br>line</p>",
      ),
    );
  });

  test("without an editor the textarea shows plain text, the submit still sends html", async () => {
    const { sent } = showBody(draftAnswer("Dear <you>,\n\nsecond"));
    expect(screen.queryByTestId("document-editor")).toBeNull();
    await askShorter();
    await waitFor(() => expect(textareaValue()).toBe("Dear <you>,\n\nsecond"));
    await submit();
    await waitFor(() =>
      expect(sent()).toEqual([{ body: "<p>Dear &lt;you&gt;,</p><p>second</p>" }]),
    );
  });

  test("another document field goes into the AI context as plain text", async () => {
    const aiAssist = { ...assist, contextFields: ["quote"], autoRun: false };
    const quote = { field: "quote", editor: "document" } as const;
    const { queries } = showBody(
      {
        ...withEditor,
        entityId: "r1",
        record: { quote: "<p>Hi <strong>Anna</strong></p>", body: "" },
      },
      {
        fields: { quote: longText, body: longText },
        load,
        layout: { sections: [{ fields: [quote, { ...assistedBody, aiAssist }] }] },
      },
    );
    await askShorter();
    await waitFor(() => expect(queries.at(-1)?.type).toBe(draft));
    expect(queries.at(-1)?.payload).toEqual({ id: "r1", quote: "Hi Anna", style: "short" });
  });
});

test.each([
  ["flow: false lets the field fill its grid cell", { columns: 2, flow: false }, false],
  ["columns alone keep the type width", { columns: 2 }, true],
  ["without columns the field keeps its type width", {}, true],
])("%s", (_name, section, keepsTypeWidth) => {
  showForm({
    fields: { subject: { type: "text" } },
    layout: { sections: [{ ...section, fields: ["subject"] }] },
  });
  const cell = inputOf("subject").closest("div.max-w-full");
  expect(cell?.className.includes("sm:w-60") ?? false).toBe(keepsTypeWidth);
});
