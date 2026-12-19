import {
  type CellEntry,
  type DeliveryMode,
  type DevicesData,
  formatDate,
  formatTime,
  isToday,
  leavesStrongerChoice,
  type PolicySetter,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { useLocale, useTranslation } from "../../index.ts";
import { latestTestOf } from "./model.ts";

type Translate = ReturnType<typeof useTranslation>;

function personOf(setter: PolicySetter | null): string | undefined {
  return setter?.kind === "person" ? setter.displayName : undefined;
}

/** When a test ran: the time of day while it is today's, else the date. */
export function testTimeText(at: string | null, t: Translate, locale: string): string {
  return isToday(at, Temporal.Now.instant())
    ? t("kumiko.native.notifications.todayAt", { time: formatTime(at, locale) })
    : formatDate(at, locale);
}

/** One line per administration with its value and, for a fixed default, who set it. */
export function differenceLinesOf(
  entries: readonly CellEntry[],
  label: (mode: DeliveryMode) => string,
  t: Translate,
): readonly string[] {
  return entries.map(({ tenant, state }) => {
    const params = { workspace: tenant.tenantName, mode: label(state.effective) };
    if (!state.locked) return t("delivery.settings.differLine", params);
    const person = personOf(state.lockedBy);
    return person === undefined
      ? t("delivery.settings.differLineFixed", params)
      : t("delivery.settings.differLineSetBy", { ...params, person });
  });
}

/** The value of one administration and, for a fixed default, who set it; the administration is named beside it. */
export function currentValueOf(
  state: CellEntry["state"],
  label: (mode: DeliveryMode) => string,
  t: Translate,
): string {
  const mode = label(state.effective);
  if (!state.locked) return mode;
  const person = personOf(state.lockedBy);
  return person === undefined
    ? t("kumiko.native.notifications.choice.nowFixed", { mode })
    : t("kumiko.native.notifications.choice.nowSetBy", { mode, person });
}

/** Who fixed the value when all administrations agree; with one administration also what happens when it is lifted. */
export function lockNoteOf(
  entries: readonly CellEntry[],
  label: (mode: DeliveryMode) => string,
  t: Translate,
): string | null {
  const locked = entries.filter((entry) => entry.state.locked);
  if (locked.length === 0) return null;
  const stronger = leavesStrongerChoice(entries) ? [t("delivery.settings.lockedUpwards")] : [];
  const [only] = entries;
  if (entries.length === 1 && only !== undefined) {
    const person = personOf(only.state.lockedBy);
    const who =
      only.state.lockedByYou === true
        ? t("delivery.settings.lockedByYou")
        : person === undefined
          ? t("delivery.settings.lockedRemoved")
          : t("delivery.settings.lockedBy", { person });
    return only.state.own === null || only.state.own === only.state.effective
      ? [who, ...stronger].join(" ")
      : [
          who,
          ...stronger,
          t("delivery.settings.lockedLifted", { mode: label(only.state.own) }),
        ].join(" ");
  }
  const lines = locked.map(({ tenant, state }) => {
    const person = personOf(state.lockedBy);
    return person === undefined
      ? t("delivery.settings.lockedLineFixed", { workspace: tenant.tenantName })
      : t("delivery.settings.lockedLine", { workspace: tenant.tenantName, person });
  });
  return [...lines, ...stronger].join("\n");
}

export function testResultOf(
  test: NonNullable<DevicesData["rows"][number]["lastTest"]>,
  t: Translate,
): string {
  if (test.answer === "rang") return t("channel-push.devices.testRang");
  if (test.answer === "silent") return t("channel-push.devices.testSilent");
  if (test.answer === "nothing") return t("channel-push.devices.testNothing");
  if (test.outcome === "rejected") return t("channel-push.devices.testRejected");
  if (test.outcome === "too_late") return t("channel-push.devices.testTooLate");
  return t("channel-push.devices.testOpen");
}

/** "A, B and C" from a translation; Intl.ListFormat is missing in Hermes (the phone apps' JS engine). */
export function useNameList(): (names: readonly string[]) => string {
  const t = useTranslation();
  return (names) => {
    const last = names.at(-1);
    if (last === undefined || names.length === 1) return last ?? "";
    return t("kumiko.native.notifications.list.and", { head: names.slice(0, -1).join(", "), last });
  };
}

export function useDeviceName(): (row: {
  readonly name: string | null;
  readonly kind: "phone_or_tablet" | "browser";
}) => string {
  const t = useTranslation();
  return (row) => {
    if (row.name !== null && row.name !== "") return row.name;
    return row.kind === "browser"
      ? t("channel-push.devices.unnamedBrowser")
      : t("channel-push.devices.unnamedPhone");
  };
}

function lastTestKeyOf(test: NonNullable<DevicesData["rows"][number]["lastTest"]>): string {
  if (test.answer !== null) return test.answer;
  if (test.outcome === "rejected" || test.outcome === "too_late") return test.outcome;
  return "open";
}

/** The "Testalarm" row: what it does, or the outcome of the last test with the device it ran on. */
export function useTestRowText(
  devices: DevicesData | null,
  hasAlarm: boolean,
): { readonly title: string; readonly description: string | undefined } {
  const t = useTranslation();
  const locale = useLocale().locale();
  const nameOf = useDeviceName();
  const title = t(`kumiko.native.notifications.testRow.${hasAlarm ? "alarm" : "notice"}.title`);
  const latest = devices === null ? undefined : latestTestOf(devices.rows);
  if (latest?.lastTest === undefined || latest.lastTest === null) {
    return {
      title,
      description: hasAlarm ? t("kumiko.native.notifications.testRow.alarm.hint") : undefined,
    };
  }
  const at = latest.lastTest.at;
  const when = testTimeText(at, t, locale);
  return {
    title,
    description: t(`kumiko.native.notifications.testRow.last.${lastTestKeyOf(latest.lastTest)}`, {
      when,
      device: nameOf(latest),
    }),
  };
}
