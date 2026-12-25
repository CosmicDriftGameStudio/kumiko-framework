import { usePrimitives } from "@cosmicdrift/kumiko-renderer";
import { Fragment } from "react";
import { genericSuggestion } from "../lib/agent-suggestion.ts";
import { contextLabel } from "../lib/context-label.ts";
import type { TurnGroup } from "../lib/group-turns.ts";
import type { Translate } from "../lib/translate.ts";
import type { AgentTurn } from "../types.ts";
import { useIsDockedPresentation } from "./agent-presentation.tsx";
import type { AgentSuggestion } from "./agent-provider.tsx";
import { ASSISTANT_BUBBLE_CLASS, TurnView } from "./turn-cards.tsx";
import type { SpeechPlayback } from "./use-speech-playback.ts";

type TurnEntryProps = {
  readonly turn: AgentTurn;
  readonly t: Translate;
  readonly speech: SpeechPlayback | null;
};

function UserTurnEntry({
  turn,
  t,
  showSentContext,
}: Pick<TurnEntryProps, "turn" | "t"> & { readonly showSentContext: boolean }) {
  const docked = useIsDockedPresentation();
  const isCommand = turn.payload.kind === "text" && turn.payload.text.startsWith("/");
  const sentContext =
    showSentContext && turn.payload.kind === "text" ? turn.payload.context : undefined;
  return (
    <Fragment>
      <div
        className={
          docked
            ? `w-full self-stretch rounded-[7px] bg-primary px-3 py-[9px] text-[13px] text-primary-foreground${isCommand ? " font-mono" : ""}`
            : "max-w-[85%] self-end rounded-lg rounded-br-sm bg-primary px-3 py-2 text-primary-foreground"
        }
        data-msg="user"
      >
        <TurnView turn={turn} />
      </div>
      {sentContext ? (
        <span
          className="self-end text-xs text-muted-foreground"
          data-testid="ai-agent-turn-context"
        >
          {contextLabel(sentContext, t)}
        </span>
      ) : null}
    </Fragment>
  );
}

function AssistantTextEntry({ turn, text, t, speech }: TurnEntryProps & { readonly text: string }) {
  const { Button } = usePrimitives();
  const speaking = speech?.activeTurnId === turn.id;
  const docked = useIsDockedPresentation();
  return (
    <div
      className={
        docked ? `${ASSISTANT_BUBBLE_CLASS} text-[13px] text-foreground/80` : ASSISTANT_BUBBLE_CLASS
      }
      data-msg={docked ? "bot" : undefined}
    >
      <TurnView turn={turn} />
      {speech ? (
        <Button
          type="button"
          variant="link"
          pressed={speaking}
          onClick={() => speech.toggle(turn.id, text)}
          testId={`ai-agent-speak-${turn.id}`}
        >
          {speaking ? t("ai-agent:ui.speakStop") : t("ai-agent:ui.speakStart")}
        </Button>
      ) : null}
    </div>
  );
}

function AssistantTurnEntry({ turn, t, speech }: TurnEntryProps) {
  // Full-width for a proposal card or tool section — a CSS heuristic on the child would miss a future structured kind.
  if (turn.payload.kind === "text") {
    return <AssistantTextEntry turn={turn} text={turn.payload.text} t={t} speech={speech} />;
  }
  if (turn.payload.kind === "error") {
    return (
      <div className={`${ASSISTANT_BUBBLE_CLASS} text-status-bad`}>
        <TurnView turn={turn} />
      </div>
    );
  }
  return <TurnView turn={turn} />;
}

export function TurnRoleGroup({
  group,
  t,
  speech,
  showSentContext = true,
  compact = false,
}: {
  readonly group: TurnGroup;
  readonly t: Translate;
  readonly speech: SpeechPlayback | null;
  readonly showSentContext?: boolean;
  /** The compact window frames one assistant answer (text, plan card, chips) as a single muted block. */
  readonly compact?: boolean;
}) {
  const isUser = group.role === "user";
  const roleLabel = isUser ? t("ai-agent:ui.userLabel") : t("ai-agent:ui.assistantLabel");

  return (
    <div
      className={
        compact && !isUser
          ? "flex flex-col gap-1.5 rounded-lg bg-muted p-3"
          : "flex flex-col gap-1.5"
      }
      data-testid={`ai-agent-turn-group-${group.role}`}
    >
      {/* Side + color carry the role, as in any 1:1 chat — this keeps it announced for screen readers. */}
      <span className="sr-only">{roleLabel}</span>
      {group.turns.map((turn) =>
        isUser ? (
          <UserTurnEntry key={turn.id} turn={turn} t={t} showSentContext={showSentContext} />
        ) : (
          <AssistantTurnEntry key={turn.id} turn={turn} t={t} speech={speech} />
        ),
      )}
    </div>
  );
}

// Fixed slots keyed by position: screen labels can repeat, so they cannot serve as keys.
const SUGGESTION_SLOT_KEYS = ["first", "second", "third"] as const;

export function SuggestionList({
  suggestions,
  t,
  onPick,
  disabled = false,
}: {
  readonly suggestions: readonly AgentSuggestion[];
  readonly t: Translate;
  readonly onPick: (text: string) => void;
  readonly disabled?: boolean;
}) {
  const { Button } = usePrimitives();
  const generic = genericSuggestion(t);
  const shown = suggestions.slice(0, SUGGESTION_SLOT_KEYS.length);
  // A free slot offers the generic question once; repeating the same chip adds nothing.
  if (shown.length < SUGGESTION_SLOT_KEYS.length && !shown.some((s) => s.label === generic.label)) {
    shown.push(generic);
  }
  return (
    <ul className="flex flex-wrap gap-2">
      {shown.map((suggestion, index) => (
        <li key={SUGGESTION_SLOT_KEYS[index]}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="rounded-full"
            disabled={disabled}
            onClick={() => onPick(suggestion.prompt)}
            testId={`ai-agent-suggestion-${index}`}
          >
            {suggestion.label}
          </Button>
        </li>
      ))}
    </ul>
  );
}
