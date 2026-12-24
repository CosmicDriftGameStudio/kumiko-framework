// Column renderers of the audit log, registered via `auditClient()`'s `columnRenderers`
// (screens.ts references them by name). The list frame stays the generic projectionList.

import {
  type ColumnRendererProps,
  FileHistory,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { auditEntityLabel, isAuditEventAction } from "./audit-event-labels.ts";

export function AuditEventCell({ value, row }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  const rawType = typeof value === "string" ? value : "";
  const labelKey = row["eventLabelKey"];
  if (typeof labelKey === "string") return t(labelKey);
  const action = row["eventAction"];
  const entity = auditEntityLabel(t, row);
  if (!isAuditEventAction(action) || entity === null) return rawType;
  return t("audit.log.event", { entity, action: t(`audit.log.action.${action}`) });
}

export function AuditObjectCell({ row }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  return auditEntityLabel(t, row) ?? "";
}

/** "Invoice: Heating service 14"; only the kind when the record is gone or unreadable. */
export function AuditRecordCell({ row }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  const kind = auditEntityLabel(t, {
    aggregateType: row["recordEntityType"],
    entityNounKey: row["recordNounKey"],
  });
  const title = row["recordTitle"];
  return typeof title === "string" ? `${kind}: ${title}` : (kind ?? "");
}

/** Which file a purge removed, told by size, people and times; its name is gone with it. */
export function AuditPurgedFileCell({ value }: ColumnRendererProps): ReactNode {
  return isPurgedFile(value) ? <FileHistory file={value} /> : null;
}

function isPurgedFile(value: unknown): value is Parameters<typeof FileHistory>[0]["file"] {
  return typeof value === "object" && value !== null && "insertedAt" in value;
}
