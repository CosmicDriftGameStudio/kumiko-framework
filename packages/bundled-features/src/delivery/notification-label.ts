import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { catalogEntryOf } from "./notification-catalog.ts";

const NOTIFICATION_QN_PATTERN = /^([^:]+):notify:(.+)$/;

export function declaredTextOr<TFallback>(
  i18n: ReturnType<typeof createDeclaredI18n>,
  key: string,
  locale: string,
  fallback: TFallback,
): string | TFallback {
  const value = i18n.t(key, locale);
  return value === key ? fallback : value;
}

// Plain name of a notification for the admin masks: the app's own `<scope>.notification.<name>`
// text, else the catalog category's label the settings screen shows, else the short name. The own
// text comes first because two messages of one category would otherwise look the same in a list.
export function createNotificationLabeller(
  registry: Registry,
  locale: string,
): (type: string) => string {
  const i18n = createDeclaredI18n(registry);
  const textOrUndefined = (key: string) => declaredTextOr(i18n, key, locale, undefined);
  return (type) => {
    const [, scope, name] = NOTIFICATION_QN_PATTERN.exec(type) ?? [];
    const category = catalogEntryOf(registry, type)?.category;
    return (
      textOrUndefined(`${scope}.notification.${name}`) ??
      (category === undefined
        ? undefined
        : textOrUndefined(`delivery.category.${category}.label`)) ??
      name ??
      type
    );
  };
}
