import { usePrimitives, useQuery, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { DevicesData } from "@cosmicdrift/kumiko-types/notification-settings";
import type { ReactNode } from "react";
import { PushDeviceQueries } from "../constants.ts";
import { summaryFactsOf } from "./device-view.ts";

// Last card of the notification settings screen (w3): title, one or two honest sentences on the
// left, the way to the list on the right. The consuming app passes the way to the list, because
// only the app knows its navigation.
export function DeviceSummary({
  onOpenDevices,
}: {
  readonly onOpenDevices: () => void;
}): ReactNode {
  const t = useTranslation();
  const { Button, Card } = usePrimitives();
  const { data } = useQuery<DevicesData>(PushDeviceQueries.myDevices, {}, { live: true });
  if (data === null) return null;
  const facts = summaryFactsOf(data.rows, t("channel-push.devices.unnamedPhone"));
  const sentences: string[] = [];
  if (facts.phoneCount === 0) sentences.push(t("channel-push.summary.noPhone"));
  if (facts.offNames.length > 0) {
    sentences.push(t("channel-push.summary.someOff", { names: facts.offNames.join(", ") }));
  }
  if (facts.unknownNames.length > 0) {
    sentences.push(t("channel-push.summary.someUnknown", { names: facts.unknownNames.join(", ") }));
  }
  if (sentences.length === 0) sentences.push(t("channel-push.summary.allOn"));
  return (
    <Card>
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="font-medium">{t("channel-push.summary.title")}</div>
          {sentences.map((sentence) => (
            <div key={sentence} className="text-sm text-muted-foreground">
              {sentence}
            </div>
          ))}
        </div>
        <Button variant="link" onClick={onOpenDevices}>
          {t("channel-push.summary.link")}
        </Button>
      </div>
    </Card>
  );
}
