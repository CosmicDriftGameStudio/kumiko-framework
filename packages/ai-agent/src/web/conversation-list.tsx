import {
  useLocale,
  useMutation,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { EmptyState, ErrorState } from "@cosmicdrift/kumiko-renderer/web";
import { useCallback, useMemo, useState } from "react";
import { CONVERSATION_LIST_QN, RENAME_CONVERSATION_QN } from "../constants.ts";
import { useAgentState } from "./agent-provider.tsx";

const CONVERSATION_LIST_LIMIT = 50;
const LIST_PAYLOAD = {
  sort: "lastActivityAt",
  sortDirection: "desc",
  limit: CONVERSATION_LIST_LIMIT,
} as const;

type ConversationListRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly title: string;
  readonly lastActivityAt: string;
};

export type ConversationListViewProps = {
  /** Called after a conversation was opened or a new one started, to leave the list view. */
  readonly onDone: () => void;
  /** The composer holds attachments that a conversation switch would drop. */
  readonly attachmentsAtRisk?: boolean;
  /** Opens with the confirmation for a new conversation; cancelling it leaves the list again. */
  readonly confirmNewOnOpen?: boolean;
};

type PendingSwitch =
  { readonly kind: "new" } | { readonly kind: "open"; readonly conversationId: string };

export function ConversationListView({
  onDone,
  attachmentsAtRisk = false,
  confirmNewOnOpen = false,
}: ConversationListViewProps) {
  const t = useTranslation();
  const { Button, Input, Field, Text } = usePrimitives();
  const locale = useLocale().locale();
  const { conversationId: activeId, openConversation, reset } = useAgentState();
  // Mounted only while the list is shown, so every opening fetches fresh.
  const list = useQuery<{ readonly rows: readonly ConversationListRow[] }>(
    CONVERSATION_LIST_QN,
    LIST_PAYLOAD,
  );
  const rename = useMutation(RENAME_CONVERSATION_QN);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [renameFailed, setRenameFailed] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<PendingSwitch | null>(
    confirmNewOnOpen ? { kind: "new" } : null,
  );
  const formatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }),
    [locale],
  );
  const rows = list.data?.rows ?? [];
  const { refetch } = list;

  const saveRename = useCallback(
    async (conversationId: string) => {
      const title = draftTitle.trim();
      if (title.length === 0) return;
      const result = await rename.mutate({ conversationId, title });
      if (!result.isSuccess) {
        setRenameFailed(true);
        return;
      }
      setRenameFailed(false);
      setRenamingId(null);
      await refetch();
    },
    [draftTitle, rename, refetch],
  );

  const performSwitch = (target: PendingSwitch) => {
    setPendingSwitch(null);
    if (target.kind === "new") reset();
    else openConversation(target.conversationId);
    onDone();
  };
  // Attachments are bound to their conversation and are dropped by a switch, so ask first.
  const requestSwitch = (target: PendingSwitch) => {
    if (attachmentsAtRisk) setPendingSwitch(target);
    else performSwitch(target);
  };

  return (
    <div className="flex flex-col gap-3 pb-3" data-testid="ai-agent-conversations-view">
      <div className="flex items-center justify-between">
        <Text>{t("ai-agent:ui.conversationsSection")}</Text>
        <Button
          type="button"
          variant="secondary"
          icon="plus"
          onClick={() => requestSwitch({ kind: "new" })}
          testId="ai-agent-conversation-new"
        >
          {t("ai-agent:ui.conversationNew")}
        </Button>
      </div>
      {pendingSwitch !== null ? (
        <div className="flex flex-col gap-2" role="alert" data-testid="ai-agent-switch-confirm">
          <Text>{t("ai-agent:ui.switchDiscardsAttachments")}</Text>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              onClick={() => performSwitch(pendingSwitch)}
              testId="ai-agent-switch-confirm-yes"
            >
              {t("ai-agent:ui.switchDiscardConfirm")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => (confirmNewOnOpen ? onDone() : setPendingSwitch(null))}
              testId="ai-agent-switch-confirm-cancel"
            >
              {t("ai-agent:ui.switchDiscardCancel")}
            </Button>
          </div>
        </div>
      ) : null}
      {list.error !== null ? (
        <ErrorState
          error={list.error}
          onRetry={() => void refetch()}
          testId="ai-agent-conversations-error"
        />
      ) : list.data !== null && rows.length === 0 ? (
        <EmptyState
          title={t("ai-agent:ui.conversationsEmptyTitle")}
          description={t("ai-agent:ui.conversationsEmptyDescription")}
          testId="ai-agent-conversations-empty"
        />
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map((row) => {
            const active = row.conversationId === activeId;
            const renaming = renamingId === row.conversationId;
            return (
              <li
                key={row.id}
                aria-current={active ? "true" : undefined}
                className={`flex items-center gap-2 rounded-md px-2 py-1 ${active ? "bg-muted" : ""}`}
              >
                {renaming ? (
                  // biome-ignore lint/plugin: inline rename row inside a list item; the Form primitive is a card with an action bar
                  <form
                    className="flex min-w-0 flex-1 items-center gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void saveRename(row.conversationId);
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <Field
                        id={`ai-agent-conversation-title-${row.id}`}
                        label={t("ai-agent:ui.conversationRename")}
                        hideLabel
                      >
                        <Input
                          kind="text"
                          id={`ai-agent-conversation-title-${row.id}`}
                          name={`ai-agent-conversation-title-${row.id}`}
                          value={draftTitle}
                          onChange={setDraftTitle}
                        />
                      </Field>
                    </div>
                    <Button
                      type="submit"
                      testId={`ai-agent-conversation-rename-save-${row.id}`}
                      disabled={draftTitle.trim().length === 0}
                    >
                      {t("ai-agent:ui.conversationRenameSave")}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setRenamingId(null);
                        setRenameFailed(false);
                      }}
                      testId={`ai-agent-conversation-rename-cancel-${row.id}`}
                    >
                      {t("ai-agent:ui.conversationRenameCancel")}
                    </Button>
                  </form>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="link"
                      className="min-w-0 flex-1 justify-start"
                      onClick={() =>
                        requestSwitch({ kind: "open", conversationId: row.conversationId })
                      }
                      testId={`ai-agent-conversation-open-${row.id}`}
                    >
                      <span className="flex min-w-0 flex-col items-start text-left">
                        <span className="w-full truncate">{row.title}</span>
                        <span className="text-xs text-muted-foreground">
                          {formatter.format(new Date(row.lastActivityAt))}
                        </span>
                      </span>
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      icon="pencil"
                      ariaLabel={t("ai-agent:ui.conversationRename")}
                      title={t("ai-agent:ui.conversationRename")}
                      onClick={() => {
                        setRenamingId(row.conversationId);
                        setDraftTitle(row.title);
                        setRenameFailed(false);
                      }}
                      testId={`ai-agent-conversation-rename-${row.id}`}
                    />
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {renameFailed ? (
        <Text testId="ai-agent-conversation-rename-error">
          {t("ai-agent:ui.conversationRenameFailed")}
        </Text>
      ) : null}
    </div>
  );
}
