// The declared `r.secret()` keys and the secretsEdit screens generated from them.

import { audienceNavShortId } from "./config-feature-keys.ts";
import type { TranslationEntry } from "./types/config.ts";
import type { Registry, SecretKeyDefinition } from "./types/feature.ts";
import type { AccessRule } from "./types/handlers.ts";
import type { NavDefinition } from "./types/nav.ts";
import type { SecretsEditScreenDefinition, SecretsEditSection } from "./types/screen.ts";

export type DeclaredSecret = {
  readonly qn: string;
  readonly feature: string;
  readonly shortKey: string;
  readonly def: SecretKeyDefinition;
};

export function collectDeclaredSecrets(registry: Registry): DeclaredSecret[] {
  const declared = [...registry.getAllSecretKeys()].flatMap(([qn, def]) => {
    const sep = qn.indexOf(":secret:");
    if (sep === -1) return [];
    return [{ qn, feature: qn.slice(0, sep), shortKey: qn.slice(sep + ":secret:".length), def }];
  });
  return declared.sort(
    (a, b) => a.feature.localeCompare(b.feature) || a.shortKey.localeCompare(b.shortKey),
  );
}

// One screen for ALL declared secrets (not one per feature — a per-feature
// nav would collide with the same feature's configEdit nav under
// audience-tenant). `access` mirrors the secrets `set`-handler's own access
// rule verbatim so a screen never permits more than the handler itself does.
export function buildSecretsScreen(
  secrets: readonly DeclaredSecret[],
  access: AccessRule | undefined,
  declaredTranslationKeys: ReadonlySet<string>,
) {
  const generated = buildSecretsEditScreen(
    { screenId: "secrets", secrets, access },
    declaredTranslationKeys,
  );
  const nav: NavDefinition = {
    id: "secrets",
    label: "config.secrets.title",
    parent: audienceNavShortId("tenant"),
    screen: "secrets",
    icon: "lock",
    order: 900,
    ...(access !== undefined && { access }),
  };
  return { ...generated, nav };
}

export function buildSecretsEditScreen(
  {
    screenId,
    secrets,
    access,
  }: {
    readonly screenId: string;
    readonly secrets: readonly DeclaredSecret[];
    readonly access: AccessRule | undefined;
  },
  declaredTranslationKeys: ReadonlySet<string>,
) {
  assertUniqueFieldIds(secrets);
  const sections = [...Map.groupBy(secrets, (s) => s.feature)].map(([feature, ofFeature]) =>
    secretsSection(feature, ofFeature.map(secretFieldId), declaredTranslationKeys),
  );
  const byField = <T>(pick: (s: DeclaredSecret) => T | undefined): Record<string, T> =>
    Object.fromEntries(
      secrets.flatMap((s): [string, T][] => {
        const value = pick(s);
        return value === undefined ? [] : [[secretFieldId(s), value]];
      }),
    );
  const fieldHints = byField((s) => (s.def.hint ? translationKey(s, "hint") : undefined));
  const requiredFields = secrets.filter((s) => s.def.required === true).map(secretFieldId);
  const fieldAccess = byField<AccessRule>((s) =>
    s.def.writeRoles !== undefined ? { roles: [...s.def.writeRoles] } : undefined,
  );
  const screen: SecretsEditScreenDefinition = {
    id: screenId,
    type: "secretsEdit",
    secretKeys: byField((s) => s.qn),
    fieldLabels: byField((s) => translationKey(s, "label")),
    ...(Object.keys(fieldHints).length > 0 && { fieldHints }),
    ...(requiredFields.length > 0 && { requiredFields }),
    ...(Object.keys(fieldAccess).length > 0 && { fieldAccess }),
    sections,
    ...(access !== undefined && { access }),
  };
  const translations = secrets.flatMap((s): [string, TranslationEntry][] => {
    const label: [string, TranslationEntry] = [translationKey(s, "label"), { ...s.def.label }];
    return s.def.hint ? [label, [translationKey(s, "hint"), { ...s.def.hint }]] : [label];
  });
  return { screen, translations: Object.fromEntries(translations) };
}

const secretFieldId = ({ feature, shortKey }: DeclaredSecret): string => `${feature}-${shortKey}`;

const translationKey = (s: DeclaredSecret, part: "label" | "hint"): string =>
  `config.secret.${s.feature}.${s.shortKey}.${part}`;

function assertUniqueFieldIds(secrets: readonly DeclaredSecret[]): void {
  const qnByFieldId = new Map<string, string>();
  for (const secret of secrets) {
    const { qn } = secret;
    const fieldId = secretFieldId(secret);
    const prevQn = qnByFieldId.get(fieldId);
    if (prevQn !== undefined) {
      throw new Error(
        `[Settings-Hub] secrets "${prevQn}" and "${qn}" both resolve to field id "${fieldId}" — rename one secret or its feature.`,
      );
    }
    qnByFieldId.set(fieldId, qn);
  }
}

// Opt-in `${feature}.settings.secrets`: in a selector dashboard this section sits right
// under the plugin's own settings section, which already carries `${feature}.settings`.
function secretsSection(
  feature: string,
  fieldIds: readonly string[],
  declaredTranslationKeys: ReadonlySet<string>,
): SecretsEditSection {
  const secretsTitleKey = `${feature}.settings.secrets`;
  const titleKey = declaredTranslationKeys.has(secretsTitleKey)
    ? secretsTitleKey
    : `${feature}.settings`;
  return {
    ...(declaredTranslationKeys.has(titleKey) && { title: titleKey }),
    fields: fieldIds,
  };
}
