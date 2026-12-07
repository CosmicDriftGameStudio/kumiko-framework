import type { PrimitivesRegistry } from "../primitives.tsx";
import { NativeActionOverflowMenu } from "./action-overflow-menu.tsx";
import { NativeBanner } from "./banner.tsx";
import { NativeButton } from "./button.tsx";
import { NativeCard } from "./card.tsx";
import { NativeConfigCascadeView, NativeConfigSourceBadge } from "./config-display.tsx";
import { NativeCopyButton, NativeShareButton } from "./copy-share.tsx";
import { NativeDataTable } from "./data-table.tsx";
import { NativeDialog } from "./dialog.tsx";
import { NativeDrawer } from "./drawer.tsx";
import { NativeEmbeddedListInput } from "./embedded-list-input.tsx";
import { NativeEmptyState } from "./empty-state.tsx";
import { NativeField } from "./field.tsx";
import { NativeFileValueList, NativePhotoGrid } from "./file-display.tsx";
import { NativeForm, NativeSection } from "./form.tsx";
import { NativeGrid, NativeGridCell } from "./grid.tsx";
import { NativeInput } from "./input.tsx";
import { NativeJsonView } from "./json-view.tsx";
import { NativeKeyValueList } from "./key-value-list.tsx";
import { NativeFillContainer, NativeStickyActionBar } from "./layout-containers.tsx";
import { NativeLink } from "./link.tsx";
import { NativeMetric } from "./metric.tsx";
import { NativeMetricBand } from "./metric-band.tsx";
import { NativeModal } from "./modal.tsx";
import { NativePageHeader } from "./page-header.tsx";
import { createPlaceholder } from "./placeholders.tsx";
import { NativeProgress } from "./progress.tsx";
import { NativeRecordBreadcrumb, NativeRecordSummary } from "./record-guidance.tsx";
import { NativePromoPanel, NativeSecretReveal } from "./share-panels.tsx";
import { NativeStatusBadge } from "./status-badge.tsx";
import {
  NativeRecordSteps,
  NativeStepBar,
  NativeStepList,
  NativeWizardStepGroup,
} from "./step-guidance.tsx";
import { NativeTabs } from "./tabs.tsx";
import { NativeHeading, NativeText } from "./text.tsx";

// `Chart` is optional in the contract: without it chart sections simply do not render.
// Every other entry without a native implementation is a visible placeholder that reports itself.
export function createNativePrimitives(): PrimitivesRegistry {
  return {
    Button: NativeButton,
    DataTable: NativeDataTable,
    StepList: NativeStepList,
    Banner: NativeBanner,
    Field: NativeField,
    Input: NativeInput,
    EmbeddedListInput: NativeEmbeddedListInput,
    Form: NativeForm,
    Section: NativeSection,
    Card: NativeCard,
    Grid: NativeGrid,
    GridCell: NativeGridCell,
    Text: NativeText,
    Heading: NativeHeading,
    Dialog: NativeDialog,
    Modal: NativeModal,
    Drawer: NativeDrawer,
    Lightbox: createPlaceholder("Lightbox"),
    ConfigSourceBadge: NativeConfigSourceBadge,
    ConfigCascadeView: NativeConfigCascadeView,
    Link: NativeLink,
    Progress: NativeProgress,
    StepBar: NativeStepBar,
    WizardStepGroup: NativeWizardStepGroup,
    Tabs: NativeTabs,
    StatusBadge: NativeStatusBadge,
    Metric: NativeMetric,
    JsonView: NativeJsonView,
    FileValueList: NativeFileValueList,
    KeyValueList: NativeKeyValueList,
    FillContainer: NativeFillContainer,
    PageHeader: NativePageHeader,
    MetricBand: NativeMetricBand,
    RecordBreadcrumb: NativeRecordBreadcrumb,
    RecordSummary: NativeRecordSummary,
    PhotoGrid: NativePhotoGrid,
    RecordSteps: NativeRecordSteps,
    ActionOverflowMenu: NativeActionOverflowMenu,
    SecretReveal: NativeSecretReveal,
    StickyActionBar: NativeStickyActionBar,
    CopyButton: NativeCopyButton,
    ShareButton: NativeShareButton,
    PromoPanel: NativePromoPanel,
    EmptyState: NativeEmptyState,
  };
}
