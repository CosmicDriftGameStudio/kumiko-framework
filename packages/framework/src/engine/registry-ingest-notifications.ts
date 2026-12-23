import type { NotificationDefinition } from "@cosmicdrift/kumiko-types/config";
import { qualify, type RegistryState } from "./registry-state.ts";
import type { FeatureDefinition } from "./types/index.ts";
import {
  KEBAB_NOTIFICATION_NAME,
  notificationLabel,
  validateNotificationCatalog,
} from "./validate-notification-catalog.ts";

// Mirrors isDocumentReferenceName in bundled-features/template-resolver: the
// framework cannot import bundled-features, and both sides must accept the
// same placeholder names.
const TEMPLATE_VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const FORBIDDEN_TEMPLATE_VARIABLE_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);
// The first four mirror SYSTEM_PLACEHOLDERS in bundled-features/template-resolver: the
// renderer fills these itself, so a declared variable of the same name would
// be shadowed or shadow them.
const RESERVED_TEMPLATE_VARIABLE_NAMES = new Set([
  "tenantName",
  "signature",
  "imprint",
  "unsubscribeUrl",
  // Mirrors COMPANY_PLACEHOLDERS: the renderer fills them from the tenant's company data.
  "companyAddress",
  "companyPhone",
  "companyEmail",
  "companyWebsite",
  "companyRegister",
  "companyVatId",
  "companyManagement",
  "companyBank",
  "companyIban",
  "companyBic",
  // Handlebars helpers of the mail renderer win over context values of the
  // same name, so a variable called like a helper would never render.
  "link",
  "money",
  "date",
  "richText",
  "stepIs",
  "percent",
]);

function isTemplateVariableName(value: string): boolean {
  return (
    TEMPLATE_VARIABLE_NAME.test(value) &&
    !value.split(".").some((segment) => FORBIDDEN_TEMPLATE_VARIABLE_SEGMENTS.has(segment))
  );
}

// The trigger is resolved later, once every feature's handlers are known.
export function populateNotifications(state: RegistryState, feature: FeatureDefinition): void {
  for (const [name, notifDef] of Object.entries(feature.notifications ?? {})) {
    const qualifiedName = qualify(feature.name, "notify", name);
    assertTriggerGroupComplete(notificationLabel(feature.name, name), notifDef);
    const resolvedDef = resolveLocalizedTemplate(feature.name, name, notifDef);
    validateNotificationTemplate(feature.name, name, resolvedDef);
    validateNotificationCatalog(feature.name, name, resolvedDef);
    state.notificationMap.set(qualifiedName, {
      ...resolvedDef,
      name: qualifiedName,
      ...(resolvedDef.trigger !== undefined ? { trigger: { on: resolvedDef.trigger.on } } : {}),
    });
    state.notificationFeatureMap.set(qualifiedName, feature.name);
  }
}

function assertTriggerGroupComplete(label: string, notifDef: NotificationDefinition): void {
  // skip: without a trigger, recipient and data are not needed
  if (notifDef.trigger === undefined) return;
  const missing = [
    notifDef.recipient === undefined ? "recipient" : undefined,
    notifDef.data === undefined ? "data" : undefined,
  ].filter((name) => name !== undefined);
  if (missing.length > 0) {
    throw new Error(
      `${label} declares a trigger but no ${missing.join(" and ")}: trigger, recipient and data belong together`,
    );
  }
}

// localizedTemplate exists because translations are only complete once every
// locale feature is built; the registry resolves it into the static template
// + meta that all downstream consumers (seeding, validation) already read.
function resolveLocalizedTemplate(
  featureName: string,
  notificationName: string,
  notifDef: NotificationDefinition,
): NotificationDefinition {
  const { localizedTemplate, ...rest } = notifDef;
  if (localizedTemplate === undefined) return rest;
  if (rest.template !== undefined || rest.meta !== undefined) {
    throw new Error(
      `${notificationLabel(featureName, notificationName)} declares localizedTemplate together with template/meta: pick one`,
    );
  }
  const byLocale = Object.entries(localizedTemplate());
  return {
    ...rest,
    template: Object.fromEntries(byLocale.map(([locale, entry]) => [locale, { body: entry.body }])),
    meta: Object.fromEntries(byLocale.map(([locale, entry]) => [locale, entry.meta])),
  };
}

export function validateNotificationTemplate(
  featureName: string,
  notificationName: string,
  notifDef: NotificationDefinition,
): void {
  // skip: a notification without a template has nothing to validate
  if (notifDef.template === undefined) return;
  const where = notificationLabel(featureName, notificationName);
  if (!KEBAB_NOTIFICATION_NAME.test(notificationName)) {
    throw new Error(
      `${where} declares a template, so its name must be kebab-case (lowercase, digits, dashes): the name becomes the template slug`,
    );
  }
  for (const locale of Object.keys(notifDef.template)) {
    if (notifDef.meta?.[locale]?.subject === undefined) {
      throw new Error(
        `${where} has a template for locale "${locale}" but no meta.${locale}.subject`,
      );
    }
  }
  assertTemplateVariableNames(where, notifDef);
}

function assertTemplateVariableNames(where: string, notifDef: NotificationDefinition): void {
  for (const [name, def] of Object.entries(notifDef.variables ?? {})) {
    if (RESERVED_TEMPLATE_VARIABLE_NAMES.has(name)) {
      throw new Error(
        `${where} declares variable "${name}" which collides with a system placeholder (${[...RESERVED_TEMPLATE_VARIABLE_NAMES].join(", ")})`,
      );
    }
    const names = def.type === "list" ? [name, ...Object.keys(def.item)] : [name];
    for (const candidate of names) {
      if (!isTemplateVariableName(candidate)) {
        throw new Error(
          `${where} declares variable "${candidate}" which is not a valid placeholder name (letters, digits, underscore; no prototype segments)`,
        );
      }
    }
  }
}
