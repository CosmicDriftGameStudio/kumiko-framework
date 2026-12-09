import type { BootRuleTable } from "./boot-rule.ts";

export const NAV_RULES = {
  screenUnregistered: {
    id: "nav/screen-unregistered",
    summary: "A nav entry's screen is a registered screen qualified name.",
    fix: 'Use "<feature>:screen:<id>" pointing at an r.screen() declaration.',
  },
  parentUnregistered: {
    id: "nav/parent-unregistered",
    summary: "A nav entry's parent is a registered nav entry qualified name.",
    fix: 'Use "<feature>:nav:<id>" pointing at a registered nav entry.',
  },
  workspaceUnregistered: {
    id: "nav/workspace-unregistered",
    summary: "A nav entry self-assigns only to registered workspaces.",
    fix: 'Use "<feature>:workspace:<id>" pointing at an r.workspace() declaration.',
  },
  collapsibleNotPureGroup: {
    id: "nav/collapsible-not-pure-group",
    summary:
      "A collapsible nav entry is a pure group: it sets neither screen, target nor provider.",
    fix: "Remove collapsible, or remove screen/target/provider from the entry.",
  },
  collapsibleNotTopLevel: {
    id: "nav/collapsible-not-top-level",
    summary: "A collapsible nav entry sits at the top level: it sets no parent.",
    fix: "Remove collapsible, or remove parent so the entry becomes a top-level group.",
  },
  collapsedByDefaultWithoutCollapsible: {
    id: "nav/collapsed-by-default-without-collapsible",
    summary: "collapsedByDefault only applies to a collapsible nav entry.",
    fix: "Add collapsible: true to the entry, or remove collapsedByDefault.",
  },
  headingNotPureGroup: {
    id: "nav/heading-not-pure-group",
    summary:
      'A nav entry with display "heading" is a pure group: it sets neither screen, target, provider nor collapsible.',
    fix: 'Remove display: "heading", or remove screen/target/provider/collapsible from the entry.',
  },
  createActionTargetCount: {
    id: "nav/create-action-target-count",
    summary: 'A nav createAction sets exactly one of "screen" and "target".',
    fix: 'Set either "screen" or "target" on the action.',
  },
  createActionScreenUnregistered: {
    id: "nav/create-action-screen-unregistered",
    summary: "A nav createAction screen is a registered screen qualified name.",
    fix: 'Use "<feature>:screen:<id>" pointing at an r.screen() declaration.',
  },
  homeNeedsScreen: {
    id: "nav/home-needs-screen",
    summary: "A nav entry with home: true sets a screen, or the shell has nothing to open.",
    fix: "Set screen on the entry, or remove home.",
  },
  parentCycle: {
    id: "nav/parent-cycle",
    summary: "Nav entry parents form no cycle.",
    fix: "Change or remove the parent of one entry in the cycle.",
  },
  workspaceNavUnregistered: {
    id: "workspace/nav-unregistered",
    summary: "A workspace references only registered nav entries.",
    fix: 'Use "<feature>:nav:<id>" pointing at an r.nav() declaration.',
  },
  multipleDefaultWorkspaces: {
    id: "workspace/multiple-defaults",
    summary: "At most one workspace per app declares default: true.",
    fix: "Remove default: true from all but one workspace.",
  },
} as const satisfies BootRuleTable;
