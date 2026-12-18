// Error column. The log only carries fixed codes (`DeliveryErrorCode`); `http_<status>`
// takes the status as a parameter, anything unknown shows as the raw value.

import { type ColumnRendererProps, useLocale, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { HTTP_ERROR_CODE_PATTERN } from "@cosmicdrift/kumiko-types/handlers";
import { collectedWhenText } from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { ReactNode } from "react";
import { translateOrRaw } from "../../shared/web/index.ts";
import { collectedIntoOf } from "./delivery-status-cell.tsx";

export function DeliveryErrorCell({ row }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const error = row["error"];
  if (typeof error !== "string" || error === "") return collectedCountText(row, t);
  const http = HTTP_ERROR_CODE_PATTERN.exec(error);
  if (http) return t("delivery.error.http", { status: http[1] });
  // A push without an address means no device is signed in, not a missing address.
  if (error === "no_address" && row["channel"] === "push") return t("delivery.error.noDevice");
  if (error === "collected") {
    const nextAt = row["collectedNextAt"];
    const timeZone = row["collectedTimeZone"];
    const when =
      typeof nextAt === "string" && typeof timeZone === "string"
        ? collectedWhenText(nextAt, Temporal.Now.instant(), locale, t, timeZone)
        : "";
    if (when !== "") return t("delivery.error.collectedAt", { when });
  }
  if (error === "collected_into") {
    const timeZone = row["collectedTimeZone"];
    const when = collectedWhenText(
      collectedIntoOf(row)?.createdAt ?? null,
      Temporal.Now.instant(),
      locale,
      t,
      typeof timeZone === "string" ? timeZone : undefined,
    );
    return t("delivery.error.collected_into", { when });
  }
  return translateOrRaw(t, `delivery.error.${error}`, error);
}

// A collected mail without an error says how many notifications it holds.
function collectedCountText(
  row: ColumnRendererProps["row"],
  t: ReturnType<typeof useTranslation>,
): ReactNode {
  const count = row["collectedCount"];
  if (typeof count !== "number" || count < 1) return null;
  return count === 1
    ? t("delivery.log.collectedCountOne")
    : t("delivery.log.collectedCountMany", { count });
}
