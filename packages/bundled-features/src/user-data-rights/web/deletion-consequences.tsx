// What deleting an account means: the day on the request screen, the full table before confirming.

import { useLocale, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";

const REMOVED_KEYS = [
  "userDataRights.deletion.consequences.removedAccount",
  "userDataRights.deletion.consequences.removedSignIn",
  "userDataRights.deletion.consequences.removedContent",
];

const KEPT_KEYS = [
  "userDataRights.deletion.consequences.keptSubscription",
  "userDataRights.deletion.consequences.keptShared",
];

/** A way out of the page before confirming, such as cancelling the subscription. */
export type DeletionLink = { readonly labelKey: string; readonly href: string };

export function useDeletionDaySentence(gracePeriodDays: number | undefined): string {
  const t = useTranslation();
  const locale = useLocale().locale();
  if (gracePeriodDays === undefined) return t("userDataRights.deletion.consequences.afterGrace");
  return t("userDataRights.deletion.consequences.dateIfToday", {
    date: Temporal.Now.plainDateISO()
      .add({ days: gracePeriodDays })
      .toLocaleString(locale, { dateStyle: "long" })
      // Keeps the date on one line.
      .replaceAll(" ", "\u00a0"),
  });
}

export function DeletionConsequences({
  gracePeriodDays,
  links = [],
}: {
  readonly gracePeriodDays?: number | undefined;
  readonly links?: readonly DeletionLink[] | undefined;
}): ReactNode {
  const t = useTranslation();
  const { Link, Text } = usePrimitives();
  const when = useDeletionDaySentence(gracePeriodDays);

  const list = (keys: readonly string[]): ReactNode => (
    <ul className="flex list-disc flex-col gap-1 pl-4">
      {keys.map((key) => (
        <li key={key}>{t(key)}</li>
      ))}
    </ul>
  );
  const row = (titleKey: string, content: ReactNode): ReactNode => (
    <div className="grid gap-1 px-4 py-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-muted-foreground">{t(titleKey)}</dt>
      <dd className="m-0">{content}</dd>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <dl className="m-0 divide-y rounded-lg border text-sm">
        {row("userDataRights.deletion.consequences.whenTitle", when)}
        {row("userDataRights.deletion.consequences.removedTitle", list(REMOVED_KEYS))}
        {row("userDataRights.deletion.consequences.keptTitle", list(KEPT_KEYS))}
      </dl>
      <div className="flex flex-col gap-1">
        <Text variant="muted">{t("userDataRights.deletion.consequences.secondMail")}</Text>
        <Text variant="muted">{t("userDataRights.deletion.consequences.export")}</Text>
        {links.length > 0 && (
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {links.map(({ labelKey, href }) => (
              <Link key={labelKey} href={href} className="text-foreground underline">
                {t(labelKey)}
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
