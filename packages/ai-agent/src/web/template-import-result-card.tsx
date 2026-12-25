import { usePrimitives, useQuery, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { useCallback, useState } from "react";
import { stripDisplayControlChars } from "../label.ts";
import {
  type AgentImage,
  firstImageOf,
  type ImportResult,
  importResultOf,
  templateDraftOf,
} from "../lib/template-import-result.ts";
import { TemplateImportDraftQueries, TemplateImportQueries } from "../template-import/constants.ts";
import type { ToolTurnPayload } from "../types.ts";
import { BOARD_PRIMARY_BUTTON_CLASS } from "./agent-presentation.tsx";
import { useAgentState } from "./agent-provider.tsx";
import { useTurnSendContext } from "./use-agent-context.ts";

export function isTemplateImportResultTurn(payload: ToolTurnPayload): boolean {
  return payload.ok && payload.handlerQn === TemplateImportQueries.importResult;
}

type ImageState = {
  readonly loading: boolean;
  readonly failed: boolean;
  readonly image: AgentImage | undefined;
};

function useOriginalPage(attachmentId: string): ImageState {
  const pages = useQuery(TemplateImportQueries.attachmentPreview, { attachment: attachmentId });
  const image = firstImageOf(pages.data);
  return {
    loading: pages.loading,
    failed: pages.error !== null || (!pages.loading && image === undefined),
    image,
  };
}

function useDraftPage(templateId: string): ImageState {
  const template = useQuery(TemplateImportDraftQueries.findTemplate, { id: templateId });
  const draft = templateDraftOf(template.data);
  const preview = useQuery(TemplateImportDraftQueries.previewPng, draft ?? {}, {
    enabled: draft !== null,
  });
  const image = firstImageOf(preview.data);
  const templateFailed = template.error !== null || (!template.loading && draft === null);
  return {
    loading: template.loading || (draft !== null && preview.loading),
    failed:
      templateFailed ||
      preview.error !== null ||
      (draft !== null && !preview.loading && image === undefined),
    image,
  };
}

function PageColumn({
  title,
  state,
  testId,
}: {
  readonly title: string;
  readonly state: ImageState;
  readonly testId: string;
}) {
  const t = useTranslation();
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1" data-testid={testId}>
      <div className="text-xs font-semibold text-muted-foreground">{title}</div>
      {state.image !== undefined ? (
        <img
          src={`data:${state.image.mimeType};base64,${state.image.data}`}
          alt={title}
          className="w-full rounded border border-border"
        />
      ) : state.failed ? (
        <div className="text-xs text-status-bad">{t("ai-agent:ui.templateImportFailed")}</div>
      ) : (
        <div className="text-xs text-muted-foreground">
          {t("ai-agent:ui.templateImportLoading")}
        </div>
      )}
    </div>
  );
}

function PreviewColumns({
  attachmentId,
  templateId,
}: {
  readonly attachmentId: string;
  readonly templateId: string;
}) {
  const t = useTranslation();
  const original = useOriginalPage(attachmentId);
  const draft = useDraftPage(templateId);
  return (
    <div className="flex gap-3">
      <PageColumn
        title={t("ai-agent:ui.templateImportOriginal")}
        state={original}
        testId="ai-agent-template-import-original"
      />
      <PageColumn
        title={t("ai-agent:ui.templateImportDraft")}
        state={draft}
        testId="ai-agent-template-import-draft"
      />
    </div>
  );
}

function LineList({
  title,
  lines,
  testId,
}: {
  readonly title: string;
  readonly lines: readonly string[];
  readonly testId: string;
}) {
  const shown = [...new Set(lines.map(stripDisplayControlChars))].filter((line) => line.length > 0);
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      <div className="text-xs font-semibold text-muted-foreground">{title}</div>
      <ul className="list-disc pl-5 text-sm">
        {shown.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

export function TemplateImportResultView({ payload }: { readonly payload: ToolTurnPayload }) {
  const result = importResultOf(payload.data);
  if (result === null) return null;
  return <ResultCardBody toolCallId={payload.toolCallId} result={result} />;
}

function ResultCardBody({
  toolCallId,
  result,
}: {
  readonly toolCallId: string;
  readonly result: ImportResult;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const { send, status } = useAgentState();
  const sendContext = useTurnSendContext();
  const [previewRequested, setPreviewRequested] = useState(false);
  const loadPreview = useCallback(() => setPreviewRequested(true), []);
  const applyToMore = useCallback(() => {
    void send(t("ai-agent:ui.templateImportApplyPrompt"), sendContext);
  }, [send, t, sendContext]);

  return (
    <div
      data-testid={`ai-agent-template-import-result-${toolCallId}`}
      className="flex flex-col gap-3 text-sm"
    >
      {previewRequested ? (
        <PreviewColumns attachmentId={result.attachmentId} templateId={result.templateId} />
      ) : (
        <div>
          <Button
            type="button"
            variant="secondary"
            onClick={loadPreview}
            testId="ai-agent-template-import-load-preview"
          >
            {t("ai-agent:ui.templateImportLoadPreview")}
          </Button>
        </div>
      )}
      <LineList
        title={t("ai-agent:ui.templateImportKept")}
        lines={result.keptAsFixedText}
        testId="ai-agent-template-import-kept"
      />
      <LineList
        title={t("ai-agent:ui.templateImportNotReproducible")}
        lines={result.notReproducible}
        testId="ai-agent-template-import-not-reproducible"
      />
      <div>
        <Button
          type="button"
          variant="primary"
          className={BOARD_PRIMARY_BUTTON_CLASS}
          disabled={status === "streaming"}
          onClick={applyToMore}
          testId="ai-agent-template-import-apply"
        >
          {t("ai-agent:ui.templateImportApply")}
        </Button>
      </div>
    </div>
  );
}
