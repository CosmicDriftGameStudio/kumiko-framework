import type { TreeActionDef, TreeActionsHandle } from "@cosmicdrift/kumiko-types/tree-node";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_UI_EXTENSION_RULES } from "./boot-validator/definition-ui-extensions-rules.ts";
import type { FeatureBuilderState } from "./feature-builder-state.ts";
import { kebabNameMessage } from "./kebab-name-message.ts";
import { isKebabSegment } from "./qualified-name.ts";
import type { ContentCollectionDefinition, NavDefinition } from "./types/nav.ts";
import type { ScreenDefinition } from "./types/screen.ts";
import type { WorkspaceDefinition } from "./types/workspace.ts";

export function buildScreenMethods<TName extends string>(state: FeatureBuilderState, name: TName) {
  return {
    screen(definition: ScreenDefinition): void {
      assertScreen(state, name, definition.id);
      state.screens[definition.id] = definition;
      if (definition.nav) {
        // Sugar for one nav entry pointing at this screen; beyond these fields,
        // declare a standalone r.nav() instead.
        registerNav(state, name, {
          id: definition.id,
          label: definition.nav.label,
          icon: definition.nav.icon,
          parent: definition.nav.parent,
          order: definition.nav.order,
          screen: `${name}:screen:${definition.id}`,
        });
      }
    },
    nav(definition: NavDefinition): void {
      registerNav(state, name, definition);
    },
    contentCollection(definition: ContentCollectionDefinition): string {
      if (state.contentCollections[definition.id]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.contentCollectionIdDuplicate, {
          message:
            `[Feature ${name}] Content collection "${definition.id}" already registered. ` +
            `Collection ids must be unique per feature.`,
        });
      }
      // registerNav owns the kebab + collision checks, including collisions
      // with a plain r.nav() of the same id.
      registerNav(state, name, {
        id: definition.id,
        label: definition.nav.label,
        icon: definition.nav.icon,
        parent: definition.nav.parent,
        order: definition.nav.order,
        // Nav visibility follows the collection's access unless the caller
        // overrode it — a node the handler would refuse has no business in
        // the sidebar.
        access: definition.nav.access ?? definition.access,
        workspaces: definition.nav.workspaces,
        createAction: definition.nav.createAction,
        actions: definition.nav.actions,
        // The tree children come from a runtime provider keyed on this QN —
        // a collection without it would render as an empty leaf.
        provider: true,
      });
      state.contentCollections[definition.id] = definition;
      return `${name}:nav:${definition.id}`;
    },
    workspace(definition: WorkspaceDefinition): void {
      if (!isKebabSegment(definition.id)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.workspaceIdNotKebab, {
          message: kebabNameMessage(name, "Workspace id", definition.id),
        });
      }
      if (state.workspaces[definition.id]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.workspaceIdDuplicate, {
          message:
            `[Feature ${name}] Workspace "${definition.id}" already registered. ` +
            `Workspace ids must be unique per feature.`,
        });
      }
      state.workspaces[definition.id] = definition;
    },
    treeActions<const TActions extends Record<string, TreeActionDef>>(
      actions: TActions,
    ): TreeActionsHandle<TName, TActions> {
      // A second call is an authoring error that should surface in the feature file
      // (matching the behavior of r.toggleable).
      if (state.treeActions !== undefined) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.treeActionsTwice, {
          message:
            `[Feature ${name}] r.treeActions() already called. ` +
            `Each feature may declare a single tree-actions schema.`,
        });
      }
      state.treeActions = actions;
      // Frozen so callers cannot mutate the map afterward, which would make the
      // pattern AST and runtime lookup diverge.
      return Object.freeze({ id: name, treeActions: actions });
    },
  };
}

function assertScreen(state: FeatureBuilderState, featureName: string, screenId: string): void {
  if (!isKebabSegment(screenId)) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.screenIdNotKebab, {
      message: kebabNameMessage(featureName, "Screen id", screenId),
    });
  }
  if (state.screens[screenId]) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.screenIdDuplicate, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" already registered. ` +
        `Screen ids must be unique per feature.`,
    });
  }
}

// Shared by r.nav(), r.screen()'s inline nav and r.contentCollection(), so every
// path gets the same id-validation and collision checks.
function registerNav(
  state: FeatureBuilderState,
  featureName: string,
  navDefinition: NavDefinition,
): void {
  if (!isKebabSegment(navDefinition.id)) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.navIdNotKebab, {
      message: kebabNameMessage(featureName, "Nav id", navDefinition.id),
    });
  }
  if (state.navs[navDefinition.id]) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.navIdDuplicate, {
      message:
        `[Feature ${featureName}] Nav entry "${navDefinition.id}" already registered. ` +
        `Nav ids must be unique per feature — remove the standalone ` +
        `r.nav("${navDefinition.id}", ...) call or the screen's inline nav.`,
    });
  }
  // Explicit `undefined` values (e.g. `icon: cond ? "x" : undefined`) would trip
  // buildAppSchema's JSON-safety check, so strip them for every nav path.
  // @cast-boundary engine-bridge — filtering undefined keeps the NavDefinition shape.
  state.navs[navDefinition.id] = Object.fromEntries(
    Object.entries(navDefinition).filter(([, value]) => value !== undefined),
  ) as NavDefinition;
}
