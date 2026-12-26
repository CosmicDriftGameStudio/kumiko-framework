// Column renderer for session devices, registered via `sessionsClient()`. Takes the server-made
// `deviceLabel` string, or the parsed `device` object for screens that bind that column.

import {
  type ColumnRendererProps,
  usePrimitives,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { formatDeviceLabel, parsedDeviceSchema } from "./user-agent.ts";

function deviceLabelOf(value: unknown): string | null {
  if (typeof value === "string") return value === "" ? null : value;
  const parsed = parsedDeviceSchema.safeParse(value);
  return parsed.success ? formatDeviceLabel(parsed.data) : null;
}

// Own component so plain rows need no primitives.
function ThisDeviceMark(): ReactNode {
  const t = useTranslation();
  const { StatusBadge } = usePrimitives();
  return <StatusBadge value={t("sessions.mine.current.thisDevice")} tone="ok" />;
}

export function SessionDeviceCell({ value, row }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  const named = deviceLabelOf(value);
  // The "my devices" query sends the key for a device nothing is known about.
  const label =
    named === null || named === "sessions.device.unknown" ? t("sessions.device.unknown") : named;
  const count = typeof row["sessionCount"] === "number" ? row["sessionCount"] : 1;
  if (row["current"] !== true && count < 2) return label;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {label}
      {count > 1 ? (
        <span className="text-muted-foreground">{t("sessions.mine.signIns", { count })}</span>
      ) : null}
      {/* Narrow layouts show the mark through the thisDevice column. */}
      {row["current"] === true ? (
        <span className="hidden sm:inline-flex">
          <ThisDeviceMark />
        </span>
      ) : null}
    </span>
  );
}
