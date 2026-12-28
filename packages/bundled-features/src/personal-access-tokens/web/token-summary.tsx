import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Stack } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import { pickByFlags } from "../../shared/web/index.ts";

export type TokenSummaryProps = {
  readonly name: string;
  /** Undefined while the entered lifetime is not a valid number of days. */
  readonly date: string | undefined;
  readonly granted: readonly { readonly label: string; readonly sentence: string }[];
  readonly withoutAccess: readonly string[];
  readonly blockedExamples: string | undefined;
  readonly reminderDaysBefore: number | undefined;
};

export function TokenSummary({
  name,
  date,
  granted,
  withoutAccess,
  blockedExamples,
  reminderDaysBefore,
}: TokenSummaryProps): ReactNode {
  const { Section, Heading, Text } = usePrimitives();
  const t = useTranslation();
  const validUntil = date === undefined ? "" : t("pat.create.summary.validUntil", { date });
  return (
    <Stack testId="token-summary">
      <Section title={t("pat.create.summary.title")} subtitle={t("pat.create.summary.live")}>
        <Text variant="muted">{[name, validUntil].filter(Boolean).join(" · ")}</Text>
        {granted.map(({ label, sentence }) => (
          <Stack key={label} gap="sm">
            <Heading variant="group">{label}</Heading>
            <Text>{sentence}</Text>
          </Stack>
        ))}
        <Text>
          {t(
            pickByFlags(withoutAccess.length > 0, blockedExamples !== undefined, {
              both: "pat.create.summary.noAccess.areasExamples",
              firstOnly: "pat.create.summary.noAccess.areas",
              secondOnly: "pat.create.summary.noAccess.restExamples",
              neither: "pat.create.summary.noAccess.rest",
            }),
            { areas: withoutAccess.join(", "), examples: blockedExamples ?? "" },
          )}
        </Text>
        <Text variant="small">{t("pat.create.summary.ownRights")}</Text>
      </Section>
      <Section title={t("pat.create.ends.title")}>
        <Text>{t("pat.create.ends.intro")}</Text>
        {date !== undefined && (
          <Text>
            {[
              t("pat.create.ends.expiry", { date }),
              reminderDaysBefore === undefined
                ? ""
                : t("pat.create.ends.reminder", { days: reminderDaysBefore }),
            ]
              .filter(Boolean)
              .join(" ")}
          </Text>
        )}
        <Text>{t("pat.create.ends.password")}</Text>
        <Text>{t("pat.create.ends.leave")}</Text>
        <Text>{t("pat.create.ends.revoke")}</Text>
      </Section>
    </Stack>
  );
}
