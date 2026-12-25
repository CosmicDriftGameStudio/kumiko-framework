import {
  useLocale,
  useMutation,
  usePrimitives,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import { useState } from "react";
import { REOPEN_QN } from "../constants.ts";
import type { ReopenResult } from "../feature.ts";
import type { ApprovalBlock } from "../lib/preview-rows.ts";
import { agentErrorText } from "../lib/reset-date-param.ts";
import { useAgentState } from "./agent-provider.tsx";

function PreviewInvalidNotice({ turnId }: { readonly turnId: string }) {
  const t = useTranslation();
  return (
    <span
      className="text-sm text-status-bad"
      data-testid={`ai-agent-consequence-preview-invalid-${turnId}`}
    >
      {t("ai-agent:ui.previewInvalid")}
    </span>
  );
}

export function ApprovalBlockNotice({
  turnId,
  block,
}: {
  readonly turnId: string;
  readonly block: ApprovalBlock;
}) {
  return block === "preview" ? (
    <PreviewInvalidNotice turnId={turnId} />
  ) : (
    <NotesRecheckAction turnId={turnId} />
  );
}

// The app's notes could not be read: instead of approving, the user has the server read them again.
function NotesRecheckAction({ turnId }: { readonly turnId: string }) {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Button } = usePrimitives();
  const { conversationId, status, appendTurn } = useAgentState();
  const recheck = useMutation<ReopenResult>(REOPEN_QN);
  const [error, setError] = useState<DispatcherError | null>(null);
  const handleRecheck = async () => {
    setError(null);
    const result = await recheck.mutate({ conversationId, proposalTurnId: turnId, locale });
    if (result.isSuccess) appendTurn(result.data.turn);
    else setError(result.error);
  };
  return (
    <>
      <span
        className="text-sm text-status-bad"
        role="alert"
        data-testid={`ai-agent-proposal-notes-unavailable-${turnId}`}
      >
        {error === null ? t("ai-agent:ui.notesUnavailable") : agentErrorText(t, locale, error)}
      </span>
      <Button
        type="button"
        className="whitespace-nowrap"
        onClick={handleRecheck}
        disabled={recheck.pending || status === "streaming"}
        testId={`ai-agent-proposal-recheck-${turnId}`}
      >
        {t("ai-agent:ui.recheck")}
      </Button>
    </>
  );
}
