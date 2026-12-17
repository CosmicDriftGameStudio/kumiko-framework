import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  EXT_PRINCIPAL_STATUS,
  isPrincipalStatusPlugin,
  type NotificationTemplateContext,
  type NotificationTemplateFn,
  type Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  canonicalizeLocaleTag,
  createDeclaredI18n,
  isValidLocaleTag,
} from "@cosmicdrift/kumiko-framework/i18n";
import { runInSystemRowLevelSecurityScope } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { TENANT_SETTINGS_FEATURE_NAME, TenantSettingsConfig } from "../tenant-settings/index.ts";

const FALLBACK_LOCALE = "en";

function validLocaleOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && isValidLocaleTag(value)
    ? canonicalizeLocaleTag(value)
    : undefined;
}

// Outside the notification catalog only a function that declares a second parameter asks for
// the recipient context, so one-parameter templates cost no profile read. Catalog notifications
// always resolve it (see templateContextFor in delivery-service.ts).
export function templateWantsContext(templateFn: NotificationTemplateFn | undefined): boolean {
  return templateFn !== undefined && templateFn.length > 1;
}

export type TemplateContextResolver = {
  /** Context of one recipient; `userId` null (direct route) skips the user profile. */
  readonly forRecipient: (args: {
    readonly db: DbConnection;
    readonly userId: string | null;
    readonly requestedLocale: string | undefined;
    readonly tenantLocale: () => Promise<string | number | boolean | undefined>;
  }) => Promise<NotificationTemplateContext>;
  /** Context without a profile lookup, for templates that never read it. */
  readonly withoutLookup: (requestedLocale: string | undefined) => NotificationTemplateContext;
};

export function createTemplateContextResolver(
  registry: Registry,
  defaultLocale: string | undefined,
): TemplateContextResolver {
  let i18n: ReturnType<typeof createDeclaredI18n> | undefined;
  const appDefault = validLocaleOrUndefined(defaultLocale) ?? FALLBACK_LOCALE;

  function contextFor(locale: string): NotificationTemplateContext {
    return {
      locale,
      t: (key, params) => {
        i18n ??= createDeclaredI18n(registry);
        return i18n.t(key, locale, params);
      },
    };
  }

  async function userLocaleOf(db: DbConnection, userId: string): Promise<string | undefined> {
    const plugin = registry
      .getExtensionUsages(EXT_PRINCIPAL_STATUS)
      .map((usage) => usage.options)
      .find(isPrincipalStatusPlugin);
    if (plugin === undefined) return undefined;
    const profile = await runInSystemRowLevelSecurityScope(
      "notification templates render in the locale stored on the recipient's user row",
      () => plugin.resolveProfile(userId, { db }),
    );
    return validLocaleOrUndefined(profile?.locale);
  }

  return {
    withoutLookup: (requestedLocale) =>
      contextFor(validLocaleOrUndefined(requestedLocale) ?? appDefault),

    async forRecipient({ db, userId, requestedLocale, tenantLocale }) {
      const fromUser = userId === null ? undefined : await userLocaleOf(db, userId);
      if (fromUser !== undefined) return contextFor(fromUser);
      const fromCall = validLocaleOrUndefined(requestedLocale);
      if (fromCall !== undefined) return contextFor(fromCall);
      const fromTenant = registry.features.has(TENANT_SETTINGS_FEATURE_NAME)
        ? validLocaleOrUndefined(await tenantLocale())
        : undefined;
      return contextFor(fromTenant ?? appDefault);
    },
  };
}

export const TENANT_LOCALE_CONFIG_KEY = TenantSettingsConfig.locale;
