// Entity + screen definitions, registered server-side through feature.ts.
// The browser loads them itself via the authenticated GET /api/schema
// (buildAppSchema) — no hand-written clientSchema mirror.

import {
  createBooleanField,
  createEntity,
  createFileField,
  createNumberField,
  createSelectField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";
import type {
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";

// `status` is pinned to the radio group via `display: "radio"` so it no longer
// depends on defaultSelectPresentation's thresholds; `area` has too many options
// for the heuristic and renders as a combobox — the generated e2e spec exercises
// both select render paths.
const TASK_STATUSES = ["todo", "in progress", "done", "blocked"] as const;
const TASK_AREAS = [
  "engineering",
  "design",
  "marketing",
  "customer support",
  "operations",
  "finance",
] as const;

export const taskEntity = createEntity({
  name: "task",
  table: "read_ui_walkthrough_tasks",
  fields: {
    title: createTextField({
      personal: false,
      reason: "is_business_data",
      required: true,
      sortable: true,
    }),
    status: createSelectField({ options: TASK_STATUSES, display: "radio", sortable: true }),
    area: createSelectField({ options: TASK_AREAS }),
    priority: createNumberField(),
    isUrgent: createBooleanField({ default: false }),
    notes: createTextField({ personal: false, reason: "is_business_data" }),
    sprachnotiz: createFileField({
      personal: false,
      reason: "is_business_data",
      accept: ["m4a"],
      maxSize: "20MB",
    }),
  },
});

// Screens carry SHORT ids — the registry qualifies them to
// `${featureName}:screen:${id}` on r.screen() ingest.
export const editScreen: EntityEditScreenDefinition = {
  id: "task-edit",
  type: "entityEdit",
  entity: "task",
  layout: {
    sections: [
      {
        title: "tasks.section.basics",
        columns: 2,
        fields: [
          { field: "title", span: 2 },
          "status",
          "area",
          "priority",
          "isUrgent",
          {
            field: "notes",
            span: 2,
            visible: { field: "isUrgent", eq: true },
            required: { field: "isUrgent", eq: true },
          },
          { field: "sprachnotiz", span: 2 },
        ],
      },
    ],
  },
};

export const listScreen: EntityListScreenDefinition = {
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: [
    "title",
    "status",
    "isUrgent",
    {
      field: "priority",
      renderer: { format: "priority", prefix: "P" },
    },
  ],
  defaultSort: { field: "title", dir: "asc" },
  rowActions: [{ kind: "navigate", id: "edit", label: "tasks:actions.edit", screen: "task-edit" }],
};
