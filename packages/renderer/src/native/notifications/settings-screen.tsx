import {
  type CellEntry,
  type CellView,
  collectedWhenText,
  type DeliveryMode,
  type DevicesData,
  earliestCollectedAt,
  entriesOf,
  hasChannel,
  hasMessagesThatWait,
  isInstantCategory,
  isOn,
  latestCollectedAt,
  MODE_LABEL_KEYS,
  type NotificationSettingsResult,
  type SettingsCategory,
  type TestAnswer,
  tenantsWithBlockedMail,
  viewOfCell,
  withOptimisticMode,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { Fragment, type ReactNode, useContext, useState } from "react";
import { ActivityIndicator, ScrollView } from "react-native";
import { dispatcherErrorText, useLocale, useNav, useQuery, useTranslation } from "../../index.ts";
import { NativeButton } from "../button.tsx";
import { Group, Row } from "../home-parts.tsx";
import { HasAlarmsContext, LockScreenNoteContext, useAppName } from "./app-name.tsx";
import { MailChoicePage } from "./mail-choice-page.tsx";
import {
  ANSWERS,
  CHANNEL_EMAIL,
  CHANNEL_PUSH,
  DELIVERY_QUERY_NOTIFICATION_SETTINGS,
  MY_DEVICES_SCREEN_ID,
  PUSH_QUERY_MY_DEVICES,
  phones,
  phonesWithoutAlarms,
  START_TEST_PARAM,
} from "./model.ts";
import {
  Note,
  platformOf,
  SubpageBackGuard,
  SwitchRow,
  useSubpageHeader,
  ValueText,
} from "./parts.tsx";
import { QuietHoursGroup } from "./quiet-hours-group.tsx";
import { cellKey, useSettingsSave } from "./settings-save.ts";
import { differenceLinesOf, lockNoteOf, useTestRowText } from "./settings-text.ts";
import { TestAlarmFlow } from "./test-flow.tsx";

type Page =
  | { readonly kind: "main" }
  | { readonly kind: "choice"; readonly category: string }
  | { readonly kind: "test"; readonly answered?: TestAnswer | undefined };

export function NotificationSettingsScreen({
  extraGroups,
}: {
  /** Groups the app appends below its own settings, e.g. "For the whole team". */
  readonly extraGroups?: ReactNode;
}): ReactNode {
  const t = useTranslation();
  const settings = useQuery<NotificationSettingsResult>(DELIVERY_QUERY_NOTIFICATION_SETTINGS, {});
  const devices = useQuery<DevicesData>(PUSH_QUERY_MY_DEVICES, {});
  if (settings.error !== null) {
    return (
      <ScrollView testID="notification-settings-error">
        <Note>{dispatcherErrorText(settings.error, t)}</Note>
        <NativeButton variant="secondary" onClick={() => void settings.refetch()}>
          {t("kumiko.native.notifications.retry")}
        </NativeButton>
      </ScrollView>
    );
  }
  if (settings.data === null) {
    return (
      <ActivityIndicator
        testID="notification-settings-loading"
        accessibilityLabel={t("kumiko.native.notifications.loading")}
      />
    );
  }
  return (
    <SettingsBody
      data={settings.data}
      devices={devices.data}
      refetch={settings.refetch}
      refetchDevices={devices.refetch}
      extraGroups={extraGroups}
    />
  );
}

function SettingsBody({
  data,
  devices,
  refetch,
  refetchDevices,
  extraGroups,
}: {
  readonly data: NotificationSettingsResult;
  readonly devices: DevicesData | null;
  readonly refetch: () => Promise<void>;
  readonly refetchDevices: () => Promise<void>;
  readonly extraGroups: ReactNode;
}): ReactNode {
  const t = useTranslation();
  const nav = useNav();
  const appName = useAppName();
  const hasAlarm = useContext(HasAlarmsContext);
  const testParam = nav.searchParams[START_TEST_PARAM];
  const answeredBefore = ANSWERS.find((answer) => answer === testParam);
  const [page, setPage] = useState<Page>(
    testParam === "1" || answeredBefore !== undefined
      ? { kind: "test", answered: answeredBefore }
      : { kind: "main" },
  );
  const [pending, setPending] = useState<Readonly<Record<string, DeliveryMode>>>({});
  const { tenants } = data;
  const choiceCategory =
    page.kind === "choice"
      ? data.categories.find((category) => category.category === page.category)
      : undefined;
  useSubpageHeader(
    page.kind === "test"
      ? t(`kumiko.native.notifications.testTitle.${hasAlarm ? "alarm" : "notice"}`)
      : choiceCategory === undefined
        ? undefined
        : t(choiceCategory.labelKey),
  );
  const save = useSettingsSave({ data, refetch, setPending });

  const cell = (category: SettingsCategory, channel: string) => {
    const key = cellKey(category.category, channel);
    const entries = withOptimisticMode(entriesOf(category, tenants, channel), pending[key]);
    return { entries, view: viewOfCell(entries), busy: pending[key] !== undefined };
  };

  if (page.kind === "test") {
    return (
      <>
        <SubpageBackGuard onBack={() => setPage({ kind: "main" })} />
        <TestAlarmFlow
          appName={appName}
          hasAlarm={hasAlarm}
          answered={page.answered}
          onDone={() => setPage({ kind: "main" })}
          onChanged={() => void refetchDevices()}
        />
      </>
    );
  }
  if (page.kind === "choice" && choiceCategory !== undefined) {
    return (
      <ChoiceRoute
        category={choiceCategory}
        cell={cell}
        collectedHours={data.collectedMail.hours}
        onBack={() => setPage({ kind: "main" })}
        onPick={(mode) => {
          void save(choiceCategory, CHANNEL_EMAIL, mode);
          setPage({ kind: "main" });
        }}
      />
    );
  }

  return (
    <MainPage
      data={data}
      devices={devices}
      hasAlarm={hasAlarm}
      cell={cell}
      save={save}
      refetch={refetch}
      extraGroups={extraGroups}
      openTest={() => setPage({ kind: "test" })}
      openChoice={(category) => setPage({ kind: "choice", category })}
    />
  );
}

type CellOf = (
  category: SettingsCategory,
  channel: string,
) => { readonly entries: readonly CellEntry[]; readonly view: CellView; readonly busy: boolean };
type Save = (category: SettingsCategory, channel: string, mode: DeliveryMode) => Promise<void>;

function PushSwitches({
  categories,
  hasAlarm,
  cell,
  save,
}: {
  readonly categories: readonly SettingsCategory[];
  readonly hasAlarm: boolean;
  readonly cell: CellOf;
  readonly save: Save;
}): ReactNode {
  const t = useTranslation();
  const onOffLabel = (mode: DeliveryMode): string =>
    t(isOn(mode) ? "delivery.settings.mode.on" : "delivery.settings.mode.off");
  return (
    <>
      {categories.map((category, index) => {
        const push = cell(category, CHANNEL_PUSH);
        const fixedOn = push.view.floor !== null && push.view.floor !== "never";
        return (
          <SwitchRow
            key={category.category}
            testID={`notification-${category.category}-push`}
            label={t(category.labelKey)}
            description={
              push.view.mode === null
                ? [
                    t("delivery.settings.differs"),
                    ...differenceLinesOf(push.entries, onOffLabel, t),
                  ].join("\n")
                : [
                    hasAlarm
                      ? `${t(category.rings ? "kumiko.native.notifications.rings" : "kumiko.native.notifications.quiet")} ${t(category.hintKey)}`
                      : t(category.hintKey),
                    lockNoteOf(push.entries, onOffLabel, t),
                  ]
                    .filter((line) => line !== null)
                    .join("\n")
            }
            value={fixedOn || isOn(push.view.mode)}
            disabled={push.busy || fixedOn}
            ruled={index > 0}
            onChange={(on) => void save(category, CHANNEL_PUSH, on ? "immediate" : "never")}
          />
        );
      })}
    </>
  );
}

function MailRows({
  data,
  mailChoices,
  switches,
  cell,
  save,
  openChoice,
}: {
  readonly data: NotificationSettingsResult;
  readonly mailChoices: readonly SettingsCategory[];
  readonly switches: readonly SettingsCategory[];
  readonly cell: CellOf;
  readonly save: Save;
  readonly openChoice: (category: string) => void;
}): ReactNode {
  const t = useTranslation();
  const modeLabel = (mode: DeliveryMode): string => t(MODE_LABEL_KEYS[mode]);
  const onOffLabel = (mode: DeliveryMode): string =>
    t(isOn(mode) ? "delivery.settings.mode.on" : "delivery.settings.mode.off");
  const isCollecting = (category: SettingsCategory): boolean =>
    cell(category, CHANNEL_EMAIL).entries.some((entry) => entry.state.effective === "collected");
  // The notes stand once, directly under the first category that is collected.
  const firstCollecting = mailChoices.find(isCollecting);
  return (
    <>
      {mailChoices.map((category, index) => {
        const mail = cell(category, CHANNEL_EMAIL);
        return (
          <Fragment key={category.category}>
            <Row
              testID={`notification-${category.category}-email`}
              label={t(category.labelKey)}
              trailing={
                <ValueText>
                  {mail.view.mode === null
                    ? t("delivery.settings.differs")
                    : modeLabel(mail.view.mode)}
                </ValueText>
              }
              ruled={index > 0}
              onPress={() => openChoice(category.category)}
            />
            {category === firstCollecting && <CollectedNotes data={data} />}
          </Fragment>
        );
      })}
      {switches.map((category, index) => {
        const mail = cell(category, CHANNEL_EMAIL);
        const fixedOn = mail.view.floor !== null && mail.view.floor !== "never";
        const description =
          mail.view.mode === null
            ? [
                t("delivery.settings.differs"),
                ...differenceLinesOf(mail.entries, onOffLabel, t),
              ].join("\n")
            : [
                category.kind === "marketing"
                  ? `${t("delivery.settings.marketingNote")} ${t(category.hintKey)}`
                  : t(category.hintKey),
                lockNoteOf(mail.entries, onOffLabel, t),
              ]
                .filter((line) => line !== null)
                .join("\n");
        return (
          <SwitchRow
            key={category.category}
            testID={`notification-${category.category}-email`}
            label={t(category.labelKey)}
            description={description}
            value={fixedOn || isOn(mail.view.mode)}
            disabled={mail.busy || fixedOn}
            ruled={mailChoices.length + index > 0}
            onChange={(on) => void save(category, CHANNEL_EMAIL, on ? "immediate" : "never")}
          />
        );
      })}
    </>
  );
}

function PushGroup({
  categories,
  devices,
  hasAlarm,
  cell,
  save,
  onTest,
}: {
  readonly categories: readonly SettingsCategory[];
  readonly devices: DevicesData | null;
  readonly hasAlarm: boolean;
  readonly cell: CellOf;
  readonly save: Save;
  readonly onTest: () => void;
}): ReactNode {
  const t = useTranslation();
  const nav = useNav();
  const testRow = useTestRowText(devices, hasAlarm);
  const phoneRows = devices === null ? [] : phones(devices.rows);
  const withoutAlarms = devices === null ? [] : phonesWithoutAlarms(devices.rows);
  return (
    <Group
      title={t(
        hasAlarm
          ? "kumiko.native.notifications.pushGroupAlarm"
          : "kumiko.native.notifications.pushGroup",
      )}
    >
      <PushSwitches categories={categories} hasAlarm={hasAlarm} cell={cell} save={save} />
      {devices === null || phoneRows.length === 0 ? null : (
        <Row
          testID="notification-devices-row"
          label={t("kumiko.native.notifications.devicesRow")}
          hint={
            withoutAlarms.length === 0
              ? undefined
              : t("kumiko.native.notifications.devicesHint", {
                  off: withoutAlarms.length,
                  total: phoneRows.length,
                  what: t(
                    hasAlarm
                      ? "kumiko.native.notifications.whatAlarms"
                      : "kumiko.native.notifications.whatNotices",
                  ),
                })
          }
          hintAttention
          ruled
          onPress={() => nav.navigate({ screenId: MY_DEVICES_SCREEN_ID })}
        />
      )}
      {devices === null ? null : (
        <Row
          testID="notification-test-row"
          label={testRow.title}
          hint={testRow.description}
          accent
          ruled
          chevron={false}
          onPress={() => onTest()}
        />
      )}
    </Group>
  );
}

function ChoiceRoute({
  category,
  cell,
  collectedHours,
  onBack,
  onPick,
}: {
  readonly category: SettingsCategory;
  readonly cell: CellOf;
  readonly collectedHours: readonly number[];
  readonly onBack: () => void;
  readonly onPick: (mode: DeliveryMode) => void;
}): ReactNode {
  const mail = cell(category, CHANNEL_EMAIL);
  const pushCell = hasChannel(category, CHANNEL_PUSH) ? cell(category, CHANNEL_PUSH) : undefined;
  return (
    <>
      <SubpageBackGuard onBack={() => onBack()} />
      <MailChoicePage
        category={category}
        entries={mail.entries}
        view={mail.view}
        pushState={
          pushCell === undefined
            ? "none"
            : pushCell.entries.every((entry) => entry.state.effective === "never")
              ? "off"
              : "on"
        }
        collectedHours={collectedHours}
        busy={mail.busy}
        onPick={onPick}
      />
    </>
  );
}

function MailBlockedNote({ data }: { readonly data: NotificationSettingsResult }): ReactNode {
  const t = useTranslation();
  const blocked = tenantsWithBlockedMail(data, data.tenants);
  if (blocked.length === 0) return null;
  return (
    <Note testID="notification-mail-blocked-note" attention>
      {data.tenants.length > 1
        ? t("delivery.settings.emailBlockedIn", {
            names: blocked.map((tenant) => tenant.tenantName).join(", "),
          })
        : t("delivery.settings.emailBlocked")}
    </Note>
  );
}

/** When the next collected mail goes out and when the last one went out: among the administrations that collect, in that administration's time zone. */
function CollectedNotes({ data }: { readonly data: NotificationSettingsResult }): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const now = Temporal.Now.instant();
  const next = earliestCollectedAt(data, data.tenants);
  const latest = latestCollectedAt(data, data.tenants);
  const last = collectedWhenText(latest?.lastAt ?? null, now, locale, t, latest?.timeZone);
  return (
    <>
      {next !== null && (
        <Note testID="notification-collected-next">
          {t("delivery.settings.collectedNext", {
            when: collectedWhenText(next.nextAt, now, locale, t, next.timeZone),
          })}
        </Note>
      )}
      {last !== "" && (
        <Note testID="notification-collected-last">
          {t("delivery.settings.collectedLast", { when: last })}
        </Note>
      )}
    </>
  );
}

// Without an alarm category the app has only notices, and it says once what this page is for.
function useIntroLines(data: NotificationSettingsResult, hasAlarm: boolean): readonly string[] {
  const t = useTranslation();
  const appName = useAppName() ?? t("kumiko.native.notifications.thisApp");
  const lines: string[] = [];
  if (!hasAlarm && data.categories.length > 0) {
    lines.push(t("kumiko.native.notifications.intro", { app: appName }));
  }
  const count = data.tenants.length;
  if (count === 2) lines.push(t("kumiko.native.notifications.scopeTwo"));
  if (count > 2) lines.push(t("kumiko.native.notifications.scopeMany", { count }));
  return lines;
}

function MainPage({
  data,
  devices,
  hasAlarm,
  cell,
  save,
  refetch,
  extraGroups,
  openTest,
  openChoice,
}: {
  readonly data: NotificationSettingsResult;
  readonly devices: DevicesData | null;
  readonly hasAlarm: boolean;
  readonly cell: CellOf;
  readonly save: Save;
  readonly refetch: () => Promise<void>;
  readonly extraGroups: ReactNode;
  readonly openTest: () => void;
  readonly openChoice: (category: string) => void;
}): ReactNode {
  const t = useTranslation();
  const lockScreenNote = useContext(LockScreenNoteContext);
  const introLines = useIntroLines(data, hasAlarm);
  const pushNote = hasAlarm
    ? t(`kumiko.native.notifications.alarmNote.${platformOf()}`)
    : lockScreenNote === undefined
      ? undefined
      : t(lockScreenNote);
  const instant = data.categories.filter(isInstantCategory);
  const pushCategories = instant.filter((category) => hasChannel(category, CHANNEL_PUSH));
  const mailChoices = instant.filter((category) => hasChannel(category, CHANNEL_EMAIL));
  const switches = data.categories.filter((category) => !isInstantCategory(category));
  return (
    <ScrollView testID="notification-settings-page" contentInsetAdjustmentBehavior="automatic">
      {introLines.length > 0 ? (
        <Note testID="notification-scope-note">{introLines.join(" ")}</Note>
      ) : null}
      {pushCategories.length > 0 ? (
        <PushGroup
          categories={pushCategories}
          devices={devices}
          hasAlarm={hasAlarm}
          cell={cell}
          save={save}
          onTest={openTest}
        />
      ) : null}
      {pushCategories.length > 0 && pushNote !== undefined ? (
        <Note testID="notification-push-note">{pushNote}</Note>
      ) : null}
      {mailChoices.length + switches.length > 0 ? (
        <Group title={t("kumiko.native.notifications.mailGroup")}>
          <MailRows
            data={data}
            mailChoices={mailChoices}
            switches={switches}
            cell={cell}
            save={save}
            openChoice={openChoice}
          />
        </Group>
      ) : null}
      {data.categories.length === 0 ? (
        <Note testID="notification-nothing-to-set">{t("delivery.settings.nothingToSet")}</Note>
      ) : null}
      <MailBlockedNote data={data} />
      {data.quietHours !== undefined && hasMessagesThatWait(data) ? (
        <QuietHoursGroup
          quietHours={data.quietHours}
          timeZone={data.quietHoursTimeZone ?? "UTC"}
          refetch={refetch}
        />
      ) : null}
      {data.always.length > 0 ? (
        <Note testID="notification-always-note">{t("kumiko.native.notifications.mailAlways")}</Note>
      ) : null}
      {extraGroups}
    </ScrollView>
  );
}
