import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Drawer, FloatingPanel, useIsNarrowViewport } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { latestAssistantPreview } from "../lib/bubble-preview.ts";
import { initialFloatingGeometry, readShellHeaderHeightPx } from "../lib/floating-geometry.ts";
import { AgentPanelBody, type AgentPanelView } from "./agent-panel-body.tsx";
import {
  AgentPanelActions,
  type AgentPanelActionsProps,
  AgentPanelHeader,
  AgentPanelTitle,
  DockedAgentHeader,
} from "./agent-panel-header.tsx";
import {
  type AgentPresentation,
  AgentPresentationProvider,
  useIsDockedPresentation,
} from "./agent-presentation.tsx";
import { useAgentState } from "./agent-provider.tsx";
import { useAgentRequests, withPrefill } from "./agent-request-channel.ts";
import { CompactWindow } from "./compact-window.tsx";
import { listenOnWindows } from "./owner-windows.ts";
import { useTurnSendContext } from "./use-agent-context.ts";
import { useComposerDraft } from "./use-composer-draft.ts";
import { useOpenStreamedNavigation } from "./use-open-streamed-navigation.ts";
import { usePopout } from "./use-popout.ts";
import { type AgentOpenMode, FLOATING_GEOMETRY_STORAGE_KEY, layerModesOf } from "./window-mode.ts";

// Sized for a chat column, not the framework default `max(600px, 37.5vw)`
// floating panel.
const DRAWER_WIDTH_PX = 420;

// The shell reads this variable to make room for the docked panel.
const PANEL_WIDTH_CSS_VARIABLE = "--agent-panel-width";

// A ref callback (React 19 cleanup form) ties the variable to the panel's mount without an effect.
// kumiko-lint-ignore no-logic-in-views DOM ref callback that sets one CSS variable, no computation to test in lib/
function publishPanelWidth(node: HTMLElement | null): (() => void) | undefined {
  if (node === null) return undefined;
  const root = node.ownerDocument.documentElement;
  root.style.setProperty(PANEL_WIDTH_CSS_VARIABLE, `${DRAWER_WIDTH_PX}px`);
  return () => root.style.removeProperty(PANEL_WIDTH_CSS_VARIABLE);
}

const PANEL_ROOT_SELECTOR = '[data-testid="ai-agent-layer"]';

// The page behind the panel has its own dialogs; Escape only belongs to the
// assistant while the user is actually working in it.
function isFocusInsidePanel(): boolean {
  return document.activeElement?.closest(PANEL_ROOT_SELECTOR) != null;
}

export type AgentLayerProps = {
  /** Mode used until the user picks one themselves. Default: floating, docked on narrow viewports. */
  readonly defaultMode?: AgentOpenMode;
  /** Slim window without mode switch, context chip, read-only toggle or attachments, for apps that embed the assistant next to their own screens. */
  readonly compact?: boolean;
  /** Compact window only: distance from the right viewport edge in px. */
  readonly compactAnchorRightPx?: number;
  /**
   * `"docked"`: fixed 420px panel under the app header, no drag handle, with its own header,
   * context chip, plan card and composer; publishes `--agent-panel-width` while open. Phones keep
   * the full-screen drawer with the same content; `compact` wins.
   */
  readonly presentation?: AgentPresentation;
};

// Lives in the layer, not in the provider, so ⌘K is only swallowed while the panel UI is mounted.
function useToggleShortcut(open: boolean, minimized: boolean, setOpen: (next: boolean) => void) {
  // biome-ignore lint/plugin: DOM integration: global ⌘K keydown listener, no framework query/mutation equivalent
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "k" &&
        !event.defaultPrevented
      ) {
        event.preventDefault();
        // Closed opens, minimized expands, open closes.
        setOpen(!open || minimized);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, minimized, setOpen]);
}

// The floating and docked panel have no dismiss layer of their own: Escape closes the docked
// panel and minimizes the floating one, but only while focus is inside it.
function usePanelEscape(
  open: boolean,
  floating: boolean,
  docked: boolean,
  minimize: () => void,
  setOpen: (next: boolean) => void,
) {
  // biome-ignore lint/plugin: DOM integration: window-level Escape for the floating and docked panel, which have no dismiss layer of their own
  useEffect(() => {
    if (!open || (!floating && !docked)) return;
    return listenOnWindows([window], "keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || !isFocusInsidePanel()) return;
      if (docked) setOpen(false);
      else minimize();
    });
  }, [open, floating, docked, minimize, setOpen]);
}

function usePopoutLifecycle(open: boolean, pipWindow: Window | null, closePopout: () => void) {
  // biome-ignore lint/plugin: DOM integration: the PiP window has its own key events, so Escape restores the panel from there
  useEffect(() => {
    // skip: no Picture-in-Picture window open
    if (pipWindow === null) return;
    return listenOnWindows([pipWindow], "keydown", (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) closePopout();
    });
  }, [pipWindow, closePopout]);

  // A closed assistant must not leave an orphaned PiP window behind.
  // biome-ignore lint/plugin: closes a browser window in response to state, no framework equivalent
  useEffect(() => {
    if (!open) closePopout();
  }, [open, closePopout]);
}

export function AgentLayer({ presentation = "window", ...layerProps }: AgentLayerProps) {
  const effectivePresentation: AgentPresentation =
    presentation === "docked" && !layerProps.compact ? "docked" : "window";
  return (
    <AgentPresentationProvider presentation={effectivePresentation}>
      <AgentLayerContent
        {...layerProps}
        presentation={effectivePresentation}
        quietHeader={effectivePresentation === "docked"}
      />
    </AgentPresentationProvider>
  );
}

function AgentLayerContent({
  defaultMode: defaultModeProp,
  compact = false,
  compactAnchorRightPx,
  presentation,
  quietHeader,
}: Omit<AgentLayerProps, "presentation"> & {
  readonly presentation: AgentPresentation;
  readonly quietHeader: boolean;
}) {
  const {
    open,
    setOpen,
    minimized,
    minimize,
    chosenOpenMode,
    setOpenMode,
    status,
    turns,
    conversationId,
    reset,
    send,
  } = useAgentState();
  const draft = useComposerDraft(conversationId);
  useOpenStreamedNavigation();
  const [view, setView] = useState<AgentPanelView>("chat");
  // Every send path starts a stream; its answer must not stay hidden behind settings or the list.
  const [seenStatus, setSeenStatus] = useState(status);
  if (seenStatus !== status) {
    setSeenStatus(status);
    if (status === "streaming") setView("chat");
  }
  const translate = useTranslation();
  const sendContext = useTurnSendContext();
  useAgentRequests((request) => {
    setOpen(true);
    setView("chat");
    if (request.kind === "ask") {
      // a second send would abort the running turn, so the question waits in the composer
      if (request.send && status !== "streaming") void send(request.prompt, sendContext);
      else draft.setInputValue((current) => withPrefill(current, request.prompt));
      return;
    }
    const { slug, locale, title } = request;
    const prefill = translate("ai-agent:ui.templateImportPrefill", { slug, locale, title });
    draft.setInputValue((current) => withPrefill(current, prefill));
  });
  const narrowViewport = useIsNarrowViewport();
  const popout = usePopout(narrowViewport);
  const { openMode, windowMode } = layerModesOf({
    defaultModeProp,
    narrowViewport,
    compact,
    quietHeader,
    chosenOpenMode,
    open,
    minimized,
  });

  useToggleShortcut(open, minimized, setOpen);

  const dockedPresentation = presentation === "docked" && !narrowViewport;
  usePanelEscape(open, windowMode === "floating", dockedPresentation, minimize, setOpen);

  usePopoutLifecycle(open, popout.pipWindow, popout.close);

  const openPopout = useCallback(() => {
    const rect = document.querySelector(PANEL_ROOT_SELECTOR)?.getBoundingClientRect();
    popout.open(
      rect && rect.width > 0
        ? { width: Math.round(rect.width), height: Math.round(rect.height) }
        : undefined,
    );
  }, [popout.open]);

  const actions: AgentPanelActionsProps = {
    openMode,
    onSwitchMode: setOpenMode,
    onMinimize: minimize,
    onNewConversation: () => {
      if (draft.attachments.some((attachment) => attachment.status !== "error")) {
        setView("confirm-new");
        return;
      }
      reset();
      setView("chat");
    },
    onToggleConversations: () =>
      setView((current) =>
        current === "conversations" || current === "confirm-new" ? "chat" : "conversations",
      ),
    onToggleSettings: () => setView((current) => (current === "settings" ? "chat" : "settings")),
    onClose: () => setOpen(false),
    ...(popout.available && !compact && { onPopOut: openPopout }),
  };
  const renderBody = (separatedFromHeader: boolean) => (
    <AgentPanelBody
      view={view}
      onBackToChat={() => setView("chat")}
      draft={draft}
      separatedFromHeader={separatedFromHeader}
      compact={compact}
    />
  );

  if (open && popout.pipWindow !== null) {
    return (
      <PoppedOutAgent
        pipWindow={popout.pipWindow}
        actions={actions}
        compact={compact}
        onRestore={popout.close}
      >
        {renderBody(false)}
      </PoppedOutAgent>
    );
  }
  if (open && windowMode === "minimized") {
    return (
      <AgentBubble streaming={status === "streaming"} preview={latestAssistantPreview(turns)} />
    );
  }
  if (open && dockedPresentation) {
    return <DockedAgentPanel actions={actions}>{renderBody(false)}</DockedAgentPanel>;
  }
  if (open && windowMode === "floating") {
    return (
      <FloatingAgentWindow
        actions={actions}
        compact={compact}
        {...(compactAnchorRightPx !== undefined && { compactAnchorRightPx })}
      >
        {renderBody(true)}
      </FloatingAgentWindow>
    );
  }
  return (
    <DrawerAgentPanel
      open={open}
      docked={windowMode === "docked"}
      onMinimize={minimize}
      actions={actions}
      compact={compact}
      quietHeader={quietHeader}
    >
      {renderBody(false)}
    </DrawerAgentPanel>
  );
}

function DrawerAgentPanel({
  open,
  docked,
  onMinimize,
  actions,
  compact,
  quietHeader,
  children,
}: {
  readonly open: boolean;
  readonly docked: boolean;
  readonly onMinimize: () => void;
  readonly actions: AgentPanelActionsProps;
  readonly compact: boolean;
  readonly quietHeader: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Drawer
      open={open && docked}
      onOpenChange={(next) => {
        if (!next && isFocusInsidePanel()) onMinimize();
      }}
      modal={false}
      side="right"
      testId="ai-agent-layer"
      variant="flush"
      fillBody
      belowHeader
      width={DRAWER_WIDTH_PX}
      title={<AgentPanelHeader {...actions} compact={compact} quiet={quietHeader} />}
      showCloseButton={false}
    >
      <div className={`flex h-full min-h-0 flex-1 flex-col ${quietHeader ? "" : "px-4"}`}>
        {children}
      </div>
    </Drawer>
  );
}

// Sits over the page content, under the 58px app header.
function DockedAgentPanel({
  actions,
  children,
}: {
  readonly actions: AgentPanelActionsProps;
  readonly children: ReactNode;
}) {
  const t = useTranslation();
  return (
    <aside
      ref={publishPanelWidth}
      className="ai-agent-docked-panel fixed top-[var(--app-header-height,58px)] right-0 bottom-0 z-40 flex w-[var(--agent-panel-width)] max-w-full flex-col border-l"
      data-testid="ai-agent-layer"
      aria-label={t("ai-agent:ui.assistantLabel")}
    >
      <DockedAgentHeader {...actions} />
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </aside>
  );
}

function PoppedOutAgent({
  pipWindow,
  actions,
  compact,
  onRestore,
  children,
}: {
  readonly pipWindow: Window;
  readonly actions: AgentPanelActionsProps;
  readonly compact: boolean;
  readonly onRestore: () => void;
  readonly children: ReactNode;
}) {
  const { onPopOut: _alreadyPopped, ...pipActions } = actions;
  const docked = useIsDockedPresentation();
  return (
    <>
      <PoppedOutBubble onRestore={onRestore} />
      {createPortal(
        <div className={docked ? "flex h-screen flex-col" : "flex h-screen flex-col gap-3 p-3"}>
          {/* The docked header opens menus in the main document, unreachable from this window. */}
          {/* The docked presentation has no window padding of its own. */}
          <div className={docked ? "px-3 pt-3" : undefined}>
            <AgentPanelHeader
              {...pipActions}
              onMinimize={onRestore}
              rareActions="inline"
              compact={compact}
            />
          </div>
          <div className="min-h-0 flex-1">{children}</div>
        </div>,
        pipWindow.document.body,
      )}
    </>
  );
}

function FloatingAgentWindow({
  actions,
  compact,
  compactAnchorRightPx,
  children,
}: {
  readonly actions: AgentPanelActionsProps;
  readonly compact: boolean;
  readonly compactAnchorRightPx?: number;
  readonly children: ReactNode;
}) {
  // FloatingPanel only reads the default geometry on mount, so measure once instead of on every render.
  const [defaultGeometry] = useState(() =>
    initialFloatingGeometry(
      { width: window.innerWidth, height: window.innerHeight },
      readShellHeaderHeightPx(),
    ),
  );
  if (compact) {
    return (
      <CompactWindow
        title={<AgentPanelTitle compact />}
        headerActions={<AgentPanelActions {...actions} compact />}
        testId="ai-agent-layer"
        {...(compactAnchorRightPx !== undefined && { anchorRightPx: compactAnchorRightPx })}
      >
        {children}
      </CompactWindow>
    );
  }
  return (
    <FloatingPanel
      title={<AgentPanelTitle compact={false} />}
      headerActions={<AgentPanelActions {...actions} compact={false} />}
      storageKey={FLOATING_GEOMETRY_STORAGE_KEY}
      defaultGeometry={defaultGeometry}
      testId="ai-agent-layer"
    >
      {children}
    </FloatingPanel>
  );
}

function PoppedOutBubble({ onRestore }: { readonly onRestore: () => void }) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  return (
    <div className="fixed right-6 bottom-6 z-50 max-w-xs" data-testid="ai-agent-layer">
      <Button
        type="button"
        variant="secondary"
        icon="external-link"
        onClick={onRestore}
        testId="ai-agent-popped-out"
      >
        {t("ai-agent:ui.poppedOut")}
      </Button>
    </div>
  );
}

function AgentBubble({
  streaming,
  preview,
}: {
  readonly streaming: boolean;
  readonly preview: string | null;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const { setOpen } = useAgentState();
  const showPreview = streaming && preview !== null;
  return (
    <div className="fixed right-6 bottom-6 z-50 max-w-xs" data-testid="ai-agent-layer">
      <Button
        type="button"
        variant="secondary"
        size={showPreview ? "md" : "icon"}
        icon={streaming ? "loader" : "sparkles"}
        ariaLabel={t("ai-agent:ui.bubbleAriaLabel")}
        title={t("ai-agent:ui.bubbleAriaLabel")}
        onClick={() => setOpen(true)}
        testId="ai-agent-bubble"
        className={streaming ? "[&_svg]:animate-spin" : undefined}
      >
        {showPreview ? <span className="truncate">{preview}</span> : null}
      </Button>
    </div>
  );
}
