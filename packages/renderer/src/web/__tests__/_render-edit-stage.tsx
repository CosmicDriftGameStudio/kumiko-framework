// RenderEdit on the real web primitives for the render-edit*.test.tsx files: an order form with
// plain defaults, a test names only the props, the layout and the server answers it changes.

import { mock } from "bun:test";
import type {
  EditFieldSpec,
  EditLayout,
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ComponentProps, ReactNode } from "react";
import type { FieldIssue } from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  type DraftStorage,
  DraftStorageProvider,
  ExtensionSectionsProvider,
  LocaleProvider,
  RenderEdit,
  type RenderEditChangeState,
  type RenderEditControls,
  type RenderEditProps,
} from "../../index.ts";
import { PageHeaderSlotProvider, usePageHeaderSlot } from "../layout/page-header-slot.tsx";
import { ScreenWidthProvider } from "../primitives/index.tsx";
import {
  act,
  createMockDispatcher,
  fireEvent,
  type MockDispatcher,
  type MockWriteHandler,
  render,
  screen,
} from "./test-utils.tsx";

export type TestValues = {
  title?: string;
  count?: number;
  isUrgent?: boolean;
  notes?: string;
  [field: string]: unknown;
};
export type EditProps = Partial<RenderEditProps<TestValues>>;

export const entityWith = (fields: Record<string, unknown>) =>
  ({ fields }) as unknown as EntityDefinition;

const orderEntity = entityWith({
  title: { type: "text", required: true },
  count: { type: "number" },
  isUrgent: { type: "boolean" },
  notes: { type: "text" },
});

export const section = (title: string, ...fields: EditFieldSpec[]) => ({
  title,
  columns: 1 as const,
  fields,
});

export const extensionSection = (title: string, component: string, extra: object = {}) => ({
  kind: "extension" as const,
  title,
  component: { react: { __component: component } },
  ...extra,
});

/** The edit screen of an order; without a layout it shows only the title field. */
export const editScreen = (
  layout: EditLayout = { sections: [section("Basics", "title")] },
  extra: Partial<EntityEditScreenDefinition> = {},
): EntityEditScreenDefinition => ({
  id: "orders:screen:order-edit",
  type: "entityEdit",
  entity: "order",
  layout,
  ...extra,
});

const whileUrgent = { field: "isUrgent", eq: true };
/** All four fields; `notes` is shown and required only while the order is urgent. */
export const orderLayout: EditLayout = {
  sections: [
    {
      title: "Basics",
      columns: 2,
      fields: [
        { field: "title", span: 2 },
        "count",
        "isUrgent",
        { field: "notes", visible: whileUrgent, required: whileUrgent },
      ],
    },
  ],
};

/** A wizard with the steps Basics (title) and Details (count). */
export const wizardScreen = (
  layout: Partial<EditLayout> = {},
  extra: Partial<EntityEditScreenDefinition> = {},
) =>
  editScreen(
    {
      mode: "wizard",
      sections: [section("Basics", "title"), section("Details", "count")],
      ...layout,
    },
    extra,
  );

export const okWrite = (id = "1") =>
  mock<MockWriteHandler>(() => ({ isSuccess: true, data: { id } }));

const rejected = (code: string, httpStatus: number, fields?: readonly Partial<FieldIssue>[]) =>
  ({
    isSuccess: false,
    error: {
      code,
      httpStatus,
      i18nKey: `kumiko.errors.${code}`,
      message: code,
      ...(fields !== undefined && { details: { fields } }),
    },
  }) as Awaited<ReturnType<MockWriteHandler>>;

/** Rejects the first write, every later one succeeds. */
export const failingOnce = (code: string, httpStatus: number) =>
  okWrite().mockImplementationOnce(() => rejected(code, httpStatus));

/** The server finds these issues in the written values. */
export const rejectingWith =
  (...issues: { path: string; code: string; i18nKey: string }[]): MockWriteHandler =>
  () =>
    rejected("validation_failed", 422, issues);

function ShellHeader(): ReactNode {
  return <div ref={usePageHeaderSlot()?.setActionsElement} />;
}

export type EditOptions = {
  readonly write?: MockWriteHandler;
  /** Takes precedence over `write`. */
  readonly dispatcher?: MockDispatcher;
  readonly extensions?: ComponentProps<typeof ExtensionSectionsProvider>["value"];
  readonly width?: ComponentProps<typeof ScreenWidthProvider>["width"];
  /** Without it RenderEdit runs on its built-in draft storage. */
  readonly storage?: DraftStorage;
  /** Mounts the form below a shell header that takes its page actions. */
  readonly inShell?: boolean;
  /** English texts of the app by key. */
  readonly texts?: Readonly<Record<string, string>>;
};

/** Mounts a new order; `entityId` makes it a stored one. `sent` lists the writes in order. */
export function mount(props: EditProps = {}, options: EditOptions = {}) {
  const { write = okWrite(), extensions = {}, width, storage, inShell, texts } = options;
  const dispatcher = options.dispatcher ?? createMockDispatcher({ write });
  const command = props.entityId === undefined ? "order:create" : "order:update";
  let ui = (
    <ScreenWidthProvider width={width}>
      <DispatcherProvider dispatcher={dispatcher}>
        <ExtensionSectionsProvider value={extensions}>
          <RenderEdit<TestValues>
            screen={editScreen(orderLayout)}
            entity={orderEntity}
            featureName="orders"
            initial={{ title: "", count: 0, isUrgent: false }}
            {...(props.customSubmit === undefined && { writeCommand: command })}
            {...props}
          />
        </ExtensionSectionsProvider>
      </DispatcherProvider>
    </ScreenWidthProvider>
  );
  if (storage !== undefined) {
    ui = <DraftStorageProvider value={storage}>{ui}</DraftStorageProvider>;
  }
  if (texts !== undefined) {
    const resolver = createStaticLocaleResolver();
    ui = (
      <LocaleProvider resolver={resolver} fallbackBundles={[{ en: texts }]}>
        {ui}
      </LocaleProvider>
    );
  }
  if (inShell === true) {
    ui = (
      <PageHeaderSlotProvider>
        <ShellHeader />
        {ui}
      </PageHeaderSlotProvider>
    );
  }
  const view = render(ui);
  return { ...view, sent: dispatcher.sent };
}

/** Mounts with a host that keeps the handed-out controls and every onChange state. */
export function mountControlled(props: EditProps = {}, options: EditOptions = {}) {
  const seen: RenderEditChangeState<TestValues>[] = [];
  const held: { controls?: RenderEditControls<TestValues> } = {};
  const view = mount(
    {
      onChange: (state) => seen.push(state),
      onControlsReady: (ready) => {
        held.controls = ready;
      },
      ...props,
    },
    options,
  );
  const controls = () => {
    if (held.controls === undefined) throw new Error("no controls were handed out");
    return held.controls;
  };
  return { ...view, seen, controls };
}

/** Runs `use` and lets everything it started settle: writes and the state updates after them. */
export const settle = (use: () => unknown = () => {}) =>
  act(async () => {
    use();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

export const press = (testId: string) => settle(() => fireEvent.click(screen.getByTestId(testId)));
export const next = () => press("render-edit-wizard-next");
export const save = () => press("render-edit-submit");
/** Submits the form without the button, like the Enter key. */
export const submitForm = () =>
  settle(() => fireEvent.submit(screen.getByTestId("render-edit-form")));

export const fieldInput = (field: string) =>
  screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;
export const typeInto = (field: string, value: string) =>
  fireEvent.change(fieldInput(field), { target: { value } });
export const urgentSwitch = () =>
  screen.getByTestId("field-isUrgent").querySelector('[role="switch"]') as HTMLButtonElement;
export const toggleUrgent = () => fireEvent.click(urgentSwitch());
export const submitButton = () => screen.getByTestId<HTMLButtonElement>("render-edit-submit");
/** Whether the field is mounted on a wizard step or tab that is not the current one. */
export const isHidden = (field: string) =>
  screen.getByTestId(`field-${field}`).closest("[hidden]") !== null;
export const precedes = (first: Element, second: Element) =>
  Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
