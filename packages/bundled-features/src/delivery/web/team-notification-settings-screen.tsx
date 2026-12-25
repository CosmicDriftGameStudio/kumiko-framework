import { useLocale, usePrimitives, useQuery, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { ErrorState, Icon, LoadingState } from "@cosmicdrift/kumiko-renderer/web";
import {
  DELIVERY_MODES,
  type DeliveryMode,
  isDeliveryMode,
  isOn,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { type ReactNode, useState } from "react";
import { DeliveryQueries } from "./public-names.ts";
import { useCategoryModeLabel, useModeLabel, writableTeamMode } from "./settings-controls.tsx";
import { TableRow, TableSection } from "./settings-table.tsx";
import type { TeamNotificationSettingsResult, TeamSettingsCategory } from "./settings-types.ts";
import { TeamCollectedExplainer, TeamExplainerSection } from "./team-explainer.tsx";
import { useRoleLabel } from "./team-role-label.ts";
import { useTeamPolicySave } from "./use-team-policy-save.ts";

const TEAM_GRID = "md:grid-cols-[minmax(0,1fr)_16rem_14rem]";

export type TeamNotificationSettingsScreenProps = {
  /** Categories for which an explainer card (recommendation, then its consequence) shows. */
  readonly recommendedTeamCategories?: readonly string[];
};

export function TeamNotificationSettingsScreen({
  recommendedTeamCategories = [],
}: TeamNotificationSettingsScreenProps): ReactNode {
  const [role, setRole] = useState("");
  const team = useQuery<TeamNotificationSettingsResult>(DeliveryQueries.teamNotificationSettings, {
    role,
  });
  if (team.error !== null) {
    return (
      <div className="p-6">
        <ErrorState error={team.error} onRetry={() => void team.refetch()} />
      </div>
    );
  }
  if (team.data === null) {
    return (
      <div className="p-6">
        <LoadingState />
      </div>
    );
  }
  return (
    <TeamBody
      data={team.data}
      refetch={team.refetch}
      recommended={recommendedTeamCategories}
      onRoleChange={setRole}
    />
  );
}

function isRecommendable(category: TeamSettingsCategory): boolean {
  return (
    category.policy === null && category.defaultMode === "never" && category.whenUnreadPossible
  );
}

function isRecommendationApplied(category: TeamSettingsCategory): boolean {
  return category.policy?.mode === "when-unread" && category.policy.locked;
}

function RoleSelector({
  data,
  role,
  onChange,
}: {
  readonly data: TeamNotificationSettingsResult;
  readonly role: string;
  readonly onChange: (role: string) => void;
}): ReactNode {
  const t = useTranslation();
  const { Field, Input } = usePrimitives();
  const roleLabel = useRoleLabel();
  return (
    <Field id="team-role" label={t("delivery.team.appliesTo")}>
      <Input
        kind="select"
        id="team-role"
        name="team-role"
        display="dropdown"
        value={role}
        options={[
          { value: "", label: t("delivery.team.appliesToAll") },
          ...data.roles.map((entry) => ({
            value: entry.role,
            label: t("delivery.team.appliesToRole", {
              role: roleLabel(entry.role),
              count: entry.count,
            }),
          })),
        ]}
        onChange={(value) => onChange(typeof value === "string" ? value : "")}
      />
    </Field>
  );
}

function TeamBody({
  data,
  refetch,
  recommended,
  onRoleChange,
}: {
  readonly data: TeamNotificationSettingsResult;
  readonly refetch: () => Promise<void>;
  readonly recommended: readonly string[];
  readonly onRoleChange: (role: string) => void;
}): ReactNode {
  const t = useTranslation();
  const { Text } = usePrimitives();
  const roleLabel = useRoleLabel();
  const { busy, save, resetToAll } = useTeamPolicySave({
    memberCount: data.memberCount,
    role: data.role,
    refetch,
  });
  const explained = data.categories.filter(
    (category) =>
      data.role === "" &&
      recommended.includes(category.category) &&
      (isRecommendable(category) || isRecommendationApplied(category)),
  );
  return (
    <div className="flex max-w-4xl flex-col gap-6 p-6">
      <Text variant="muted">
        {data.role === ""
          ? t("delivery.team.intro", { workspace: data.tenantName })
          : t("delivery.team.introRole", { role: roleLabel(data.role) })}
      </Text>

      {data.audienceNoteKey !== undefined && <Text>{t(data.audienceNoteKey)}</Text>}

      {(data.roles.length > 1 || data.role !== "" || data.roles.some((r) => r.hasOwnDefault)) && (
        <RoleSelector data={data} role={data.role} onChange={onRoleChange} />
      )}

      {data.categories.some((category) => category.collectedPossible) && (
        <TeamCollectedExplainer collectedMail={data.collectedMail} />
      )}

      <TableSection
        title={t("delivery.team.columnTopic")}
        columns={[t("delivery.settings.columnEmail"), t("delivery.team.columnCanChange")]}
        grid={TEAM_GRID}
      >
        {data.categories.map((category) => (
          <TeamRow
            key={category.category}
            category={category}
            memberCount={data.memberCount}
            role={data.role}
            busy={busy.has(category.category)}
            onSave={save}
            onResetToAll={resetToAll}
          />
        ))}
      </TableSection>

      {explained.map((category) => (
        <TeamExplainerSection
          key={category.category}
          category={category}
          applied={isRecommendationApplied(category)}
          busy={busy.has(category.category)}
          onApply={() => void save(category, "when-unread", true)}
        />
      ))}
    </div>
  );
}

function MobileLabel({ children }: { readonly children: string }): ReactNode {
  return (
    <span className="text-sm md:hidden" aria-hidden="true">
      {children}
    </span>
  );
}

function TeamRowTopic({
  category,
  memberCount,
  role,
  locked,
}: {
  readonly category: TeamSettingsCategory;
  readonly memberCount: number;
  readonly role: string;
  readonly locked: boolean;
}): ReactNode {
  const t = useTranslation();
  const { Text } = usePrimitives();
  const modeLabel = useCategoryModeLabel();
  const lockSentence = category.lockedForAll
    ? t("delivery.team.lockedForAll")
    : t("delivery.team.lockedApplies", { count: memberCount });
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium">{t(category.labelKey)}</span>
      {role !== "" && (
        <Text variant="muted">
          {category.policy === null
            ? t("delivery.team.roleLikeAll", { count: memberCount })
            : t("delivery.team.roleOwn", { count: memberCount })}
        </Text>
      )}
      <div className="flex flex-wrap items-baseline gap-x-1">
        <Text variant="muted">
          {locked
            ? `${t(category.hintKey)} ${lockSentence} ${t("delivery.team.keepsMode", { mode: modeLabel(category, "immediate") })}`
            : t(category.hintKey)}
        </Text>
        <DeviatingPeople category={category} memberCount={memberCount} />
      </div>
    </div>
  );
}

function TeamRowCanChange({
  category,
  role,
  mode,
  locked,
  busy,
  frozen,
  onSave,
  onResetToAll,
}: {
  readonly category: TeamSettingsCategory;
  readonly role: string;
  readonly mode: DeliveryMode;
  readonly locked: boolean;
  readonly busy: boolean;
  readonly frozen: boolean;
  readonly onResetToAll: (category: TeamSettingsCategory) => Promise<boolean>;
  readonly onSave: (
    category: TeamSettingsCategory,
    mode: DeliveryMode,
    locked: boolean,
  ) => Promise<boolean>;
}): ReactNode {
  const t = useTranslation();
  const { Text, Field, Input, Button } = usePrimitives();
  const label = t(category.labelKey);
  const columnCanChange = t("delivery.team.columnCanChange");
  return (
    <div className="flex items-center justify-between gap-3 md:justify-start">
      <MobileLabel>{columnCanChange}</MobileLabel>
      <div className="flex items-center gap-3">
        <Field
          id={`team-${category.category}-change`}
          label={`${label}: ${columnCanChange}`}
          hideLabel
        >
          <Input
            kind="boolean"
            id={`team-${category.category}-change`}
            name={`team-${category.category}-change`}
            value={!locked}
            disabled={busy || category.lockedForAll || frozen}
            onChange={(allow) => void onSave(category, mode, !allow)}
          />
        </Field>
        <span className="inline-flex items-center gap-1">
          {locked && <Icon name="lock" className="size-4 text-muted-foreground" />}
          <Text variant="muted">
            {t(locked ? "delivery.team.canChangeNo" : "delivery.team.canChangeYes")}
          </Text>
        </span>
        {role !== "" && category.policy !== null && (
          <Button
            variant="link"
            size="sm"
            disabled={busy}
            onClick={() => void onResetToAll(category)}
          >
            {t("delivery.team.resetToAll")}
          </Button>
        )}
      </div>
    </div>
  );
}

function TeamRow({
  category,
  memberCount,
  role,
  busy,
  onSave,
  onResetToAll,
}: {
  readonly category: TeamSettingsCategory;
  readonly memberCount: number;
  readonly role: string;
  readonly busy: boolean;
  readonly onResetToAll: (category: TeamSettingsCategory) => Promise<boolean>;
  readonly onSave: (
    category: TeamSettingsCategory,
    mode: DeliveryMode,
    locked: boolean,
  ) => Promise<boolean>;
}): ReactNode {
  const t = useTranslation();
  const { Field, Input } = usePrimitives();
  const modeLabel = useModeLabel();
  const label = t(category.labelKey);
  const lockedForAll = category.lockedForAll;
  const mode = writableTeamMode(
    category,
    lockedForAll ? category.effectiveMode : (category.policy?.mode ?? category.defaultMode),
  );
  const locked = lockedForAll || (category.policy?.locked ?? false);
  const modes = DELIVERY_MODES.filter(
    (candidate) =>
      (candidate !== "when-unread" || category.whenUnreadPossible) &&
      (candidate !== "collected" || category.collectedPossible),
  );
  const columnEmail = t("delivery.settings.columnEmail");
  // Writing a default for a role nobody holds is refused, so only removing it stays possible.
  const nobodyInRole = role !== "" && memberCount === 0;
  return (
    <TableRow grid={TEAM_GRID}>
      <TeamRowTopic category={category} memberCount={memberCount} role={role} locked={locked} />
      <div className="flex items-center justify-between gap-3">
        <MobileLabel>{columnEmail}</MobileLabel>
        <div className="min-w-0 max-w-[60%] flex-1 md:max-w-none">
          <Field
            id={`team-${category.category}-email`}
            label={`${label}: ${columnEmail}`}
            hideLabel
          >
            {category.plainSwitch ? (
              <Input
                kind="boolean"
                id={`team-${category.category}-email`}
                name={`team-${category.category}-email`}
                value={isOn(mode)}
                disabled={busy || lockedForAll || nobodyInRole}
                onChange={(on) => void onSave(category, on ? "immediate" : "never", locked)}
              />
            ) : (
              <Input
                kind="select"
                id={`team-${category.category}-email`}
                name={`team-${category.category}-email`}
                display="dropdown"
                value={mode}
                disabled={busy || lockedForAll || nobodyInRole}
                options={modes.map((candidate) => ({
                  value: candidate,
                  label: modeLabel(candidate),
                }))}
                onChange={(value) => {
                  if (isDeliveryMode(value)) void onSave(category, value, locked);
                }}
              />
            )}
          </Field>
        </div>
      </div>
      <TeamRowCanChange
        category={category}
        role={role}
        mode={mode}
        locked={locked}
        busy={busy}
        frozen={nobodyInRole}
        onSave={onSave}
        onResetToAll={onResetToAll}
      />
    </TableRow>
  );
}

/** The link that opens the list of people who chose for themselves; the list is its own tinted row under the topic. */
function DeviatingPeople({
  category,
  memberCount,
}: {
  readonly category: TeamSettingsCategory;
  readonly memberCount: number;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const modeLabel = useCategoryModeLabel();
  const { Text, Button } = usePrimitives();
  const [expanded, setExpanded] = useState(false);
  const { total, people } = category.deviating;
  if (total === 0) return null;
  const listed = people.map((person) =>
    t("delivery.team.personChoice", {
      name: person.displayName,
      mode: modeLabel(category, person.ownMode),
    }),
  );
  const more = total - people.length;
  // Under a fixed default only stronger choices still count, so the number drops; the words say why.
  const isFixed = category.policy?.locked === true || category.lockedForAll;
  const countKey =
    total === 1
      ? isFixed
        ? "delivery.team.choseMoreOne"
        : "delivery.team.changedByOne"
      : isFixed
        ? "delivery.team.choseMoreMany"
        : "delivery.team.changedByMany";
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format(listed);
  const summary = t(countKey, { count: total, total: memberCount });
  // One or two people fit on the line, so the click to see who is not needed.
  if (total <= 2 && more === 0) {
    return (
      <div className="basis-full">
        <Text variant="small">{t("delivery.team.deviatingInline", { summary, names })}</Text>
      </div>
    );
  }
  return (
    <>
      <Button variant="link" size="sm" expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {summary} <span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
      </Button>
      {expanded && (
        <div className="basis-full rounded-md bg-muted/40 px-3 py-2">
          <Text variant="small">
            {more > 0 ? `${names} ${t("delivery.team.andMore", { count: more })}` : names}
          </Text>
        </div>
      )}
    </>
  );
}
