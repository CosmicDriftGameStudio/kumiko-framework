import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { isAbsenceActive } from "../absence.ts";
import { type AbsenceStored, isTeamLeader, namedMembers } from "../absence-members.ts";
import { deliveryAbsencesTable } from "../tables.ts";

const MAX_ROWS = 200;

type AbsenceState = "running" | "upcoming" | "ended";

function stateOf(absence: AbsenceStored, today: Temporal.PlainDate): AbsenceState {
  if (isAbsenceActive(absence, today)) return "running";
  const notStarted =
    Temporal.PlainDate.compare(today, Temporal.PlainDate.from(absence.startsOn)) < 0;
  return absence.cancelledAt === null && notStarted ? "upcoming" : "ended";
}

function longDay(isoDay: string, locale: string): string {
  return Temporal.PlainDate.from(isoDay).toLocaleString(locale, { day: "numeric", month: "long" });
}

const STATE_ORDER: Readonly<Record<AbsenceState, number>> = { running: 0, upcoming: 1, ended: 2 };

export const absencesQuery = defineQueryHandler({
  name: "absences",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "the team leader sees the absences of the own tenant, every other member only the ones " +
        "that name them as absent or as substitute; the tenant comes from the session",
    },
  },
  rateLimit: {
    disabled: true,
    reason:
      "tenant-scoped read that opens a list screen; a per-tenant bucket would throttle the whole " +
      "team, the L1 IP limit still applies",
  },
  description:
    "Lists the absences of the caller's tenant with person, substitute, days and state (running, upcoming, ended). The team leader sees all, a member only their own and those where they are the substitute.",
  systemScope: true,
  handler: async (query, ctx) => {
    const { id: callerId, tenantId } = query.user;
    const db = ctx.systemDb.scopedTo(tenantId);
    const leader = isTeamLeader(query.user);
    const today = ctx.tz.today(ctx.tz.tenant);
    // The limit only cuts off ended absences: one that still runs must stay in the list to be ended.
    const load = async (where: Record<string, string>): Promise<AbsenceStored[]> => [
      ...(await selectMany<AbsenceStored>(db, deliveryAbsencesTable, {
        ...where,
        tenantId,
        cancelledAt: null,
        endsOn: { gte: today.toString() },
      })),
      ...(await selectMany<AbsenceStored>(
        db,
        deliveryAbsencesTable,
        { ...where, tenantId },
        { orderBy: { col: "insertedAt", direction: "desc" }, limit: MAX_ROWS },
      )),
    ];
    const loaded = leader
      ? await load({})
      : [...(await load({ userId: callerId })), ...(await load({ substituteUserId: callerId }))];
    const visible = [...new Map(loaded.map((row) => [row.id, row])).values()];
    const shownIds = [...new Set(visible.flatMap((row) => [row.userId, row.substituteUserId]))];
    // An empty list must not fall back to every member: namedMembers filters on `only` when given.
    const members = shownIds.length === 0 ? [] : await namedMembers(db, tenantId, shownIds);
    const nameOf = new Map(members.map((member) => [member.id, member.name]));
    const i18n = createDeclaredI18n(ctx.registry);
    const rows = visible.map((row) => {
      const state = stateOf(row, today);
      const params = { date: longDay(row.startsOn, ctx.locale) };
      return {
        id: row.id,
        userId: row.userId,
        personName: nameOf.get(row.userId) ?? i18n.t("delivery.absence.removedPerson", ctx.locale),
        substituteName:
          nameOf.get(row.substituteUserId) ?? i18n.t("delivery.absence.removedPerson", ctx.locale),
        startsOn: row.startsOn,
        endsOn: row.endsOn,
        state,
        stateText: i18n.t(`delivery.absence.state.${state}`, ctx.locale, params),
        canEnd: state !== "ended" && (leader || row.userId === callerId),
      };
    });
    return {
      rows: rows.sort(
        (a, b) =>
          STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.startsOn.localeCompare(a.startsOn),
      ),
    };
  },
});
