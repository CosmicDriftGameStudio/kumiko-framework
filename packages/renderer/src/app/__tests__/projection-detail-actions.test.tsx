// projectionDetail screens can declare header `actions`, and get a
// default "edit" action for free when `detailFor` names an entity that has a
// visible entityEdit screen somewhere in the app (not just this feature —
// the motivating case is a projectionDetail whose query belongs to one
// feature while the entity's entityEdit screen lives in another). This
// renders the real path (KumikoScreen → ProjectionDetailBody → RenderEdit)
// under a stub dispatcher + AppFeaturesProvider, and proves the default-edit
// resolution rules from the boot-validator's detailFor doc (cross-feature
// lookup, access-gating, id: "edit" declared-action suppression).

import { describe, expect, test } from "bun:test";
import type {
  AccessRule,
  EntityEditScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { useState } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { UserRolesProvider } from "../../context/user-roles-context.tsx";
import type { WriteResult } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type ActionOverflowMenuProps,
  type BannerProps,
  type ButtonProps,
  type CardProps,
  type DialogProps,
  type FormProps,
  PrimitivesProvider,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import { AppFeaturesProvider } from "../app-features-context.tsx";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import { type NavApi, NavProvider, type ScreenTarget } from "../nav.tsx";
import type { ProjectionDetailScreenWithTarget } from "../projection-detail-states.tsx";

const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

// Card's title/subtitle/headerActions arrive as `slots`; this stub renders
// them so tests asserting on header-action content still see it.
const CardWithSlots: ComponentType<CardProps> = ({ slots, children }) => (
  <>
    {slots?.title}
    {slots?.subtitle}
    {slots?.headerActions}
    {children}
  </>
);

const TestButton: ComponentType<ButtonProps> = ({ children, onClick, testId }) => (
  <button type="button" data-testid={testId} onClick={() => void onClick?.()}>
    {children}
  </button>
);

// Header actions (and their error banner) now render inside ProjectionDetail's
// own head Card, passed through as `headerRegion` rather than
// through Form's `actions`/`secondaryActions` slots — wrapped in a distinct
// testid'd container so a test can assert both live there, not in the
// actions/body regions Form itself owns.
const FormWithActions: ComponentType<FormProps> = ({
  children,
  actions,
  secondaryActions,
  headerRegion,
}) => (
  <>
    {headerRegion !== undefined && <div data-testid="form-header">{headerRegion}</div>}
    <div data-testid="form-body">{children}</div>
    <div data-testid="form-actions">
      {secondaryActions}
      {actions}
    </div>
  </>
);

// passChildren would drop testId — this test asserts on Banner structure/
// placement, so it needs a real (if minimal) wrapper element.
const TestBanner: ComponentType<BannerProps> = ({ children, testId }) => (
  <div data-testid={testId}>{children}</div>
);

// Minimal overflow-menu double (A7): a toggle button reveals the items as
// plain buttons, own testid per item so a test can assert an item is
// reachable only after the menu opens — no dropdown/portal machinery, this
// package doesn't test the real (renderer/web) widget.
const TestActionOverflowMenu: ComponentType<ActionOverflowMenuProps> = ({
  items,
  label,
  testId,
}) => {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-label={label}
        data-testid={testId ?? "action-overflow-trigger"}
        onClick={() => setOpen((o) => !o)}
      >
        {"⋯"}
      </button>
      {open &&
        items.map((item) => (
          <button
            key={item.id}
            type="button"
            data-testid={`${testId ?? "action-overflow"}-item-${item.id}`}
            disabled={item.disabled}
            onClick={item.onSelect}
          >
            {item.label}
          </button>
        ))}
    </div>
  );
};

// Records every *open* Dialog render (the always-mounted, closed ones are ignored), so a test
// can assert a confirm was requested and drive its onConfirm without a portal.
const openDialogs: DialogProps[] = [];
const TestDialog: ComponentType<DialogProps> = (props) => {
  if (props.open) openDialogs.push(props);
  return null;
};

const testPrimitives = createStubPrimitives({
  Button: TestButton,
  Banner: TestBanner,
  Field: passChildren,
  Input: noop,
  DataTable: noop,
  Form: FormWithActions,
  Section: passChildren,
  Card: CardWithSlots,
  Grid: passChildren,
  GridCell: passChildren,
  Text: passChildren,
  Heading: noop,
  Dialog: TestDialog,
  Modal: noop,
  Lightbox: noop,
  ConfigSourceBadge: noop,
  ConfigCascadeView: noop,
  Link: noop,
  ActionOverflowMenu: TestActionOverflowMenu,
});

type Screen = FeatureSchema["screens"][number];
type Actions = NonNullable<ProjectionDetailScreenDefinition["actions"]>;
type Action = Actions[number];
type TextAction = Action & { readonly label: string };

function detailScreen(overrides?: Partial<ProjectionDetailScreenWithTarget>): Screen {
  return {
    id: "rent-detail",
    type: "projectionDetail",
    query: "app:query:rent:detail",
    layout: { sections: [{ title: "s", fields: ["description"] }] },
    detailFor: "rent",
    ...overrides,
  } as Screen;
}

// Registry-qualified id ("<feature>:screen:<short>"), matching real schema output — a bare
// short id would hide the QN-vs-short-form bug this suite exists to catch (review finding 1/4).
function editScreen(access?: AccessRule, featureName = "app"): EntityEditScreenDefinition {
  return {
    id: `${featureName}:screen:rent-edit`,
    type: "entityEdit",
    entity: "rent",
    layout: { sections: [{ columns: 1, fields: ["name"] }] },
    ...(access !== undefined && { access }),
  };
}

const schemaOf = (screens: Screen[], featureName = "app"): FeatureSchema => ({
  featureName,
  entities: {},
  screens,
});

const toEdit = (id: string, label = `actions.${id}`) =>
  ({ kind: "navigate", id, label, screen: "rent-edit" }) as const;
const edit = toEdit("edit");
const duplicate = toEdit("duplicate");
const auditLog = toEdit("audit-log", "actions.auditLog");
const archive = toEdit("archive");
const approve = { ...toEdit("approve"), style: "primary" } as const;
const archiveWrite = {
  kind: "writeHandler",
  id: "archive",
  label: "actions.archive",
  handler: "app:write:archive",
} as const;

type MountOptions = {
  readonly otherFeatures?: readonly FeatureSchema[];
  readonly record?: Readonly<Record<string, unknown>>;
  readonly writeErrorMessage?: string;
  readonly searchParams?: Readonly<Record<string, string>>;
  readonly holdWrites?: Promise<void>;
};

const RENT = { id: "rent-1", description: "Rent for April" };

/** Mounts `rent-detail` of a feature holding `screens` and waits until the record is loaded. */
async function mountDetail(screens: Screen[], options: MountOptions = {}) {
  openDialogs.length = 0;
  const schema = schemaOf(screens);
  const navigated: ScreenTarget[] = [];
  const calls = { writes: [] as unknown[][], queries: 0 };
  const writeResult: WriteResult =
    options.writeErrorMessage === undefined
      ? { isSuccess: true, data: {} }
      : {
          isSuccess: false,
          error: {
            code: "write-failed",
            httpStatus: 500,
            i18nKey: "kumiko.errors.does-not-exist-in-any-bundle",
            message: options.writeErrorMessage,
          },
        };
  const dispatcher = createMockDispatcher({
    write: async (...args: unknown[]) => {
      calls.writes.push(args);
      await options.holdWrites;
      return writeResult;
    },
    query: async () => {
      calls.queries += 1;
      return { isSuccess: true, data: options.record ?? RENT };
    },
  });
  const navApi: NavApi = {
    route: { screenId: "app:screen:rent-detail" },
    // Header actions only ever navigate with a ScreenTarget (screenId + entityId).
    navigate: (target) => {
      if ("screenId" in target) navigated.push(target);
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: options.searchParams ?? {},
    setSearchParams: () => {},
  };
  const view = render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de-DE" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <AppFeaturesProvider features={[schema, ...(options.otherFeatures ?? [])]}>
          <UserRolesProvider roles={[]}>
            <NavProvider value={navApi}>
              <PrimitivesProvider value={testPrimitives}>
                <KumikoScreen schema={schema} qn="app:screen:rent-detail" entityId="rent-1" />
              </PrimitivesProvider>
            </NavProvider>
          </UserRolesProvider>
        </AppFeaturesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
  await waitFor(() => expect(view.queryByText("Loading…")).toBeNull());

  // trigger() is async (busy-state bookkeeping around onPress), so act() flushes its updates.
  const press = async (actionId: string) => {
    await act(async () => {
      fireEvent.click(view.getByTestId(`render-edit-action-${actionId}`));
    });
  };
  const confirm = async () => {
    await act(async () => {
      await openDialogs.at(-1)?.onConfirm();
    });
  };
  return { ...view, navigated, calls, press, confirm };
}

const OVERFLOW = "kumiko-screen-projection-detail-actions-overflow";
const buttonId = (action: Action) => `render-edit-action-${action.id}`;

describe("projectionDetail default edit action", () => {
  const lockedEdit = { ...editScreen({ roles: ["admin"] }), id: "app:screen:rent-edit-locked" };
  const openEdit = { ...editScreen(), id: "app:screen:rent-edit-open" };
  const openRecord = toEdit("open-record", "actions.openRecord");
  const billing = schemaOf([editScreen(undefined, "billing")], "billing");

  test.each<[string, Screen[], FeatureSchema[], string, string]>([
    [
      "detailFor + entityEdit in the SAME feature → edit button",
      [detailScreen(), editScreen()],
      [],
      "edit",
      "rent-edit",
    ],
    [
      "two entityEdit screens, only the second accessible → targets it (review finding 2)",
      [detailScreen(), lockedEdit, openEdit],
      [],
      "edit",
      "rent-edit-open",
    ],
    [
      "navigate action without entityId to an entityEdit of the SAME entity (review finding 3)",
      [detailScreen({ actions: [openRecord] }), editScreen()],
      [],
      "open-record",
      "rent-edit",
    ],
    [
      "entityEdit in ANOTHER feature → edit button (cross-feature resolution)",
      [detailScreen()],
      [billing],
      "edit",
      "rent-edit",
    ],
  ])("%s, navigates with the record id", async (_name, screens, otherFeatures, id, screenId) => {
    const view = await mountDetail(screens, { otherFeatures });

    await view.press(id);
    expect(view.navigated).toEqual([{ screenId, entityId: "rent-1" }]);
  });

  const onlyClosed = { ...archive, visible: { field: "status", eq: "closed" } };

  test.each<[string, Screen[], Readonly<Record<string, unknown>>, string]>([
    [
      "edit screen access denied → no edit button",
      [detailScreen(), editScreen({ roles: ["admin"] })],
      RENT,
      "edit",
    ],
    ["no entityEdit screen for the entity → no edit button", [detailScreen()], RENT, "edit"],
    [
      "declared action with a non-matching visible condition → no button",
      [detailScreen({ actions: [onlyClosed] })],
      { ...RENT, status: "open" },
      "archive",
    ],
  ])("%s", async (_name, screens, record, id) => {
    const view = await mountDetail(screens, { record });

    expect(view.queryByTestId(`render-edit-action-${id}`)).toBeNull();
  });

  test('a declared actions entry with id: "edit" wins — exactly one edit button, the declared one', async () => {
    const declared = toEdit("edit", "custom-edit-label");
    const view = await mountDetail([detailScreen({ actions: [declared] }), editScreen()]);

    const editButtons = view.getAllByTestId("render-edit-action-edit");
    expect(editButtons).toHaveLength(1);
    // An unregistered label comes back as the raw key; the default edit action would be translated.
    expect(editButtons[0]?.textContent).toBe("custom-edit-label");
  });

  test("two header actions → both render as buttons, no overflow trigger (fw bedienkonzept A7)", async () => {
    const view = await mountDetail([detailScreen({ actions: [edit, duplicate] }), editScreen()]);

    expect(view.getByTestId(buttonId(edit)).textContent).toBe("actions.edit");
    expect(view.getByTestId(buttonId(duplicate)).textContent).toBe("actions.duplicate");
    expect(view.queryByTestId(OVERFLOW)).toBeNull();
  });

  const threeActions = [edit, duplicate, auditLog];

  // Columns: declared screen, further screens, the one text button, hidden until opened, menu items.
  test.each<[string, Screen, Screen[], TextAction, Action[], TextAction[]]>([
    [
      "three header actions → edit stays a text button, the rest collapse",
      detailScreen({ actions: threeActions }),
      [editScreen()],
      edit,
      [duplicate, auditLog],
      [duplicate, auditLog],
    ],
    [
      "three header actions with primaryAction → it stays the text button, edit moves to the menu",
      detailScreen({ primaryAction: "duplicate", actions: threeActions }),
      [editScreen()],
      duplicate,
      [edit],
      [edit],
    ],
    [
      "four header actions incl. edit → the other three only reachable via the menu",
      detailScreen({ actions: [...threeActions, archive] }),
      [editScreen()],
      edit,
      [duplicate, auditLog, archive],
      [duplicate, auditLog, archive],
    ],
    [
      'no id: "edit" entry → the style: "primary" action stays the visible button',
      detailScreen({ actions: [duplicate, approve, auditLog] }),
      [],
      approve,
      [duplicate, auditLog],
      [duplicate, auditLog],
    ],
  ])("%s (fw bedienkonzept A7)", async (_name, detail, others, shown, hidden, inMenu) => {
    const view = await mountDetail([detail, ...others]);

    expect(view.getByTestId(buttonId(shown)).textContent).toBe(shown.label);
    for (const action of hidden) expect(view.queryByTestId(buttonId(action))).toBeNull();

    fireEvent.click(view.getByTestId(OVERFLOW));
    for (const action of inMenu) {
      expect(view.getByTestId(`${OVERFLOW}-item-${action.id}`).textContent).toBe(action.label);
    }
  });

  test("an overflow-menu writeHandler cannot be fired a second time while the first write is running", async () => {
    let releaseWrite: () => void = () => {};
    const holdWrites = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const view = await mountDetail(
      [detailScreen({ actions: [edit, duplicate, archiveWrite] }), editScreen()],
      { holdWrites },
    );
    const archiveItem = () => view.getByTestId(`${OVERFLOW}-item-archive`) as HTMLButtonElement;

    fireEvent.click(view.getByTestId(OVERFLOW));
    await act(async () => {
      fireEvent.click(archiveItem());
    });
    await waitFor(() => expect(view.calls.writes.length).toBe(1));

    const busyItem = archiveItem();
    expect(busyItem.disabled).toBe(true);
    fireEvent.click(busyItem);
    expect(view.calls.writes.length).toBe(1);

    await act(async () => {
      releaseWrite();
    });
    await waitFor(() => expect(archiveItem().disabled).toBe(false));
  });

  const writeErrorMessage = "archive failed: rent is still active";

  test("a danger overflow-menu action still asks for confirmation before firing (fw bedienkonzept A7)", async () => {
    const dangerArchive = { ...archiveWrite, style: "danger" } as const;
    const view = await mountDetail(
      [detailScreen({ actions: [edit, duplicate, dangerArchive] }), editScreen()],
      { writeErrorMessage },
    );

    fireEvent.click(view.getByTestId(OVERFLOW));
    fireEvent.click(view.getByTestId(`${OVERFLOW}-item-archive`));

    // Danger action must not fire on the menu click alone, same as a danger row action.
    expect(view.queryByTestId("render-edit-action-error")).toBeNull();
    expect(openDialogs.at(-1)?.open).toBe(true);
    expect(openDialogs.at(-1)?.title).toBe("actions.archive");

    await view.confirm();

    const errorBanner = await waitFor(() => view.getByTestId("render-edit-action-error"));
    expect(errorBanner.textContent).toBe(writeErrorMessage);
  });

  test("a failed writeHandler action shows its error in the head region, alongside the action button, NOT in Form's own actions/body regions", async () => {
    const view = await mountDetail([detailScreen({ actions: [archiveWrite] })], {
      writeErrorMessage,
    });

    await view.press("archive");

    const errorBanner = await waitFor(() => view.getByTestId("render-edit-action-error"));
    expect(errorBanner.textContent).toBe(writeErrorMessage);
    // Head actions go through `headerRegion`, so a tab switch or Form's footer leaves them alone.
    expect(errorBanner.closest('[data-testid="form-header"]')).not.toBeNull();
    expect(errorBanner.closest('[data-testid="form-body"]')).toBeNull();
    expect(errorBanner.closest('[data-testid="form-actions"]')).toBeNull();
    const button = view.getByTestId("render-edit-action-archive");
    expect(button.closest('[data-testid="form-header"]')).not.toBeNull();
    expect(button.closest('[data-testid="form-actions"]')).toBeNull();
  });
});

describe("projectionDetail writeHandler actions that leave the shown record", () => {
  const listScreen = (id: string) =>
    ({ id, type: "entityList", entity: "rent", columns: ["description"] }) as unknown as Screen;

  const deleteAction = {
    kind: "writeHandler",
    id: "delete",
    label: "actions.delete",
    handler: "app:write:rent:delete",
    style: "danger",
    confirm: "actions.deleteConfirm",
  } as const;

  const rentEdit = {
    id: "rent-edit",
    type: "entityEdit",
    entity: "rent",
    layout: { sections: [{ fields: ["description"] }] },
  } as unknown as Screen;

  async function runAction(
    action: Action,
    options: MountOptions & { listScreenId?: string; extraScreens?: Screen[] } = {},
  ) {
    const { listScreenId, extraScreens = [], ...mount } = options;
    const view = await mountDetail(
      [
        detailScreen({ actions: [action], ...(listScreenId !== undefined && { listScreenId }) }),
        listScreen("rent-list"),
        listScreen("rent-overview"),
        ...extraScreens,
      ],
      mount,
    );
    const queriesAfterLoad = view.calls.queries;
    await view.press(action.id);
    if (openDialogs.length > 0) await view.confirm();
    await waitFor(() => expect(view.calls.writes.length).toBe(1));
    return { ...view, queriesAfterLoad };
  }

  test.each<[string, Action, Parameters<typeof runAction>[1], string]>([
    [
      "a confirmed delete navigates to listScreenId instead of showing record-not-found",
      deleteAction,
      { listScreenId: "rent-list" },
      "rent-list",
    ],
    [
      "a delete with a valid returnTo goes back there instead of the list",
      deleteAction,
      { listScreenId: "rent-list", searchParams: { returnTo: "rent-overview" } },
      "rent-overview",
    ],
    [
      "a delete never returns onto the deleted record, also when it carries a redirect",
      { ...deleteAction, redirect: "rent-list" },
      { extraScreens: [rentEdit], searchParams: { returnTo: "rent-edit/rent-1" } },
      "rent-list",
    ],
  ])("%s", async (_name, action, options, screenId) => {
    const view = await runAction(action, options);

    await waitFor(() => expect(view.navigated).toEqual([{ screenId }]));
    expect(view.queryByText("Record rent-1 not found.")).toBeNull();
  });

  test("an explicit redirect on a non-delete writeHandler navigates there", async () => {
    const view = await runAction({ ...archiveWrite, redirect: "rent-list" });

    await waitFor(() => expect(view.navigated).toEqual([{ screenId: "rent-list" }]));
    expect(view.calls.queries).toBe(view.queriesAfterLoad);
  });

  test("a non-delete writeHandler without redirect stays on the record and refetches", async () => {
    const view = await runAction(archiveWrite);

    await waitFor(() => expect(view.calls.queries).toBeGreaterThan(view.queriesAfterLoad));
    expect(view.navigated).toEqual([]);
  });
});
