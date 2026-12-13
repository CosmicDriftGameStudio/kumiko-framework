// LanguageSwitcher — dropdown that switches the app locale via
// LocaleResolver.setLocale. Built on Radix DropdownMenu, same stack
// as UserMenu/TenantSwitcher.
//
// Renders nothing if the resolver doesn't offer a setLocale method
// (static resolver) — the app dev then immediately sees they need to
// wire up a stateful resolver before the switcher becomes visible in
// the UI.
//
// Icon slot is optional: the framework doesn't pull in lucide-react
// itself; an app that doesn't want an icon import gets the globe
// unicode glyph (🌐) as default.

import { type ReactNode, useMemo, useState } from "react";
import { useLocale, useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../primitives/dropdown-menu.tsx";

export type LocaleOption = {
  /** BCP-47 code, e.g. "de", "en-US", "fr-CA". Passed through 1:1 to
   *  resolver.setLocale(). */
  readonly code: string;
  /** Human-readable label shown in the dropdown. */
  readonly label: string;
};

export type LanguageSwitcherProps = {
  /** Selectable locales. Order = display order in the menu. */
  readonly locales: readonly LocaleOption[];
  /** Icon slot left of the button label. Default: 🌐. */
  readonly icon?: ReactNode;
  /** aria-label + title of the trigger. Default: translated "kumiko.nav.language". */
  readonly label?: string;
  /** What the trigger shows next to the icon: the uppercase code (default), the active
   *  locale's label, or the icon only. aria-label/title are unaffected. */
  readonly triggerContent?: "code" | "label" | "icon-only";
  /** `default`: icon plus code/label button. `chip`: compact monospace chip with
   *  the uppercase code in a border; `icon` and `triggerContent` are ignored. */
  readonly variant?: "default" | "chip";
  readonly testId?: string;
  /** Called after the resolver switched, e.g. to save the choice on the signed-in user. */
  readonly onSelect?: (code: string) => void;
};

export const LANDMARK_SELECTOR =
  "header, footer, nav, main, aside, section[aria-label], section[aria-labelledby], [role='banner'], [role='contentinfo'], [role='navigation'], [role='main'], [role='complementary'], [role='region']";

export function LanguageSwitcher({
  locales,
  icon = "🌐",
  label,
  triggerContent = "code",
  variant = "default",
  testId,
  onSelect,
}: LanguageSwitcherProps): ReactNode {
  const resolver = useLocale();
  const t = useTranslation();
  const resolvedLabel = label ?? t("kumiko.nav.language");

  // Portal into the surrounding landmark: content under document.body would sit outside every
  // landmark and fail axe's "region" rule.
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const landmark = trigger?.closest(LANDMARK_SELECTOR);

  const activeLocale = resolver.locale();
  // Matches either exact ("de-DE") or the language root ("de") against
  // the available options. So the switcher shows "German" active when
  // the browser reports "de-AT" but the option is just "de".
  const activeOption = useMemo(() => {
    const exact = locales.find((o) => o.code === activeLocale);
    if (exact) return exact;
    const root = activeLocale.split("-")[0];
    return locales.find((o) => o.code === root);
  }, [locales, activeLocale]);

  if (resolver.setLocale === undefined) {
    // Stateless resolver → no switching possible. No noise in the topbar.
    return null;
  }

  const setLocale = resolver.setLocale;

  return (
    // Non-modal: a modal menu marks the whole app root aria-hidden while open.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          ref={setTrigger}
          type="button"
          aria-label={resolvedLabel}
          title={resolvedLabel}
          data-testid={testId}
          className={cn(
            "inline-flex items-center border bg-background",
            "hover:bg-accent hover:text-accent-foreground",
            "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            variant === "chip"
              ? "h-7 rounded-md px-2 font-mono text-xs text-foreground"
              : "h-8 gap-1.5 rounded-md px-2 text-sm",
          )}
        >
          {variant === "chip" && (activeOption?.code ?? activeLocale.slice(0, 2)).toUpperCase()}
          {variant === "default" && <span aria-hidden="true">{icon}</span>}
          {variant === "default" && triggerContent === "label" && (
            <span className="text-xs text-muted-foreground">
              {activeOption?.label ?? activeLocale.slice(0, 2)}
            </span>
          )}
          {variant === "default" && triggerContent === "code" && (
            <span className="uppercase text-xs text-muted-foreground">
              {activeOption?.code ?? activeLocale.slice(0, 2)}
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-[10rem]"
        aria-label={resolvedLabel}
        portalContainer={landmark instanceof HTMLElement ? landmark : undefined}
      >
        {locales.map((opt) => (
          <DropdownMenuCheckboxItem
            key={opt.code}
            checked={opt === activeOption}
            onSelect={() => {
              setLocale(opt.code);
              onSelect?.(opt.code);
            }}
          >
            <span className="truncate">{opt.label}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
