import { TemplateResolverHandlers } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import {
  i18nKey,
  type ListColumnSpec,
  type ListFacetSpec,
  type RowAction,
} from "@cosmicdrift/kumiko-framework/engine";
import type { FieldRenderer } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FormatSpec } from "@cosmicdrift/kumiko-types/screen";
import {
  CREATE_VARIANT_SCREEN_ID,
  DocumentDesignerCells,
  PLATFORM_LAYOUT_EDITOR_SCREEN_ID,
  TEMPLATE_EDITOR_SCREENS,
  type TemplateEditorKind,
} from "./web/constants.ts";

// `native` is the declarative text a native list draws where the web draws the React cell.
function cell(component: string, native?: FormatSpec): FieldRenderer {
  return { react: { __component: component }, ...(native !== undefined && { native }) };
}

function optionTextOf(keyPrefix: string): FormatSpec {
  return { format: "enumOption", keyPrefix };
}

const BASE_COLUMNS: readonly ListColumnSpec[] = [
  {
    field: "title",
    label: i18nKey("documentDesigner.col.template"),
    renderer: cell(DocumentDesignerCells.title, {
      format: "i18nText",
      field: "titleKey",
      fallbackField: "titleFallback",
    }),
  },
  {
    field: "kindGroup",
    onlyWhenDiffering: true,
    label: i18nKey("documentDesigner.col.kind"),
    renderer: cell(DocumentDesignerCells.kind, optionTextOf("documentDesigner.kind.")),
  },
  {
    field: "origin",
    onlyWhenDiffering: true,
    label: i18nKey("documentDesigner.col.origin"),
    renderer: cell(DocumentDesignerCells.origin, optionTextOf("documentDesigner.source.")),
  },
  {
    field: "locales",
    label: i18nKey("documentDesigner.col.locales"),
    hideOnNarrow: true,
    renderer: cell(DocumentDesignerCells.locales),
  },
  {
    field: "status",
    label: i18nKey("documentDesigner.col.status"),
    renderer: cell(DocumentDesignerCells.status, optionTextOf("documentDesigner.status.")),
  },
];

const USED_BY_COLUMN: ListColumnSpec = {
  field: "usedBy",
  onlyWhenDiffering: true,
  label: i18nKey("documentDesigner.col.usedBy"),
  hideOnNarrow: true,
  renderer: cell(DocumentDesignerCells.usedBy),
};

const MODIFIED_AT_COLUMN: ListColumnSpec = {
  field: "modifiedAt",
  label: i18nKey("documentDesigner.col.modifiedAt"),
  hideOnNarrow: true,
  renderer: cell(DocumentDesignerCells.modifiedAt),
};

const OVERRIDDEN_BY_COLUMN: ListColumnSpec = {
  field: "overriddenBy",
  label: i18nKey("documentDesigner.col.overriddenBy"),
  virtual: true,
  hideOnNarrow: true,
  renderer: cell(DocumentDesignerCells.overriddenBy),
};

export function templateColumns(options: { readonly platform: boolean }): ListColumnSpec[] {
  // Next to the customisations the uses would squeeze the titles; the customisations drawer lists them.
  const uses = options.platform ? [] : [USED_BY_COLUMN];
  const customisations = options.platform ? [OVERRIDDEN_BY_COLUMN] : [];
  return [...BASE_COLUMNS, ...uses, MODIFIED_AT_COLUMN, ...customisations];
}

export const TEMPLATE_FACETS: readonly ListFacetSpec[] = [
  {
    field: "kindGroup",
    type: "select",
    label: i18nKey("documentDesigner.facet.kind"),
    options: [
      { value: "mail", label: i18nKey("documentDesigner.kind.mail") },
      { value: "pdf", label: i18nKey("documentDesigner.kind.pdf") },
      { value: "layout", label: i18nKey("documentDesigner.kind.layout") },
    ],
  },
  {
    field: "origin",
    type: "select",
    label: i18nKey("documentDesigner.facet.origin"),
    options: [
      { value: "system", label: i18nKey("documentDesigner.source.system") },
      { value: "tenant", label: i18nKey("documentDesigner.source.tenant") },
    ],
  },
  {
    field: "status",
    type: "select",
    label: i18nKey("documentDesigner.facet.status"),
    options: [
      { value: "active", label: i18nKey("documentDesigner.status.active") },
      { value: "draft", label: i18nKey("documentDesigner.status.draft") },
      { value: "archived", label: i18nKey("documentDesigner.status.archived") },
    ],
  },
];

function isLayoutKind(kind: TemplateEditorKind): boolean {
  return kind === "mail-layout" || kind === "pdf-layout";
}

const EDITABLE_KINDS: readonly TemplateEditorKind[] = [
  "mail",
  "document-pdf",
  "mail-layout",
  "pdf-layout",
];

const RESET_LOCKED_OVERRIDE_ACTION: RowAction = {
  id: "reset-locked-override",
  label: i18nKey("documentDesigner.action.resetLockedOverride"),
  handler: TemplateResolverHandlers.resetToSystem,
  payload: { map: { id: "lockedOverrideId" } },
  confirm: i18nKey("documentDesigner.action.resetLockedOverride.confirm"),
  confirmLabel: i18nKey("documentDesigner.action.resetLockedOverride.confirmLabel"),
  style: "danger",
  visible: { field: "canResetLockedOverride", eq: true },
};

// The screen the row is opened from fixes the layout scope: the platform overview edits the system
// layout, the tenant overview always the tenant's own, even for a SystemAdmin on a system-origin row.
export function templateRowActions(options: { readonly platform: boolean }): RowAction[] {
  const editActions = EDITABLE_KINDS.flatMap((kind): RowAction[] => {
    const screen =
      options.platform && isLayoutKind(kind)
        ? PLATFORM_LAYOUT_EDITOR_SCREEN_ID
        : TEMPLATE_EDITOR_SCREENS[kind];
    if (screen === undefined) return [];
    return [
      {
        kind: "navigate",
        id: `edit-${kind}`,
        label: i18nKey("documentDesigner.action.edit"),
        screen,
        params: { pick: ["slug", "kind"] },
        visible: { field: "kind", eq: kind },
      },
    ];
  });
  // The handler creates a tenant row, which the system tenant may not own.
  const variantActions: RowAction[] = options.platform
    ? []
    : [
        {
          kind: "drawer",
          id: "create-variant",
          label: i18nKey("documentDesigner.action.createVariant"),
          screen: CREATE_VARIANT_SCREEN_ID,
          params: { map: { baseSlug: "slug", locale: "locale" } },
          visible: { field: "variantsEnabled", eq: true },
        },
      ];
  return [...editActions, ...variantActions, RESET_LOCKED_OVERRIDE_ACTION];
}
