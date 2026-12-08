import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Translate } from "../headless/index.ts";

export function dashboardDescription(
  screen: DashboardScreenDefinition,
  translate: Translate,
): string | undefined {
  // A raw description is agent-facing prose; only an i18n key is user-facing copy.
  const translatedDescription =
    screen.description !== undefined ? translate(screen.description) : undefined;
  return translatedDescription !== screen.description ? translatedDescription : undefined;
}
