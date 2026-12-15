import {
  createSelectField,
  createTextField,
  type ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import type { ListTableOptions } from "@cosmicdrift/kumiko-framework/ui-types";
import { openAccess } from "./access";

export function createTaskListScreen(taskTable: ListTableOptions): ScreenDefinition {
  return {
    id: "task-list",
    type: "entityList",
    entity: "task",
    columns: [
      // Starts pinned left; width and minWidth are start values for resizing.
      // cardTitle names the phone card's title instead of leaving it to the first column.
      { field: "title", pinned: "left", width: 280, minWidth: 160, cardTitle: true },
      "status",
      // The phone card shows the priority as its outlined pill instead of the first select column.
      { field: "priority", cardBadge: true },
      { field: "dueDate", hideOnNarrow: true },
      // The team pill sits beside the assignee name; its tone comes from the row.
      {
        field: "assignee",
        hideOnNarrow: true,
        pillField: "team",
        pillToneField: "teamTone",
        emptyPlaceholder: "Unassigned",
      },
      // One truncated line in the table; a line break starts a new line on the phone card.
      {
        field: "note",
        ellipsis: true,
        multiline: true,
        tone: "muted",
        cardAbove: true,
        hideWhenDocked: true,
        emptyPlaceholder: false,
      },
      // Recent edits show date and time, older ones the date only.
      // cardTime tells native shells which column is the row's time; it stays a meta line on the card.
      { field: "lastUpdate", dateOnlyAfterDays: 7, cardTime: true },
      // Muted with a lock icon: the effort is not for every viewer's eyes.
      { field: "estimateHours", concealed: true, hideOnNarrow: true },
      { field: "plannedMonth", hidden: true, hideOnNarrow: true },
    ],
    facets: { status: { display: "chips" }, priority: {}, estimateHours: { display: "range" } },
    defaultSort: { field: "dueDate", dir: "asc" },
    searchable: true,
    table: taskTable,
    // A "Trash" chip lists the deleted tasks; their row action becomes "Restore".
    trash: {},
    mutedRowField: "parked",
    toolbarSort: true,
    sortOptions: [
      { field: "dueDate", dir: "asc", label: "Due date" },
      { field: "priority", dir: "desc", label: "Priority" },
    ],
    rowActions: [
      // A closed state as muted text instead of a button.
      {
        kind: "navigate",
        id: "closed",
        label: "Closed",
        screen: "task-edit",
        display: "text",
        visible: { field: "status", eq: "done" },
      },
      // inMenu: false: the row click still opens it, but it adds no entry or "..." column to the row menu.
      {
        kind: "navigate",
        id: "open",
        label: "Open",
        screen: "task-edit",
        rowClick: true,
        inMenu: false,
      },
      {
        kind: "writeHandler",
        id: "delete",
        label: "Delete",
        handler: "task-board:write:task:delete",
        style: "danger",
        // Native shells place and colour the action by intent; "danger" alone would resolve to the same value.
        intent: "destructive",
        // Done tasks are skipped by the bulk run and counted as skipped.
        visible: { field: "status", ne: "done" },
        // A blocked task stays visible but locked; the reason shows as tooltip and hint.
        disabled: { field: "status", eq: "blocked" },
        disabledReason: "Resolve the blocker before deleting this task",
        // The confirm button unlocks once the row's title is typed exactly.
        confirm: "Delete this task? It moves to the trash.",
        // Placeholders come from the row: {title} is its title field.
        confirmTitle: { key: "task-board:action:delete-title", params: { title: "title" } },
        typeToConfirm: { field: "title" },
      },
    ],
    // Row checkboxes and a selection bar; delete writes once per row, set-status once for all.
    bulkActions: [
      // The row action asks for a typed title; a bulk run needs its own typed check, boot fails without it.
      {
        id: "delete",
        rowAction: "delete",
        confirm: "task-board:bulk.delete.confirm",
        typeToConfirm: { value: "DELETE" },
      },
      {
        id: "set-status",
        label: "Set status",
        icon: "pencil",
        intent: "neutral",
        screen: "task-set-status",
        idsField: "taskIds",
      },
    ],
    access: openAccess.access,
  };
}

export const taskEditScreen: ScreenDefinition = {
  id: "task-edit",
  type: "entityEdit",
  entity: "task",
  dormant: true,
  listScreenId: "task-list",
  layout: {
    sections: [
      {
        columns: 2,
        fields: ["title", "assignee", "status", "priority", "dueDate", "estimateHours"],
      },
    ],
  },
};

export const taskOverdueScreen: ScreenDefinition = {
  id: "task-overdue",
  type: "projectionList",
  query: "task-board:query:task:overdue",
  columns: ["title", "assignee", "daysLate"],
  table: { rememberState: true, density: { userChoice: true } },
};

// A hand-written query column has no field metadata, so optionsOf points it at the
// select field for its labels.
export const taskWorkloadScreen: ScreenDefinition = {
  id: "task-workload",
  type: "projectionList",
  query: "task-board:query:task:workload",
  // A full-width note above the table. `params` named like a filter of the target list (here the
  // status facet of task-list) open that list with the filter set; the user can remove it as a chip.
  notice: {
    text: "task-board:workload.notice",
    tone: "warn",
    link: {
      label: "task-board:workload.notice-link",
      screen: "task-list",
      params: { status: "blocked" },
    },
  },
  columns: [
    "title",
    "assignee",
    { field: "status", renderer: { format: "enumOption", optionsOf: "task-board:task.status" } },
    "estimateHours",
    // A tone draws the label as a status pill; each tone needs its own label.
    {
      field: "parked",
      hideOnNarrow: true,
      renderer: {
        format: "boolean",
        trueLabel: "Parked",
        falseLabel: "Active",
        trueTone: "warn",
        falseTone: "ok",
      },
    },
  ],
  defaultSort: { field: "title", dir: "asc" },
  table: {
    grouping: { field: "assignee" },
    totals: [{ field: "estimateHours", kind: "sum" }],
  },
};

export const TASK_STATUS_PREVIEW_OPTIONS = [
  { value: "open", label: "task-board:entity:task:field:status:option:open", tone: "neutral" },
  {
    value: "inProgress",
    label: "task-board:entity:task:field:status:option:inProgress",
    tone: "accent",
  },
  { value: "blocked", label: "task-board:entity:task:field:status:option:blocked", tone: "warn" },
  { value: "done", label: "task-board:entity:task:field:status:option:done", tone: "ok" },
] as const;

export const taskSetStatusScreen: ScreenDefinition = {
  id: "task-set-status",
  type: "actionForm",
  dormant: true,
  handler: "task-board:write:task:set-status",
  listScreenId: "task-list",
  redirect: "task-list",
  labelEntity: "task",
  fields: {
    taskIds: { type: "multiSelect", options: [], display: "count" },
    status: createSelectField({
      options: ["open", "inProgress", "blocked", "done"] as const,
      required: true,
    }),
    note: createTextField({ personal: false, reason: "is_business_data" }),
  },
  // `emptyLabel` words the empty choice ("nothing chosen yet") instead of the renderer's default.
  layout: {
    sections: [
      {
        fields: [
          "taskIds",
          { field: "status", emptyLabel: "task-board:set-status.status-empty" },
          "note",
        ],
      },
    ],
  },
  // Which tasks change and from what to what, shown before the user submits.
  preview: {
    query: "task-board:query:task:set-status-preview",
    fields: ["taskIds", "status"],
    title: "Preview",
    facts: [{ field: "count", label: "Tasks that change" }],
    list: {
      field: "tasks",
      columns: [
        { field: "title", label: "Task" },
        // A `select` column shows the raw status key as its translated label, with a tone pill
        // where the surface has one (the query answers the keys, not the labels).
        {
          field: "before",
          label: "Now",
          type: "select",
          options: TASK_STATUS_PREVIEW_OPTIONS,
        },
        { field: "after", label: "New", type: "select", options: TASK_STATUS_PREVIEW_OPTIONS },
        // Phone card: the estimate is the card's key figure (bold, rule above) and drops out at 0 h;
        // the table keeps every value so its columns stay aligned.
        {
          field: "estimateHours",
          label: "Estimate (h)",
          type: "number",
          emphasize: true,
          hideZeroOnCard: true,
        },
        // A FileRef id (null here) is shown with file name and download link.
        { field: "attachmentId", label: "Attachment", type: "file" },
      ],
    },
  },
};

// The same handler behind a stricter form: the submit stays locked, with a visible reason, until
// the status is chosen and the word is typed; the note carries a required asterisk without being required.
export const taskSetStatusStrictScreen: ScreenDefinition = {
  id: "task-set-status-strict",
  type: "actionForm",
  dormant: true,
  handler: "task-board:write:task:set-status",
  listScreenId: "task-list",
  labelEntity: "task",
  typeToConfirm: "CONFIRM",
  fields: {
    taskIds: { type: "multiSelect", options: [], display: "count" },
    status: createSelectField({
      options: ["open", "inProgress", "blocked", "done"] as const,
      required: true,
    }),
    note: {
      ...createTextField({ personal: false, reason: "is_business_data" }),
      markRequired: true,
    },
  },
  layout: { sections: [{ fields: ["taskIds", "status", "note"] }] },
  preview: {
    query: "task-board:query:task:set-status-preview",
    fields: ["taskIds", "status"],
    display: "list",
    lockedWhileIncomplete: { reasonI18nKey: "Choose a status to see what changes." },
    list: {
      field: "tasks",
      emptyText: "No task changes.",
      // Type prefix, name, value: "Open · Quarterly VAT filing" with the new status as value.
      columns: [
        { field: "before", label: "Now" },
        { field: "title", label: "Task" },
        { field: "after", label: "New" },
      ],
    },
  },
};

// A plain link such as `?status=done` fills `status` (and only `status`); the success box names
// the applied status by an i18n key the handler returns, shown translated.
export const taskStatusLinkScreen: ScreenDefinition = {
  id: "task-status-link",
  type: "actionForm",
  dormant: true,
  handler: "task-board:write:task:set-status",
  labelEntity: "task",
  linkPrefillFields: ["status"],
  fields: {
    taskIds: { type: "multiSelect", options: [], display: "count" },
    status: createSelectField({
      options: ["open", "inProgress", "blocked", "done"] as const,
      required: true,
    }),
  },
  layout: { sections: [{ fields: ["taskIds", "status"] }] },
  successFacts: [
    { field: "count", label: "Tasks changed" },
    { field: "statusKey", label: "New status", valueIsI18nKey: true },
  ],
};

// A text field with `fileInput` is filled from a chosen or dropped UTF-8 file (pasting still works).
// The handler's `downloads` come back as one save button each; here the rows it refused.
export const taskImportScreen: ScreenDefinition = {
  id: "task-import",
  type: "actionForm",
  dormant: true,
  handler: "task-board:write:task:import",
  listScreenId: "task-list",
  fields: {
    csv: {
      ...createTextField({
        personal: false,
        reason: "is_business_data",
        required: true,
        multiline: true,
      }),
      fileInput: { accept: ["csv", "text/csv"] },
    },
  },
  layout: { sections: [{ fields: ["csv"] }] },
  successFacts: [
    { field: "imported", label: "Tasks created" },
    { field: "rejected", label: "Rows refused" },
  ],
};
