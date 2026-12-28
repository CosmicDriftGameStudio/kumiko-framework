import type { WorkOrderPriority, WorkOrderStatus } from "./constants.ts";

export type RowTone = "ok" | "warn" | "bad" | "critical" | "accent" | "neutral";
export type BadgeTone = "negative" | "warn" | "neutral" | "positive";

export type Localized = { readonly en: string; readonly de: string };

export const localized = (locale: string, text: Localized): string =>
  locale.toLowerCase().startsWith("de") ? text.de : text.en;

export type WorkOrderFacts = {
  readonly number: string;
  readonly customer: string;
  readonly status: WorkOrderStatus;
  readonly priority: WorkOrderPriority;
  readonly scheduledDate: Temporal.PlainDate;
};

export type NextAction = {
  readonly tone: RowTone;
  readonly badgeTone: BadgeTone;
  readonly badge: string;
  readonly sentence: string;
  readonly due: string;
  readonly short: string;
  readonly why: string;
  readonly whyTitle: string;
  readonly canStart: boolean;
  readonly canComplete: boolean;
};

export const STATUS_LABELS: Record<WorkOrderStatus, Localized> = {
  scheduled: { en: "Scheduled", de: "Geplant" },
  "in-progress": { en: "In progress", de: "In Arbeit" },
  "waiting-for-parts": { en: "Waiting for parts", de: "Wartet auf Teile" },
  done: { en: "Done", de: "Erledigt" },
};

export const PRIORITY_LABELS: Record<WorkOrderPriority, Localized> = {
  low: { en: "Low", de: "Niedrig" },
  normal: { en: "Normal", de: "Normal" },
  high: { en: "High", de: "Hoch" },
};

export const statusLabel = (locale: string, status: WorkOrderStatus): string =>
  localized(locale, STATUS_LABELS[status]);

export function formatDay(locale: string, day: Temporal.PlainDate): string {
  return day.toLocaleString(locale, { weekday: "short", day: "numeric", month: "short" });
}

function daysLate(today: Temporal.PlainDate, scheduled: Temporal.PlainDate): number {
  return Math.max(0, scheduled.until(today, { largestUnit: "day" }).days);
}

export function nextAction(
  locale: string,
  facts: WorkOrderFacts,
  today: Temporal.PlainDate,
): NextAction {
  const t = (text: Localized) => localized(locale, text);
  const late = daysLate(today, facts.scheduledDate);
  const lateText = t({
    en: late === 1 ? "1 day overdue" : `${late} days overdue`,
    de: late === 1 ? "1 Tag überfällig" : `${late} Tage überfällig`,
  });
  const overdueTone: RowTone = facts.priority === "high" ? "critical" : "bad";
  const base = {
    badge: statusLabel(locale, facts.status),
    why: "",
    whyTitle: "",
    canStart: false,
    canComplete: false,
  };

  if (facts.status === "done") {
    return {
      ...base,
      tone: "ok",
      badgeTone: "positive",
      sentence: "",
      due: "",
      short: "",
    };
  }

  if (facts.status === "waiting-for-parts") {
    return {
      ...base,
      tone: late > 0 ? overdueTone : "warn",
      badgeTone: late > 0 ? "negative" : "warn",
      sentence: t({ en: "Check when the parts arrive", de: "Lieferzeit der Teile prüfen" }),
      due: late > 0 ? lateText : t({ en: "before the next visit", de: "vor dem nächsten Termin" }),
      short: late > 0 ? lateText : formatDay(locale, facts.scheduledDate),
      why: t({
        en: "The job stopped because a part is missing.\nThe customer expects a new date.",
        de: "Der Auftrag steht, weil ein Teil fehlt.\nDer Kunde erwartet einen neuen Termin.",
      }),
      whyTitle: t({ en: "Waiting for parts.", de: "Wartet auf Teile." }),
      canStart: true,
    };
  }

  if (facts.status === "in-progress") {
    return {
      ...base,
      tone: late > 0 ? overdueTone : "accent",
      badgeTone: late > 0 ? "negative" : "neutral",
      sentence: t({
        en: "Finish the job and write the report",
        de: "Auftrag abschließen und Bericht schreiben",
      }),
      due: late > 0 ? lateText : t({ en: "today", de: "heute" }),
      short: late > 0 ? lateText : t({ en: "today", de: "heute" }),
      canComplete: true,
    };
  }

  if (late > 0) {
    return {
      ...base,
      tone: overdueTone,
      badgeTone: "negative",
      sentence: t({ en: "Start the overdue job", de: "Überfälligen Auftrag starten" }),
      due: lateText,
      short: lateText,
      why: t({
        en: `${facts.customer} has waited since ${formatDay(locale, facts.scheduledDate)}.\nHigh priority jobs come first.`,
        de: `Seit ${formatDay(locale, facts.scheduledDate)} wartet ${facts.customer}.\nHoch priorisierte Aufträge kommen zuerst.`,
      }),
      whyTitle: t({ en: "Job overdue.", de: "Auftrag überfällig." }),
      canStart: true,
    };
  }

  if (late === 0 && facts.scheduledDate.equals(today)) {
    return {
      ...base,
      tone: "warn",
      badgeTone: "warn",
      sentence: t({ en: "Start today's job", de: "Heutigen Auftrag starten" }),
      due: t({ en: "today", de: "heute" }),
      short: t({ en: "today", de: "heute" }),
      canStart: true,
    };
  }

  return {
    ...base,
    tone: "neutral",
    badgeTone: "neutral",
    sentence: t({
      en: `Planned for ${formatDay(locale, facts.scheduledDate)}`,
      de: `Geplant für ${formatDay(locale, facts.scheduledDate)}`,
    }),
    due: formatDay(locale, facts.scheduledDate),
    short: formatDay(locale, facts.scheduledDate),
    canStart: true,
  };
}
