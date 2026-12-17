// Column-renderer for the delivery-log screen's status column, registered
// via `deliveryClient()`'s `columnRenderers` map (screen.columns[].renderer
// in feature.ts). The list frame itself is the generic declarative
// projectionList renderer — only this one cell stays TSX.

import { type ColumnRendererProps, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { StatusBadge, type StatusTone } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import { translateOrRaw } from "../../shared/web/index.ts";
import { DeliveryStatus } from "./public-names.ts";

const BOUNCE_ERRORS: ReadonlySet<string> = new Set([
  "undeliverable",
  "mailbox_full",
  "marked_as_spam",
]);

type StatusWord = "delivered" | "sent" | "queued" | "held" | "undeliverable" | "skipped" | "failed";

const WORD_TONE: Readonly<Record<StatusWord, StatusTone>> = {
  delivered: "ok",
  sent: "muted",
  queued: "muted",
  held: "warn",
  undeliverable: "bad",
  skipped: "muted",
  failed: "bad",
};

// One plain word per attempt: the provider confirmation and the error decide, not only the status column.
export function statusWordOf(row: Readonly<Record<string, unknown>>): StatusWord | undefined {
  const error = typeof row["error"] === "string" ? row["error"] : "";
  switch (row["status"]) {
    case DeliveryStatus.sent:
      return row["confirmed"] === true ? "delivered" : "sent";
    case DeliveryStatus.queued:
      return error === "held" ? "held" : "queued";
    case DeliveryStatus.skipped:
      return error === "held" ? "held" : "skipped";
    case DeliveryStatus.failed:
      return row["confirmed"] === true || BOUNCE_ERRORS.has(error) ? "undeliverable" : "failed";
    default:
      return undefined;
  }
}

export function DeliveryStatusCell({ row }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  const word = statusWordOf(row);
  const raw = typeof row["status"] === "string" ? row["status"] : "";
  return (
    <StatusBadge tone={word ? WORD_TONE[word] : "muted"} testId="delivery-status-cell">
      {word ? translateOrRaw(t, `delivery.status.${word}`, raw) : raw}
    </StatusBadge>
  );
}
