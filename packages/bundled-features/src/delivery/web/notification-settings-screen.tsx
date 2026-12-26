import { useLocale, usePrimitives, useQuery, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { ErrorState, LoadingState } from "@cosmicdrift/kumiko-renderer/web";
import {
  alarmsWithPush,
  categoriesReceivedIn,
  collectedTimesText,
  collectedWhenText,
  earliestCollectedAt,
  hasChannel,
  isInstantCategory,
  latestCollectedAt,
  type NotificationSettingsResult,
  pendingPushStart,
  type SettingsCategory,
  type TenantRef,
  tenantsWithBlockedMail,
  withoutPushChannel,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { Bell } from "lucide-react";
import { type ComponentProps, type ComponentType, type ReactNode, useState } from "react";
import { AlarmState } from "./alarm-state.tsx";
import { DeliveryChannels, DeliveryQueries } from "./public-names.ts";
import { QuietHoursSection } from "./quiet-hours-section.tsx";
import {
  ALL_SCOPE,
  AlwaysSection,
  DigestSection,
  InstantSection,
  type SaveChoice,
  ScopeSection,
} from "./settings-sections.tsx";
import { useNotificationPreferenceSave } from "./use-notification-preference-save.ts";

export type NotificationSettingsScreenProps = {
  /** Rendered as the last block; it brings its own card. Without it there is nothing. */
  readonly devicesSummary?: ComponentType;
};

export function NotificationSettingsScreen({
  devicesSummary: DevicesSummary,
}: NotificationSettingsScreenProps): ReactNode {
  const settings = useQuery<NotificationSettingsResult>(DeliveryQueries.notificationSettings, {});
  if (settings.error !== null) {
    return (
      <div className="p-6">
        <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
      </div>
    );
  }
  if (settings.data === null) {
    return (
      <div className="p-6">
        <LoadingState />
      </div>
    );
  }
  return (
    <SettingsBody
      data={settings.data}
      refetch={settings.refetch}
      {...(DevicesSummary !== undefined && { devicesSummary: DevicesSummary })}
    />
  );
}

// With several workspaces in view the notice says which of them it is about.
function blockedNoticeText(
  data: NotificationSettingsResult,
  selected: readonly TenantRef[],
  multi: boolean,
  t: (key: string, params?: Record<string, string>) => string,
  names: (list: readonly string[]) => string,
): string | undefined {
  const blocked = tenantsWithBlockedMail(data, selected);
  if (blocked.length === 0) return undefined;
  if (!multi || selected.length < 2) return t("delivery.settings.emailBlocked");
  return t("delivery.settings.emailBlockedIn", {
    names: names(blocked.map((tenant) => tenant.tenantName)),
  });
}

/** Says once on the page when the next collected email comes and when the last one went out; nothing while no category is collected. */
function NextCollectedLine({
  data,
  tenants,
}: {
  readonly data: NotificationSettingsResult;
  readonly tenants: readonly TenantRef[];
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Text } = usePrimitives();
  const earliest = earliestCollectedAt(data, tenants);
  const when = collectedWhenText(
    earliest?.nextAt ?? null,
    Temporal.Now.instant(),
    locale,
    t,
    earliest?.timeZone,
  );
  const latest = latestCollectedAt(data, tenants);
  const last = collectedWhenText(
    latest?.lastAt ?? null,
    Temporal.Now.instant(),
    locale,
    t,
    latest?.timeZone,
  );
  if (when === "" && last === "") return null;
  return (
    <div className="flex flex-col gap-1">
      {when !== "" && <Text variant="muted">{t("delivery.settings.collectedNext", { when })}</Text>}
      {last !== "" && (
        <Text variant="muted">{t("delivery.settings.collectedLast", { when: last })}</Text>
      )}
    </div>
  );
}

/** Names the notifications list and the phone only when the app has them. */
function IntroText({
  appHasInbox,
  appHasPush,
}: {
  readonly appHasInbox: boolean;
  readonly appHasPush: boolean;
}): ReactNode {
  const t = useTranslation();
  const { Text } = usePrimitives();
  if (!appHasInbox) {
    return (
      <Text variant="muted">
        {t(appHasPush ? "delivery.settings.introNoInbox" : "delivery.settings.introMailOnly")}
      </Text>
    );
  }
  return (
    <Text variant="muted">
      {t("delivery.settings.introBefore")}{" "}
      <Bell
        className="inline size-4"
        role="img"
        aria-label={t("delivery.settings.introIconLabel")}
      />
      {t(appHasPush ? "delivery.settings.introAfter" : "delivery.settings.introAfterNoPhone")}
    </Text>
  );
}

function SettingsRows({
  categories,
  context,
  collectedTimes,
  onSave,
}: {
  readonly categories: readonly SettingsCategory[];
  readonly context: ComponentProps<typeof InstantSection>["context"];
  readonly collectedTimes: string;
  readonly onSave: SaveChoice;
}): ReactNode {
  const t = useTranslation();
  const { Text } = usePrimitives();
  if (categories.length === 0) {
    return <Text variant="muted">{t("delivery.settings.nothingToSet")}</Text>;
  }
  const instant = categories.filter(isInstantCategory);
  const digest = categories.filter((category) => !isInstantCategory(category));
  return (
    <>
      {instant.length > 0 && (
        <InstantSection
          categories={instant}
          context={context}
          collectedTimes={collectedTimes}
          onSave={onSave}
        />
      )}
      {digest.length > 0 && <DigestSection categories={digest} context={context} onSave={onSave} />}
    </>
  );
}

function SettingsBody({
  data,
  refetch,
  devicesSummary: DevicesSummary,
}: {
  readonly data: NotificationSettingsResult;
  readonly refetch: () => Promise<void>;
  readonly devicesSummary?: ComponentType;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Heading, Banner, Card, Text } = usePrimitives();
  const [scope, setScope] = useState(ALL_SCOPE);

  const { tenants } = data;
  const multi = tenants.length > 1;
  const chosen = tenants.find((tenant) => tenant.tenantId === scope);
  const selected: readonly TenantRef[] = multi && chosen !== undefined ? [chosen] : tenants;
  const others = multi && chosen !== undefined ? tenants.filter((tenant) => tenant !== chosen) : [];
  const names = (list: readonly string[]): string =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(list);
  const { save, pending, takingBack } = useNotificationPreferenceSave({
    tenants,
    selected,
    refetch,
  });
  const context = { tenants, selected, pending, takingBack };

  const appHasInbox = data.appHasInbox !== false;
  const pendingStart = pendingPushStart(data.pushStartsOn, Temporal.Now.instant());
  const categories =
    pendingStart === undefined ? data.categories : data.categories.map(withoutPushChannel);
  const appHasPush = categories.some((category) => hasChannel(category, DeliveryChannels.push));
  const emailBlockedText = blockedNoticeText(data, selected, multi, t, names);
  const collectedTimes = collectedTimesText(data.collectedMail.hours, locale, t);

  return (
    <div className="flex max-w-3xl flex-col gap-5 p-6">
      <AlarmState
        categories={data.categories}
        pendingStart={pendingStart}
        emailBlocked={tenantsWithBlockedMail(data, tenants).length === tenants.length}
      />

      {data.categories.length > 0 && alarmsWithPush(data.categories).length === 0 && (
        <IntroText appHasInbox={appHasInbox} appHasPush={appHasPush} />
      )}

      {multi && (
        <ScopeSection
          tenants={tenants}
          chosen={chosen}
          others={others}
          names={names}
          onChange={setScope}
        />
      )}

      {selected.length === 1 && selected[0] !== undefined && (
        <Heading variant="group">
          {t("delivery.settings.headingFor", { name: selected[0].tenantName })}
        </Heading>
      )}

      {emailBlockedText !== undefined && <Banner variant="error">{emailBlockedText}</Banner>}

      <NextCollectedLine data={data} tenants={selected} />

      <SettingsRows
        categories={categoriesReceivedIn(categories, selected)}
        context={context}
        collectedTimes={collectedTimes}
        onSave={save}
      />
      {data.audienceNoteKey !== undefined && (
        <Card
          options={{ radius: "lg", headerLayout: "inline" }}
          slots={{ title: t("delivery.settings.audienceTitle") }}
        >
          <Text variant="muted">{t(data.audienceNoteKey)}</Text>
        </Card>
      )}
      <QuietHoursSection data={data} refetch={refetch} />
      {data.always.length > 0 && <AlwaysSection always={data.always} />}
      {DevicesSummary !== undefined && <DevicesSummary />}
    </div>
  );
}
