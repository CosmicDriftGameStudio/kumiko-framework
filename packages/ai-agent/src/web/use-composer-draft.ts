import { type Dispatch, type SetStateAction, useMemo, useState } from "react";
import type { AttachmentUploadState } from "../lib/attachment-state.ts";

export type ComposerDraft = {
  readonly inputValue: string;
  readonly setInputValue: Dispatch<SetStateAction<string>>;
  readonly attachments: readonly AttachmentUploadState[];
  readonly setAttachments: Dispatch<SetStateAction<readonly AttachmentUploadState[]>>;
};

/** Lives above the panel body so switching docked/floating or minimizing (which remounts the body) drops nothing the user typed or attached. */
export function useComposerDraft(conversationId: string): ComposerDraft {
  const [inputValue, setInputValue] = useState("");
  const [attachments, setAttachments] = useState<readonly AttachmentUploadState[]>([]);
  // Attachments are bound to one conversation; the typed text is not
  // and must survive a switch (also the async restore fallback) instead of vanishing silently.
  const [draftConversationId, setDraftConversationId] = useState(conversationId);
  if (draftConversationId !== conversationId) {
    setDraftConversationId(conversationId);
    setAttachments([]);
  }
  return useMemo(
    () => ({
      inputValue,
      setInputValue,
      attachments,
      setAttachments,
    }),
    [inputValue, attachments],
  );
}
