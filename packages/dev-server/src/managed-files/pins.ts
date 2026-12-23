import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";

// peerDependencies stay out: libraries declare a lower bound (>=x.y.z) on purpose.
const DEPENDENCY_BLOCKS = ["dependencies", "devDependencies", "optionalDependencies"] as const;

const OVERRIDE_BLOCKS = ["overrides", "resolutions"] as const;

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

type PinScope = "@cosmicdrift" | "@cosmicdriftgamestudio";

function pinScopeOf(name: string): PinScope | undefined {
  if (name === "create-kumiko-app" || name.startsWith("@cosmicdrift/kumiko-")) {
    return "@cosmicdrift";
  }
  if (name.startsWith("@cosmicdriftgamestudio/kumiko-")) return "@cosmicdriftgamestudio";
  return undefined;
}

function dependencyEntries(block: unknown): readonly [string, string][] {
  if (!isPlainObject(block)) return [];
  return Object.entries(block).flatMap(([name, spec]): [string, string][] =>
    typeof spec === "string" ? [[name, spec]] : [],
  );
}

function overrideNames(block: unknown): readonly string[] {
  return isPlainObject(block) ? Object.keys(block) : [];
}

function kumikoPins(packageJson: unknown) {
  return DEPENDENCY_BLOCKS.flatMap((blockName) =>
    dependencyEntries(propertyOf(packageJson, blockName)).flatMap(([name, spec]) => {
      const scope = pinScopeOf(name);
      if (scope === undefined || spec.startsWith("workspace:")) return [];
      return [{ blockName, name, spec, scope }];
    }),
  );
}

/** Errors for Kumiko dependencies of an app: every one exact, one version per scope, and no override of them. */
export function findKumikoPinErrors(packageJson: unknown): readonly string[] {
  const pins = kumikoPins(packageJson);
  const notExact = pins
    .filter(({ spec }) => !EXACT_VERSION.test(spec))
    .map(
      ({ blockName, name, spec }) =>
        `package.json#${blockName}: ${name}@${spec} is not an exact version. Pin it without ^ or ~ (kumiko-upgrade --apply rewrites the pins).`,
    );
  const overridden = OVERRIDE_BLOCKS.flatMap((blockName) =>
    overrideNames(propertyOf(packageJson, blockName))
      .filter((name) => pinScopeOf(name) !== undefined)
      .map(
        (name) =>
          `package.json#${blockName}: ${name} is overridden. Kumiko packages pin each other exactly, so the override only hides a drift; remove it and pin the dependency directly.`,
      ),
  );
  const exact = pins.filter(({ spec }) => EXACT_VERSION.test(spec));
  const drifting = [...Map.groupBy(exact, ({ scope }) => scope)].flatMap(([scope, scoped]) => {
    const versions = [...new Set(scoped.map(({ spec }) => spec))].sort(compareByCodepoint);
    if (versions.length < 2) return [];
    return [
      `package.json: ${scope} packages are pinned to ${versions.length} versions (${versions.join(", ")}). Use one version per scope.`,
    ];
  });
  return [...notExact, ...overridden, ...drifting];
}
