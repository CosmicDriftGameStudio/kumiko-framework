// #region minimal-list
import {
  createEntity,
  createNumberField,
  createSelectField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";

const projectEntity = createEntity({
  name: "project",
  table: "read_projects",
  fields: {
    title: createTextField({
      personal: false,
      reason: "is_business_data",
      required: true,
      searchable: true,
      sortable: true,
    }),
    status: createSelectField({
      options: ["open", "done"] as const,
      default: "open",
      sortable: true,
      filterable: true,
    }),
    estimateHours: createNumberField({ sortable: true }),
  },
});

const access = { roles: ["TenantAdmin", "User"] } as const;

export const projectsFeature = defineFeature("projects", (r) => {
  r.crud(projectEntity, { write: { access }, read: { access } });
  r.screen({
    id: "project-list",
    type: "entityList",
    entity: "project",
    columns: ["title", "status", "estimateHours"],
    defaultSort: { field: "title", dir: "asc" },
    table: {
      columnPicker: true, // choose and order columns
      export: { xlsx: true }, // Excel export of the whole filtered list
      pinning: true, // keep a column visible while scrolling sideways
      rememberState: true, // filters survive leaving the list
      grouping: { field: "status" }, // groups with counts
      totals: [{ field: "estimateHours", kind: "sum" }],
    },
    rowActions: [
      { kind: "navigate", id: "edit", label: "Edit", screen: "project-edit" },
      {
        kind: "writeHandler",
        id: "delete",
        label: "Delete",
        handler: "projects:write:project:delete", // registered by r.crud
        style: "danger",
        confirm: "projects:delete.confirm",
      },
    ],
    // A checkbox per row; runs the "delete" row action once per selected row.
    bulkActions: [
      { id: "delete", rowAction: "delete", confirm: "projects:delete.confirm-selected" },
    ],
    access,
  });
  // The form behind the "New" button and a click on a row.
  r.screen({
    id: "project-edit",
    type: "entityEdit",
    entity: "project",
    layout: { sections: [{ title: "Project", fields: ["title", "status", "estimateHours"] }] },
    access,
  });
  r.nav({ id: "projects", label: "projects:nav.tasks", screen: "projects:screen:project-list" });
  r.translations({
    keys: {
      "projects:delete.confirm": { en: "Delete this project?" },
      "projects:delete.confirm-selected": { en: "Delete the selected projects?" },
      "projects:nav.tasks": { en: "Projects" },
      "screen:project-list.title": { en: "Projects" },
      "screen:project-edit.title": { en: "Project" },
      "projects:entity:project:field:title": { en: "Title" },
      "projects:entity:project:field:status": { en: "Status" },
      "projects:entity:project:field:status:option:open": { en: "Open" },
      "projects:entity:project:field:status:option:done": { en: "Done" },
      "projects:entity:project:field:estimateHours": { en: "Estimate (h)" },
    },
  });
});
// #endregion minimal-list
