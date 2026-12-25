// Field-service sample: a technician's day on a phone. Shows focus screens, list cards, the
// assistant with suggestion chips and slash commands, and voice/photo notes on an open job.
// The "needs action" text is computed by the queries from the record and never stored.

import { createEntityExecutor, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound, failTransition } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import { ACCESS_ROLES, FEATURE_NAME, type WorkOrderStatus } from "./constants.ts";
import {
  customerNoticeEntity,
  fieldNoteEntity,
  partOrderEntity,
  workOrderEntity,
} from "./entities.ts";
import { fieldServiceTranslations } from "./i18n.ts";
import {
  fieldNoteCreateScreen,
  todayScreen,
  workOrderFileScreen,
  workOrdersScreen,
} from "./screens.ts";
import {
  boardSchema,
  emptySchema,
  idSchema,
  workOrderBoard,
  workOrderBriefing,
  workOrderFile,
  workOrderNow,
} from "./work-order-queries.ts";

const access = { roles: ACCESS_ROLES };
const transitionSchema = z.object({ id: z.uuid(), version: z.number() });

export const fieldServiceFeature = defineFeature(FEATURE_NAME, (r) => {
  r.translations({ keys: fieldServiceTranslations });

  r.crud(workOrderEntity, {
    write: { access },
    read: { access },
    verbs: {
      create: true,
      update: false,
      delete: false,
      restore: false,
      list: true,
      detail: true,
    },
    descriptions: {
      create: "Plan a new maintenance job for a customer site.",
      list: "Search maintenance jobs by number, title, customer or asset.",
      detail: "Read one maintenance job by id.",
    },
    agents: { create: { risk: "low" } },
  });

  r.crud(fieldNoteEntity, {
    write: { access },
    read: { access },
    verbs: {
      create: true,
      update: false,
      delete: false,
      restore: false,
      list: true,
      detail: true,
    },
    descriptions: {
      create: "Leave a note on the road, optionally tied to one maintenance job.",
      list: "Search field notes by text, or list the notes of one job.",
      detail: "Read one field note by id.",
    },
    agents: { create: { risk: "low" } },
  });

  r.crud(partOrderEntity, {
    write: { access },
    read: { access },
    verbs: {
      create: true,
      update: false,
      delete: false,
      restore: false,
      list: true,
      detail: true,
    },
    descriptions: {
      create: "Order a spare part for one maintenance job.",
      list: "List the spare parts ordered for a job.",
      detail: "Read one spare part order by id.",
    },
    agents: { create: { risk: "mid" } },
  });

  r.crud(customerNoticeEntity, {
    write: { access },
    read: { access },
    verbs: {
      create: true,
      update: false,
      delete: false,
      restore: false,
      list: true,
      detail: true,
    },
    descriptions: {
      create: "Queue a short message to the customer of one maintenance job; the office sends it.",
      list: "List the messages queued for the customer of a job.",
      detail: "Read one customer message by id.",
    },
    agents: { create: { risk: "mid" } },
  });

  const { table, executor } = createEntityExecutor(workOrderEntity);

  const transition = async (
    payload: z.infer<typeof transitionSchema>,
    to: WorkOrderStatus,
    allowedFrom: readonly WorkOrderStatus[],
    user: Parameters<typeof executor.update>[1],
    db: Parameters<typeof executor.update>[2],
  ) => {
    const [current] = await db.selectMany(table, { id: payload.id }, { limit: 1 });
    if (!current) return failNotFound("work-order", payload.id);
    const from = String(current["status"]);
    if (!allowedFrom.some((allowed) => allowed === from)) {
      return failTransition(from, to, allowedFrom);
    }
    return executor.update(
      { id: payload.id, version: payload.version, changes: { status: to } },
      user,
      db,
    );
  };

  r.writeHandler({
    name: "work-order:start",
    schema: transitionSchema,
    handler: async (event, ctx) =>
      transition(
        event.payload,
        "in-progress",
        ["scheduled", "waiting-for-parts"],
        event.user,
        ctx.db,
      ),
    access,
    description: "Start a maintenance job by id once the technician is on site.",
    agent: { risk: "low" },
  });

  r.writeHandler({
    name: "work-order:complete",
    schema: transitionSchema,
    handler: async (event, ctx) =>
      transition(event.payload, "done", ["in-progress"], event.user, ctx.db),
    access,
    description: "Mark a maintenance job as done by id after the work and the report are finished.",
    agent: { risk: "mid" },
  });

  // These four feed the screens; the assistant gets the open job as focus instead.
  r.queryHandler({
    name: "work-order:board",
    schema: boardSchema,
    handler: async (query, ctx) => workOrderBoard(ctx, query.user, query.payload),
    access,
    agent: { expose: false },
  });
  r.queryHandler({
    name: "work-order:now",
    schema: emptySchema,
    handler: async (query, ctx) => workOrderNow(ctx, query.user),
    access,
    agent: { expose: false },
  });
  r.queryHandler({
    name: "work-order:briefing",
    schema: emptySchema,
    handler: async (query, ctx) => workOrderBriefing(ctx, query.user),
    access,
    agent: { expose: false },
  });
  r.queryHandler({
    name: "work-order:file",
    schema: idSchema,
    handler: async (query, ctx) => workOrderFile(ctx, query.user, query.payload.id),
    access,
    agent: { expose: false },
  });

  r.screen(todayScreen);
  r.screen(workOrdersScreen);
  r.screen(workOrderFileScreen);
  r.screen(fieldNoteCreateScreen);

  r.nav({
    id: "today",
    label: "field-service:nav.today",
    icon: "home",
    screen: "field-service:screen:today",
    order: 10,
  });
  r.nav({
    id: "work-orders",
    label: "field-service:nav.work-orders",
    icon: "list",
    screen: "field-service:screen:work-orders",
    order: 20,
  });
  r.workspace({
    id: "main",
    label: "field-service:workspace.main",
    icon: "briefcase",
    default: true,
    access: { roles: ACCESS_ROLES },
    nav: ["field-service:nav:today", "field-service:nav:work-orders"],
  });
});
