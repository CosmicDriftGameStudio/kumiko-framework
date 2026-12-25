import { useQuery } from "@cosmicdrift/kumiko-renderer";
import { type KeyboardEvent, useEffect, useState } from "react";
import { SLASH_COMMANDS_QN } from "../constants.ts";
import {
  isComposingArgument,
  matchingSlashCommands,
  slashCommandQuery,
} from "../lib/slash-command-match.ts";
import type { Translate } from "../lib/translate.ts";
import type { AvailableSlashCommand, SlashCommandsResult } from "../slash-command-types.ts";
import { useAgentClientTools } from "./client-tools.ts";
import { listenOnWindows } from "./owner-windows.ts";
import type { ComposerDraft } from "./use-composer-draft.ts";

export const MESSAGE_INPUT_ID = "ai-agent-message";

export type SlashCommandMenu = {
  readonly open: boolean;
  readonly matches: readonly AvailableSlashCommand[];
  readonly activeIndex: number;
  /** `ownerDocument` is the document showing the menu, which differs from the page's in Picture-in-Picture. */
  readonly run: (command: AvailableSlashCommand, ownerDocument: Document) => void;
  /** Typing reopens a list closed with Escape, also when the same draft comes back. */
  readonly handleInputChange: () => void;
  /** True when the key belonged to the open menu; the input must then skip its own handling. */
  readonly handleKeyDown: (event: KeyboardEvent<HTMLElement>) => boolean;
};

function isMessageInput(target: EventTarget | null): boolean {
  return target !== null && "id" in target && target.id === MESSAGE_INPUT_ID;
}

export function useSlashCommandMenu(draft: ComposerDraft, t: Translate): SlashCommandMenu {
  const result = useQuery<SlashCommandsResult>(SLASH_COMMANDS_QN, {});
  const commands = result.data?.commands ?? [];
  const tools = useAgentClientTools();
  const [selection, setSelection] = useState<{ readonly query?: string; readonly index: number }>({
    index: 0,
  });
  const [dismissedDraft, setDismissedDraft] = useState<string | null>(null);

  const inputValue = draft.inputValue;
  const query = slashCommandQuery(inputValue);
  const matches = query === undefined ? [] : matchingSlashCommands(commands, query, t);
  const composing = query !== undefined && isComposingArgument(commands, query, t);
  const open = matches.length > 0 && !composing && dismissedDraft !== inputValue;
  const activeIndex =
    selection.query === query ? Math.min(selection.index, Math.max(matches.length - 1, 0)) : 0;

  // biome-ignore lint/plugin: DOM integration: window capture runs before the docked drawer's dismiss layer, so Escape closes the list, not the panel
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && isMessageInput(event.target)) {
        event.stopPropagation();
        event.preventDefault();
        setDismissedDraft(inputValue);
      }
    };
    return open ? listenOnWindows([window], "keydown", onKeyDown, true) : undefined;
  }, [open, inputValue]);

  const run = (command: AvailableSlashCommand, ownerDocument: Document): void => {
    const { target } = command;
    if (target.kind === "compose") {
      draft.setInputValue(`/${t(command.label)} `);
      ownerDocument.getElementById(MESSAGE_INPUT_ID)?.focus();
      return;
    }
    if (target.kind === "open_form") {
      tools.openForm(target.screenId, target.prefill ?? {});
    } else {
      tools.openScreen(
        target.entityId === undefined
          ? { screenId: target.screenId }
          : { screenId: target.screenId, entityId: target.entityId },
        target.params,
      );
    }
    draft.setInputValue("");
  };

  const moveSelection = (step: number): void => {
    setSelection({ query, index: (activeIndex + step + matches.length) % matches.length });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>): boolean => {
    if (!open || event.nativeEvent.isComposing) return false;
    if (event.key === "ArrowDown") moveSelection(1);
    else if (event.key === "ArrowUp") moveSelection(-1);
    else if (event.key === "Escape") setDismissedDraft(inputValue);
    else if (event.key === "Enter" && !event.shiftKey) {
      const command = matches[activeIndex];
      if (command !== undefined) run(command, event.currentTarget.ownerDocument);
    } else return false;
    event.preventDefault();
    return true;
  };

  return {
    open,
    matches,
    activeIndex,
    run,
    handleInputChange: () => setDismissedDraft(null),
    handleKeyDown,
  };
}
