// RenderEdit on plain HTML primitives for the render-edit*.test.tsx files: a test names the props it
// changes and reads the DOM or the props that reached the form. How the real primitives look is
// tested in web/ and native/.

import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type CorePrimitives,
  type FormProps,
  type PageHeaderProps,
  PrimitivesProvider,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import { RenderEdit, type RenderEditProps } from "../render-edit.tsx";

type FormValues = Record<string, unknown>;
type Sections = EntityEditScreenDefinition["layout"]["sections"];

export const textField = { type: "text", allowPlaintext: "test fixture", maxLength: 200 } as const;
export const itemEntity: EntityDefinition = { name: "item", fields: { name: textField } };

/** The edit screen `item-edit`; without `sections` it shows the field `name`. */
export const itemScreen = (
  sections: Sections = [{ title: "Main", fields: ["name"] }],
  overrides: Partial<EntityEditScreenDefinition> = {},
): EntityEditScreenDefinition => ({
  id: "item-edit",
  type: "entityEdit",
  entity: "item",
  layout: { sections },
  ...overrides,
});

export const TestButton: CorePrimitives["Button"] = (props) => (
  <button
    type={props.type ?? "button"}
    data-testid={props.testId}
    data-variant={props.variant}
    data-icon={props.icon}
    data-size={props.size ?? "md"}
    data-loading={props.loading === true}
    aria-label={props.ariaLabel}
    title={props.title}
    disabled={props.disabled}
    onClick={() => void props.onClick?.()}
  >
    {props.children}
  </button>
);

/** Confirming closes the dialog once the action is done, like the real one. */
export const TestDialog: CorePrimitives["Dialog"] = (props) => {
  if (!props.open) return null;
  const { testId, onConfirm, onOpenChange } = props;
  const confirm = async () => {
    await onConfirm();
    onOpenChange(false);
  };
  return (
    <div data-testid={testId} data-variant={props.variant ?? "default"}>
      {props.description !== undefined && (
        <span data-testid={`${testId}-description`}>{props.description}</span>
      )}
      <TestButton testId={`${testId}-confirm`} onClick={confirm}>
        {props.confirmLabel ?? "Confirm"}
      </TestButton>
      <TestButton testId={`${testId}-cancel`} onClick={() => onOpenChange(false)}>
        Cancel
      </TestButton>
    </div>
  );
};

const TestForm = ({ children, actions, secondaryActions, errorBanner, onSubmit }: FormProps) => (
  <form
    onSubmit={(event) => {
      event.preventDefault();
      onSubmit();
    }}
  >
    {errorBanner}
    {children}
    {secondaryActions}
    {actions}
  </form>
);

const htmlPrimitives: Partial<CorePrimitives> = {
  Button: TestButton,
  Dialog: TestDialog,
  Input: (props) =>
    props.kind === "text" ? (
      <input
        aria-label={props.name}
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value)}
      />
    ) : props.kind === "select" ? (
      <select value={props.value} onChange={(event) => props.onChange(event.target.value)}>
        <option value="" />
        {props.options.map((option) => {
          const value = typeof option === "string" ? option : option.value;
          return <option key={value}>{value}</option>;
        })}
      </select>
    ) : null,
  Field: ({ id, description, status, issues, children, fieldAppendix, changed }) => (
    <div data-testid={`field-${id}`} data-changed={changed}>
      {status !== undefined && <span data-tone={status.tone}>{status.label}</span>}
      {children}
      {fieldAppendix}
      {description !== undefined && <span>{description}</span>}
      {issues?.map((issue) => (
        <span key={issue.code} data-testid={`field-${id}-issue`}>
          {issue.i18nKey}
        </span>
      ))}
    </div>
  ),
  Banner: ({ children, actions, testId, variant }) => (
    <div data-testid={testId} data-variant={variant}>
      {children}
      {actions}
    </div>
  ),
  Text: ({ children, testId }) => <span data-testid={testId}>{children}</span>,
  Section: ({ testId, children }) => <div data-testid={testId}>{children}</div>,
  Card: ({ slots, testId, children }) => (
    <div data-testid={testId}>
      {slots?.subtitle !== undefined && <p data-testid={`${testId}-subtitle`}>{slots.subtitle}</p>}
      {children}
    </div>
  ),
  Grid: ({ children }) => children,
  GridCell: ({ children }) => children,
  Drawer: ({ open, title, children, testId, onOpenChange }) =>
    open ? (
      <section data-testid={testId} aria-label={title}>
        <TestButton testId={`${testId}-close`} onClick={() => onOpenChange(false)}>
          Close
        </TestButton>
        {children}
      </section>
    ) : null,
};

export type EditSetup = Partial<RenderEditProps<FormValues>> & {
  readonly dispatcher?: Dispatcher;
  /** English texts of the app by key. */
  readonly translations?: Readonly<Record<string, string>>;
  readonly primitives?: Partial<CorePrimitives>;
  /** Providers around the form, inside all others. */
  readonly frame?: (form: ReactNode) => ReactNode;
};

/** Mounts the form of an item and records the props its Form and PageHeader receive. */
export function showEdit(setup: EditSetup = {}) {
  const { dispatcher, translations = {}, primitives, frame = (form) => form, ...props } = setup;
  const forms: FormProps[] = [];
  const headers: PageHeaderProps[] = [];
  const drawForm = (form: FormProps) => {
    forms.push(form);
    return TestForm(form);
  };
  const drawHeader = (header: PageHeaderProps) => {
    headers.push(header);
    return null;
  };
  const drawn = { Form: drawForm, PageHeader: drawHeader, ...primitives };
  const view = render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[{ en: translations }, kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher ?? createMockDispatcher()}>
        <PrimitivesProvider value={createStubPrimitives({ ...htmlPrimitives, ...drawn })}>
          {frame(
            <RenderEdit
              screen={itemScreen()}
              entity={itemEntity}
              featureName="items"
              initial={{ name: "" }}
              {...props}
            />,
          )}
        </PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
  return { ...view, form: () => forms.at(-1), header: () => headers.at(-1) };
}

/** Runs `use` and lets everything it started settle: writes, refetches and state updates. */
export const settle = (use: () => void = () => {}) =>
  act(async () => {
    use();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

export const input = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
export const saveButton = () => screen.getByTestId<HTMLButtonElement>("render-edit-submit");
export const formError = () => screen.queryByTestId("render-edit-form-error");
