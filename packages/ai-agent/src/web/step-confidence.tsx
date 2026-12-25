import { useTranslation } from "@cosmicdrift/kumiko-renderer";
import { proposalFieldLabel } from "../lib/proposal-fields.ts";
import { type ConfidenceLevel, confidenceLevelOf } from "../lib/step-confidence-level.ts";
import type { ProposedToolCall } from "../types.ts";

const LEVEL_PRESENTATION: Readonly<
  Record<ConfidenceLevel, { readonly key: string; readonly tone: string }>
> = {
  high: { key: "ai-agent:ui.confidenceHigh", tone: "bg-status-ok-surface text-status-ok" },
  mid: { key: "ai-agent:ui.confidenceMid", tone: "bg-status-warn-surface text-status-warn" },
  low: { key: "ai-agent:ui.confidenceLow", tone: "bg-status-bad-surface text-status-bad" },
};

const LINE_CLASS = "max-w-[16rem] text-right text-xs text-muted-foreground";

/** Recognition traffic light of a step. A missing required field is always red; without a model value the step reads "please check". */
export function StepConfidence({ call }: { readonly call: ProposedToolCall }) {
  const t = useTranslation();
  const missing = call.missingRequired ?? [];
  const level = confidenceLevelOf(call);
  const { key, tone } = LEVEL_PRESENTATION[level];
  const fields = missing
    .map((field) => proposalFieldLabel(call.handlerQn, field, t, call.entity))
    .join(", ");
  return (
    <>
      <span
        className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium ${tone}`}
        data-confidence-level={level}
      >
        {t(key)}
      </span>
      {missing.length > 0 ? (
        <small className={LINE_CLASS} data-confidence-line="missing">
          {t("ai-agent:ui.confidenceMissing", { fields })}
        </small>
      ) : null}
      {level !== "high" && call.unsure !== undefined ? (
        <small className={LINE_CLASS} data-confidence-line="unsure">
          {call.unsure}
        </small>
      ) : null}
    </>
  );
}
