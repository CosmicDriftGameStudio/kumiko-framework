// Notification type column. Types are QNs like `<scope>:notify:<name>`; the
// translation key is `<scope>.notification.<name>`, registered by the app that
// owns the notification (bundled features register none). Falls back to the short
// name, or to the raw value for any other format.

import { type ColumnRendererProps, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { translateOrRaw } from "../../shared/web/index.ts";

const NOTIFICATION_QN_PATTERN = /^([^:]+):notify:(.+)$/;

export function DeliveryTypeCell({ row }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  const type = typeof row["type"] === "string" ? row["type"] : "";
  // The query resolves the catalog name in the caller's language; the QN fallback keeps rows from older answers readable.
  const label = row["typeLabel"];
  if (typeof label === "string" && label !== "") return label;
  const match = NOTIFICATION_QN_PATTERN.exec(type);
  if (!match) return type;
  const [, scope, name] = match;
  return translateOrRaw(t, `${scope}.notification.${name}`, name ?? type);
}
