import {
  dispatcherErrorText,
  useDispatcher,
  useLocale,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { cn, ErrorState, StatusBadge } from "@cosmicdrift/kumiko-renderer/web";
import {
  alarmsWithPush,
  arrivesOn,
  type DevicesData,
  formatDate,
  type SettingsCategory,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { BellOff, Check, Mail, Smartphone } from "lucide-react";
import { type ReactNode, useState } from "react";
import { DeliveryChannels } from "./public-names.ts";

// channel-push is optional for delivery: these names are only used when a category has a phone channel.
const MY_DEVICES_QUERY = "channel-push:query:my-devices";
const SEND_TEST_HANDLER = "channel-push:write:send-test";

/** Says at a glance whether an alarm reaches the person; nothing in an app without phone alarms. */
export function AlarmState({
  categories,
  pendingStart,
  emailBlocked,
}: {
  readonly categories: readonly SettingsCategory[];
  /** Set while the app does not deliver to phones yet. */
  readonly pendingStart: string | undefined;
  /** The mail server refuses the address, so no alarm arrives there whatever is switched on. */
  readonly emailBlocked: boolean;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const alarms = alarmsWithPush(categories);
  if (alarms.length === 0) return null;
  const byEmail = !emailBlocked && arrivesOn(alarms, DeliveryChannels.email);
  const mailTitle = t(byEmail ? "delivery.alarmState.emailTitle" : "delivery.alarmState.noneTitle");
  if (pendingStart !== undefined) {
    return (
      <StateSection
        title={mailTitle}
        arrives={byEmail}
        byEmail={byEmail}
        text={t("delivery.alarmState.pushFrom", {
          date: formatDate(`${pendingStart}T12:00:00Z`, locale),
        })}
      />
    );
  }
  return (
    <PhoneState
      mailTitle={mailTitle}
      byEmail={byEmail}
      switchedOn={arrivesOn(alarms, DeliveryChannels.push)}
    />
  );
}

/** The big line on top, then one row per way an alarm takes. */
function StateSection({
  title,
  text,
  arrives,
  byEmail,
  children,
}: {
  readonly title: string;
  readonly text?: string;
  readonly arrives: boolean;
  readonly byEmail: boolean;
  readonly children?: ReactNode;
}): ReactNode {
  const t = useTranslation();
  const { Card, Heading, Text } = usePrimitives();
  const Icon = arrives ? Check : BellOff;
  return (
    <Card options={{ padded: false }}>
      <div className="flex items-center gap-4 p-5">
        <span
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-full",
            arrives
              ? "bg-status-ok-surface text-status-ok"
              : "bg-status-warn-surface text-status-warn",
          )}
        >
          <Icon aria-hidden="true" className="size-6" />
        </span>
        <div className="flex min-w-0 flex-col">
          <Heading variant="group">{title}</Heading>
          {text !== undefined && <Text variant="muted">{text}</Text>}
        </div>
      </div>
      {children}
      {byEmail && <WayRow Icon={Mail} label={t("delivery.settings.columnEmail")} />}
    </Card>
  );
}

function WayRow({
  Icon,
  label,
  detail,
  action,
}: {
  readonly Icon: typeof Mail;
  readonly label: string;
  readonly detail?: string;
  readonly action?: ReactNode;
}): ReactNode {
  const t = useTranslation();
  const { Text } = usePrimitives();
  return (
    <div className="flex flex-wrap items-center gap-3 border-t px-5 py-3">
      <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">{label}</span>
          <StatusBadge tone="ok">{t("delivery.alarmState.arrives")}</StatusBadge>
        </div>
        {detail !== undefined && <Text variant="muted">{detail}</Text>}
      </div>
      {action}
    </div>
  );
}

function PhoneState({
  mailTitle,
  byEmail,
  switchedOn,
}: {
  readonly mailTitle: string;
  readonly byEmail: boolean;
  readonly switchedOn: boolean;
}): ReactNode {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const { Button, Text } = usePrimitives();
  const devices = useQuery<DevicesData>(MY_DEVICES_QUERY, {});
  const [answer, setAnswer] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState(false);
  if (devices.error !== null) {
    return <ErrorState error={devices.error} onRetry={() => void devices.refetch()} />;
  }
  if (devices.data === null) return null;
  const ready = devices.data.rows.filter(
    (row) => row.kind === "phone_or_tablet" && row.notifications === "on",
  );

  async function sendTest(): Promise<void> {
    setSending(true);
    const result = await dispatcher.write(SEND_TEST_HANDLER, {});
    setSending(false);
    setAnswer(
      result.isSuccess ? t("delivery.alarmState.testSent") : dispatcherErrorText(result.error, t),
    );
  }

  if (!switchedOn || ready.length === 0) {
    return (
      <StateSection
        title={mailTitle}
        arrives={byEmail}
        byEmail={byEmail}
        text={t(switchedOn ? "delivery.alarmState.noPhone" : "delivery.alarmState.pushOff")}
      />
    );
  }
  const names = ready.map((row) => row.name ?? t("channel-push.devices.unnamedPhone")).join(", ");
  return (
    <StateSection title={t("delivery.alarmState.phoneTitle")} arrives byEmail={byEmail}>
      <WayRow
        Icon={Smartphone}
        label={t("delivery.settings.columnPush")}
        detail={t("delivery.alarmState.ready", { devices: names })}
        action={
          <Button variant="secondary" disabled={sending} onClick={() => void sendTest()}>
            {t("delivery.alarmState.test")}
          </Button>
        }
      />
      {answer !== undefined && (
        <div className="px-5 pb-3">
          <Text variant="muted">{answer}</Text>
        </div>
      )}
    </StateSection>
  );
}
