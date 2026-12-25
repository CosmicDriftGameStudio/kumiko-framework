import type { HandlerContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  createEntityExecutor,
  resolveNamedListFilters,
} from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import {
  Qn,
  WORK_ORDER_FILTERS,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
  type WorkOrderFilter,
} from "./constants.ts";
import { fieldNoteEntity, workOrderEntity } from "./entities.ts";
import {
  formatDay,
  localized,
  type NextAction,
  nextAction,
  statusLabel,
  type WorkOrderFacts,
} from "./work-order-need.ts";

const { executor: orders } = createEntityExecutor(workOrderEntity);
const { executor: notes } = createEntityExecutor(fieldNoteEntity);

export const boardSchema = z.object({
  namedFilter: z.enum(WORK_ORDER_FILTERS).optional(),
  search: z.string().optional(),
  sort: z.string().optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
  limit: z.number().int().positive().max(200).optional(),
  offset: z.number().int().nonnegative().optional(),
  totalCount: z.boolean().optional(),
});
export const emptySchema = z.object({});
export const idSchema = z.object({ id: z.string() });

const NOW_LIST_LIMIT = 4;
const URGENCY_ORDER = { critical: 0, bad: 1, warn: 2, accent: 3, neutral: 4, ok: 5 } as const;

async function filterConditions(
  ctx: HandlerContext,
  user: SessionUser,
  namedFilter: WorkOrderFilter | undefined,
) {
  return namedFilter === undefined
    ? []
    : await resolveNamedListFilters(ctx, user, "work-order", namedFilter);
}

async function countFor(ctx: HandlerContext, user: SessionUser, namedFilter: WorkOrderFilter) {
  const result = await orders.list(
    {
      limit: 1,
      totalCount: true,
      filters: await filterConditions(ctx, user, namedFilter),
    },
    user,
    ctx.db,
  );
  return result.total ?? 0;
}

type OrderRow = Awaited<ReturnType<typeof orders.list>>["rows"][number];

function factsOf(row: OrderRow): WorkOrderFacts {
  return {
    number: String(row["number"]),
    customer: String(row["customer"]),
    status: WORK_ORDER_STATUSES.find((status) => status === row["status"]) ?? "scheduled",
    priority: WORK_ORDER_PRIORITIES.find((priority) => priority === row["priority"]) ?? "normal",
    scheduledDate: Temporal.PlainDate.from(String(row["scheduledDate"])),
  };
}

function actionRow(ctx: HandlerContext, row: OrderRow, action: NextAction) {
  const locale = ctx.locale;
  return {
    id: row["id"],
    version: row["version"],
    number: row["number"],
    title: row["title"],
    customer: row["customer"],
    asset: row["asset"],
    address: row["address"],
    tone: action.tone,
    badge: action.badge,
    badgeTone: action.badgeTone,
    nextStep: action.sentence,
    nextStepDue: action.due,
    nextStepShort: action.short,
    nextStepReason: action.why,
    nextStepReasonTitle: action.whyTitle,
    nextStepReasonOpen: action.tone === "critical" || action.tone === "bad",
    narrowMeta: String(row["asset"] ?? ""),
    actionLabel: localized(locale, { en: "Open", de: "Öffnen" }),
    actionScreen: Qn.workOrderFileScreen,
    actionParams: { entityId: row["id"] },
    canStart: action.canStart,
  };
}

function rowsWithActions(ctx: HandlerContext, rows: readonly OrderRow[]) {
  const today = ctx.tz.today(ctx.tz.tenant);
  return rows.map((row) => actionRow(ctx, row, nextAction(ctx.locale, factsOf(row), today)));
}

export async function workOrderBoard(
  ctx: HandlerContext,
  user: SessionUser,
  payload: z.infer<typeof boardSchema>,
) {
  const conditions = await filterConditions(ctx, user, payload.namedFilter);
  const result = await orders.list(
    {
      limit: payload.limit ?? 50,
      offset: payload.offset,
      totalCount: payload.totalCount,
      search: payload.search,
      sort: payload.sort ?? "scheduledDate",
      sortDirection: payload.sortDirection ?? "asc",
      filters: conditions,
    },
    user,
    ctx.db,
  );
  return {
    rows: rowsWithActions(ctx, result.rows),
    nextCursor: null,
    ...(result.total !== undefined && { total: result.total }),
  };
}

export async function workOrderNow(ctx: HandlerContext, user: SessionUser) {
  const open = await orders.list(
    {
      limit: 200,
      totalCount: true,
      sort: "scheduledDate",
      sortDirection: "asc",
      filters: await filterConditions(ctx, user, "open"),
    },
    user,
    ctx.db,
  );
  const today = ctx.tz.today(ctx.tz.tenant);
  const ranked = open.rows
    .map((row) => ({ row, action: nextAction(ctx.locale, factsOf(row), today) }))
    .sort((a, b) => URGENCY_ORDER[a.action.tone] - URGENCY_ORDER[b.action.tone]);
  return {
    rows: ranked.slice(0, NOW_LIST_LIMIT).map(({ row, action }) => actionRow(ctx, row, action)),
    total: open.total ?? ranked.length,
  };
}

export async function workOrderBriefing(ctx: HandlerContext, user: SessionUser) {
  const [overdue, today, waiting] = await Promise.all([
    countFor(ctx, user, "overdue"),
    countFor(ctx, user, "today"),
    countFor(ctx, user, "waiting"),
  ]);
  const t = (en: string, de: string) => localized(ctx.locale, { en, de });
  const lead =
    overdue > 0
      ? t(
          `${overdue} ${overdue === 1 ? "job is" : "jobs are"} overdue, ${today} planned for today.`,
          `${overdue} ${overdue === 1 ? "Auftrag ist" : "Aufträge sind"} überfällig, ${today} ${today === 1 ? "steht" : "stehen"} heute an.`,
        )
      : t(
          `${today} ${today === 1 ? "job" : "jobs"} planned for today.`,
          `${today} ${today === 1 ? "Auftrag steht" : "Aufträge stehen"} heute an.`,
        );
  const day = formatDay(ctx.locale, ctx.tz.today(ctx.tz.tenant));
  return {
    blocks: [
      { kind: "paragraph", emphasis: "lead", text: lead },
      {
        kind: "hint",
        text: t(
          `${waiting} waiting for parts. Open a job and let the assistant help with the report.`,
          `${waiting} ${waiting === 1 ? "wartet" : "warten"} auf Teile. Öffne einen Auftrag und lass den Assistenten beim Bericht helfen.`,
        ),
      },
    ],
    narrowBlocks: [
      { kind: "paragraph", emphasis: "lead", text: lead },
      { kind: "hint", text: day },
    ],
  };
}

function guidanceSteps(ctx: HandlerContext, action: NextAction, hasNotes: boolean) {
  if (action.sentence === "") return [];
  const t = (en: string, de: string) => localized(ctx.locale, { en, de });
  const first = {
    id: "next",
    title: action.sentence,
    detail: action.due,
    narrowDetail: action.short,
    tone: action.tone === "critical" ? "bad" : action.tone,
    whyOpen: action.why !== "",
    whyTitle: action.whyTitle,
    why: action.why,
    canStart: action.canStart,
    canComplete: action.canComplete,
  };
  return [
    first,
    ...(hasNotes
      ? []
      : [
          {
            id: "note",
            title: t("Leave a note or a photo", "Notiz oder Foto hinterlassen"),
            canStart: false,
            canComplete: false,
          },
        ]),
  ];
}

export async function workOrderFile(ctx: HandlerContext, user: SessionUser, id: string) {
  const row = await orders.detail({ id }, user, ctx.db);
  if (row === null) throw new NotFoundError("work-order", id);
  const t = (en: string, de: string) => localized(ctx.locale, { en, de });
  const facts = factsOf(row);
  const action = nextAction(ctx.locale, facts, ctx.tz.today(ctx.tz.tenant));
  const noteCount =
    (
      await notes.list(
        { limit: 1, totalCount: true, filters: [{ field: "workOrderId", op: "eq", value: id }] },
        user,
        ctx.db,
      )
    ).total ?? 0;
  const late = action.tone === "bad" || action.tone === "critical";
  return {
    id: row["id"],
    version: row["version"],
    number: row["number"],
    title: row["title"],
    shortTitle: row["number"],
    customer: row["customer"],
    address: row["address"],
    asset: row["asset"],
    status: statusLabel(ctx.locale, facts.status),
    statusTone: action.tone,
    priorityLabel:
      facts.priority === "high"
        ? t("High", "Hoch")
        : facts.priority === "low"
          ? t("Low", "Niedrig")
          : t("Normal", "Normal"),
    scheduledLabel: formatDay(ctx.locale, facts.scheduledDate),
    scheduledSub: action.due,
    notesCount: noteCount,
    path: [{ label: t("Jobs", "Aufträge") }, { label: facts.customer }, { label: facts.number }],
    narrowSubtitle: `${facts.customer} · ${formatDay(ctx.locale, facts.scheduledDate)}`,
    summaryLine: action.sentence,
    summaryShort: action.short,
    summaryTone: action.tone,
    notice: late
      ? {
          title: t("Job overdue", "Auftrag überfällig"),
          text: `${facts.customer}: ${action.due}`,
          tone: "bad",
        }
      : null,
    steps: guidanceSteps(ctx, action, noteCount > 0),
    canStart: action.canStart,
    canComplete: action.canComplete,
  };
}
