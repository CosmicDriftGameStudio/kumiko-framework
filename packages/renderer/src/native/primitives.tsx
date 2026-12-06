import type { PrimitivesRegistry } from "../primitives.tsx";
import { NativeBanner } from "./banner.tsx";
import { NativeButton } from "./button.tsx";
import { NativeCard } from "./card.tsx";
import { NativeDataTable } from "./data-table.tsx";
import { NativeDialog } from "./dialog.tsx";
import { NativeEmptyState } from "./empty-state.tsx";
import { NativeField } from "./field.tsx";
import { NativeForm, NativeSection } from "./form.tsx";
import { NativeGrid, NativeGridCell } from "./grid.tsx";
import { NativeInput } from "./input.tsx";
import { NativeKeyValueList } from "./key-value-list.tsx";
import { NativeLink } from "./link.tsx";
import { NativeMetric } from "./metric.tsx";
import { NativeModal } from "./modal.tsx";
import { createPlaceholder } from "./placeholders.tsx";
import { NativeProgress } from "./progress.tsx";
import { NativeStatusBadge } from "./status-badge.tsx";
import { NativeHeading, NativeText } from "./text.tsx";

// StepList stays a placeholder until its selection logic lives in a neutral module.
// `Chart` is optional in the contract: without it chart sections simply do not render.
// Every other entry without a native implementation is a visible placeholder that reports itself.
export function createNativePrimitives(): PrimitivesRegistry {
  return {
    Button: NativeButton,
    DataTable: NativeDataTable,
    StepList: createPlaceholder("StepList"),
    Banner: NativeBanner,
    Field: NativeField,
    Input: NativeInput,
    EmbeddedListInput: createPlaceholder("EmbeddedListInput"),
    Form: NativeForm,
    Section: NativeSection,
    Card: NativeCard,
    Grid: NativeGrid,
    GridCell: NativeGridCell,
    Text: NativeText,
    Heading: NativeHeading,
    Dialog: NativeDialog,
    Modal: NativeModal,
    Drawer: createPlaceholder("Drawer"),
    Lightbox: createPlaceholder("Lightbox"),
    ConfigSourceBadge: createPlaceholder("ConfigSourceBadge"),
    ConfigCascadeView: createPlaceholder("ConfigCascadeView"),
    Link: NativeLink,
    Progress: NativeProgress,
    StepBar: createPlaceholder("StepBar"),
    WizardStepGroup: createPlaceholder("WizardStepGroup"),
    Tabs: createPlaceholder("Tabs"),
    StatusBadge: NativeStatusBadge,
    Metric: NativeMetric,
    JsonView: createPlaceholder("JsonView"),
    FileValueList: createPlaceholder("FileValueList"),
    KeyValueList: NativeKeyValueList,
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
    EmptyState: NativeEmptyState,
  };
}
