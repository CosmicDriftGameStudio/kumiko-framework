import type {
  DashboardScreenDefinition,
  EntityEditScreenDefinition,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { ACCESS_ROLES, Qn } from "./constants.ts";

const access = { roles: ACCESS_ROLES };

const nextStepHint = {
  detailField: "nextStepDue",
  narrowDetailField: "nextStepShort",
  reasonField: "nextStepReason",
  reasonTitleField: "nextStepReasonTitle",
  reasonOpenField: "nextStepReasonOpen",
} as const;

export const workOrdersScreen: ProjectionListScreenDefinition = {
  id: "work-orders",
  type: "projectionList",
  description:
    "Maintenance jobs with the next action for each, filterable by what needs attention.",
  query: Qn.workOrderBoard,
  rowToneField: "tone",
  columns: [
    { field: "number", label: "field-service:col.number" },
    { field: "customer", label: "field-service:col.customer" },
    { field: "title", label: "field-service:col.title", hideOnNarrow: true },
    {
      field: "badge",
      label: "field-service:col.status",
      display: "badge",
      badgeToneField: "badgeTone",
    },
    {
      field: "nextStep",
      label: "field-service:col.next-step",
      hint: { ...nextStepHint, emptyLabel: "field-service:list.nothing-to-do" },
      width: 320,
      minWidth: 240,
    },
    { field: "narrowMeta", label: "field-service:col.details", showOnNarrowOnly: true },
  ],
  defaultSort: { field: "scheduledDate", dir: "asc" },
  sortOptions: [
    { field: "scheduledDate", dir: "asc", label: "field-service:sort.date" },
    { field: "customer", dir: "asc", label: "field-service:sort.customer" },
  ],
  namedFilters: [
    { id: "open", label: "field-service:filter.open" },
    {
      id: "overdue",
      label: "field-service:filter.overdue",
      emptyState: {
        title: "field-service:list.all-clear",
        description: "field-service:list.all-clear-hint",
      },
    },
    { id: "today", label: "field-service:filter.today" },
    { id: "waiting", label: "field-service:filter.waiting" },
  ],
  namedFilterFacet: { display: "select", showCounts: true, label: "field-service:list.show" },
  narrowFacets: "pills",
  rowActions: [
    {
      kind: "navigate",
      id: "open",
      label: "field-service:action.open",
      screen: "work-order-file",
      entityId: "id",
      rowClick: true,
    },
    {
      id: "start",
      label: "field-service:action.start",
      handler: Qn.workOrderStart,
      payload: { pick: ["id", "version"] },
      display: "button",
      visible: { field: "canStart", eq: true },
    },
  ],
  access,
};

export const todayScreen: DashboardScreenDefinition = {
  id: "today",
  type: "dashboard",
  description:
    "Start page: today's briefing, counts per attention filter and the jobs that need you now.",
  panels: [
    {
      kind: "text",
      id: "briefing",
      span: "two-thirds",
      query: Qn.workOrderBriefing,
    },
    {
      kind: "stat-group",
      id: "counts",
      label: "field-service:today.counts",
      span: "full",
      layout: "strip",
      stats: [
        {
          kind: "stat",
          id: "overdue",
          label: "field-service:filter.overdue",
          query: Qn.workOrderBoard,
          valueField: "total",
          params: { namedFilter: "overdue", limit: 1, totalCount: true },
          tone: "negative",
          navigate: { screen: "work-orders", namedFilter: "overdue" },
        },
        {
          kind: "stat",
          id: "today",
          label: "field-service:filter.today",
          query: Qn.workOrderBoard,
          valueField: "total",
          params: { namedFilter: "today", limit: 1, totalCount: true },
          tone: "warn",
          navigate: { screen: "work-orders", namedFilter: "today" },
        },
        {
          kind: "stat",
          id: "waiting",
          label: "field-service:today.waiting",
          query: Qn.workOrderBoard,
          valueField: "total",
          params: { namedFilter: "waiting", limit: 1, totalCount: true },
          navigate: { screen: "work-orders", namedFilter: "waiting" },
        },
      ],
    },
    {
      kind: "list",
      id: "now",
      label: "field-service:today.now",
      span: "two-thirds",
      showHeader: false,
      showTotal: {
        text: "field-service:today.now-total",
        narrowText: "field-service:today.now-total-narrow",
      },
      narrow: { layout: "cards", limit: 3 },
      footerLink: {
        label: "field-service:today.all-jobs",
        screen: "work-orders",
        namedFilter: "open",
      },
      query: Qn.workOrderNow,
      rowToneField: "tone",
      columns: [
        { field: "badge", display: "badge", badgeToneField: "badgeTone" },
        { field: "customer" },
        { field: "nextStep", hint: { ...nextStepHint, plainSentence: true } },
        {
          field: "actionLabel",
          display: "button",
          linkScreenField: "actionScreen",
          linkParamsField: "actionParams",
        },
      ],
    },
  ],
  access,
};

export const workOrderFileScreen: ProjectionDetailScreenDefinition = {
  id: "work-order-file",
  type: "projectionDetail",
  description:
    "One maintenance job: next steps, key facts, the notes left on it and its master data.",
  detailFor: "work-order",
  query: Qn.workOrderFile,
  focus: true,
  listScreenId: "work-orders",
  header: {
    title: "title",
    shortTitle: "shortTitle",
    narrowSubtitle: "narrowSubtitle",
    subtitle: ["number", "customer"],
    status: "status",
    statusToneField: "statusTone",
    statusTones: {
      ok: "ok",
      warn: "warn",
      bad: "bad",
      critical: "critical",
      accent: "accent",
      neutral: "neutral",
    },
  },
  breadcrumb: { field: "path" },
  banner: { field: "notice" },
  steps: {
    field: "steps",
    narrowLimit: 3,
    title: "field-service:steps.title",
    emptyLabel: "field-service:steps.empty",
    actions: [
      {
        id: "start-step",
        icon: "arrow-right",
        label: "field-service:action.start",
        handler: Qn.workOrderStart,
        payload: { pick: ["id", "version"] },
        visible: { field: "canStart", eq: true },
      },
      {
        id: "complete-step",
        icon: "check-circle",
        label: "field-service:action.complete",
        handler: Qn.workOrderComplete,
        payload: { pick: ["id", "version"] },
        visible: { field: "canComplete", eq: true },
      },
    ],
  },
  metricsPlacement: { narrow: "after-guidance" },
  metrics: [
    {
      field: "scheduledLabel",
      label: "field-service:metric.scheduled",
      subField: "scheduledSub",
      toneField: "statusTone",
    },
    { field: "priorityLabel", label: "field-service:metric.priority" },
    { field: "notesCount", label: "field-service:metric.notes", navigate: { tab: "notes" } },
    { field: "asset", label: "field-service:metric.asset", hideOnNarrow: true },
  ],
  layout: {
    mode: "tabs",
    sections: [
      {
        id: "notes",
        kind: "relatedList",
        title: "field-service:tab.notes",
        countField: "notesCount",
        entity: "field-note",
        query: Qn.fieldNoteList,
        parentFilter: { field: "workOrderId" },
        columns: [
          { field: "text", label: "field-service:col.note" },
          { field: "source", label: "field-service:col.source" },
        ],
        emptyState: { title: "field-service:notes.empty" },
      },
      {
        id: "details",
        kind: "fields",
        title: "field-service:tab.details",
        fields: ["customer", "address", "asset", "priorityLabel"],
      },
    ],
  },
  access,
};

export const fieldNoteCreateScreen: EntityEditScreenDefinition = {
  id: "field-note-new",
  type: "entityEdit",
  entity: "field-note",
  description: "Form for a new field note, optionally tied to a work order.",
  dormant: true,
  layout: {
    sections: [{ columns: 1, fields: [{ field: "text" }, { field: "workOrderId" }] }],
  },
  access,
};
