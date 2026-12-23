import { normalizeListColumn } from "../screen-helpers.ts";
import type {
  DashboardListPanel,
  DashboardPanelDefinition,
  DashboardScreenDefinition,
  DashboardStatGroupPanel,
  DashboardStatPanel,
  DashboardTextPanel,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { DASHBOARD_RULES } from "./screens-dashboard-rules.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";
import { isSelectOptionTone } from "./select-option-tone.ts";

const STAT_GROUP_COLUMN_COUNTS: readonly unknown[] = [2, 3, 4];
const LIST_NARROW_LAYOUTS: readonly unknown[] = ["cards", "line"];
const ROW_TONE_MARKERS: readonly unknown[] = ["bar", "dot"];

function validateListNarrowTexts(
  context: string,
  panel: DashboardListPanel,
  narrow: NonNullable<DashboardListPanel["narrow"]>,
): void {
  if (narrow.titleField !== undefined) {
    const hasHintColumn = panel.columns.some(
      (column) => normalizeListColumn(column).hint !== undefined,
    );
    if (narrow.layout === "line" || !hasHintColumn || narrow.titleField.trim().length === 0) {
      throw bootRuleError(DASHBOARD_RULES.listNarrowFieldUnknown, {
        message: `${context} sets narrow.titleField "${narrow.titleField}", which needs a non-empty field name, the "cards" layout and a hint column whose sentence it replaces.`,
      });
    }
  }
  if (
    narrow.moreText !== undefined &&
    (narrow.layout !== "line" || narrow.moreText.trim().length === 0)
  ) {
    throw bootRuleError(DASHBOARD_RULES.listNarrowInvalid, {
      message: `${context} sets narrow.moreText, which needs a non-empty i18n key and narrow.layout "line" (the only layout that draws it).`,
    });
  }
}

function validateListLook(context: string, panel: DashboardListPanel): void {
  if (panel.icon !== undefined && panel.narrow?.layout !== "line") {
    throw bootRuleError(DASHBOARD_RULES.listNarrowInvalid, {
      message: `${context} sets icon, which only the narrow.layout "line" draws. Set narrow.layout "line" or remove icon.`,
    });
  }
  if (panel.footerLink?.narrowOnly === true && panel.narrow?.layout !== "line") {
    throw bootRuleError(DASHBOARD_RULES.listNarrowInvalid, {
      message: `${context} sets footerLink.narrowOnly, which only serves the narrow.layout "line". Set narrow.layout "line" or remove narrowOnly (the footer link would never be drawn).`,
    });
  }
  if (panel.rowToneMarker !== undefined && !ROW_TONE_MARKERS.includes(panel.rowToneMarker)) {
    throw bootRuleError(DASHBOARD_RULES.listRowToneMarkerInvalid, {
      message: `${context} rowToneMarker "${String(panel.rowToneMarker)}" is not "bar" or "dot".`,
    });
  }
}

function validateListNarrow(context: string, panel: DashboardListPanel): void {
  const { narrow } = panel;
  validateListLook(context, panel);
  // skip: the list keeps its table on a phone
  if (narrow === undefined) return;
  if (narrow.limit !== undefined && (!Number.isInteger(narrow.limit) || narrow.limit < 1)) {
    throw bootRuleError(DASHBOARD_RULES.listNarrowInvalid, {
      message: `${context} narrow.limit "${String(
        narrow.limit,
      )}" is not a positive integer. Set it to a whole number of at least 1.`,
    });
  }
  if (narrow.layout !== undefined && !LIST_NARROW_LAYOUTS.includes(narrow.layout)) {
    throw bootRuleError(DASHBOARD_RULES.listNarrowInvalid, {
      message: `${context} narrow.layout "${String(narrow.layout)}" is not "cards" or "line".`,
    });
  }
  if (narrow.field !== undefined) {
    if (narrow.layout !== "line" || narrow.field.trim().length === 0) {
      throw bootRuleError(DASHBOARD_RULES.listNarrowFieldUnknown, {
        message: `${context} sets narrow.field "${narrow.field}", which needs narrow.layout "line" and a non-empty name of a field of the query output.`,
      });
    }
  }
  validateListNarrowTexts(context, panel, narrow);
  if (narrow.layout === "line" && panel.footerLink === undefined) {
    throw bootRuleError(DASHBOARD_RULES.listNarrowLineWithoutFooterLink, {
      message: `${context} sets narrow.layout "line" without footerLink — the line links to it. Add footerLink or use "cards".`,
    });
  }
}

const ROW_LINK_ICONS: readonly unknown[] = ["arrow", "chevron"];
const ROW_LINK_PRESENTATIONS: readonly unknown[] = ["page", "popup"];

function validateRowLinkPresentation(
  context: string,
  rowLink: NonNullable<DashboardListPanel["rowLink"]>,
): void {
  const { presentation } = rowLink;
  if (presentation === undefined) return;
  if (!ROW_LINK_PRESENTATIONS.includes(presentation)) {
    throw bootRuleError(DASHBOARD_RULES.listRowLinkInvalid, {
      message: `${context} rowLink.presentation "${String(
        presentation,
      )}" is not "page" or "popup".`,
    });
  }
  if (rowLink.screenField !== undefined) {
    throw bootRuleError(DASHBOARD_RULES.listRowLinkInvalid, {
      message: `${context} rowLink.presentation only goes with screen, not screenField.`,
    });
  }
  if (presentation !== "popup") return;
  if (rowLink.screen === undefined) {
    throw bootRuleError(DASHBOARD_RULES.listRowLinkInvalid, {
      message: `${context} rowLink.presentation "popup" needs a fixed target screen; screenField rows name their target per row. Use screen with paramField or presentation "page".`,
    });
  }
  if (rowLink.paramField === undefined) {
    throw bootRuleError(DASHBOARD_RULES.listRowLinkInvalid, {
      message: `${context} rowLink.presentation "popup" needs paramField: the popup opens the record named by its entityId.`,
    });
  }
}

/** The screen itself is checked by validateDashboardPanelLink; this covers the rest of the shape. */
export function validateListRowLinkShape(context: string, panel: DashboardListPanel): void {
  const { rowLink } = panel;
  // skip: the rows are not links
  if (rowLink === undefined) return;
  if ((rowLink.screen === undefined) === (rowLink.screenField === undefined)) {
    throw bootRuleError(DASHBOARD_RULES.listRowLinkInvalid, {
      message: `${context} rowLink sets ${rowLink.screen === undefined ? "neither screen nor screenField" : "both screen and screenField"}. Name one target screen with screen, or the row field holding it with screenField.`,
    });
  }
  if (rowLink.screen !== undefined && rowLink.paramsField !== undefined) {
    throw bootRuleError(DASHBOARD_RULES.listRowLinkInvalid, {
      message: `${context} rowLink combines screen with paramsField. Use paramField with screen, paramsField with screenField.`,
    });
  }
  if (rowLink.screenField !== undefined && rowLink.paramField !== undefined) {
    throw bootRuleError(DASHBOARD_RULES.listRowLinkInvalid, {
      message: `${context} rowLink combines screenField with paramField. Use paramsField with screenField, paramField with screen.`,
    });
  }
  for (const [option, field] of [
    ["paramField", rowLink.paramField],
    ["screenField", rowLink.screenField],
    ["paramsField", rowLink.paramsField],
  ] as const) {
    if (field !== undefined && field.trim().length === 0) {
      throw bootRuleError(DASHBOARD_RULES.listRowLinkInvalid, {
        message: `${context} rowLink.${option} is empty. Name the row field or remove it.`,
      });
    }
  }
  validateRowLinkPresentation(context, rowLink);
  if (rowLink.icon !== undefined && !ROW_LINK_ICONS.includes(rowLink.icon)) {
    throw bootRuleError(DASHBOARD_RULES.listRowLinkInvalid, {
      message: `${context} rowLink.icon "${String(rowLink.icon)}" is not "arrow" or "chevron".`,
    });
  }
}

// "strip" is the default only without a label; a labelled group defaults to "cards".
function isTitledStrip(panel: DashboardStatGroupPanel): boolean {
  return panel.label !== undefined && panel.layout === "strip";
}

function validateStatGroupChildren(context: string, panel: DashboardStatGroupPanel): void {
  // "native" hides only in the app, which the check below covers.
  const hiddenOnWebNarrow = (stat: DashboardStatGroupPanel["stats"][number]): boolean =>
    stat.hideOnNarrow === true || stat.hideOnNarrow === "web";
  if (panel.stats.length > 0 && panel.stats.every(hiddenOnWebNarrow)) {
    throw bootRuleError(DASHBOARD_RULES.statGroupChildHideOnNarrow, {
      message: `${context} hides every child on narrow — set hideOnNarrow on the whole group instead.`,
    });
  }
  // hideOnNarrow "web" keeps a child in the native app, so only `true` counts there.
  const hiddenInNativeApp = (stat: DashboardStatGroupPanel["stats"][number]): boolean =>
    stat.hideInNativeApp === true || stat.hideOnNarrow === true || stat.hideOnNarrow === "native";
  if (panel.stats.length > 0 && panel.stats.every(hiddenInNativeApp)) {
    throw bootRuleError(DASHBOARD_RULES.statGroupChildHideOnNarrow, {
      message: `${context} hides every child in the native app — set hideInNativeApp on the whole group instead.`,
    });
  }
  for (const stat of panel.stats) {
    if (stat.narrowLabel !== undefined && !isTitledStrip(panel)) {
      throw bootRuleError(DASHBOARD_RULES.statNarrowLabelOutsideGroup, {
        message: `${context} child "${stat.id}" sets narrowLabel, but only the one-line phone strip of a titled group with layout "strip" draws it. Give the group a label and layout "strip", or remove narrowLabel.`,
      });
    }
    if (stat.column !== undefined) {
      throw bootRuleError(DASHBOARD_RULES.layoutInvalid, {
        message: `${context} child "${stat.id}" sets column — set it on the whole group instead.`,
      });
    }
    if (stat.narrowOrder !== undefined) {
      throw bootRuleError(DASHBOARD_RULES.narrowOrderInvalid, {
        message: `${context} child "${stat.id}" sets narrowOrder — set it on the whole group instead.`,
      });
    }
    if (stat.narrowLabel !== undefined && stat.narrowLabel.trim().length === 0) {
      throw bootRuleError(DASHBOARD_RULES.statNarrowLabelOutsideGroup, {
        message: `${context} child "${stat.id}" sets an empty narrowLabel. Name an i18n key or remove it.`,
      });
    }
  }
}

function validateStatGroupNarrow(context: string, panel: DashboardStatGroupPanel): void {
  validateStatGroupChildren(context, panel);
  if (panel.icon !== undefined && !isTitledStrip(panel)) {
    throw bootRuleError(DASHBOARD_RULES.statGroupIconWithoutTitledStrip, {
      message: `${context} sets icon without a label or with layout "cards" — only the titled strip draws it. Add a label and layout "strip", or remove icon.`,
    });
  }
  if (panel.narrow !== undefined && !isTitledStrip(panel)) {
    throw bootRuleError(DASHBOARD_RULES.statGroupNarrowWithoutTitledStrip, {
      message: `${context} sets narrow without a label or with layout "cards" — only the titled strip has a phone line to tint. Add a label and layout "strip", or remove narrow.`,
    });
  }
  if (panel.narrow?.tone !== undefined && !isSelectOptionTone(panel.narrow.tone)) {
    throw bootRuleError(DASHBOARD_RULES.statGroupNarrowToneInvalid, {
      message: `${context} narrow.tone "${String(panel.narrow.tone)}" is not a select option tone.`,
    });
  }
  // skip: no column count declared
  if (panel.columns === undefined) return;
  if (!STAT_GROUP_COLUMN_COUNTS.includes(panel.columns)) {
    throw bootRuleError(DASHBOARD_RULES.statGroupColumnsInvalid, {
      message: `${context} columns "${String(panel.columns)}" is not 2, 3 or 4.`,
    });
  }
  const layout = panel.layout ?? (panel.label === undefined ? "strip" : "cards");
  if (layout !== "cards") {
    throw bootRuleError(DASHBOARD_RULES.statGroupColumnsInvalid, {
      message: `${context} sets columns on a "strip" group — columns only lays out layout "cards". Give the group a label or layout: "cards", or remove columns.`,
    });
  }
}

function validateTextNarrow(context: string, panel: DashboardTextPanel): void {
  // skip: no narrow variant
  if (panel.narrowBlocks === undefined) return;
  if (panel.narrowBlocks.length === 0 || (panel.blocks ?? []).length === 0) {
    throw bootRuleError(DASHBOARD_RULES.textNarrowBlocksWithoutBlocks, {
      message: `${context} sets narrowBlocks without blocks, or an empty narrowBlocks. Declare blocks (shown from sm up) and at least one narrow block, or remove narrowBlocks.`,
    });
  }
}

function validateStatNarrowLabel(context: string, panel: DashboardStatPanel): void {
  if (panel.narrowLabel !== undefined) {
    throw bootRuleError(DASHBOARD_RULES.statNarrowLabelOutsideGroup, {
      message: `${context} sets narrowLabel outside a stat-group — only the one-line phone strip of a titled stat-group draws it. Move the stat into a group or remove narrowLabel.`,
    });
  }
}

function validateNarrowOrder(context: string, panel: DashboardPanelDefinition): void {
  const { narrowOrder } = panel;
  // skip: declared order
  if (narrowOrder === undefined) return;
  if (!Number.isInteger(narrowOrder) || narrowOrder < 0) {
    throw bootRuleError(DASHBOARD_RULES.narrowOrderInvalid, {
      message: `${context} narrowOrder "${String(narrowOrder)}" is not an integer of at least 0.`,
    });
  }
}

const PANEL_COLUMNS: readonly unknown[] = ["side", "top"];

function validateListColumnVariants(context: string, panel: DashboardListPanel): void {
  for (const spec of panel.columns) {
    const column = normalizeListColumn(spec);
    // skip: default outline look
    if (column.variant === undefined) continue;
    if (column.variant !== "primary" || column.display !== "button") {
      throw bootRuleError(DASHBOARD_RULES.listColumnVariantInvalid, {
        message: `${context} column "${column.field}" sets variant "${String(
          column.variant,
        )}", which must be "primary" and needs display: "button".`,
      });
    }
  }
}

export function validateDashboardLayout(
  site: ScreenSite<"dashboard">,
  screen: DashboardScreenDefinition,
): void {
  const prefix = site.where;
  if (screen.layout !== undefined && screen.layout !== "main-side") {
    throw bootRuleError(DASHBOARD_RULES.layoutInvalid, {
      message: `${prefix} layout "${String(screen.layout)}" is not "main-side".`,
    });
  }
  if (
    screen.sideWidth !== undefined &&
    (screen.sideWidth !== "wide" || screen.layout !== "main-side")
  ) {
    throw bootRuleError(DASHBOARD_RULES.layoutInvalid, {
      message: `${prefix} sideWidth "${String(
        screen.sideWidth,
      )}" must be "wide" and needs layout: "main-side".`,
    });
  }
  for (const panel of screen.panels) {
    // skip: panel stays in the main column
    if (panel.column === undefined) continue;
    if (screen.layout !== "main-side" || !PANEL_COLUMNS.includes(panel.column)) {
      throw bootRuleError(DASHBOARD_RULES.layoutInvalid, {
        message: `${prefix} panel "${panel.id}" sets column "${String(
          panel.column,
        )}", which needs layout: "main-side" and the value "side" or "top".`,
      });
    }
  }
}

// Phone-layout options per panel kind; `hideOnNarrow` itself is a plain flag with no cross-field rule.
export function validateDashboardPanelNarrow(
  site: ScreenSite<"dashboard">,
  panel: DashboardPanelDefinition,
): void {
  const prefix = site.where;
  validateNarrowOrder(`${prefix} panel "${panel.id}"`, panel);
  if (panel.kind === "stat") validateStatNarrowLabel(`${prefix} stat "${panel.id}"`, panel);
  if (panel.kind === "list") {
    validateListNarrow(`${prefix} list-panel "${panel.id}"`, panel);
    validateListColumnVariants(`${prefix} list-panel "${panel.id}"`, panel);
  } else if (panel.kind === "stat-group") {
    validateStatGroupNarrow(`${prefix} stat-group "${panel.id}"`, panel);
  } else if (panel.kind === "text") validateTextNarrow(`${prefix} text-panel "${panel.id}"`, panel);
}
