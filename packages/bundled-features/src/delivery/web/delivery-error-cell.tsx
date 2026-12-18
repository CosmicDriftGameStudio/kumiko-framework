// Error column. The log only carries fixed codes (`DeliveryErrorCode`); `http_<status>`
// takes the status as a parameter, anything unknown shows as the raw value.

import { type ColumnRendererProps, useLocale, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { HTTP_ERROR_CODE_PATTERN } from "@cosmicdrift/kumiko-types/handlers";
import { formatTime } from "@cosmicdrift/kumiko-types/notification-settings";
import type { ReactNode } from "react";
import { translateOrRaw } from "../../shared/web/index.ts";
import { collectedIntoOf } from "./delivery-status-cell.tsx";

export function DeliveryErrorCell({ row }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const error = row["error"];
  if (typeof error !== "string" || error === "") return null;
  const http = HTTP_ERROR_CODE_PATTERN.exec(error);
  if (http) return t("delivery.error.http", { status: http[1] });
  // A push without an address means no device is signed in, not a missing address.
  if (error === "no_address" && row["channel"] === "push") return t("delivery.error.noDevice");
  if (error === "collected_into") {
    return t("delivery.error.collected_into", {
      time: formatTime(collectedIntoOf(row)?.createdAt ?? null, locale),
    });
  }
  return translateOrRaw(t, `delivery.error.${error}`, error);
}
