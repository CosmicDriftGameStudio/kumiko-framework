// Error column. The log only carries fixed codes (`DeliveryErrorCode`); `http_<status>`
// takes the status as a parameter, anything unknown shows as the raw value.

import { type ColumnRendererProps, useLocale, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { HTTP_ERROR_CODE_PATTERN } from "@cosmicdrift/kumiko-types/handlers";
import { collectedWhenText } from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { ReactNode } from "react";
import { translateOrRaw } from "../../shared/web/index.ts";
import { type CollectedIntoRow, collectedIntoOf } from "./delivery-status-cell.tsx";
import { DeliveryStatus } from "./public-names.ts";

export function DeliveryErrorCell({ row }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const rowError = row["error"];
  if (typeof rowError !== "string" || rowError === "") return collectedCountText(row, t);
  const into = rowError === "collected_into" ? collectedIntoOf(row) : null;
  // The combined email may still wait or never have left: then its own reason is the true one.
  const error = into === null ? rowError : reasonOfCollectedMail(into);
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
  if (error === "collected_into") return collectedIntoText(row, into?.createdAt ?? null, locale, t);
  return translateOrRaw(t, `delivery.error.${error}`, error);
}

function collectedIntoText(
  row: Record<string, unknown>,
  createdAt: string | null,
  locale: string,
  t: ReturnType<typeof useTranslation>,
): string {
  const timeZone = row["collectedTimeZone"];
  const when = collectedWhenText(
    createdAt,
    Temporal.Now.instant(),
    locale,
    t,
    typeof timeZone === "string" ? timeZone : undefined,
  );
  return when !== ""
    ? t("delivery.error.collected_into", { when })
    : t("delivery.error.collected_into_unknown");
}

function reasonOfCollectedMail(into: CollectedIntoRow): string {
  if (into.status === DeliveryStatus.sent) return "collected_into";
  return into.error ?? (into.status === DeliveryStatus.queued ? "collected" : "collected_into");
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
