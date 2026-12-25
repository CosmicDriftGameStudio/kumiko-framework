import { useAgentContextFocus } from "@cosmicdrift/kumiko-ai-agent/web";
import { useNav, useQuery, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { FEATURE_NAME, Qn } from "../constants.ts";
import { isTodayRoute, type OpenWorkOrder, useOpenWorkOrder } from "./use-open-work-order.ts";

const MAX_CHIPS = 3;
const TODAY_CHIP_KEYS = ["next-job", "open-jobs", "write-note"] as const;

type NextJob = { readonly id: string; readonly number: string; readonly title: string };

function chipKeysOf(order: OpenWorkOrder): readonly string[] {
  const keys = [
    ...(order.canStart ? ["start"] : []),
    ...(order.canComplete ? ["complete", "report"] : []),
    ...(order.notesCount > 0 ? ["summarize"] : []),
    "parts",
  ];
  return keys.slice(0, MAX_CHIPS);
}

// A focus needs a record, so on Today the most urgent job carries the day's own chips.
function useNextJob(): NextJob | null {
  const { route } = useNav();
  const onToday = isTodayRoute(route?.screenId);
  const { data } = useQuery<{ readonly rows: readonly NextJob[] }>(
    Qn.workOrderNow,
    {},
    { enabled: onToday },
  );
  return onToday ? (data?.rows[0] ?? null) : null;
}

export function AgentRouteFocus(): ReactNode {
  const order = useOpenWorkOrder();
  const nextJob = useNextJob();
  const t = useTranslation();
  const suggestionOf = (key: string): { readonly label: string; readonly prompt: string } => {
    const label = t(`${FEATURE_NAME}:chip.${key}`);
    return { label, prompt: label };
  };
  useAgentContextFocus(
    order !== null
      ? {
          entityName: "work-order",
          recordId: order.id,
          label: `${order.number} · ${order.title}`,
          suggestions: chipKeysOf(order).map((key) => {
            const { label } = suggestionOf(key);
            return { label, prompt: `${label} (${order.number})` };
          }),
        }
      : nextJob !== null
        ? {
            entityName: "work-order",
            recordId: nextJob.id,
            label: `${nextJob.number} · ${nextJob.title}`,
            suggestions: TODAY_CHIP_KEYS.map(suggestionOf),
          }
        : null,
  );
  return null;
}
