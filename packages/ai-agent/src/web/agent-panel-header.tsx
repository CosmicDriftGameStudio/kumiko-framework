import type { ActionMenuItemSpec } from "@cosmicdrift/kumiko-renderer";
import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Icon } from "@cosmicdrift/kumiko-renderer/web";
import { contextLabel } from "../lib/context-label.ts";
import type { AgentContext } from "../types.ts";
import { BOARD_ICON_BUTTON_CLASS } from "./agent-presentation.tsx";
import { useAgentState } from "./agent-provider.tsx";
import { useAgentContext } from "./use-agent-context.ts";
import type { AgentOpenMode } from "./window-mode.ts";

const DOCKED_CONTEXT_CHIP_CLASS =
  "inline-flex h-auto min-h-[26px] min-w-0 max-w-full items-center rounded-[7px] border border-border bg-background px-2 py-0.5 text-[13px] font-medium text-foreground max-sm:min-h-0 max-sm:px-1.5 max-sm:py-0 max-sm:text-xs";
const DOCKED_CONTEXT_CHIP_OFF_CLASS = "border-dashed text-muted-foreground line-through";

export function DockedContextChip() {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const context = useAgentContext();
  const { contextEnabled, setContextEnabled } = useAgentState();
  return (
    <div className="flex min-w-0 items-center gap-2.5 max-sm:gap-1.5">
      {contextEnabled ? (
        <span className="shrink-0 text-[13px] text-muted-foreground max-sm:text-xs">
          {t("ai-agent:ui.contextSeesLabel")}
        </span>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setContextEnabled(!contextEnabled)}
        testId="ai-agent-context-badge"
        pressed={contextEnabled}
        className={
          contextEnabled
            ? DOCKED_CONTEXT_CHIP_CLASS
            : `${DOCKED_CONTEXT_CHIP_CLASS} ${DOCKED_CONTEXT_CHIP_OFF_CLASS}`
        }
      >
        <span className="min-w-0 truncate">
          {contextEnabled ? contextLabel(context, t) : t("ai-agent:ui.contextOff")}
        </span>
      </Button>
    </div>
  );
}

function hasNamedContext(context: AgentContext): boolean {
  return Boolean(context.label || context.screenId || context.entityName);
}

export function AgentPanelTitle({
  compact = false,
  plain = false,
}: {
  readonly compact?: boolean;
  /** No icon tile: the assistant's own header names it by text only. */
  readonly plain?: boolean;
}) {
  const t = useTranslation();
  const context = useAgentContext();
  const showSubtitle = compact && hasNamedContext(context);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2" data-testid="ai-agent-header-row">
      {plain ? null : (
        <span
          aria-hidden="true"
          className={`flex size-7 shrink-0 items-center justify-center bg-primary text-primary-foreground ${compact ? "rounded-full" : "rounded-md"}`}
        >
          <Icon name="sparkles" className="size-4" />
        </span>
      )}
      {compact ? (
        <div className="flex min-w-0 flex-col">
          <span data-testid="ai-agent-panel-title" className="text-base font-semibold">
            {t("ai-agent:ui.assistantLabelCompact")}
          </span>
          {showSubtitle ? (
            <span
              data-testid="ai-agent-context-subtitle"
              className="truncate text-xs text-muted-foreground"
            >
              {t("ai-agent:ui.contextSubtitle", { label: contextLabel(context, t) })}
            </span>
          ) : null}
        </div>
      ) : (
        <span
          data-testid="ai-agent-panel-title"
          className={`shrink-0 font-semibold ${plain ? "text-lg" : "text-base"}`}
        >
          {t("ai-agent:ui.assistantLabel")}
        </span>
      )}
    </div>
  );
}

export type AgentPanelActionsProps = {
  readonly openMode: AgentOpenMode;
  readonly onSwitchMode: (mode: AgentOpenMode) => void;
  readonly onMinimize: () => void;
  readonly onNewConversation: () => void;
  readonly onToggleConversations: () => void;
  readonly onToggleSettings: () => void;
  readonly onClose: () => void;
  /** Present only where a pop-out is possible. */
  readonly onPopOut?: () => void;
  /**
   * The overflow menu portals into the main document, so it cannot be used from
   * inside a Document-PiP window; there the rare actions stay inline buttons.
   */
  readonly rareActions?: "menu" | "inline";
  /** Only minimize and close. */
  readonly compact?: boolean;
  /** Only the `···` menu of the docked header and close, for a phone showing a docked assistant. */
  readonly quiet?: boolean;
};

const MORE_MENU_TEST_ID = "ai-agent-more";

// The overflow menu primitive takes no className, so its trigger is styled from the wrapper.
const BOARD_MENU_TRIGGER_CLASS =
  "[&_button]:size-11 md:[&_button]:size-8 [&_button]:rounded-[7px] [&_button]:border [&_button]:border-border [&_button]:bg-background [&_button]:text-foreground-secondary";

// Icon-only buttons need an icon; the overflow menu accepts the same items.
type IconActionSpec = ActionMenuItemSpec & {
  readonly icon: NonNullable<ActionMenuItemSpec["icon"]>;
};

function IconAction({
  action,
  bordered = false,
}: {
  readonly action: IconActionSpec;
  readonly bordered?: boolean;
}) {
  const { Button } = usePrimitives();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      icon={action.icon}
      ariaLabel={action.label}
      title={action.label}
      onClick={action.onSelect}
      {...(bordered && { className: BOARD_ICON_BUTTON_CLASS })}
      {...(action.testId && { testId: action.testId })}
    />
  );
}

export function AgentPanelActions({
  openMode,
  onSwitchMode,
  onMinimize,
  onNewConversation,
  onToggleConversations,
  onToggleSettings,
  onClose,
  onPopOut,
  rareActions = "menu",
  compact = false,
  quiet = false,
}: AgentPanelActionsProps) {
  const t = useTranslation();
  const { Button, ActionOverflowMenu } = usePrimitives();
  if (quiet) {
    return (
      <div className="flex shrink-0 items-center gap-2">
        <div className={BOARD_MENU_TRIGGER_CLASS}>
          <QuietMoreMenu
            onNewConversation={onNewConversation}
            onToggleConversations={onToggleConversations}
            onToggleSettings={onToggleSettings}
            {...(onPopOut && { onPopOut })}
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          icon="x"
          ariaLabel={t("ai-agent:ui.closeAriaLabel")}
          title={t("ai-agent:ui.closeAriaLabel")}
          onClick={onClose}
          className={BOARD_ICON_BUTTON_CLASS}
          testId="ai-agent-close"
        />
      </div>
    );
  }
  const rare: IconActionSpec[] = [
    {
      id: "conversations",
      testId: "ai-agent-conversations-toggle",
      label: t("ai-agent:ui.conversationsToggle"),
      icon: "list",
      onSelect: onToggleConversations,
    },
    // Inline actions are the Picture-in-Picture window's, where docked or floating has no effect.
    ...(rareActions === "inline"
      ? []
      : [
          openMode === "docked"
            ? {
                id: "mode-float",
                testId: "ai-agent-mode-float",
                label: t("ai-agent:ui.modeFloat"),
                icon: "external-link" as const,
                onSelect: () => onSwitchMode("floating"),
              }
            : {
                id: "mode-dock",
                testId: "ai-agent-mode-dock",
                label: t("ai-agent:ui.modeDock"),
                icon: "layout-grid" as const,
                onSelect: () => onSwitchMode("docked"),
              },
        ]),
    ...(onPopOut
      ? [
          {
            id: "popout",
            testId: "ai-agent-popout",
            label: t("ai-agent:ui.popOut"),
            icon: "share" as const,
            onSelect: onPopOut,
          },
        ]
      : []),
  ];
  const useMenu = rareActions === "menu";
  return (
    <div className="flex shrink-0 items-center gap-1">
      {compact ? null : (
        <IconAction
          action={{
            id: "new-conversation",
            testId: "ai-agent-new-conversation",
            label: t("ai-agent:ui.conversationNew"),
            icon: "plus",
            onSelect: onNewConversation,
          }}
        />
      )}
      {compact ? null : (
        <IconAction
          action={{
            id: "settings",
            testId: "ai-agent-settings-toggle",
            label: t("ai-agent:ui.settingsToggle"),
            icon: "settings",
            onSelect: onToggleSettings,
          }}
        />
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        {...(!compact && { icon: "chevron-down" as const })}
        ariaLabel={t("ai-agent:ui.minimize")}
        title={t("ai-agent:ui.minimize")}
        onClick={onMinimize}
        testId="ai-agent-minimize"
      >
        {compact ? (
          <span aria-hidden="true" className="block h-0.5 w-3.5 rounded bg-current" />
        ) : null}
      </Button>
      {compact ? null : useMenu ? (
        <ActionOverflowMenu
          items={rare}
          label={t("ai-agent:ui.moreActions")}
          testId={MORE_MENU_TEST_ID}
        />
      ) : (
        rare.map((action) => <IconAction key={action.id} action={action} />)
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        icon="x"
        ariaLabel={t("ai-agent:ui.closeAriaLabel")}
        title={t("ai-agent:ui.closeAriaLabel")}
        onClick={onClose}
        testId="ai-agent-close"
      />
    </div>
  );
}

function QuietMoreMenu({
  onNewConversation,
  onToggleConversations,
  onToggleSettings,
  onPopOut,
  omitHeaderActions = false,
}: Pick<
  AgentPanelActionsProps,
  "onNewConversation" | "onToggleConversations" | "onToggleSettings" | "onPopOut"
> & {
  /** The desktop header already shows new conversation as a button. */
  readonly omitHeaderActions?: boolean;
}) {
  const t = useTranslation();
  const { ActionOverflowMenu } = usePrimitives();
  const { readOnly, setReadOnly } = useAgentState();
  const items: IconActionSpec[] = [
    {
      id: "new-conversation",
      testId: "ai-agent-new-conversation",
      label: t("ai-agent:ui.conversationNew"),
      icon: "plus",
      onSelect: onNewConversation,
    },
    {
      id: "conversations",
      testId: "ai-agent-conversations-toggle",
      label: t("ai-agent:ui.conversationsToggle"),
      icon: "list",
      onSelect: onToggleConversations,
    },
    {
      id: "settings",
      testId: "ai-agent-settings-toggle",
      label: t("ai-agent:ui.settingsToggle"),
      icon: "settings",
      onSelect: onToggleSettings,
    },
    {
      id: "read-only",
      testId: "ai-agent-read-only-toggle",
      label: readOnly ? t("ai-agent:ui.readOnlyOff") : t("ai-agent:ui.readOnlyToggle"),
      icon: "eye",
      onSelect: () => setReadOnly(!readOnly),
    },
    ...(onPopOut
      ? [
          {
            id: "popout",
            testId: "ai-agent-popout",
            label: t("ai-agent:ui.popOut"),
            icon: "share" as const,
            onSelect: onPopOut,
          },
        ]
      : []),
  ];
  const shown = omitHeaderActions ? items.filter((item) => item.id !== "new-conversation") : items;
  return (
    <ActionOverflowMenu
      items={shown}
      label={t("ai-agent:ui.moreActions")}
      testId={MORE_MENU_TEST_ID}
    />
  );
}

/** Header of the docked panel: title, a labelled button for a new conversation, the labelled menu and close. */
export function DockedAgentHeader({
  onNewConversation,
  onToggleConversations,
  onToggleSettings,
  onClose,
  onPopOut,
  rareActions = "menu",
}: AgentPanelActionsProps) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  return (
    <div
      className="flex items-center gap-1.5 border-b px-[18px] py-3"
      data-testid="ai-agent-header-row"
    >
      <span data-testid="ai-agent-panel-title" className="mr-auto text-base font-semibold">
        {t("ai-agent:ui.assistantLabel")}
      </span>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        icon="plus"
        onClick={onNewConversation}
        testId="ai-agent-new-conversation"
      >
        {t("ai-agent:ui.conversationNew")}
      </Button>
      {rareActions === "menu" ? (
        <div className={BOARD_MENU_TRIGGER_CLASS}>
          <QuietMoreMenu
            omitHeaderActions
            onNewConversation={onNewConversation}
            onToggleConversations={onToggleConversations}
            onToggleSettings={onToggleSettings}
            {...(onPopOut && { onPopOut })}
          />
        </div>
      ) : (
        <>
          <IconAction
            bordered
            action={{
              id: "conversations",
              testId: "ai-agent-conversations-toggle",
              label: t("ai-agent:ui.conversationsToggle"),
              icon: "list",
              onSelect: onToggleConversations,
            }}
          />
          <IconAction
            bordered
            action={{
              id: "settings",
              testId: "ai-agent-settings-toggle",
              label: t("ai-agent:ui.settingsToggle"),
              icon: "settings",
              onSelect: onToggleSettings,
            }}
          />
        </>
      )}
      <IconAction
        bordered
        action={{
          id: "close",
          testId: "ai-agent-close",
          label: t("ai-agent:ui.closeAriaLabel"),
          icon: "x",
          onSelect: onClose,
        }}
      />
    </div>
  );
}

/** Title row plus buttons in one line, for containers without a separate actions slot. */
export function AgentPanelHeader(props: AgentPanelActionsProps) {
  return (
    <div className="flex items-center justify-between gap-2">
      <AgentPanelTitle compact={props.compact ?? false} plain={props.quiet ?? false} />
      <AgentPanelActions {...props} />
    </div>
  );
}
