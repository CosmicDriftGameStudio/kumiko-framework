import { useLocale, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import {
  collectedTimesText,
  collectedWhenText,
  WHEN_UNREAD_WAIT_MINUTES,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { ReactNode } from "react";
import { useModeLabel } from "./settings-controls.tsx";
import type { TeamNotificationSettingsResult, TeamSettingsCategory } from "./settings-types.ts";

/** What the recommended default means: before it is set with the button to set it, afterwards as the plain consequence. */
export function TeamExplainerSection({
  category,
  applied,
  busy,
  onApply,
}: {
  readonly category: TeamSettingsCategory;
  readonly applied: boolean;
  readonly busy: boolean;
  readonly onApply: () => void;
}): ReactNode {
  const t = useTranslation();
  const modeLabel = useModeLabel();
  const { Card, Text, Heading, Button } = usePrimitives();
  const label = t(category.labelKey);
  return (
    <Card options={{ padded: false, radius: "lg" }}>
      <div className="flex flex-col gap-1 px-4 py-3">
        <Heading variant="group">
          {t(applied ? "delivery.team.resultTitle" : "delivery.team.recommendTitle", {
            category: label,
          })}
        </Heading>
        <Text variant="muted">
          {applied
            ? t("delivery.team.resultBody", { minutes: WHEN_UNREAD_WAIT_MINUTES })
            : t("delivery.team.recommendBody")}
        </Text>
      </div>
      {!applied && (
        <div className="flex flex-col gap-3 border-t border-border px-4 py-3 md:flex-row md:items-center md:justify-between">
          <Text variant="body">
            {t("delivery.team.recommendAction", {
              category: label,
              minutes: WHEN_UNREAD_WAIT_MINUTES,
              mode: modeLabel("immediate"),
            })}
          </Text>
          <div className="shrink-0">
            <Button variant="primary" disabled={busy} onClick={onApply}>
              {t("delivery.team.recommendButton")}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Says once for the whole team when the collected email comes and that urgent things do not wait for it. */
export function TeamCollectedExplainer({
  collectedMail,
}: {
  readonly collectedMail: TeamNotificationSettingsResult["collectedMail"];
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Text } = usePrimitives();
  const next = collectedWhenText(
    collectedMail.nextAt,
    Temporal.Now.instant(),
    locale,
    t,
    collectedMail.timeZone,
  );
  return (
    <div className="flex flex-col gap-1">
      <Text variant="muted">
        {t("delivery.team.collectedExplain", {
          times: collectedTimesText(collectedMail.hours, locale, t),
        })}
      </Text>
      {next !== "" && (
        <Text variant="muted">{t("delivery.settings.collectedNext", { when: next })}</Text>
      )}
    </div>
  );
}
