import {
  answerListAggregate,
  buildEntityTable,
  createEventStoreExecutor,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createBooleanField,
  createDateField,
  createEntity,
  createNumberField,
  createSelectField,
  createTextField,
  createTimestampField,
  defineFeature,
  entityListSchema,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound, NotFoundError } from "@cosmicdrift/kumiko-framework/errors";
import { type ListTableOptions, MAX_BULK_SELECTION } from "@cosmicdrift/kumiko-framework/ui-types";
import { z } from "zod";
import { openAccess } from "./access";
import {
  createTaskListScreen,
  taskEditScreen,
  taskOverdueScreen,
  taskSetStatusScreen,
  taskStatusLinkScreen,
  taskWorkloadScreen,
} from "./screens";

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

const setStatusInput = z.object({
  taskIds: z.array(z.uuid()).min(1).max(MAX_BULK_SELECTION),
  status: z.enum(taskEntity.fields.status.options),
});

type StatusPlanRow = {
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly before: string;
  readonly after: string;
  readonly estimateHours: number;
};

// The one rule behind the status form: the write handler applies it and the preview query shows it.
async function planStatusChanges(
  taskIds: readonly string[],
  status: string,
  loadTask: (id: string) => Promise<Readonly<Record<string, unknown>> | null | undefined>,
): Promise<{ readonly rows: readonly StatusPlanRow[] } | { readonly missingId: string }> {
  const rows: StatusPlanRow[] = [];
  for (const id of taskIds) {
    const task = await loadTask(id);
    if (!task) return { missingId: id };
    rows.push({
      id,
      version: Number(task["version"]),
      title: String(task["title"]),
      before: String(task["status"]),
      after: status,
      estimateHours: Number(task["estimateHours"] ?? 0),
    });
  }
  return { rows };
}

const DEFAULT_TASK_TABLE: ListTableOptions = {
  rememberState: true,
  resetAll: true,
  columnPicker: true,
  density: { default: "comfortable", userChoice: true },
  pinning: true,
  resizing: true,
  keyboardNavigation: true,
  export: { xlsx: true, maxRows: 5000 },
  grouping: { field: "status", collapsedWhen: "done", userChoice: true, fields: ["priority"] },
  totals: [{ field: "estimateHours", kind: "sum" }],
};

// Overridable so a test can feed the boot validator a block that must be rejected.
export function createTaskBoardFeature(
  taskTable: ListTableOptions = DEFAULT_TASK_TABLE,
): FeatureDefinition {
  return defineFeature("task-board", (r) => {
    r.crud(taskEntity, { write: openAccess, read: openAccess });

    r.translations({
      keys: {
        "task-board:entity:task:field:title": { en: "Title" },
        "task-board:entity:task:field:status": { en: "Status" },
        "task-board:entity:task:field:status:option:open": { en: "Open" },
        "task-board:entity:task:field:status:option:inProgress": { en: "In progress" },
        "task-board:entity:task:field:status:option:blocked": { en: "Blocked" },
        "task-board:entity:task:field:status:option:done": { en: "Done" },
        "task-board:entity:task:field:priority": { en: "Priority" },
        "task-board:entity:task:field:priority:option:low": { en: "Low" },
        "task-board:entity:task:field:priority:option:medium": { en: "Medium" },
        "task-board:entity:task:field:priority:option:high": { en: "High" },
        "task-board:entity:task:field:dueDate": { en: "Due date" },
        "task-board:entity:task:field:plannedMonth": { en: "Planned month" },
        "task-board:entity:task:field:assignee": { en: "Assignee" },
        "task-board:entity:task:field:estimateHours": { en: "Estimate (h)" },
        "task-board:entity:task:field:parked": { en: "Parked" },
        "task-board:entity:task:field:note": { en: "Note" },
        "task-board:entity:task:field:team": { en: "Team" },
        "task-board:entity:task:field:teamTone": { en: "Team tone" },
        "task-board:entity:task:field:teamTone:option:positive": { en: "Positive" },
        "task-board:entity:task:field:teamTone:option:warn": { en: "Warning" },
        "task-board:entity:task:field:teamTone:option:negative": { en: "Negative" },
        "task-board:entity:task:field:teamTone:option:neutral": { en: "Neutral" },
        "task-board:entity:task:field:lastUpdate": { en: "Last update" },
        "screen:task-list.title": { en: "Tasks" },
        "screen:task-overdue.title": { en: "Overdue tasks" },
        "screen:task-workload.title": { en: "Workload" },
        "screen:task-edit.title": { en: "Task" },
        "screen:task-set-status.title": { en: "Set status" },
        "screen:task-status-link.title": { en: "Set status" },
        "task-board:bulk.delete.confirm": {
          en: "Delete the selected tasks? They move to the trash.",
        },
        "task-board:nav.tasks": { en: "Tasks" },
        "task-board:nav.list": { en: "All tasks" },
        "task-board:nav.overdue": { en: "Overdue" },
        "task-board:nav.workload": { en: "Workload" },
      },
    });

    r.screen(createTaskListScreen(taskTable));

    r.screen(taskEditScreen);

    // The same block works on a list over any query.
    r.queryHandler({
      name: "task:overdue",
      schema: z.object({}),
      handler: async () => ({
        rows: [{ id: "t1", title: "Quarterly VAT filing", assignee: "Ines", daysLate: 3 }],
        nextCursor: null,
      }),
      access: openAccess.access,
      outputSchema: z.object({
        rows: z.array(
          z.object({
            id: z.string(),
            title: z.string(),
            assignee: z.string(),
            daysLate: z.number(),
          }),
        ),
        nextCursor: z.string().nullable(),
      }),
    });

    r.screen(taskOverdueScreen);

    // A hand-written list query keeps grouping and totals when it accepts
    // `aggregate` (entityListSchema carries it) and answers it on the server.
    const taskExecutor = createEventStoreExecutor(buildEntityTable(taskEntity), taskEntity, {
      entityName: "task",
    });
    r.queryHandler({
      name: "task:workload",
      schema: entityListSchema,
      handler: async (query, ctx) => {
        const parentVisibility = { entities: ctx.registry.getAllEntities() };
        const listPayload = query.payload;
        if (listPayload.aggregate !== undefined) {
          return answerListAggregate(
            taskExecutor,
            { ...listPayload, aggregate: listPayload.aggregate },
            query.user,
            ctx.db,
            { parentVisibility },
            {
              entity: taskEntity,
              resolveEntity: (name) => ctx.registry.getEntity(name),
              viewer: { user: query.user, parentVisibility },
            },
          );
        }
        return taskExecutor.list(listPayload, query.user, ctx.db, { parentVisibility });
      },
      access: openAccess.access,
    });

    r.screen(taskWorkloadScreen);

    // One write for the whole selection: the bulk action below opens this form and `taskIds`
    // arrives as a string array. The client cap is no protection, so the schema bounds the list
    // and every id is read through the tenant-scoped executor before anything is written.
    r.writeHandler({
      name: "task:set-status",
      schema: setStatusInput.extend({ note: z.string().optional() }),
      access: openAccess.access,
      handler: async (event, ctx) => {
        const { taskIds, status, note } = event.payload;
        const plan = await planStatusChanges(taskIds, status, (id) =>
          taskExecutor.detail({ id }, event.user, ctx.db),
        );
        if ("missingId" in plan) return failNotFound("task", plan.missingId);
        const changed = plan.rows.filter((row) => row.before !== row.after);
        for (const row of changed) {
          const result = await taskExecutor.update(
            { id: row.id, version: row.version, changes: { status, note } },
            event.user,
            ctx.db,
          );
          if (!result.isSuccess) return result;
        }
        return {
          isSuccess: true as const,
          data: { count: changed.length, statusKey: `task-board:status.${status}` },
        };
      },
    });

    // Target of `useNavigateWithInitialValues(screen, values, { submitThrough })`: the form
    // submits `{ ...wrap, [valuesKey]: values }` here. The wrapper returns the inner data
    // unchanged (plus `via`) because the form reads its redirect id and success facts from it.
    r.writeHandler({
      name: "task:set-status-via",
      schema: z.object({
        via: z.string(),
        values: setStatusInput.extend({ note: z.string().optional() }),
      }),
      access: openAccess.access,
      handler: async (event, ctx) => {
        const inner = await ctx.dispatch.write("task-board:write:task:set-status", {
          ...event.payload.values,
        });
        if (!inner.isSuccess) return inner;
        const innerData = typeof inner.data === "object" && inner.data !== null ? inner.data : {};
        return { isSuccess: true as const, data: { ...innerData, via: event.payload.via } };
      },
    });

    // The preview runs the same plan the write handler runs, so the two cannot drift apart.
    r.queryHandler({
      name: "task:set-status-preview",
      schema: setStatusInput,
      access: openAccess.access,
      handler: async (query, ctx) => {
        const { taskIds, status } = query.payload;
        const plan = await planStatusChanges(taskIds, status, (id) =>
          taskExecutor.detail({ id }, query.user, ctx.db),
        );
        if ("missingId" in plan) throw new NotFoundError("task");
        return {
          count: plan.rows.filter((row) => row.before !== row.after).length,
          tasks: plan.rows.map(({ title, before, after, estimateHours }) => ({
            title,
            before,
            after,
            estimateHours,
            attachmentId: null,
          })),
        };
      },
    });

    r.screen(taskSetStatusScreen);
    r.screen(taskStatusLinkScreen);

    r.nav({ id: "tasks", label: "task-board:nav.tasks", icon: "list", order: 10 });
    r.nav({
      id: "task-list",
      label: "task-board:nav.list",
      parent: "task-board:nav:tasks",
      screen: "task-board:screen:task-list",
      order: 10,
    });
    r.nav({
      id: "task-overdue",
      label: "task-board:nav.overdue",
      parent: "task-board:nav:tasks",
      screen: "task-board:screen:task-overdue",
      order: 20,
    });
    r.nav({
      id: "task-workload",
      label: "task-board:nav.workload",
      parent: "task-board:nav:tasks",
      screen: "task-board:screen:task-workload",
      order: 30,
    });
  });
}
