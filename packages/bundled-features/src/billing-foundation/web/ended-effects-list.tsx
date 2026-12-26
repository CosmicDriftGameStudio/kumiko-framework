import { useLocale, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Check, Info, X } from "lucide-react";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import type { BillingEndedEffect } from "../types.ts";
import { localizedParams } from "./localized-params.ts";

const EFFECT_ICONS: Readonly<
  Record<
    BillingEndedEffect["effect"],
    { readonly Icon: ComponentType<ComponentProps<"svg">>; readonly tone: string }
  >
> = {
  stays: { Icon: Check, tone: "text-status-ok" },
  stops: { Icon: X, tone: "text-status-bad" },
  changes: { Icon: Info, tone: "text-muted-foreground" },
};

export function EndedEffectsList({
  items,
}: {
  readonly items: readonly BillingEndedEffect[];
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {items.map((item) => {
        const { Icon, tone } = EFFECT_ICONS[item.effect];
        return (
          <li key={item.labelKey} className="flex gap-2.5">
            <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${tone}`} />
            <span>{t(item.labelKey, localizedParams(item.params, locale))}</span>
          </li>
        );
      })}
    </ul>
  );
}
