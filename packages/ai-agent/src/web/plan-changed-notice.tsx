import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ToolTurnPayload, WrittenRecordKey } from "../types.ts";
import { useAgentClientTools } from "./client-tools.ts";

export function PlanChangedNotice({
  payload,
  handlerLabel,
  fallbackTarget,
}: {
  readonly payload: ToolTurnPayload;
  readonly handlerLabel: string;
  readonly fallbackTarget: WrittenRecordKey | undefined;
}) {
  const t = useTranslation();
  const { Banner, Button } = usePrimitives();
  const { navigate } = useAgentClientTools();
  const target = payload.writtenRecords?.[0] ?? fallbackTarget;

  return (
    <Banner
      variant="hint"
      title={t("ai-agent:ui.planChanged")}
      testId={`ai-agent-plan-changed-${payload.toolCallId}`}
      actions={
        target === undefined ? undefined : (
          <Button
            type="button"
            variant="link"
            onClick={() => navigate(target.entity, target.id)}
            testId={`ai-agent-plan-changed-open-${payload.toolCallId}`}
          >
            {t("ai-agent:ui.planChangedView")}
          </Button>
        )
      }
    >
      {payload.recordLabel ?? handlerLabel}
    </Banner>
  );
}
