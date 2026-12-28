import { useAgentContextFocus } from "@cosmicdrift/kumiko-ai-agent/web";
import { useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { FEATURE_NAME } from "../constants.ts";
import { type OpenWorkOrder, useOpenWorkOrder } from "./use-open-work-order.ts";

const MAX_CHIPS = 3;

function chipKeysOf(order: OpenWorkOrder): readonly string[] {
  const keys = [
    ...(order.canStart ? ["start"] : []),
    ...(order.canComplete ? ["complete", "report"] : []),
    ...(order.notesCount > 0 ? ["summarize"] : []),
    "parts",
  ];
  return keys.slice(0, MAX_CHIPS);
}

export function AgentRouteFocus(): ReactNode {
  const order = useOpenWorkOrder();
  const t = useTranslation();
  useAgentContextFocus(
    order === null
      ? null
      : {
          entityName: "work-order",
          recordId: order.id,
          label: `${order.number} · ${order.title}`,
          suggestions: chipKeysOf(order).map((key) => {
            const label = t(`${FEATURE_NAME}:chip.${key}`);
            return { label, prompt: `${label} (${order.number})` };
          }),
        },
  );
  return null;
}
