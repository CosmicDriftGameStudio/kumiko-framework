// The one box both anonymous deletion screens show: what goes, what stays, and on which day.

import { useLocale, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";

const REMOVED_KEYS = [
  "userDataRights.deletion.consequences.removedAccount",
  "userDataRights.deletion.consequences.removedSignIn",
  "userDataRights.deletion.consequences.removedContent",
];

const KEPT_KEYS = [
  "userDataRights.deletion.consequences.keptShared",
  "userDataRights.deletion.consequences.keptSubscription",
];

export function DeletionConsequences({
  gracePeriodDays,
}: {
  readonly gracePeriodDays?: number | undefined;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Text, Banner } = usePrimitives();

  const when =
    gracePeriodDays === undefined
      ? t("userDataRights.deletion.consequences.afterGrace")
      : t("userDataRights.deletion.consequences.dateIfToday", {
          date: Temporal.Now.plainDateISO()
            .add({ days: gracePeriodDays })
            .toLocaleString(locale, { dateStyle: "long" }),
        });

  const list = (titleKey: string, keys: readonly string[]): ReactNode => (
    <div>
      <p className="font-medium text-foreground">{t(titleKey)}</p>
      <ul className="list-disc pl-5">
        {keys.map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ul>
    </div>
  );

  return (
    <Banner variant="info" testId="deletion-consequences">
      <div className="flex flex-col gap-2">
        <p className="font-medium text-foreground">{when}</p>
        {list("userDataRights.deletion.consequences.removedTitle", REMOVED_KEYS)}
        {list("userDataRights.deletion.consequences.keptTitle", KEPT_KEYS)}
        <Text>{t("userDataRights.deletion.consequences.secondMail")}</Text>
        <Text>{t("userDataRights.deletion.consequences.export")}</Text>
      </div>
    </Banner>
  );
}
