import type {
  EntityListScreenDefinition,
  ListToolbarActionsPlacement,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "./feature-schema.ts";
import { lastSegment } from "./qn.ts";
import { navigateTargetAllows } from "./screen-access.ts";
import { resolveCreateScreenId } from "./screen-shared.tsx";

export type CreateTarget = {
  readonly screenId: string;
  /** i18n key of the button; absent, the list's own name stands for it. */
  readonly label: string | undefined;
  /** Cap the create screen counts against; the entry is disabled while it is full. */
  readonly createCap?: string;
};

/** The list page puts primary toolbar actions into its header, every one with placement "header". */
export function isHeaderPromotedAction(
  style: string | undefined,
  placement: ListToolbarActionsPlacement | undefined,
): boolean {
  return placement === "header" || style === "primary";
}

/**
 * What a list's own page offers as its plus: the create screen, then the navigate actions it
 * promotes into the header, minus targets the role may not open.
 */
export function createTargetsOf(
  screen: EntityListScreenDefinition | ProjectionListScreenDefinition,
  owner: FeatureSchema,
  features: readonly FeatureSchema[],
  userRoles: readonly string[] | undefined,
): readonly CreateTarget[] {
  const createScreenId =
    screen.type !== "entityList" || screen.allowCreate === false
      ? undefined
      : resolveCreateScreenId(owner, screen.entity, screen.createScreen, screen.createUnavailable);
  return [
    ...(createScreenId === undefined
      ? []
      : [
          {
            screenId: createScreenId,
            label: screen.type === "entityList" ? screen.createLabel : undefined,
            ...(screen.type === "entityList" &&
              screen.createCap !== undefined && { createCap: screen.createCap }),
          },
        ]),
    ...(screen.toolbarActions ?? []).flatMap((action) =>
      action.kind === "navigate" &&
      // The list page shows gated actions only after a gate query answered; the start page runs none per list, so it leaves them out.
      action.visibleWhen === undefined &&
      action.disabled === undefined &&
      isHeaderPromotedAction(action.style, screen.toolbarActionsPlacement) &&
      navigateTargetAllows({ screen: action.screen }, features, userRoles)
        ? [{ screenId: lastSegment(action.screen), label: action.label }]
        : [],
    ),
  ];
}
