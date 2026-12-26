// Mid-level widgets — compositions built from primitives (Card, DataTable,
// Banner) and theme tokens. For custom screens, check here before building.
// Catalog: docs.kumiko.rocks → Guides → Widgets; visual overview in the
// styleguide sample.

export type {
  StackedAreaDateFormat,
  StackedAreaInitialWindow,
  StackedAreaRangeOption,
  StackedAreaRanges,
  StackedAreaWindowSelection,
} from "../../app/chart-viewport.ts";
export type { AiTextEndAction } from "./ai-text-end-action.tsx";
export {
  AiTextArea,
  type AiTextAreaProps,
  AiTextField,
  type AiTextFieldProps,
} from "./ai-text-field.tsx";
export { AttachmentCard } from "./attachment-card.tsx";
export { AttachmentChip } from "./attachment-chip.tsx";
export { niceTicks } from "./chart-scale.ts";
export {
  type ChartLine,
  type ChartMarker,
  type ChartSeries,
  type ChartTone,
  SegmentBarChart,
  type SegmentBarRow,
  StackedAreaChart,
  StackedBarChart,
  StatusBarChart,
  type StatusBarEntry,
  smoothPath,
  TimeseriesChart,
  type TimeseriesHeight,
  type TimeseriesPoint,
  type TimeseriesReferenceLine,
  type TimeseriesXAxis,
  type TimeseriesYAxis,
} from "./charts.tsx";
export { ChoiceCards } from "./choice-cards.tsx";
export { ClampedText } from "./clamped-text.tsx";
export { CollapsibleSection } from "./collapsible-section.tsx";
export { Composer, type ComposerProps } from "./composer.tsx";
export { type DashboardListColumn, DashboardListTable } from "./dashboard-list.tsx";
export { DetailList } from "./detail-list.tsx";
export {
  DivergingBarChart,
  type DivergingBarChartProps,
  type DivergingBarRow,
} from "./diverging-bar-chart.tsx";
export { Drawer, type DrawerPanelProps } from "./drawer.tsx";
export { FeedList, type FeedRow } from "./feed-list.tsx";
export { FilePickButton, type FilePickButtonProps } from "./file-pick-button.tsx";
export {
  FloatingPanel,
  type FloatingPanelGeometry,
  type FloatingPanelPlacement,
  type FloatingPanelProps,
} from "./floating-panel.tsx";
export {
  BooleanField,
  type BooleanFieldProps,
  DateField,
  type DateFieldProps,
  FileField,
  type FileFieldProps,
  MoneyField,
  NumberField,
  type NumberFieldProps,
  PercentField,
  RangeField,
  type RangeFieldProps,
  SelectField,
  type SelectFieldProps,
  TextareaField,
  type TextareaFieldProps,
  TextField,
  type TextFieldProps,
} from "./form-fields.tsx";
export { HtmlMailFrame } from "./html-mail-frame.tsx";
export {
  InfinityList,
  type InfinityListProps,
  type InfinityListSelection,
} from "./infinity-list.tsx";
export { MessageReader } from "./message-reader.tsx";
export {
  type MessageAttachment,
  type MessageBody,
  type MessageReaderProps,
  type MessageReaderTab,
  MessageThread,
  type MessageThreadProps,
  type ThreadMessage,
} from "./message-thread.tsx";
export { MobileTopBar, type MobileTopBarProps } from "./mobile-top-bar.tsx";
export { ModeSwitch, type ModeSwitchVariant } from "./mode-switch.tsx";
export {
  type HistogramBin,
  HistogramChart,
  type HistogramChartProps,
  type NumericAxis,
  type NumericDomain,
  NumericLineChart,
  type NumericLineChartProps,
  type NumericLineSeries,
  type NumericPoint,
  type NumericReferenceLine,
  type SignedBarBucket,
  SignedBarChart,
  type SignedBarChartProps,
} from "./numeric-charts.tsx";
export { PaperSheet } from "./paper-sheet.tsx";
export {
  type PdfMatchInfo,
  PdfPreview,
  type PdfPreviewProps,
  type PdfPreviewSource,
} from "./pdf-preview.tsx";
export { type PhotoSlotSpec, PhotoSlots, type PhotoSlotsProps } from "./photo-slots.tsx";
export {
  PlanCard,
  type PlanCardActionSlot,
  type PlanCardLinkSlot,
  type PlanCardPrice,
  type PlanCardProps,
  PlanGrid,
  type PlanGridProps,
} from "./plan-card.tsx";
export { type PreviewDevice, PreviewWidthFrame } from "./preview-width-frame.tsx";
export { ProgressBar } from "./progress-bar.tsx";
export { ProgressList, type ProgressListRow } from "./progress-list.tsx";
export { PublicShell, type PublicShellProps, type PublicShellVariant } from "./public-shell.tsx";
export { QueryTable, type QueryTableColumn, type QueryTableProps } from "./query-table.tsx";
export { RadioStrip } from "./radio-strip.tsx";
export {
  type ComparisonMetric,
  ComparisonTable,
  type ResultColumn,
  ResultPanel,
  ResultTable,
} from "./result-panel.tsx";
export { SectionCard } from "./section-card.tsx";
export { SectionNavLayout, type SectionNavLayoutProps } from "./section-nav-layout.tsx";
export {
  SideBySideTable,
  type SideBySideTableCell,
  type SideBySideTableColumn,
  type SideBySideTableRow,
} from "./side-by-side-table.tsx";
export type { StackedAreaChartProps } from "./stacked-area-props.ts";
export {
  MiniStat,
  Sparkline,
  StatCard,
  type StatDelta,
  StatStripCell,
  type StatTone,
} from "./stat.tsx";
export { EmptyState, ErrorState, LoadingState } from "./states.tsx";
export {
  STATUS_TONE_TEXT,
  StatusBadge,
  type StatusBadgeTone,
  type StatusTone,
} from "./status-badge.tsx";
export { StepBar } from "./step-bar.tsx";
export {
  type StepAction,
  StepList,
  type StepListItem,
  type StepListProps,
  type StepListSelection,
  type StepSelectability,
  type StepSelectionAction,
  type StepSource,
  type StepStatus,
  type StepTag,
} from "./step-list.tsx";
export { AiSurface } from "./surfaces.tsx";
export { UploadZone, type UploadZoneProps } from "./upload-zone.tsx";
export { useDraft } from "./use-draft.ts";
