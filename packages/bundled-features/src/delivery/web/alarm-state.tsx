import {
  dispatcherErrorText,
  useDispatcher,
  useLocale,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { Stack } from "@cosmicdrift/kumiko-renderer/web";
import {
  alarmsWithPush,
  arrivesOn,
  type DevicesData,
  formatDate,
  type SettingsCategory,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { type ReactNode, useState } from "react";
import { DeliveryChannels } from "./public-names.ts";

// channel-push is optional for delivery: these names are only used when a category has a phone channel.
const MY_DEVICES_QUERY = "channel-push:query:my-devices";
const SEND_TEST_HANDLER = "channel-push:write:send-test";

/** Says at a glance whether an alarm reaches the person; nothing in an app without phone alarms. */
export function AlarmState({
  categories,
  pendingStart,
}: {
  readonly categories: readonly SettingsCategory[];
  /** Set while the app does not deliver to phones yet. */
  readonly pendingStart: string | undefined;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const alarms = alarmsWithPush(categories);
  if (alarms.length === 0) return null;
  const byEmail = arrivesOn(alarms, DeliveryChannels.email);
  const mailTitle = t(byEmail ? "delivery.alarmState.emailTitle" : "delivery.alarmState.noneTitle");
  if (pendingStart !== undefined) {
    return (
      <StateSection
        title={mailTitle}
        text={t("delivery.alarmState.pushFrom", {
          date: formatDate(`${pendingStart}T12:00:00Z`, locale),
        })}
      />
    );
  }
  return <PhoneState mailTitle={mailTitle} switchedOn={arrivesOn(alarms, DeliveryChannels.push)} />;
}

function StateSection({
  title,
  text,
  children,
}: {
  readonly title: string;
  readonly text: string | undefined;
  readonly children?: ReactNode;
}): ReactNode {
  const { Card, Text } = usePrimitives();
  return (
    <Card slots={{ title }}>
      <Stack gap="sm">
        {text !== undefined && <Text variant="muted">{text}</Text>}
        {children}
      </Stack>
    </Card>
  );
}

function PhoneState({
  mailTitle,
  switchedOn,
}: {
  readonly mailTitle: string;
  readonly switchedOn: boolean;
}): ReactNode {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const { Button, Text } = usePrimitives();
  const devices = useQuery<DevicesData>(MY_DEVICES_QUERY, {});
  const [answer, setAnswer] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState(false);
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
        text={t(switchedOn ? "delivery.alarmState.noPhone" : "delivery.alarmState.pushOff")}
      />
    );
  }
  const names = ready.map((row) => row.name ?? t("channel-push.devices.unnamedPhone")).join(", ");
  return (
    <StateSection
      title={t("delivery.alarmState.phoneTitle")}
      text={t("delivery.alarmState.ready", { devices: names })}
    >
      <div>
        <Button variant="secondary" disabled={sending} onClick={() => void sendTest()}>
          {t("delivery.alarmState.test")}
        </Button>
      </div>
      {answer !== undefined && <Text variant="muted">{answer}</Text>}
    </StateSection>
  );
}
