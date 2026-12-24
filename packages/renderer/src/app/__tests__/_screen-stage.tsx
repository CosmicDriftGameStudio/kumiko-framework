// One stage for every test of this folder that mounts a whole screen. The primitives draw plain
// HTML and keep their last props in `shown`; a test only names the screen and the data it changes.

import type {
  EditFieldSpec,
  EntityDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import {
  type ActionOverflowMenuProps,
  type BannerProps,
  type ButtonProps,
  type CardProps,
  type CorePrimitives,
  type DataTableProps,
  type DialogProps,
  type EmbeddedListInputProps,
  type EmptyStateProps,
  type FormProps,
  type InputProps,
  PrimitivesProvider,
  type TextProps,
} from "../../primitives.tsx";
import { createStubNav, createStubPrimitives } from "../../testing.ts";
import {
  act,
  fireEvent,
  type MountScreenOptions,
  mountScreen,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import { type NavApi, NavProvider, type NavTarget } from "../nav.tsx";

type Shown = {
  inputs: Record<string, InputProps>;
  /** Every input render in order, for fields that draw several inputs of one name. */
  inputRenders: InputProps[];
  embeddedList?: EmbeddedListInputProps;
  form?: FormProps;
  table?: DataTableProps;
  dialogs: DialogProps[];
};
/** What the current mount has drawn so far; every mount starts empty. */
export let shown: Shown = { inputs: {}, inputRenders: [], dialogs: [] };

type Url = Readonly<Record<string, string>>;
type Navigation = { readonly target: NavTarget; readonly searchParams?: Url };
/** Navigations and the query string of the current mount. */
export let browser: { navigations: Navigation[]; url: Url } = { navigations: [], url: {} };

const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const PlainButton = ({
  children,
  onClick,
  testId,
  collapsedLabel,
  disabled,
}: ButtonProps): ReactNode => (
  <button
    type="button"
    data-testid={testId}
    data-collapsed={collapsedLabel}
    disabled={disabled}
    onClick={() => void onClick?.()}
  >
    {children}
  </button>
);

const PlainBanner = ({ children, actions, variant, testId }: BannerProps): ReactNode => (
  <div data-testid={testId} data-variant={variant}>
    {children}
    {actions}
  </div>
);

const PlainInput = (props: InputProps): ReactNode => {
  shown.inputs[props.name] = props;
  shown.inputRenders.push(props);
  if (props.kind !== "password") return null;
  const action = props.trailingAction;
  return (
    <>
      <input
        type="password"
        aria-label={props.name}
        placeholder={props.placeholder}
        disabled={props.disabled}
        readOnly
      />
      {action && (
        <button
          type="button"
          aria-label={action.label}
          title={action.label}
          onClick={action.onPress}
        />
      )}
    </>
  );
};

const PlainEmbeddedList = (props: EmbeddedListInputProps): ReactNode => {
  shown.embeddedList = props;
  return null;
};

/** Three regions with their own test id, so a test can say where something stands. */
const PlainForm = (props: FormProps): ReactNode => {
  shown.form = props;
  return (
    <>
      <div data-testid="form-header">{props.headerRegion}</div>
      <div data-testid="form-body">{props.children}</div>
      <div data-testid="form-actions">
        {props.secondaryActions}
        {props.actions}
      </div>
    </>
  );
};

/** Like the web table: a toggle per row, its expansion below, row actions as buttons. */
const PlainTable = (props: DataTableProps): ReactNode => {
  shown.table = props;
  return (
    <>
      {props.toolbarNotice}
      {props.toolbarEnd}
      {props.rows.length === 0 && props.emptyState}
      {props.rows.map((row) => {
        const isOpen = props.expandedRowIds?.has(row.id) === true;
        return (
          <div key={row.id} data-testid={`row-${row.id}`} data-note={props.rowNote?.(row)}>
            <span data-muted={String(props.rowMuted?.(row) === true)}>{row.id}</span>
            {props.renderExpandedRow !== undefined && (
              <button
                type="button"
                data-testid={`toggle-${row.id}`}
                aria-expanded={isOpen}
                onClick={() => props.onToggleRowExpanded?.(row.id)}
              />
            )}
            {props.rowActions?.map((action) => (
              <button
                key={action.id}
                type="button"
                data-testid={`action-${row.id}-${action.id}`}
                onClick={() => {
                  Promise.resolve(action.onTrigger(row)).catch(() => {});
                }}
              />
            ))}
            {isOpen && (
              <div data-testid={`expansion-${row.id}`}>{props.renderExpandedRow?.(row)}</div>
            )}
          </div>
        );
      })}
    </>
  );
};

const PlainCard = ({ slots, children }: CardProps): ReactNode => (
  <>
    {slots?.title}
    {slots?.subtitle}
    {slots?.headerActions}
    {children}
  </>
);

/** Each text is its own element like the real one, so neighbouring texts stay apart. */
const PlainText = ({ children, testId }: TextProps): ReactNode => (
  <span data-testid={testId}>{children}</span>
);

const PlainEmptyState = ({ title, description, actions, testId }: EmptyStateProps): ReactNode => (
  <div data-testid={testId}>
    {title}
    {description}
    {actions}
  </div>
);

/** Keeps only open dialogs: the closed ones are always mounted. */
const PlainDialog = (props: DialogProps): ReactNode => {
  if (props.open) shown.dialogs.push(props);
  return null;
};

function PlainOverflowMenu({ items, label, testId }: ActionOverflowMenuProps): ReactNode {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        data-testid={testId}
        onClick={() => setIsOpen(!isOpen)}
      />
      {isOpen &&
        items.map((item) => (
          <button
            key={item.id}
            type="button"
            data-testid={`${testId}-item-${item.id}`}
            disabled={item.disabled}
            onClick={item.onSelect}
          >
            {item.label}
          </button>
        ))}
    </>
  );
}

export const plainPrimitives: CorePrimitives = createStubPrimitives({
  Button: PlainButton,
  Banner: PlainBanner,
  Field: passChildren,
  Input: PlainInput,
  EmbeddedListInput: PlainEmbeddedList,
  DataTable: PlainTable,
  Form: PlainForm,
  Section: passChildren,
  Card: PlainCard,
  Grid: passChildren,
  GridCell: passChildren,
  Text: PlainText,
  Dialog: PlainDialog,
  ActionOverflowMenu: PlainOverflowMenu,
  EmptyState: PlainEmptyState,
});

/** Navigation whose query string really changes, as `useListUrlState` needs it. */
function RecordingNav({
  nav,
  startUrl,
  children,
}: {
  readonly nav: Partial<NavApi>;
  readonly startUrl: Url;
  readonly children: ReactNode;
}): ReactNode {
  const [url, setUrl] = useState(startUrl);
  browser.url = url;
  const value = createStubNav({
    searchParams: url,
    setSearchParams: (updates) =>
      setUrl((current) =>
        Object.fromEntries(
          Object.entries({ ...current, ...updates }).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        ),
      ),
    ...nav,
    navigate: (target, options) => {
      browser.navigations.push({ target, ...(options?.searchParams && options) });
      nav.navigate?.(target, options);
    },
  });
  return <NavProvider value={value}>{children}</NavProvider>;
}

/** Entity fields the screen's entity has unless a test names its own. */
export const textField = {
  type: "text",
  allowPlaintext: "test fixture value, not personal data",
  maxLength: 200,
  required: false,
  searchable: false,
  sortable: false,
} as const;

export type ScreenSetup = MountScreenOptions & {
  /** The screen's entity, default: one text field `name`. */
  readonly entity?: Partial<EntityDefinition>;
  readonly screens?: readonly ScreenDefinition[];
  /** Query string at the start. */
  readonly url?: Url;
  readonly primitives?: Partial<CorePrimitives>;
};

export function showScreen(definition: ScreenDefinition, setup: ScreenSetup = {}) {
  const { entity, screens = [], url = {}, primitives, nav, feature, frame, ...options } = setup;
  shown = { inputs: {}, inputRenders: [], dialogs: [] };
  browser = { navigations: [], url };
  const entityName = "entity" in definition ? definition.entity : undefined;
  return mountScreen(definition, {
    ...options,
    feature: {
      ...(entityName !== undefined && {
        entities: { [entityName]: { name: entityName, fields: { name: textField }, ...entity } },
      }),
      screens,
      ...feature,
    },
    frame: (view, schema) => (
      <RecordingNav
        nav={{ route: { screenId: `${schema.featureName}:${definition.id}` }, ...nav }}
        startUrl={url}
      >
        <PrimitivesProvider value={{ ...plainPrimitives, ...primitives }}>
          {frame ? frame(view, schema) : view}
        </PrimitivesProvider>
      </RecordingNav>
    ),
  });
}

type EditOverrides = Partial<EntityEditScreenDefinition> & {
  readonly fields?: readonly EditFieldSpec[];
};

/** The edit form `rent-edit` of entity `rent` with the field `name`. */
export function editScreen(overrides: EditOverrides = {}): EntityEditScreenDefinition {
  const { fields = ["name"], ...rest } = overrides;
  return {
    id: "rent-edit",
    type: "entityEdit",
    entity: "rent",
    layout: { sections: [{ columns: 1, fields }] },
    ...rest,
  };
}

/** The list `rent-list` of entity `rent` with the column `name`. */
export const listScreen = (
  overrides: Partial<EntityListScreenDefinition> = {},
): EntityListScreenDefinition => ({
  id: "rent-list",
  type: "entityList",
  entity: "rent",
  columns: ["name"],
  ...overrides,
});

/** The list `rent-list` over a query's rows, without an entity behind it. */
export const projectionList = (
  overrides: Partial<ProjectionListScreenDefinition> = {},
): ProjectionListScreenDefinition => ({
  id: "rent-list",
  type: "projectionList",
  query: "app:query:rent:list",
  columns: [{ field: "name", label: "Name" }],
  ...overrides,
});

/** The record page `rent-detail` over a query's record, showing the field `name`. */
export const detailScreen = (
  overrides: Partial<ProjectionDetailScreenDefinition> = {},
): ProjectionDetailScreenDefinition => ({
  id: "rent-detail",
  type: "projectionDetail",
  query: "app:query:rent:detail",
  layout: { sections: [{ title: "Basics", fields: ["name"] }] },
  ...overrides,
});

type IdFilter = { readonly field: string; readonly op: string; readonly value: readonly string[] };
type ListPayload = { readonly filters?: readonly IdFilter[]; readonly limit?: number };
/** Answers like the list handler: an `id in` filter narrows the rows, `limit` caps the page. */
export const pagedRows =
  (rows: readonly { readonly id: string }[]) =>
  (payload: unknown): { rows: readonly unknown[]; nextCursor: string | null } => {
    const { filters, limit = rows.length }: ListPayload = Object(payload);
    const idFilter = filters?.find(({ field, op }) => field === "id" && op === "in");
    const matching = idFilter ? rows.filter(({ id }) => idFilter.value.includes(id)) : rows;
    return { rows: matching.slice(0, limit), nextCursor: matching.length > limit ? "next" : null };
  };

/** Waits for the table and returns its latest props. */
export async function table(): Promise<DataTableProps> {
  return waitFor(() => {
    if (shown.table === undefined) throw new Error("no table on the page");
    return shown.table;
  });
}

export async function input(name: string): Promise<InputProps> {
  return waitFor(() => {
    const found = shown.inputs[name];
    if (found === undefined) throw new Error(`no input ${name} on the page`);
    return found;
  });
}

/** Clicks and lets every promise behind the click settle. */
export async function press(testId: string): Promise<void> {
  const button = await screen.findByTestId(testId);
  await act(async () => {
    fireEvent.click(button);
  });
}
export const pressAction = (id: string) => press(`render-edit-action-${id}`);

/** Confirms the dialog that opened last. */
export const confirm = () =>
  act(async () => {
    await shown.dialogs.at(-1)?.onConfirm();
  });

/** Lets a refetch in flight land: a count after it is a barrier, not a sleep. */
export async function settle(): Promise<void> {
  await act(async () => {});
  await act(async () => {});
}

export const failedWrite = {
  isSuccess: false,
  error: { code: "unknown", httpStatus: 500, i18nKey: "kumiko:error:unknown", message: "boom" },
} as const;
