import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import {
  type CellEntry,
  type CellView,
  DELIVERY_MODES,
  type DeliveryMode,
  isDeliveryMode,
  isOn,
  isWeaker,
  leavesStrongerChoice,
  MODE_LABEL_KEYS,
  teamDefaultBesideOwnChoice,
  WHEN_UNREAD_WAIT_MINUTES,
} from "@cosmicdrift/kumiko-types/notification-settings";
import type { ReactNode } from "react";
import { setterIsPerson } from "./settings-model.ts";

const MIXED_VALUE = "mixed";

export function useModeLabel(): (mode: DeliveryMode) => string {
  const t = useTranslation();
  return (mode) => t(MODE_LABEL_KEYS[mode]);
}

function useOnOffLabel(): (mode: DeliveryMode) => string {
  const t = useTranslation();
  return (mode) => t(isOn(mode) ? "delivery.settings.mode.on" : "delivery.settings.mode.off");
}

/** The value a team default is written back with: a plain switch knows only On and Off, and the server refuses an older stored value such as "collected" for it. */
export function writableTeamMode(
  category: { readonly plainSwitch?: boolean },
  mode: DeliveryMode,
): DeliveryMode {
  if (category.plainSwitch !== true) return mode;
  return isOn(mode) ? "immediate" : "never";
}

/** The words a category's choice is shown in: On/Off for a plain switch, the four mode names otherwise. */
export function useCategoryModeLabel(): (
  category: { readonly plainSwitch?: boolean },
  mode: DeliveryMode,
) => string {
  const modeLabel = useModeLabel();
  const onOffLabel = useOnOffLabel();
  return (category, mode) => (category.plainSwitch === true ? onOffLabel(mode) : modeLabel(mode));
}

/** One line per workspace with its value and, for a fixed default, who set it. */
function DifferenceLines({
  entries,
  label,
}: {
  readonly entries: readonly CellEntry[];
  readonly label: (mode: DeliveryMode) => string;
}): ReactNode {
  const t = useTranslation();
  const { Text } = usePrimitives();
  return (
    <ul className="flex flex-col gap-0.5">
      {entries.map(({ tenant, state }) => {
        const params = { workspace: tenant.tenantName, mode: label(state.effective) };
        const text = !state.locked
          ? t("delivery.settings.differLine", params)
          : setterIsPerson(state.lockedBy)
            ? t("delivery.settings.differLineSetBy", {
                ...params,
                person: state.lockedBy.displayName,
              })
            : t("delivery.settings.differLineFixed", params);
        return (
          <li key={tenant.tenantId}>
            <Text variant="small">{text}</Text>
          </li>
        );
      })}
    </ul>
  );
}

/** Who fixed the value, for a mask with equal values; with one workspace also what happens when it is lifted. */
function LockNotes({
  entries,
  label,
}: {
  readonly entries: readonly CellEntry[];
  readonly label: (mode: DeliveryMode) => string;
}): ReactNode {
  const t = useTranslation();
  const { Text } = usePrimitives();
  const locked = entries.filter((entry) => entry.state.locked);
  if (locked.length === 0) return null;
  const strongerNote = leavesStrongerChoice(entries) ? (
    <Text variant="small">{t("delivery.settings.lockedUpwards")}</Text>
  ) : null;
  const [only] = entries;
  if (entries.length === 1 && only !== undefined) {
    const { lockedBy, lockedByYou, own, effective } = only.state;
    return (
      <>
        <Text variant="small">
          {lockedByYou === true
            ? t("delivery.settings.lockedByYou")
            : setterIsPerson(lockedBy)
              ? t("delivery.settings.lockedBy", { person: lockedBy.displayName })
              : t("delivery.settings.lockedRemoved")}
        </Text>
        {strongerNote}
        {own !== null && own !== effective && (
          <Text variant="small">{t("delivery.settings.lockedLifted", { mode: label(own) })}</Text>
        )}
      </>
    );
  }
  return (
    <>
      <ul className="flex flex-col gap-0.5">
        {locked.map(({ tenant, state }) => (
          <li key={tenant.tenantId}>
            <Text variant="small">
              {setterIsPerson(state.lockedBy)
                ? t("delivery.settings.lockedLine", {
                    workspace: tenant.tenantName,
                    person: state.lockedBy.displayName,
                  })
                : t("delivery.settings.lockedLineFixed", { workspace: tenant.tenantName })}
            </Text>
          </li>
        ))}
      </ul>
      {strongerNote}
    </>
  );
}

/** Says what the team default is when the person's own choice differs; nothing for a fixed default, which has its own note. */
function TeamDefaultNote({
  entries,
  label,
  isSameValue,
}: {
  readonly entries: readonly CellEntry[];
  readonly label: (mode: DeliveryMode) => string;
  readonly isSameValue?: (a: DeliveryMode, b: DeliveryMode) => boolean;
}): ReactNode {
  const t = useTranslation();
  const { Text } = usePrimitives();
  const teamDefault = teamDefaultBesideOwnChoice(entries, isSameValue);
  if (teamDefault === null) return null;
  return (
    <Text variant="muted">{t("delivery.settings.teamHolds", { mode: label(teamDefault) })}</Text>
  );
}

/** Below `md` there is no column header: the label stands left of the control, which the screen reader already knows from the hidden field label. */
function ControlRow({
  mobileLabel,
  children,
}: {
  readonly mobileLabel: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex items-center justify-between gap-3">
      {mobileLabel !== undefined && (
        <span className="text-sm md:hidden" aria-hidden="true">
          {mobileLabel}
        </span>
      )}
      <div className="min-w-0 max-w-[60%] flex-1 md:max-w-none">{children}</div>
    </div>
  );
}

/** The mail choice: Immediately, Only if unread or Together in one email (where the category can wait) or Never, each with its consequence. */
export function EmailChoice({
  id,
  label,
  mobileLabel,
  entries,
  view,
  whenUnreadPossible,
  collectedPossible,
  collectedTimes,
  neverHintKey,
  busy,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly mobileLabel?: string;
  readonly entries: readonly CellEntry[];
  readonly view: CellView;
  readonly whenUnreadPossible: boolean;
  readonly collectedPossible: boolean;
  /** The fixed send times as text for one sentence ("9:00 und 15:00"). */
  readonly collectedTimes: string;
  readonly neverHintKey: string;
  readonly busy: boolean;
  readonly onChange: (mode: DeliveryMode) => void;
}): ReactNode {
  const t = useTranslation();
  const { Field, Input } = usePrimitives();
  const modeLabel = useModeLabel();
  const { floor } = view;
  const isBelowFloor = (mode: DeliveryMode): boolean => floor !== null && isWeaker(mode, floor);
  const modeHint = (mode: DeliveryMode): string => {
    if (isBelowFloor(mode)) return t("delivery.settings.modeHint.locked");
    if (mode === "immediate") return t("delivery.settings.modeHint.immediate");
    if (mode === "when-unread") {
      return t("delivery.settings.modeHint.whenUnread", { minutes: WHEN_UNREAD_WAIT_MINUTES });
    }
    if (mode === "collected")
      return t("delivery.settings.modeHint.collectedList", { times: collectedTimes });
    return t(neverHintKey);
  };
  const options = [
    ...(view.mode === null
      ? [{ value: MIXED_VALUE, label: t("delivery.settings.differs"), disabled: true }]
      : []),
    ...DELIVERY_MODES.filter(
      (mode) =>
        (mode !== "when-unread" || whenUnreadPossible) &&
        (mode !== "collected" || collectedPossible),
    ).map((mode) => ({
      value: mode,
      label: modeLabel(mode),
      description: modeHint(mode),
      disabled: isBelowFloor(mode),
    })),
  ];
  return (
    <div className="flex flex-col gap-1">
      <ControlRow mobileLabel={mobileLabel}>
        {floor === "immediate" ? (
          <span className="block text-right text-sm font-medium md:text-left">
            {modeLabel("immediate")}
          </span>
        ) : (
          // The full sentence of the chosen option stands under the field (the list with the short hints is closed while the page is read).
          <Field
            id={id}
            label={label}
            hideLabel
            {...(view.mode === "collected" && {
              description: t("delivery.settings.modeHint.collected", { times: collectedTimes }),
            })}
          >
            <Input
              kind="select"
              id={id}
              name={id}
              display="dropdown"
              searchable={false}
              value={view.mode ?? MIXED_VALUE}
              disabled={busy}
              options={options}
              onChange={(value) => {
                if (isDeliveryMode(value)) onChange(value);
              }}
            />
          </Field>
        )}
      </ControlRow>
      {view.mode === null ? (
        <DifferenceLines entries={entries} label={modeLabel} />
      ) : (
        <>
          <LockNotes entries={entries} label={modeLabel} />
          <TeamDefaultNote entries={entries} label={modeLabel} />
        </>
      )}
    </div>
  );
}

/** An on/off switch; "on" writes Immediately, "off" Never. Different values show per workspace. */
export function SwitchChoice({
  id,
  label,
  mobileLabel,
  entries,
  view,
  busy,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly mobileLabel?: string;
  readonly entries: readonly CellEntry[];
  readonly view: CellView;
  readonly busy: boolean;
  readonly onChange: (mode: DeliveryMode) => void;
}): ReactNode {
  const t = useTranslation();
  const { Field, Input, Text } = usePrimitives();
  const onOffLabel = useOnOffLabel();
  // A fixed default above "never" keeps the switch on: nobody can go below it.
  const fixedOn = view.floor !== null && view.floor !== "never";
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-3 md:justify-start">
        {mobileLabel !== undefined && (
          <span className="text-sm md:hidden" aria-hidden="true">
            {mobileLabel}
          </span>
        )}
        <Field id={id} label={label} hideLabel>
          <Input
            kind="boolean"
            id={id}
            name={id}
            value={fixedOn || isOn(view.mode)}
            disabled={busy || fixedOn}
            onChange={(on) => onChange(on ? "immediate" : "never")}
          />
        </Field>
      </div>
      {view.mode === null ? (
        <>
          <Text variant="small">{t("delivery.settings.differs")}</Text>
          <DifferenceLines entries={entries} label={onOffLabel} />
        </>
      ) : (
        <>
          <LockNotes entries={entries} label={onOffLabel} />
          <TeamDefaultNote
            entries={entries}
            label={onOffLabel}
            isSameValue={(a, b) => isOn(a) === isOn(b)}
          />
        </>
      )}
    </div>
  );
}
