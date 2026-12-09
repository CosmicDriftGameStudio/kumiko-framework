import type { DashboardStatPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import type { DashboardTextFormats } from "../app/dashboard-text.ts";
import { formatMoney } from "../headless/format/money.ts";
import {
  cachedDateTimeFormat,
  cachedNumberFormat,
} from "../headless/format/number-format-cache.ts";
import { useRelativeTimeFormatter } from "../hooks/relative-time.ts";
import { useLocale } from "../i18n.tsx";

export type NativeDashboardFormats = DashboardTextFormats & {
  readonly formatStatValue: (
    value: number,
    valueFormat: DashboardStatPanel["valueFormat"],
  ) => string;
  readonly formatClock: (atMs: number) => string;
};

export function useNativeDashboardFormats(): NativeDashboardFormats {
  const resolver = useLocale();
  const locale = resolver.locale();
  const timeZone = resolver.timeZone();
  const formatRelative = useRelativeTimeFormatter(locale);
  const number = cachedNumberFormat(locale, { maximumFractionDigits: 1 });
  const medium = cachedDateTimeFormat(locale, { dateStyle: "medium", timeZone });
  const clock = cachedDateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone });
  const formatMinor = (amountMinor: number, currency: string): string =>
    formatMoney(amountMinor, currency, { locale });
  return {
    formatMinor,
    formatMedium: (atMs) => medium.format(atMs),
    formatRelative,
    formatClock: (atMs) => clock.format(atMs),
    formatStatValue: (value, valueFormat) => {
      if (valueFormat?.kind === "relativeTime") return formatRelative(value);
      if (valueFormat?.kind === "currency") {
        return formatMoney(value, valueFormat.currency, {
          locale,
          ...(valueFormat.fractionDigits !== undefined && {
            minimumFractionDigits: valueFormat.fractionDigits,
            maximumFractionDigits: valueFormat.fractionDigits,
          }),
        });
      }
      return number.format(value);
    },
  };
}
