import { describe, expect, mock, test } from "bun:test";
import {
  type EntityDefinition,
  type EntityEditScreenDefinition,
  translationValueOtherText,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { fireEvent, render, screen as rtlScreen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import * as z from "zod";
import { stubDispatcher } from "../../__tests__/stub-dispatcher.ts";
import { buildFormSchema } from "../../app/form-schema.ts";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Dispatcher, DispatcherError, SubmitResult } from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  type TranslationsByLocale,
} from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type BannerProps,
  type ButtonProps,
  type CorePrimitives,
  type FieldProps,
  type FormProps,
  type InputProps,
  PrimitivesProvider,
  type SectionProps,
  type TextProps,
} from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { RenderEdit, type RenderEditProps } from "../render-edit.tsx";

type Values = { name: string };

const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const renderSection: ComponentType<SectionProps> = ({ testId, children }) => (
  <div data-testid={testId}>{children}</div>
);

const testButton: ComponentType<ButtonProps> = ({ children, onClick, testId, type, disabled }) => (
  <button type={type ?? "button"} data-testid={testId} onClick={onClick} disabled={disabled}>
    {children}
  </button>
);

const testForm: ComponentType<FormProps> = ({
  children,
  actions,
  secondaryActions,
  errorBanner,
  onSubmit,
}) => (
  <form
    onSubmit={(e) => {
      e.preventDefault();
      onSubmit();
    }}
  >
    {errorBanner}
    {children}
    {secondaryActions}
    {actions}
  </form>
);

const testInput: ComponentType<InputProps> = (props) =>
  props.kind === "text" ? (
    <input
      aria-label={props.name}
      data-testid={`input-${props.name}`}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
    />
  ) : null;

const testField: ComponentType<FieldProps> = ({ id, issues, children }) => (
  <div>
    {issues !== undefined && issues.length > 0 ? <span data-testid={`field-issue-${id}`} /> : null}
    {children}
  </div>
);

const testBanner: ComponentType<BannerProps> = ({ children, testId }) => (
  <div data-testid={testId}>{children}</div>
);

const testText: ComponentType<TextProps> = ({ children, testId }) => (
  <span data-testid={testId}>{children}</span>
);

function testPrimitives(): CorePrimitives {
  return createStubPrimitives({
    Button: testButton,
    Banner: testBanner,
    Field: testField,
    Input: testInput,
    Form: testForm,
    Section: renderSection,
    Card: passChildren,
    Grid: passChildren,
    GridCell: passChildren,
    Text: testText,
  });
}

function buildEntity(required = false, defaultValue?: string): EntityDefinition {
  return {
    name: "submitItem",
    fields: {
      name: {
        type: "text",
        allowPlaintext: "test fixture value, not personal data",
        maxLength: 200,
        required,
        searchable: false,
        sortable: false,
        ...(defaultValue !== undefined && { default: defaultValue }),
      },
    },
  };
}

const oneFieldScreen: EntityEditScreenDefinition = {
  id: "contact-edit",
  type: "entityEdit",
  entity: "contact",
  layout: { sections: [{ title: "Main", fields: ["name"] }] },
};

type MountOptions = Partial<RenderEditProps<Values>> & {
  readonly dispatcher?: Dispatcher;
  readonly extraBundles?: readonly TranslationsByLocale[];
};

function renderEdit({
  dispatcher = stubDispatcher().dispatcher,
  extraBundles = [],
  ...props
}: MountOptions = {}) {
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[...extraBundles, kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <PrimitivesProvider value={testPrimitives()}>
          <RenderEdit
            screen={oneFieldScreen}
            entity={buildEntity()}
            featureName="contacts"
            initial={{ name: "" }}
            {...props}
          />
        </PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

const succeed = async (): Promise<SubmitResult<unknown>> => ({
  validationBlocked: false,
  isSuccess: true,
  data: {},
});
const failWith = (error: DispatcherError) => async (): Promise<SubmitResult<unknown>> => ({
  validationBlocked: false,
  isSuccess: false,
  error,
});
const spyOnSubmit = () => mock((_result: SubmitResult<unknown>) => {});
const writeFailing = (error: DispatcherError) =>
  stubDispatcher({ write: async () => ({ isSuccess: false, error }) }).dispatcher;

const saveButton = () => rtlScreen.getByTestId("render-edit-submit") as HTMLButtonElement;
const typeName = (value: string) =>
  fireEvent.change(rtlScreen.getByLabelText(/name/i), { target: { value } });

function typeNameAndSave(value: string): void {
  typeName(value);
  fireEvent.click(saveButton());
}

const writeCommand = "contacts:write:contact:update";

const writeFailure: DispatcherError = {
  code: "conflict",
  httpStatus: 409,
  i18nKey: "errors.conflict",
  message: "conflict",
};

describe("RenderEdit — submit path", () => {
  test("changing a field and saving calls onSubmit with a successful result", async () => {
    const onSubmit = spyOnSubmit();
    renderEdit({ customSubmit: succeed, onSubmit });

    typeNameAndSave("Ferdinand");

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.lastCall?.[0].isSuccess).toBe(true);
  });

  test("submit stays disabled while the form is unchanged and enables after edits", async () => {
    const view = renderEdit({
      customSubmit: succeed,
      onSubmit: () => {
        throw new Error("must not fire while disabled");
      },
    });

    const save = saveButton();
    expect(save.disabled).toBe(true);
    typeName("X");
    await waitFor(() => expect(save.disabled).toBe(false));
    view.unmount();
  });

  test("failed customSubmit surfaces the form-error banner and notifies onSubmit", async () => {
    const onSubmit = spyOnSubmit();
    const customSubmit = mock(failWith(writeFailure));
    renderEdit({ customSubmit, onSubmit });

    typeNameAndSave("Ferdinand");

    await waitFor(() => rtlScreen.getByTestId("render-edit-form-error"));
    // LocaleProvider resolves i18nKey → human copy; pin the error code via onSubmit.
    expect(rtlScreen.getByTestId("render-edit-form-error-key").textContent?.length).toBeGreaterThan(
      0,
    );
    expect(customSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.lastCall?.[0]).toEqual({
      validationBlocked: false,
      isSuccess: false,
      error: writeFailure,
    });
  });

  const genericText = kumikoDefaultTranslations["en"]?.["errors.unprocessable"];

  test.each<[string, string, string]>([
    ["a known", "contacts.name_taken", "This name is already taken."],
    [
      "an unknown",
      "contacts.other",
      genericText === undefined ? "" : translationValueOtherText(genericText),
    ],
  ])("failed submit with %s unprocessable reason shows its text", async (_kind, reason, text) => {
    renderEdit({
      customSubmit: failWith({
        code: "unprocessable",
        httpStatus: 422,
        i18nKey: "errors.unprocessable",
        message: `unprocessable: ${reason}`,
        details: { reason },
      }),
      extraBundles: [{ en: { "contacts.name_taken": "This name is already taken." } }],
    });

    typeNameAndSave("Ferdinand");

    await waitFor(() => rtlScreen.getByTestId("render-edit-form-error-key"));
    expect(rtlScreen.getByTestId("render-edit-form-error-key").textContent).toBe(text);
  });

  // A text default only replaces undefined server-side, never a cleared "".
  test.each<[string, RenderEditProps<Values>["schema"], string | undefined]>([
    ["without a caller schema", undefined, undefined],
    ["with a caller schema that does not mention the field", z.object({}).passthrough(), undefined],
    // An explicit field-derived schema still works; RenderEdit adds the same check itself.
    [
      "with an explicit field-derived schema",
      buildFormSchema(buildEntity(true), oneFieldScreen, "update"),
      undefined,
    ],
    [
      "with a failing caller schema, so both apply",
      z.object({ items: z.array(z.unknown()).min(1) }),
      undefined,
    ],
    ["in create mode with an entity default", undefined, "accrual"],
  ])("a user-cleared required field blocks the submit %s", async (_name, schema, fallback) => {
    const onSubmit = spyOnSubmit();
    const customSubmit = mock(succeed);
    renderEdit({
      entity: buildEntity(true, fallback),
      initial: { name: "seed" },
      ...(schema !== undefined && { schema }),
      customSubmit,
      onSubmit,
    });

    // Clear the required field; form stays dirty vs initial "seed".
    typeName("");
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.lastCall?.[0]).toEqual({ validationBlocked: true, isSuccess: false });
    expect(customSubmit).toHaveBeenCalledTimes(0);
    expect(document.querySelector('[data-testid^="field-issue-"]')).not.toBeNull();
  });

  // An input-less secretMint mint step declares an empty entity
  // (fields: {}) and an empty layout (sections: []) — such a form can never
  // go dirty, so the unchanged-gate must not permanently disable its submit.
  test("a fieldless form's submit button is not disabled and stays visible", () => {
    renderEdit({
      screen: { id: "trigger", type: "entityEdit", entity: "trigger", layout: { sections: [] } },
      entity: { name: "emptyItem", fields: {} },
    });

    expect(saveButton().disabled).toBe(false);
  });
});

describe("RenderEdit — custom actions", () => {
  test("renders an action button and runs its handler on click", async () => {
    const onPress = mock(async () => {});
    renderEdit({ actions: [{ id: "ping", label: "Ping", onPress }] });

    fireEvent.click(rtlScreen.getByTestId("render-edit-action-ping"));
    await waitFor(() => expect(onPress).toHaveBeenCalledTimes(1));
  });

  test("action handler failure shows the action-error banner", async () => {
    const onPress = async () => {
      throw new Error("action exploded");
    };
    renderEdit({ actions: [{ id: "boom", label: "Boom", onPress }] });

    fireEvent.click(rtlScreen.getByTestId("render-edit-action-boom"));
    await waitFor(() => rtlScreen.getByTestId("render-edit-action-error"));
    expect(rtlScreen.getByTestId("render-edit-action-error").textContent).toContain(
      "action exploded",
    );
  });
});

describe("RenderEdit — writeCommand path", () => {
  test("successful writeCommand dispatches and notifies onSubmit", async () => {
    const { dispatcher, writes } = stubDispatcher();
    const onSubmit = spyOnSubmit();
    renderEdit({ writeCommand, onSubmit, dispatcher });

    typeNameAndSave("Ada");

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.lastCall?.[0].isSuccess).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.type).toBe("contacts:write:contact:update");
    expect(writes[0]?.payload).toMatchObject({ name: "Ada" });
  });

  test("failed writeCommand without field issues shows form-error banner", async () => {
    const onSubmit = spyOnSubmit();
    renderEdit({ writeCommand, onSubmit, dispatcher: writeFailing(writeFailure) });

    typeNameAndSave("Ada");

    await waitFor(() => rtlScreen.getByTestId("render-edit-form-error"));
    expect(onSubmit.mock.lastCall?.[0].isSuccess).toBe(false);
  });

  test("failed writeCommand with field issues suppresses the form-error banner", async () => {
    const dispatcher = writeFailing({
      code: "validation_failed",
      httpStatus: 422,
      i18nKey: "kumiko.errors.validation",
      message: "validation failed",
      details: {
        fields: [{ path: "name", code: "too_small", i18nKey: "kumiko.errors.required" }],
      },
    });
    renderEdit({ writeCommand, dispatcher });

    typeNameAndSave("Ada");

    await waitFor(() => expect(rtlScreen.getAllByTestId(/^field-issue-/)).toHaveLength(1));
    expect(rtlScreen.queryByTestId("render-edit-form-error")).toBeNull();
  });
});

describe("RenderEdit — errors clear on user input", () => {
  // `version` has no rendered field, so the failure keeps the banner next to the field error.
  const failureWith = (code: string): DispatcherError => ({
    code,
    httpStatus: 422,
    i18nKey: "kumiko.errors.validation",
    message: "failed",
    details: {
      fields: [
        { path: "name", code: "custom", i18nKey: "kumiko.errors.required" },
        { path: "version", code: "custom", i18nKey: "kumiko.errors.required" },
      ],
    },
  });

  async function submitFailing(code: string) {
    renderEdit({ customSubmit: failWith(failureWith(code)) });
    typeNameAndSave("Ada");
    await waitFor(() => rtlScreen.getByTestId("render-edit-form-error"));
    expect(rtlScreen.getAllByTestId(/^field-issue-/)).toHaveLength(1);
  }

  test("typing into the field removes its error and the submit banner", async () => {
    await submitFailing("validation_failed");

    typeName("Adal");

    await waitFor(() => expect(rtlScreen.queryByTestId("render-edit-form-error")).toBeNull());
    expect(rtlScreen.queryAllByTestId(/^field-issue-/)).toHaveLength(0);
  });

  test("without input the field error and the banner stay", async () => {
    await submitFailing("validation_failed");

    await new Promise((resolve) => setTimeout(resolve, 0));

    rtlScreen.getByTestId("render-edit-form-error");
    expect(rtlScreen.getAllByTestId(/^field-issue-/)).toHaveLength(1);
  });

  test("a version_conflict banner stays after input while the field error clears", async () => {
    await submitFailing("version_conflict");

    typeName("Adal");

    await waitFor(() => expect(rtlScreen.queryAllByTestId(/^field-issue-/)).toHaveLength(0));
    rtlScreen.getByTestId("render-edit-form-error");
  });
});
