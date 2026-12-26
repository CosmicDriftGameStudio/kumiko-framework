import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Stack } from "@cosmicdrift/kumiko-renderer/web";
import {
  type DeliveryMode,
  entriesOf,
  hasChannel,
  type NotificationSettingsResult,
  neverMailHintKey,
  type PushState,
  type SettingsCategory,
  type TenantRef,
  viewOfCell,
  withOptimisticMode,
} from "@cosmicdrift/kumiko-types/notification-settings";
import type { ReactNode } from "react";
import { DeliveryChannels } from "./public-names.ts";
import { EmailChoice, SwitchChoice } from "./settings-controls.tsx";
import { TableRow, TableSection } from "./settings-table.tsx";
import { cellKey } from "./use-notification-preference-save.ts";

export const ALL_SCOPE = "all";

export type SaveChoice = (
  category: SettingsCategory,
  channel: string,
  mode: DeliveryMode,
) => Promise<void>;

type CellContext = {
  readonly tenants: readonly TenantRef[];
  readonly selected: readonly TenantRef[];
  readonly pending: Readonly<Record<string, DeliveryMode>>;
  readonly takingBack: ReadonlySet<string>;
};

function cellOf(context: CellContext, category: SettingsCategory, channel: string) {
  const scopeOfCell = category.kind === "marketing" ? context.tenants : context.selected;
  const key = cellKey(category.category, channel);
  const entries = withOptimisticMode(
    entriesOf(category, scopeOfCell, channel),
    context.pending[key],
  );
  return {
    entries,
    view: viewOfCell(entries),
    busy: context.pending[key] !== undefined || context.takingBack.has(key),
  };
}

export function ScopeSection({
  tenants,
  chosen,
  others,
  names,
  onChange,
}: {
  readonly tenants: readonly TenantRef[];
  readonly chosen: TenantRef | undefined;
  readonly others: readonly TenantRef[];
  readonly names: (list: readonly string[]) => string;
  readonly onChange: (scope: string) => void;
}): ReactNode {
  const t = useTranslation();
  const { Card, Field, Heading, Input, Text } = usePrimitives();
  const scopeOptions = [
    {
      value: ALL_SCOPE,
      label:
        tenants.length === 2
          ? t("delivery.settings.scopeBoth")
          : t("delivery.settings.scopeAll", { count: tenants.length }),
    },
    ...tenants.map((tenant) => ({
      value: tenant.tenantId,
      label: t("delivery.settings.scopeOnly", { name: tenant.tenantName }),
    })),
  ];
  const otherNames = names(others.map((tenant) => tenant.tenantName));
  const subtitle =
    others.length > 0
      ? t(
          others.length === 1
            ? "delivery.settings.scopeOtherKeeps"
            : "delivery.settings.scopeOthersKeep",
          { names: otherNames },
        )
      : tenants.length === 2
        ? t("delivery.settings.scopeIntroTwo")
        : t("delivery.settings.scopeIntroMany", { count: tenants.length });
  return (
    <Card options={{ radius: "lg" }}>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-6">
        <div className="flex min-w-0 flex-col">
          <Heading variant="group">{t("delivery.settings.scopeTitle")}</Heading>
          <Text variant="muted">{subtitle}</Text>
        </div>
        <div className="md:w-72 md:shrink-0">
          <Field id="notification-scope" label={t("delivery.settings.scopeTitle")} hideLabel>
            <Input
              kind="select"
              id="notification-scope"
              name="notification-scope"
              display="dropdown"
              value={chosen === undefined ? ALL_SCOPE : chosen.tenantId}
              options={scopeOptions}
              onChange={onChange}
            />
          </Field>
        </div>
      </div>
    </Card>
  );
}

export function InstantSection({
  categories,
  context,
  collectedTimes,
  onSave,
}: {
  readonly categories: readonly SettingsCategory[];
  readonly context: CellContext;
  readonly collectedTimes: string;
  readonly onSave: SaveChoice;
}): ReactNode {
  const t = useTranslation();
  const { Text } = usePrimitives();
  const showPushColumn = categories.some((category) => hasChannel(category, DeliveryChannels.push));
  // With nothing but "at once" to pick, the mail is a plain switch.
  const offersMailTiming = (category: SettingsCategory): boolean =>
    category.whenUnreadChannels.includes(DeliveryChannels.email) ||
    category.collectedChannels.includes(DeliveryChannels.email);
  const wideMail = categories.some(offersMailTiming);
  const grid = showPushColumn
    ? wideMail
      ? "md:grid-cols-[minmax(0,1fr)_9rem_17rem]"
      : "md:grid-cols-[minmax(0,1fr)_7rem_7rem]"
    : wideMail
      ? "md:grid-cols-[minmax(0,1fr)_17rem]"
      : "md:grid-cols-[minmax(0,1fr)_7rem]";
  const columns = [
    ...(showPushColumn ? [t("delivery.settings.columnPush")] : []),
    t("delivery.settings.columnEmail"),
  ];
  return (
    <TableSection
      title={t("delivery.settings.groupMine")}
      subtitle={t("delivery.settings.groupMineHint")}
      columns={columns}
      grid={grid}
    >
      {categories.map((category) => {
        const label = t(category.labelKey);
        const push = cellOf(context, category, DeliveryChannels.push);
        const mail = cellOf(context, category, DeliveryChannels.email);
        const pushState: PushState = !hasChannel(category, DeliveryChannels.push)
          ? "none"
          : push.entries.every((entry) => entry.state.effective === "never")
            ? "off"
            : "on";
        const column = (key: string): string =>
          t("delivery.settings.cellLabel", { category: label, column: t(key) });
        return (
          <TableRow key={category.category} grid={grid}>
            <div className="flex flex-col">
              <span className="text-sm font-medium">{label}</span>
              <Text variant="muted">{t(category.hintKey)}</Text>
            </div>
            {showPushColumn && (
              <div>
                {hasChannel(category, DeliveryChannels.push) && (
                  <SwitchChoice
                    id={`notification-${category.category}-push`}
                    label={column("delivery.settings.columnPush")}
                    mobileLabel={t("delivery.settings.columnPush")}
                    entries={push.entries}
                    view={push.view}
                    busy={push.busy}
                    onChange={(mode) => void onSave(category, DeliveryChannels.push, mode)}
                  />
                )}
              </div>
            )}
            <div>
              {hasChannel(category, DeliveryChannels.email) && !offersMailTiming(category) && (
                <SwitchChoice
                  id={`notification-${category.category}-email`}
                  label={column("delivery.settings.columnEmail")}
                  mobileLabel={t("delivery.settings.columnEmail")}
                  entries={mail.entries}
                  view={mail.view}
                  busy={mail.busy}
                  onChange={(mode) => void onSave(category, DeliveryChannels.email, mode)}
                />
              )}
              {hasChannel(category, DeliveryChannels.email) && offersMailTiming(category) && (
                <EmailChoice
                  id={`notification-${category.category}-email`}
                  label={column("delivery.settings.columnEmail")}
                  mobileLabel={t("delivery.settings.columnEmail")}
                  entries={mail.entries}
                  view={mail.view}
                  whenUnreadPossible={category.whenUnreadChannels.includes(DeliveryChannels.email)}
                  collectedPossible={category.collectedChannels.includes(DeliveryChannels.email)}
                  collectedTimes={collectedTimes}
                  neverHintKey={neverMailHintKey(category, pushState)}
                  busy={mail.busy}
                  onChange={(mode) => void onSave(category, DeliveryChannels.email, mode)}
                />
              )}
            </div>
          </TableRow>
        );
      })}
    </TableSection>
  );
}

export function DigestSection({
  categories,
  context,
  onSave,
}: {
  readonly categories: readonly SettingsCategory[];
  readonly context: CellContext;
  readonly onSave: SaveChoice;
}): ReactNode {
  const t = useTranslation();
  const { Text } = usePrimitives();
  const grid = "md:grid-cols-[minmax(0,1fr)_7rem]";
  return (
    <TableSection
      title={t(
        categories.every((category) => category.kind === "marketing")
          ? "delivery.settings.groupMarketing"
          : "delivery.settings.groupDigest",
      )}
      columns={[]}
      grid={grid}
    >
      {categories.map((category) => {
        const label = t(category.labelKey);
        const mail = cellOf(context, category, DeliveryChannels.email);
        return (
          <TableRow key={category.category} grid={grid}>
            <div className="flex flex-col">
              <span className="text-sm font-medium">{label}</span>
              <Text variant="muted">
                {category.kind === "marketing"
                  ? `${t("delivery.settings.marketingNote")} ${t(category.hintKey)}`
                  : t(category.hintKey)}
              </Text>
            </div>
            <SwitchChoice
              id={`notification-${category.category}-email`}
              label={t("delivery.settings.cellLabel", {
                category: label,
                column: t("delivery.settings.columnEmail"),
              })}
              mobileLabel={t("delivery.settings.columnEmail")}
              entries={mail.entries}
              view={mail.view}
              busy={mail.busy}
              onChange={(mode) => void onSave(category, DeliveryChannels.email, mode)}
            />
          </TableRow>
        );
      })}
    </TableSection>
  );
}

export function AlwaysSection({
  always,
}: {
  readonly always: NotificationSettingsResult["always"];
}): ReactNode {
  const t = useTranslation();
  const { Card, Text } = usePrimitives();
  return (
    <Card
      slots={{
        title: t("delivery.settings.alwaysTitle"),
        subtitle: t("delivery.settings.alwaysIntro"),
      }}
    >
      <Stack gap="sm">
        {always.map((entry) => (
          <div key={entry.category} className="flex flex-col">
            <span className="text-sm font-medium">{t(entry.labelKey)}</span>
            <Text variant="muted">{t(entry.hintKey)}</Text>
          </div>
        ))}
      </Stack>
    </Card>
  );
}
