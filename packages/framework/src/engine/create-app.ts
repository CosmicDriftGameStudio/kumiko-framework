import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import { type ValidateBootOptions, validateBoot } from "./boot-validator.ts";
import { dedupeFeatures } from "./dedupe-features.ts";
import { DEFAULT_CURRENCIES } from "./field-helpers.ts";
import { createRegistry } from "./registry.ts";
import type { FeatureDefinition, Registry } from "./types/index.ts";

export type AppConfig = {
  roles: readonly string[];
  features: readonly FeatureDefinition[];
  softDelete?: boolean; // Global default for all entities (default: true)
  currencies?: readonly string[]; // Extends DEFAULT_CURRENCIES
  /** Opt-in boot-validator warnings — see ValidateBootOptions. */
  validateBootOptions?: ValidateBootOptions;
};

export type App = {
  registry: Registry;
  roles: readonly string[];
  softDeleteDefault: boolean;
  currencies: readonly string[];
};

// Every field map an entity-less inline form screen renders: actionForm's and
// secretMint's own fields, plus a secretMint's separate `confirm` step.
function inlineFormFieldMaps(
  screen: ScreenDefinition,
): readonly Readonly<Record<string, unknown>>[] {
  if (screen.type === "actionForm") return [screen.fields];
  if (screen.type !== "secretMint") return [];
  return screen.confirm !== undefined ? [screen.fields, screen.confirm.fields] : [screen.fields];
}

// `currency: { kind: "literal", code }` is only meaningful for a
// code the app knows — a typo would otherwise render and submit amounts in a
// currency no formatter or rate table covers.
function validateLiteralCurrencyCode(
  where: string,
  field: unknown,
  currencies: readonly string[],
): void {
  // @cast-boundary schema-walk — feature-config inspection (Author may circumvent type-check)
  const shape = field as { type?: unknown; currency?: { kind?: unknown; code?: unknown } };
  // skip: not a money field, or no currency source declared; nothing to validate.
  if (shape.type !== "money" || shape.currency === undefined) return;
  // An unknown kind would project through to the renderer, which silently falls
  // back to entity.defaultCurrency instead of failing.
  if (shape.currency.kind !== "literal" && shape.currency.kind !== "tenant") {
    throw new Error(
      `${where} declares an unknown currency kind ${JSON.stringify(shape.currency.kind)}. ` +
        `Expected { kind: "tenant" } or { kind: "literal", code }.`,
    );
  }
  if (shape.currency.kind === "literal") {
    const code = shape.currency.code;
    if (typeof code !== "string" || !currencies.includes(code)) {
      throw new Error(
        `${where} declares currency: { kind: "literal", code: ${JSON.stringify(code)} } which is ` +
          `not in the currencies list. Available: ${currencies.join(", ")}`,
      );
    }
  }
}

// Special config-key roles that don't need to be in the app's role list
const SYSTEM_ROLES: ReadonlySet<string> = new Set(["all", "system"]);

// Every role a feature references must be an app-defined role.
// openToAll access has no role list — nothing to validate there.
function validateReferencedRoles(feature: FeatureDefinition, roles: readonly string[]): void {
  const assertKnownRole = (role: string, referencedBy: string): void => {
    if (roles.includes(role)) return;
    throw new Error(
      `Unknown role "${role}" in ${referencedBy} of feature "${feature.name}". Valid roles: ${roles.join(", ")}`,
    );
  };
  const handlersByKind = [
    ["write", feature.writeHandlers],
    ["query", feature.queryHandlers],
    ["stream", feature.streamHandlers],
  ] as const;
  for (const [kind, handlers] of handlersByKind) {
    for (const handler of Object.values(handlers)) {
      if (!handler.access || !("roles" in handler.access)) continue;
      for (const role of handler.access.roles) {
        assertKnownRole(role, `${kind} handler "${handler.name}"`);
      }
    }
  }
  for (const [key, keyDef] of Object.entries(feature.configKeys)) {
    for (const role of [...keyDef.access.read, ...keyDef.access.write]) {
      if (!SYSTEM_ROLES.has(role)) assertKnownRole(role, `config key "${feature.name}.${key}"`);
    }
  }
}

// A top-level money field isn't the only way an entity can hold money — an embedded-list's
// sub-schema (e.g. invoice lines) can carry a money cell with no top-level money field at all.
// Missing those, such an entity's cells/totals render in the entity.defaultCurrency ?? "EUR"
// fallback regardless of the app's actual currency.
function holdsMoney(entity: EntityDefinition): boolean {
  return Object.values(entity.fields).some(
    (field) =>
      field.type === "money" ||
      (field.type === "embedded" && Object.values(field.schema).some((s) => s.type === "money")),
  );
}

function validateEntityCurrency(
  where: string,
  entity: EntityDefinition,
  currencies: readonly string[],
): void {
  if (entity.defaultCurrency && !currencies.includes(entity.defaultCurrency)) {
    throw new Error(
      `${where} has defaultCurrency "${entity.defaultCurrency}" which is not in the currencies list. Available: ${currencies.join(", ")}`,
    );
  }
  if (holdsMoney(entity) && !entity.defaultCurrency) {
    throw new Error(
      `${where} has money fields but no defaultCurrency. Set defaultCurrency on the entity definition.`,
    );
  }
  for (const [fieldName, field] of Object.entries(entity.fields)) {
    validateLiteralCurrencyCode(`${where}, money field "${fieldName}"`, field, currencies);
  }
}

function validateFeatureCurrencies(
  feature: FeatureDefinition,
  currencies: readonly string[],
): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    validateEntityCurrency(
      `Entity "${entityName}" in feature "${feature.name}"`,
      entity,
      currencies,
    );
  }
  // A money-flagged config key derives a money field on the generated mask,
  // which never appears in feature.screens.
  for (const [key, keyDef] of Object.entries(feature.configKeys)) {
    validateLiteralCurrencyCode(
      `Config key "${feature.name}.${key}"`,
      { type: "money", currency: keyDef.currency },
      currencies,
    );
  }
  // A money field on an entity-less form screen names its own currency
  // source — a literal code has to be one the app actually knows,
  // same rule the entity `defaultCurrency` check above applies.
  for (const [screenId, screen] of Object.entries(feature.screens ?? {})) {
    for (const fields of inlineFormFieldMaps(screen)) {
      for (const [fieldName, field] of Object.entries(fields)) {
        validateLiteralCurrencyCode(
          `Screen "${screenId}" in feature "${feature.name}", money field "${fieldName}"`,
          field,
          currencies,
        );
      }
    }
  }
}

export function createApp(config: AppConfig): App {
  const features = dedupeFeatures(config.features);

  // "system" is reserved for SYSTEM_USER — cannot be used as an app role
  if (config.roles.includes("system")) {
    throw new Error('Role "system" is reserved for SYSTEM_USER and cannot be used as an app role');
  }
  for (const feature of features) validateReferencedRoles(feature, config.roles);

  // Merge default + custom currencies, deduplicate
  const currencies = [...new Set([...DEFAULT_CURRENCIES, ...(config.currencies ?? [])])];
  for (const feature of features) validateFeatureCurrencies(feature, currencies);

  // Run boot-time validation before creating registry
  validateBoot(features, config.validateBootOptions);

  return {
    registry: createRegistry(features),
    roles: config.roles,
    softDeleteDefault: config.softDelete ?? true,
    currencies,
  };
}
