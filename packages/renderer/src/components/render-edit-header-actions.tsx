import type { PlatformComponent } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { FormValues } from "../headless/index.ts";
import {
  type ActionMenuItemSpec,
  FOOTER_ACTION_ROLE_PROP,
  type FooterActionMarker,
  usePrimitives,
} from "../primitives.tsx";
import { EditSlotMount } from "./edit-mounts.tsx";
import { RenderEditActionButton } from "./render-edit-action-button.tsx";
import { resolveExtensionEntityId } from "./render-edit-logic.ts";
import type { RenderEditModel } from "./render-edit-render-model.ts";
import type { RenderEditAction } from "./render-edit-types.ts";

export type HeaderActionsModel = {
  readonly headerMenuItems: readonly ActionMenuItemSpec[];
  readonly secondaryFormActions: ReactNode;
  readonly formHeaderRegion: ReactNode;
  readonly titleActionMount: ReactNode;
};

function copyLinkMenuItems<TValues extends FormValues, TCtx>({
  engine: { props, state },
}: RenderEditModel<TValues, TCtx>): readonly ActionMenuItemSpec[] {
  const { onCopyLink } = props;
  if (onCopyLink === undefined) return [];
  return [
    {
      id: "copy-link",
      label: state.translate(
        state.linkCopied ? "kumiko.actions.copyLinkCopied" : "kumiko.actions.copyLink",
      ),
      icon: "link" as const,
      onSelect: () => {
        void Promise.resolve(onCopyLink()).then(() => state.setLinkCopied(true));
      },
    },
  ];
}

function cancelMenuItems<TValues extends FormValues, TCtx>({
  engine: { props, state },
  layout,
}: RenderEditModel<TValues, TCtx>): readonly ActionMenuItemSpec[] {
  const { onCancel } = props;
  if (!layout.cancelInHeaderMenu || onCancel === undefined) return [];
  return [
    {
      id: "cancel",
      label: state.translate("kumiko.actions.cancel"),
      icon: "x" as const,
      onSelect: () => onCancel(),
    },
  ];
}

function deleteMenuItems<TValues extends FormValues, TCtx>({
  engine: { props, state },
}: RenderEditModel<TValues, TCtx>): readonly ActionMenuItemSpec[] {
  if (props.onDelete === undefined) return [];
  return [
    {
      id: "delete",
      label: state.translate("kumiko.actions.delete"),
      icon: "trash" as const,
      variant: "danger" as const,
      onSelect: () => state.setConfirmDeleteOpen(true),
    },
  ];
}

function buildHeaderMenuItems<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): readonly ActionMenuItemSpec[] {
  if (!model.layout.menuPageHeaderActions) return [];
  const { menuActions } = model.engine.props;
  return [
    ...(menuActions ?? []).map(model.engine.state.menuActionToItem),
    ...copyLinkMenuItems(model),
    ...cancelMenuItems(model),
    ...deleteMenuItems(model),
  ];
}

function renderDeleteButton<TValues extends FormValues, TCtx>({
  engine: { props, state },
  layout,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const { Button } = state.primitives;
  return (
    props.onDelete !== undefined &&
    !layout.menuPageHeaderActions && (
      <Button
        type="button"
        variant="danger-ghost"
        icon="trash"
        testId="render-edit-delete"
        disabled={props.disabled}
        onClick={() => state.setConfirmDeleteOpen(true)}
      >
        {state.translate("kumiko.actions.delete")}
      </Button>
    )
  );
}

function renderCopyLinkButton<TValues extends FormValues, TCtx>({
  engine: { props, state },
  layout,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const { Button } = state.primitives;
  const { onCopyLink } = props;
  const { iconOnlyMidActions } = layout;
  const { translate, linkCopied } = state;
  return (
    onCopyLink !== undefined &&
    !layout.menuPageHeaderActions && (
      <Button
        type="button"
        variant={iconOnlyMidActions ? "secondary" : "link"}
        icon={linkCopied ? "check" : "link"}
        testId="render-edit-copy-link"
        {...(iconOnlyMidActions && {
          size: "icon" as const,
          ariaLabel: translate(
            linkCopied ? "kumiko.actions.copyLinkCopied" : "kumiko.actions.copyLink",
          ),
        })}
        onClick={async () => {
          await onCopyLink();
          state.setLinkCopied(true);
        }}
      >
        {iconOnlyMidActions
          ? null
          : translate(linkCopied ? "kumiko.actions.copyLinkCopied" : "kumiko.actions.copyLink")}
      </Button>
    )
  );
}

// The role prop is read by NarrowPinnedFooter from the element, so the container needs a component in between.
export function FooterStartGroup({
  children,
}: { readonly children: ReactNode } & FooterActionMarker): ReactNode {
  const { FillContainer } = usePrimitives();
  return (
    <FillContainer
      testId="render-edit-footer-start"
      dataAttributes={{ "data-footer-align": "start" }}
      className="mr-auto inline-flex flex-row gap-2 max-sm:flex max-sm:w-full"
    >
      {children}
    </FillContainer>
  );
}

function renderCustomActions<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  const {
    engine: { props, state },
    layout,
  } = model;
  const { Button, Dialog, FillContainer, Text } = state.primitives;
  const button = (action: RenderEditAction, className?: string) => (
    <RenderEditActionButton
      key={action.id}
      action={action}
      iconOnly={layout.iconOnlyMidActions}
      outlinedDanger
      {...(className !== undefined && { className })}
      {...(action.pinnedOnPhone === true && { hideIcon: true })}
      {...(action.pinnedOnPhone === true && { [FOOTER_ACTION_ROLE_PROP]: "inline" as const })}
      Button={Button}
      Dialog={Dialog}
      onError={state.setActionError}
    />
  );
  // Destructive actions stay apart from Save, at the other end of the bar.
  const startsBar = (action: RenderEditAction): boolean =>
    action.align === "start" || action.style === "danger";
  const startActions = props.actions?.filter(startsBar) ?? [];
  const otherActions = props.actions?.filter((action) => !startsBar(action));
  const showsDelete = props.onDelete !== undefined && !layout.menuPageHeaderActions;
  return (
    <>
      {props.footerHint !== undefined && (
        <FillContainer testId="render-edit-footer-hint" className="mr-auto min-w-0 max-sm:hidden">
          <Text variant="muted">{props.footerHint}</Text>
        </FillContainer>
      )}
      {(showsDelete || startActions.length > 0) && (
        <FooterStartGroup
          {...(startActions.some((action) => action.pinnedOnPhone === true) && {
            [FOOTER_ACTION_ROLE_PROP]: "inline" as const,
          })}
        >
          {renderDeleteButton(model)}
          {startActions.map((action) => button(action, "max-sm:flex-1"))}
        </FooterStartGroup>
      )}
      {otherActions?.map((action) => button(action))}
    </>
  );
}

function renderMenuActionButtons<TValues extends FormValues, TCtx>({
  engine: { props, state },
  layout,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const { Button, Dialog } = state.primitives;
  return (
    !layout.menuPageHeaderActions &&
    props.menuActions?.map((action) => (
      <RenderEditActionButton
        key={action.id}
        action={action}
        reasonBelow
        Button={Button}
        Dialog={Dialog}
        onError={state.setActionError}
      />
    ))
  );
}

function renderCancelButton<TValues extends FormValues, TCtx>({
  engine: { props, state },
  layout,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const { Button } = state.primitives;
  const { onCancel } = props;
  return (
    onCancel !== undefined &&
    !layout.cancelInHeaderMenu && (
      <Button
        type="button"
        variant="secondary"
        onClick={() => onCancel()}
        testId="render-edit-cancel"
      >
        {state.translate("kumiko.actions.cancel")}
      </Button>
    )
  );
}

function renderSecondaryFormActions<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  return (
    <>
      {renderCopyLinkButton(model)}
      {renderCustomActions(model)}
      {renderMenuActionButtons(model)}
      {renderCancelButton(model)}
    </>
  );
}

function renderEditSlot<TValues extends FormValues, TCtx>(
  { engine: { props, form, sections } }: RenderEditModel<TValues, TCtx>,
  slot: PlatformComponent | undefined,
  slotName: "header" | "titleAction" | "beforeForm",
): ReactNode {
  if (slot === undefined) return undefined;
  return (
    <EditSlotMount
      slot={slot}
      slotName={slotName}
      screenId={props.screen.id}
      entityName={sections.vm.entityName}
      entityId={resolveExtensionEntityId(props.entityId, sections.vm.id)}
      values={form.snapshot.values}
      {...(props.onReload !== undefined && { reloadHost: props.onReload })}
    />
  );
}

export function renderSidebarSlot<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  const { props, form, sections } = model.engine;
  const content = props.sidebarContent?.(form.snapshot.values);
  const slot = props.screen.slots?.sidebar;
  if (slot === undefined) return content;
  const mounted = (
    <EditSlotMount
      slot={slot}
      slotName="sidebar"
      screenId={props.screen.id}
      entityName={sections.vm.entityName}
      entityId={resolveExtensionEntityId(props.entityId, sections.vm.id)}
      values={form.snapshot.values}
      {...(props.onReload !== undefined && { reloadHost: props.onReload })}
    />
  );
  if (content === undefined) return mounted;
  return (
    <>
      {content}
      {mounted}
    </>
  );
}

export function renderBeforeFormSlot<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  return renderEditSlot(model, model.engine.props.screen.slots?.beforeForm, "beforeForm");
}

export function renderAfterFormSlot<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  const { props, form, sections } = model.engine;
  const slot = props.screen.slots?.afterForm;
  if (slot === undefined) return undefined;
  return (
    <EditSlotMount
      slot={slot}
      slotName="afterForm"
      screenId={props.screen.id}
      entityName={sections.vm.entityName}
      entityId={resolveExtensionEntityId(props.entityId, sections.vm.id)}
      values={form.snapshot.values}
      {...(props.onReload !== undefined && { reloadHost: props.onReload })}
      {...(props.activeTabId !== undefined && { activeTabId: props.activeTabId })}
    />
  );
}

// A function headerRegion places the slot itself (projectionDetail puts it
// into its header card next to the actions); otherwise the slot renders
// above the caller's own headerRegion.
function placeHeaderSlot(
  headerRegion: ReactNode | ((headerSlot: ReactNode | undefined) => ReactNode),
  headerSlotMount: ReactNode,
): ReactNode {
  if (typeof headerRegion === "function") return headerRegion(headerSlotMount);
  if (headerSlotMount === undefined) return headerRegion;
  return (
    <>
      {headerSlotMount}
      {headerRegion}
    </>
  );
}

export function buildHeaderActions<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): HeaderActionsModel {
  const { props } = model.engine;
  const headerSlotMount = renderEditSlot(model, props.screen.slots?.header, "header");
  return {
    headerMenuItems: buildHeaderMenuItems(model),
    secondaryFormActions: renderSecondaryFormActions(model),
    formHeaderRegion: placeHeaderSlot(props.headerRegion, headerSlotMount),
    titleActionMount: renderEditSlot(model, props.screen.slots?.titleAction, "titleAction"),
  };
}
