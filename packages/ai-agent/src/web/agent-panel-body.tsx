import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Icon } from "@cosmicdrift/kumiko-renderer/web";
import { contextLabel } from "../lib/context-label.ts";
import { AgentComposer } from "./agent-composer.tsx";
import { AgentPanelContent } from "./agent-panel-content.tsx";
import { DockedContextChip } from "./agent-panel-header.tsx";
import { useIsDockedPresentation } from "./agent-presentation.tsx";
import { useAgentState } from "./agent-provider.tsx";
import { AgentSetupNotice } from "./agent-setup-notice.tsx";
import { useAgentContext } from "./use-agent-context.ts";
import { type AgentPanelModel, useAgentPanelBodyModel } from "./use-agent-panel-body-model.ts";
import type { ComposerDraft } from "./use-composer-draft.ts";

export { AUTO_SEND_DELAY_MS } from "./use-agent-panel-dictation.ts";

/** `confirm-new` is the conversation list asking before a new conversation drops the attachments. */
export type AgentPanelView = "chat" | "settings" | "conversations" | "confirm-new";

export type AgentPanelBodyProps = {
  readonly view: AgentPanelView;
  readonly onBackToChat: () => void;
  /** Owned by the window shell so a half-typed message survives a mode switch. */
  readonly draft: ComposerDraft;
  /** Off where the window shell already draws a line under its own header. */
  readonly separatedFromHeader?: boolean;
  readonly compact?: boolean;
};

function DropOverlay() {
  const t = useTranslation();
  return (
    <div
      className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-md border-2 border-dashed border-primary bg-background/80 text-sm text-muted-foreground"
      data-testid="ai-agent-drop-overlay"
    >
      {t("ai-agent:ui.dropHint")}
    </div>
  );
}

function ContextLine({ separatedFromHeader }: { readonly separatedFromHeader: boolean }) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const context = useAgentContext();
  const { contextEnabled, setContextEnabled } = useAgentState();
  const text = contextEnabled
    ? t("ai-agent:ui.contextLine", { name: contextLabel(context, t) })
    : t("ai-agent:ui.contextOff");
  return (
    <div
      className={`flex items-center py-2 ${separatedFromHeader ? "" : "border-t"}`}
      data-testid="ai-agent-context-line"
    >
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => setContextEnabled(!contextEnabled)}
        testId="ai-agent-context-badge"
        pressed={contextEnabled}
        className={`h-7 w-full min-w-0 justify-start gap-1.5 rounded-full px-3 text-xs font-medium ring-0 ${contextEnabled ? "border-transparent" : "border-dashed text-muted-foreground line-through"}`}
      >
        <Icon name="file" className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{text}</span>
      </Button>
    </div>
  );
}

function DockedContextBlock({ model }: { readonly model: AgentPanelModel }) {
  const { Button } = usePrimitives();
  const { suggestions, sending } = model;
  return (
    <div className="flex flex-col px-[18px]" data-testid="ai-agent-context-line">
      <div className="border-b py-2.5">
        <DockedContextChip />
      </div>
      <ul className="flex flex-wrap gap-1.5 pt-3" data-testid="ai-agent-suggestion-chips">
        {suggestions.map((suggestion, index) => (
          <li key={`${suggestion.label}:${suggestion.prompt}`}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ai-agent-chip h-[26px] px-2 text-[13px] font-medium text-foreground"
              onClick={() => sending.handlePick(suggestion.prompt)}
              disabled={model.agent.status === "streaming"}
              testId={`ai-agent-suggestion-${index}`}
            >
              {suggestion.label}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AgentPanelBody({
  view,
  onBackToChat,
  draft,
  separatedFromHeader = false,
  compact = false,
}: AgentPanelBodyProps) {
  const model = useAgentPanelBodyModel(draft, { compact });
  const { setupGap, uploads } = model;
  const docked = useIsDockedPresentation();
  const { dictation, handsFreeMode } = model;
  // The composer holds the stop button and the send hint: it stays while anything runs that they control.
  const showComposer =
    view !== "settings" ||
    dictation.dictation.recording ||
    dictation.dictation.pending ||
    dictation.autoSendPending ||
    handsFreeMode.handsFreeRunning;

  if (view === "chat" && setupGap !== null) {
    return (
      <div className="flex h-full min-h-0 flex-col" data-testid="ai-agent-panel-body">
        <AgentSetupNotice gap={setupGap} />
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      data-testid="ai-agent-panel-body"
      {...uploads.dropTarget.handlers}
    >
      {uploads.dropTarget.dragging ? <DropOverlay /> : null}
      {view === "chat" && !compact ? (
        docked ? (
          <DockedContextBlock model={model} />
        ) : (
          <ContextLine separatedFromHeader={separatedFromHeader} />
        )
      ) : null}
      <div className={`min-h-0 flex-1 overflow-y-auto ${docked ? "px-[18px]" : ""}`}>
        <AgentPanelContent view={view} onBackToChat={onBackToChat} model={model} />
      </div>
      {showComposer ? <AgentComposer model={model} /> : null}
    </div>
  );
}
