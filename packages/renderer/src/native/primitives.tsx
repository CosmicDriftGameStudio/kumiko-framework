import type { PrimitivesRegistry } from "../primitives.tsx";
import { NativeButton } from "./button.tsx";
import { NativeDataTable } from "./data-table.tsx";
import { createPlaceholder } from "./placeholders.tsx";
import { NativeHeading, NativeText } from "./text.tsx";

// StepList stays a placeholder until its selection logic lives in a neutral module.
// `Chart` is optional in the contract: without it chart sections simply do not render.
// Every other entry without a native implementation is a visible placeholder that reports itself.
export function createNativePrimitives(): PrimitivesRegistry {
  return {
    Button: NativeButton,
    DataTable: NativeDataTable,
    StepList: createPlaceholder("StepList"),
    Banner: createPlaceholder("Banner"),
    Field: createPlaceholder("Field"),
    Input: createPlaceholder("Input"),
    EmbeddedListInput: createPlaceholder("EmbeddedListInput"),
    Form: createPlaceholder("Form"),
    Section: createPlaceholder("Section"),
    Card: createPlaceholder("Card"),
    Grid: createPlaceholder("Grid"),
    GridCell: createPlaceholder("GridCell"),
    Text: NativeText,
    Heading: NativeHeading,
    Dialog: createPlaceholder("Dialog"),
    Modal: createPlaceholder("Modal"),
    Drawer: createPlaceholder("Drawer"),
    Lightbox: createPlaceholder("Lightbox"),
    ConfigSourceBadge: createPlaceholder("ConfigSourceBadge"),
    ConfigCascadeView: createPlaceholder("ConfigCascadeView"),
    Link: createPlaceholder("Link"),
    Progress: createPlaceholder("Progress"),
    StepBar: createPlaceholder("StepBar"),
    WizardStepGroup: createPlaceholder("WizardStepGroup"),
    Tabs: createPlaceholder("Tabs"),
    StatusBadge: createPlaceholder("StatusBadge"),
    Metric: createPlaceholder("Metric"),
    JsonView: createPlaceholder("JsonView"),
    FileValueList: createPlaceholder("FileValueList"),
    KeyValueList: createPlaceholder("KeyValueList"),
    FillContainer: createPlaceholder("FillContainer"),
    PageHeader: createPlaceholder("PageHeader"),
    MetricBand: createPlaceholder("MetricBand"),
    RecordBreadcrumb: createPlaceholder("RecordBreadcrumb"),
    RecordSummary: createPlaceholder("RecordSummary"),
    PhotoGrid: createPlaceholder("PhotoGrid"),
    RecordSteps: createPlaceholder("RecordSteps"),
    ActionOverflowMenu: createPlaceholder("ActionOverflowMenu"),
    SecretReveal: createPlaceholder("SecretReveal"),
    StickyActionBar: createPlaceholder("StickyActionBar"),
    CopyButton: createPlaceholder("CopyButton"),
    ShareButton: createPlaceholder("ShareButton"),
    PromoPanel: createPlaceholder("PromoPanel"),
    EmptyState: createPlaceholder("EmptyState"),
  };
}
