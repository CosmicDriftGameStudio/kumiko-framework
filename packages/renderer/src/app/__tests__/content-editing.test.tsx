// Editor, preview and variable chips of a content template. An app registers editors and preview
// renderers per format or target; without one the primitives' textarea stands in.

import { describe, expect, test } from "bun:test";
import type { ContentEditorFormat } from "@cosmicdrift/kumiko-types/nav";
import type { ReactNode } from "react";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { type InputProps, PrimitivesProvider } from "../../primitives.tsx";
import { fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import {
  CONTENT_EDITOR_ELEMENT_ID,
  type ContentEditorProps,
  ContentEditorsProvider,
  TextareaContentEditor,
  useContentEditor,
} from "../content-editors.tsx";
import { ContentPreview, substituteVariables } from "../content-preview.tsx";
import {
  ContentPreviewsProvider,
  PREVIEW_TARGETS,
  PreviewPane,
  type PreviewRendererProps,
} from "../content-previews.tsx";
import { VariableChips } from "../variable-chips.tsx";
import { plainPrimitives } from "./_screen-stage.tsx";

const Textarea = (props: InputProps): ReactNode =>
  props.kind === "textarea" ? (
    <textarea
      id={props.id}
      value={props.value}
      disabled={props.disabled}
      readOnly={props.readOnly}
      onChange={() => {}}
    />
  ) : null;
const show = (content: ReactNode) =>
  render(
    <LocaleProvider resolver={createStaticLocaleResolver({ locale: "en" })}>
      <PrimitivesProvider value={{ ...plainPrimitives, Input: Textarea }}>
        {content}
      </PrimitivesProvider>
    </LocaleProvider>,
  );
const fallback = () => screen.queryByRole<HTMLTextAreaElement>("textbox");
const registered = () => screen.queryByTestId("registered");

const OwnEditor = ({ value, readOnly }: ContentEditorProps): ReactNode => (
  <div data-testid="registered" data-readonly={readOnly}>
    {value}
  </div>
);
const OwnPreview = ({ content, variables }: PreviewRendererProps): ReactNode => (
  <div data-testid="registered">
    {content}|{JSON.stringify(variables)}
  </div>
);

const EditorOf = ({ format }: { readonly format?: ContentEditorFormat }): ReactNode => {
  const Editor = useContentEditor(format);
  return (
    <Editor
      id={CONTENT_EDITOR_ELEMENT_ID}
      value="hello"
      onChange={() => {}}
      variables={[]}
      readOnly={false}
    />
  );
};

describe("useContentEditor", () => {
  test.each<[string, ContentEditorFormat | undefined]>([
    ["a format without a registered editor", "plain"],
    ["no format, which counts as plain", undefined],
  ])("%s falls back to the textarea", (_name, format) => {
    show(
      <ContentEditorsProvider value={{ document: OwnEditor }}>
        <EditorOf format={format} />
      </ContentEditorsProvider>,
    );
    expect(fallback()?.id).toBe(CONTENT_EDITOR_ELEMENT_ID);
    expect(registered()).toBeNull();
  });

  test("falls back without any provider", () => {
    show(<EditorOf format="plain" />);
    expect(fallback()?.id).toBe(CONTENT_EDITOR_ELEMENT_ID);
  });

  test("the editor registered for the format wins over the fallback", () => {
    show(
      <ContentEditorsProvider value={{ document: OwnEditor }}>
        <EditorOf format="document" />
      </ContentEditorsProvider>,
    );
    expect(registered()?.textContent).toBe("hello");
    expect(fallback()).toBeNull();
  });

  test("a read-only textarea is not disabled, so its text can still be selected", () => {
    show(
      <TextareaContentEditor
        id={CONTENT_EDITOR_ELEMENT_ID}
        value="draft"
        onChange={() => {}}
        variables={[]}
        readOnly
      />,
    );
    expect(fallback()).toMatchObject({ value: "draft", readOnly: true, disabled: false });
  });
});

describe("substituteVariables", () => {
  const variables = { customerName: "Max Mustermann", orderId: "A-1042" };
  test.each([
    ["Hi {{customerName}}, order {{orderId}} shipped.", "Hi Max Mustermann, order A-1042 shipped."],
    ["Hi {{unknown}}", "Hi {{unknown}}"],
    ["Hi {{constructor}}", "Hi {{constructor}}"],
    ["Just plain text.", "Just plain text."],
  ])("%s → %s", (content, filled) => {
    expect(substituteVariables(content, variables)).toBe(filled);
  });
});

describe("ContentPreview", () => {
  test("shows the format's editor read-only with the variables filled in", () => {
    show(
      <ContentEditorsProvider value={{ plain: OwnEditor }}>
        <ContentPreview
          content="Hallo {{name}}"
          variables={{ name: "Max" }}
          contentFormat="plain"
        />
      </ContentEditorsProvider>,
    );
    expect(registered()?.textContent).toBe("Hallo Max");
    expect(registered()?.dataset["readonly"]).toBe("true");
  });

  test("a document reaches its editor with the placeholders untouched", () => {
    const body = '<a data-button="" href="{{url}}">Go</a><span data-variable="name"></span>';
    show(
      <ContentEditorsProvider value={{ document: OwnEditor }}>
        <ContentPreview
          content={body}
          variables={{ url: "https://x.test" }}
          contentFormat="document"
        />
      </ContentEditorsProvider>,
    );
    expect(registered()?.textContent).toBe(body);
  });

  test.each([
    ["fills the variables in", "A-1042"],
    ["leaves markup characters of a value unescaped", "<b>0</b>"],
  ])("the read-only fallback %s", (_name, value) => {
    show(<ContentPreview content="Hi {{x}}" variables={{ x: value }} contentFormat="plain" />);
    expect(fallback()).toMatchObject({ value: `Hi ${value}`, readOnly: true, disabled: false });
  });
});

describe("PreviewPane", () => {
  const pane = (target: (typeof PREVIEW_TARGETS)[number]) => (
    <PreviewPane
      target={target}
      content="Dear {{name}}"
      editFormat="plain"
      variables={{ name: "Ada" }}
      subject={{ kind: "body" }}
    />
  );
  const withWebPreview = (content: ReactNode) => (
    <ContentPreviewsProvider value={{ web: OwnPreview }}>{content}</ContentPreviewsProvider>
  );

  test("mounts the renderer registered for the target with raw content and variables", () => {
    show(withWebPreview(pane("web")));
    expect(registered()?.textContent).toBe('Dear {{name}}|{"name":"Ada"}');
  });

  test("a target without a renderer falls back to the filled-in text", () => {
    show(withWebPreview(pane("pdf")));
    expect(registered()).toBeNull();
    expect(fallback()?.value).toBe("Dear Ada");
  });

  test.each(PREVIEW_TARGETS.map((target) => [target] as const))(
    "without a provider %s previews as text",
    (target) => {
      show(pane(target));
      expect(fallback()?.value).toBe("Dear Ada");
    },
  );
});

describe("VariableChips", () => {
  test("draws nothing without variables", () => {
    show(<VariableChips variables={[]} onInsert={() => {}} />);
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  test("draws one chip per variable and reports a click by name", () => {
    const inserted: string[] = [];
    show(
      <VariableChips variables={["name", "orderId"]} onInsert={(name) => inserted.push(name)} />,
    );
    expect(screen.getAllByRole("button")).toHaveLength(2);
    fireEvent.click(screen.getByText("{{orderId}}"));
    expect(inserted).toEqual(["orderId"]);
  });

  test("disabled reaches every chip", () => {
    show(<VariableChips variables={["name", "orderId"]} onInsert={() => {}} disabled />);
    const chips = screen.getAllByRole<HTMLButtonElement>("button");
    expect(chips.map((chip) => chip.disabled)).toEqual([true, true]);
  });
});
