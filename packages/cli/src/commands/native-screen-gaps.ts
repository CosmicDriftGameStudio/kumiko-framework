import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";

/** Hand-built screens that declare neither `native: "web-only"` nor `native: "implemented"`, as `<feature>:<screen id>`. */
export function findUndeclaredNativeScreens(
  features: readonly Pick<FeatureDefinition, "name" | "screens">[],
): readonly string[] {
  return features.flatMap((feature) =>
    Object.values(feature.screens).flatMap((screen) =>
      screen.type === "custom" && screen.dormant !== true && screen.native === undefined
        ? [`${feature.name}:${screen.id}`]
        : [],
    ),
  );
}

export function warnUndeclaredNativeScreens(
  features: readonly Pick<FeatureDefinition, "name" | "screens">[],
  out: { readonly log: (line: string) => void },
): void {
  const screens = findUndeclaredNativeScreens(features);
  if (screens.length === 0) return;
  out.log("");
  for (const line of formatNativeScreenWarning(screens)) out.log(line);
}

export function formatNativeScreenWarning(screens: readonly string[]): readonly string[] {
  return [
    `  Warning: ${screens.length} hand-built screen${screens.length === 1 ? "" : "s"} without a native decision (the native app shows an "open on the web" page):`,
    ...screens.map((screen) => `    ${screen}`),
    '  Declare `native: "web-only"` or `native: "implemented"` on the screen.',
  ];
}
