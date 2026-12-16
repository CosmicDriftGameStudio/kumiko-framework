import type { EntityListScreenDefinition, IconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { Translate } from "../headless/index.ts";
import { pluralKey } from "../headless/plural-key.ts";
import type { ActionMenuItemSpec, usePrimitives } from "../primitives.tsx";
import {
  ListEmptyStateBody,
  type ListEmptyStateContent,
  type NamedFilterEmptyContent,
} from "./list-empty-state.tsx";
import { ToolbarActionView } from "./render-list-toolbar-action.tsx";
import { type ToolbarActionSplit, withPlusIconFallback } from "./render-list-toolbar-model.ts";
import type { RenderListProps } from "./render-list-types.ts";

type Primitives = ReturnType<typeof usePrimitives>;

export type ListToolbarModel = {
  readonly screen: EntityListScreenDefinition;
  readonly Button: Primitives["Button"];
  readonly Dialog: Primitives["Dialog"];
  readonly Banner: Primitives["Banner"];
  readonly onCreate: (() => void) | undefined;
  readonly createDisabledReason: string | undefined;
  readonly createInPageHeader: boolean;
  readonly pageHeaderCompact: boolean;
  readonly effectiveCreateLabel: string;
  readonly split: ToolbarActionSplit;
};

function disabledPropsOf(reason: string | undefined): {
  readonly disabled?: true;
  readonly disabledReason?: string;
} {
  return reason === undefined ? {} : { disabled: true, disabledReason: reason };
}

export function createIconOf(screen: Pick<EntityListScreenDefinition, "createIcon">): IconKey {
  return screen.createIcon ?? "plus";
}

type NewDataNotice = NonNullable<RenderListProps["newData"]>;

function newDataLabel(translate: Translate, { added, removed, count }: NewDataNotice): string {
  if (added > 0 && removed > 0) {
    return translate("kumiko.list.newData.addedAndRemoved", {
      added: added.toLocaleString(),
      removed: removed.toLocaleString(),
    });
  }
  const base =
    added > 0
      ? "kumiko.list.newData.added"
      : removed > 0
        ? "kumiko.list.newData.removed"
        : "kumiko.list.newData";
  const shown = added > 0 ? added : removed > 0 ? removed : count;
  return translate(pluralKey(base, shown), { count: shown.toLocaleString() });
}

function collapsedNewDataLabel(
  translate: Translate,
  { added, removed, count }: NewDataNotice,
): string {
  const parts: string[] = [];
  if (added > 0) {
    parts.push(translate("kumiko.list.newData.addedShort", { count: added.toLocaleString() }));
  }
  if (removed > 0) {
    parts.push(translate("kumiko.list.newData.removedShort", { count: removed.toLocaleString() }));
  }
  return parts.length > 0 ? parts.join(", ") : count.toLocaleString();
}

export function newDataNoticeProps(
  Button: Primitives["Button"],
  translate: Translate,
  newData: RenderListProps["newData"],
): { readonly toolbarNotice?: ReactNode; readonly noticeAnnouncement?: string } {
  if (newData === undefined) return {};
  const { count, show } = newData;
  if (count === 0) return { noticeAnnouncement: "" };
  const label = newDataLabel(translate, newData);
  return {
    noticeAnnouncement: label,
    toolbarNotice: (
      <Button
        variant="primary"
        icon="refresh"
        collapseLabel
        collapsedLabel={collapsedNewDataLabel(translate, newData)}
        onClick={show}
        testId="render-list-new-data"
      >
        {label}
      </Button>
    ),
  };
}

export function renderCreateButton(model: ListToolbarModel): ReactNode {
  const {
    Button,
    onCreate,
    createDisabledReason,
    createInPageHeader,
    pageHeaderCompact,
    effectiveCreateLabel,
    screen,
  } = model;
  const createIcon = createIconOf(screen);
  const variant = screen.createVariant ?? "primary";
  return onCreate !== undefined && createInPageHeader && pageHeaderCompact ? (
    <Button
      variant={variant}
      icon={createIcon}
      size="icon"
      ariaLabel={effectiveCreateLabel}
      title={effectiveCreateLabel}
      onClick={onCreate}
      {...disabledPropsOf(createDisabledReason)}
      testId="render-list-create"
    />
  ) : onCreate !== undefined ? (
    <Button
      variant={variant}
      icon={createIcon}
      onClick={onCreate}
      {...disabledPropsOf(createDisabledReason)}
      testId="render-list-create"
      className="px-3.5"
    >
      {effectiveCreateLabel}
    </Button>
  ) : undefined;
}

export function renderHeaderActions(model: ListToolbarModel, createButton: ReactNode): ReactNode {
  const { Button, Dialog, Banner, createInPageHeader, pageHeaderCompact, split } = model;
  const { promotedToolbarActions, promotedInOverflowMenu } = split;
  return promotedToolbarActions.length > 0 && !promotedInOverflowMenu ? (
    <>
      {promotedToolbarActions.map((a) => (
        <ToolbarActionView
          key={a.id}
          action={pageHeaderCompact ? { ...a, icon: a.icon ?? "plus" } : a}
          iconOnly={pageHeaderCompact}
          Button={Button}
          Dialog={Dialog}
          Banner={Banner}
        />
      ))}
      {createInPageHeader && createButton}
    </>
  ) : createInPageHeader ? (
    createButton
  ) : undefined;
}

export function renderToolbarEnd(model: ListToolbarModel, createButton: ReactNode): ReactNode {
  const { Button, Dialog, Banner, onCreate, createInPageHeader, split } = model;
  const { toolbarActionsInToolbar, hasToolbarActionsInToolbar, toolbarIconOnly, actionsInToolbar } =
    split;
  const createButtonFirst = actionsInToolbar && !createInPageHeader;
  return hasToolbarActionsInToolbar || (onCreate !== undefined && !createInPageHeader) ? (
    <>
      {createButtonFirst && createButton}
      {hasToolbarActionsInToolbar &&
        toolbarActionsInToolbar.map((a) => (
          <ToolbarActionView
            key={a.id}
            action={actionsInToolbar ? withPlusIconFallback(a, toolbarActionsInToolbar) : a}
            iconOnly={toolbarIconOnly}
            Button={Button}
            Dialog={Dialog}
            Banner={Banner}
          />
        ))}
      {!createButtonFirst && !createInPageHeader && createButton}
    </>
  ) : undefined;
}

export function renderSearchInput(
  Input: Primitives["Input"],
  localQ: string,
  setLocalQ: (next: string) => void,
  placeholder: string,
): ReactNode {
  return (
    <Input
      kind="text"
      id="render-list-search"
      name="search"
      value={localQ}
      onChange={setLocalQ}
      placeholder={placeholder}
    />
  );
}

type EmptyStateModel = {
  readonly Button: Primitives["Button"];
  readonly Text: Primitives["Text"];
  readonly emptyState: ReactNode;
  readonly onCreate: (() => void) | undefined;
  readonly createDisabledReason?: string | undefined;
  readonly emptyContent: ListEmptyStateContent | undefined;
  readonly narrowed: boolean;
  readonly namedFilterEmpty: NamedFilterEmptyContent | undefined;
  readonly defaultFilterActive: boolean;
  readonly onShowAll: (() => void) | undefined;
  readonly translate: Translate;
  readonly createInPageHeader: boolean;
  readonly createInToolbar?: boolean;
  readonly effectiveCreateLabel: string;
  readonly createIcon: IconKey;
};

// Empty state: by default, show a heading, description, and optional CTA
// button. The caller can replace it completely through emptyState.
// Without onCreate or an override, DataTable uses its default
// (`kumiko.list.no-entries`).
export function composeEmptyState(model: EmptyStateModel): ReactNode {
  const {
    Button,
    Text,
    emptyState,
    onCreate,
    createDisabledReason,
    emptyContent,
    narrowed,
    namedFilterEmpty,
    defaultFilterActive,
    onShowAll,
    translate,
    createInPageHeader,
    createInToolbar = false,
    effectiveCreateLabel,
    createIcon,
  } = model;
  return (
    emptyState ??
    (onCreate !== undefined || emptyContent !== undefined || narrowed || defaultFilterActive ? (
      <ListEmptyStateBody
        content={emptyContent}
        narrowed={narrowed}
        namedFilterEmpty={namedFilterEmpty}
        defaultFilterActive={defaultFilterActive}
        {...(onShowAll !== undefined && { onShowAll })}
        translate={translate}
        createButton={
          onCreate !== undefined &&
          !narrowed &&
          !defaultFilterActive &&
          !createInPageHeader &&
          !createInToolbar ? (
            <>
              <Button
                variant="primary"
                icon={createIcon}
                onClick={onCreate}
                {...(createDisabledReason !== undefined && { disabled: true })}
                testId="render-list-empty-create"
              >
                {effectiveCreateLabel}
              </Button>
              {/* The reason is printed here, not as the button's own disabledReason, so it is read once. */}
              {createDisabledReason !== undefined && (
                <Text variant="muted" testId="render-list-empty-create-reason">
                  {createDisabledReason}
                </Text>
              )}
            </>
          ) : undefined
        }
      />
    ) : undefined)
  );
}

export function renderPageHeader(
  PageHeader: NonNullable<Primitives["PageHeader"]>,
  headerActions: ReactNode,
  help: ReactNode,
  promotedInOverflowMenu: boolean,
  promotedMenuItems: readonly ActionMenuItemSpec[],
): ReactNode {
  return (
    <PageHeader
      actions={headerActions}
      {...(help !== undefined && { help })}
      {...(promotedInOverflowMenu && { overflowItems: promotedMenuItems })}
    />
  );
}

export function renderMenuActionError(
  Banner: Primitives["Banner"],
  menuActionError: string,
): ReactNode {
  return (
    <Banner variant="error" testId="render-list-toolbar-action-error">
      {menuActionError}
    </Banner>
  );
}
