import {
  createBooleanField,
  createDateField,
  createEntity,
  createNumberField,
  createSelectField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";

export const taskEntity = createEntity({
  name: "task",
  table: "read_list_table_tasks",
  softDelete: true,
  fields: {
    title: createTextField({
      personal: false,
      reason: "is_business_data",
      required: true,
      searchable: true,
      sortable: true,
    }),
    status: createSelectField({
      options: ["open", "inProgress", "blocked", "done"] as const,
      default: "open",
      sortable: true,
      filterable: true,
      // Native shells draw this symbol beside the status; the web shows the badge without it.
      optionIcons: {
        open: "circle",
        inProgress: "loader",
        blocked: "alert-triangle",
        done: "check",
      },
    }),
    priority: createSelectField({
      options: ["low", "medium", "high"] as const,
      default: "medium",
      sortable: true,
      filterable: true,
    }),
    dueDate: createDateField({ sortable: true }),
    // Stored as YYYY-MM; the list shows it as month and year in the user's locale.
    plannedMonth: createTextField({
      format: "month",
      maxLength: 7,
      personal: false,
      reason: "is_business_data",
    }),
    assignee: createTextField({ personal: false, reason: "is_business_data", sortable: true }),
    estimateHours: createNumberField({ sortable: true, filterable: true }),
    parked: createBooleanField({ default: false }),
    note: createTextField({ personal: false, reason: "is_business_data" }),
    team: createTextField({ personal: false, reason: "is_business_data" }),
    teamTone: createSelectField({
      options: ["positive", "warn", "negative", "neutral"] as const,
      default: "neutral",
    }),
    lastUpdate: createTimestampField({ sortable: true }),
  },
});
