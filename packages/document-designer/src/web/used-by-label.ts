import { templateTitleSource } from "@cosmicdrift/kumiko-bundled-features/template-resolver/web";
import type { Translate } from "@cosmicdrift/kumiko-renderer/headless";
import { EMPTY_VALUE_PLACEHOLDER, pluralKey } from "@cosmicdrift/kumiko-renderer/headless";
import { DEFAULT_LAYOUT_SLUG } from "./constants.ts";
import type { OverviewRowView, OverviewUsageView } from "./overview-row.ts";

// t() returns the key itself when no translation exists.
function translateOrRaw(t: Translate, key: string, raw: string): string {
  const translated = t(key);
  return translated === key ? raw : translated;
}

// A declared label is an i18n key or plain text; without one the variable name stands in.
export function variableLabelText(t: Translate, name: string, label: string | undefined): string {
  return label === undefined ? name : translateOrRaw(t, label, label);
}

// A seeded system template may store an i18n key as its title; plain text stays as typed.
export function templateTitleText(t: Translate, title: string): string {
  return translateOrRaw(t, title, title);
}

// A seeded system mail has no stored title, so its notification label from the
// owning feature names it; the slug stays the last resort.
export function templateTitle(
  t: Translate,
  row: Pick<OverviewRowView, "title" | "slug" | "kind">,
): string {
  const source = templateTitleSource(row);
  return source === null ? row.slug : translateOrRaw(t, source.key, source.fallback);
}

export function usageParts(
  t: Translate,
  usage: OverviewUsageView,
): { readonly feature: string; readonly notification: string } {
  return {
    feature: translateOrRaw(t, `${usage.feature}:feature.label`, usage.feature),
    notification: translateOrRaw(
      t,
      `${usage.feature}:notify.${usage.notification}.label`,
      usage.notification,
    ),
  };
}

// The owning feature says in `<feature>:notify.<name>.when` when the mail goes out.
export function sendOccasion(t: Translate, row: OverviewRowView): string | null {
  const usage = row.kind === "mail" ? row.usedBy[0] : undefined;
  if (usage === undefined) return null;
  const sentence = translateOrRaw(t, `${usage.feature}:notify.${usage.notification}.when`, "");
  return sentence === "" ? null : sentence;
}

export function usageLabel(t: Translate, usage: OverviewUsageView): string {
  const { feature, notification } = usageParts(t, usage);
  return usage.feature === "" ? notification : `${feature} · ${notification}`;
}

export function usedByLabel(t: Translate, row: OverviewRowView): string {
  if (row.kind === "mail-layout" || row.kind === "pdf-layout") {
    if (row.slug === DEFAULT_LAYOUT_SLUG) {
      return t(
        row.kind === "mail-layout"
          ? "documentDesigner.usedBy.allMails"
          : "documentDesigner.usedBy.allPdfs",
      );
    }
    return row.usedByCount === 0
      ? EMPTY_VALUE_PLACEHOLDER
      : t(pluralKey("documentDesigner.usedBy.templates", row.usedByCount), {
          count: row.usedByCount,
        });
  }
  const first = row.usedBy[0];
  return first === undefined ? EMPTY_VALUE_PLACEHOLDER : usageLabel(t, first);
}
