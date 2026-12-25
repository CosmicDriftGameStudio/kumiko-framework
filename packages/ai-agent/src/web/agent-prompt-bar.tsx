import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Icon } from "@cosmicdrift/kumiko-renderer/web";
import { useCallback, useId, useRef, useState } from "react";
import type { AgentSuggestion } from "../lib/agent-suggestion.ts";
import { AutoSendHint, VoiceProblemBadges } from "./agent-composer-status.tsx";
import { useAgentState } from "./agent-provider.tsx";
import { useTurnSendContext } from "./use-agent-context.ts";
import { useAgentPanelDictation } from "./use-agent-panel-dictation.ts";
import type { HandsFree } from "./use-hands-free.ts";

// The mic stays the primary-coloured affordance inside the field.
const KII_FIELD_CLASS =
  "[&_input]:h-10 [&_input]:rounded-[7px] [&_input]:border-[1.5px] [&_input]:border-border-strong [&_button]:text-primary";

export type AgentPromptBarProps = {
  readonly suggestions: readonly AgentSuggestion[];
  /** Ready text or an i18n key. */
  readonly placeholder: string;
};

/** Chips plus a free-text field for a screen slot: every send opens the assistant panel so the answer is visible. */
export function AgentPromptBar({ suggestions, placeholder }: AgentPromptBarProps) {
  const { Button, Field, Input } = usePrimitives();
  const t = useTranslation();
  const agent = useAgentState();
  const sendContext = useTurnSendContext();
  const [inputValue, setInputValue] = useState("");
  const inputId = useId();
  const handsFreeRef = useRef<HandsFree | null>(null);
  const { send, setOpen, status } = agent;

  const sendPrompt = useCallback(
    (prompt: string) => {
      // skip: a second send would abort the running turn
      if (status === "streaming") return;
      setOpen(true);
      void send(prompt, sendContext);
    },
    [send, setOpen, sendContext, status],
  );
  const handleSend = useCallback(() => {
    const prompt = inputValue.trim();
    if (prompt.length === 0 || status === "streaming") return;
    setInputValue("");
    sendPrompt(prompt);
  }, [inputValue, status, sendPrompt]);

  const dictation = useAgentPanelDictation(agent, setInputValue, handleSend, handsFreeRef);
  const recorder = dictation.dictation;

  return (
    <div className="flex w-full flex-col gap-2" data-testid="ai-agent-prompt-bar">
      <ul className="flex flex-wrap gap-2">
        {suggestions.map((suggestion, index) => (
          <li key={`${suggestion.label}:${suggestion.prompt}`}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ai-agent-chip h-[26px] px-2 text-[13px] font-medium text-foreground"
              disabled={status === "streaming"}
              onClick={() => sendPrompt(suggestion.prompt)}
              testId={`ai-agent-prompt-bar-chip-${index}`}
            >
              {suggestion.label}
            </Button>
          </li>
        ))}
      </ul>
      <div className={KII_FIELD_CLASS}>
        <Field id={inputId} label={t(placeholder)} hideLabel>
          <Input
            kind="text"
            id={inputId}
            name={inputId}
            value={inputValue}
            onChange={(value) => {
              dictation.cancelAutoSend();
              setInputValue(value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                handleSend();
              }
            }}
            placeholder={t(placeholder)}
            {...(dictation.voiceAvailable && {
              endAction: {
                icon: <Icon name={recorder.recording ? "circle-stop" : "mic"} />,
                ariaLabel: t("ai-agent:ui.voiceToggle"),
                pressed: recorder.recording,
                onClick: () => {
                  if (!recorder.pending) dictation.toggleDictation();
                },
              },
            })}
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        <AutoSendHint dictation={dictation} />
        <VoiceProblemBadges dictation={dictation} />
      </div>
    </div>
  );
}
