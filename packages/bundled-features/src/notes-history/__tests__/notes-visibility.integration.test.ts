// Notes follow the visibility of the row they hang on: who may not read the host can neither add
// a note to it nor read its notes. `ownership` adds rules on the note rows themselves.

import { describe, expect, test } from "bun:test";
import {
  type EntityDefinition,
  from,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  seedRowViaEventStore,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { WhereRule } from "@cosmicdrift/kumiko-types/ownership";
import { noteEntryTable } from "../executor.ts";
import { createNotesHistoryFeature } from "../feature.ts";
import { NotesHistoryQueries } from "../web/constants.ts";
import { budget, contact, hostTeam, notesSuite, project } from "./notes-stage.ts";

/** Two members of a new tenant in different teams. */
function twoTeams(): { readonly teamA: SessionUser; readonly teamB: SessionUser } {
  const teamA = { ...userOfNewTenant(["TenantMember"]), claims: { team: "team-a" } };
  const teamB = { ...colleagueOf(teamA, ["TenantMember"]), claims: { team: "team-b" } };
  return { teamA, teamB };
}

const everyHost = notesSuite({ parents: ["project", "contact", "ticket", "budget"] });

describe("only projects may carry notes", () => {
  const { stack, host, addNote, noteOutcome, visible, storedCount } = notesSuite({
    parents: ["project"],
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });

  test("a project takes notes from the team that sees it, not from another", async () => {
    const { teamA, teamB } = twoTeams();
    const ofTeamA = await host(project, teamA, { team: "team-a" });

    expect(await noteOutcome(ofTeamA, teamB)).toBe("404 project_not_found");
    expect(await storedCount(ofTeamA)).toBe(0);
    await addNote(ofTeamA, teamA);
    expect(await storedCount(ofTeamA)).toBe(1);
  });

  test("each team lists the notes of its own projects only", async () => {
    const { teamA, teamB } = twoTeams();
    const ofTeamA = await host(project, teamA, { team: "team-a" });
    const ofTeamB = await host(project, teamA, { team: "team-b" });
    await addNote(ofTeamA, teamA);
    await addNote(ofTeamB, teamB);

    const onlyTeamA = { hosts: [ofTeamA.entityId], total: 1 };
    expect(await visible(teamA, ofTeamA)).toEqual(onlyTeamA);
    expect(await visible(teamB, ofTeamA)).toEqual({ hosts: [], total: 0 });
    expect(await visible(teamA)).toEqual(onlyTeamA);
    expect(await visible(teamB)).toEqual({ hosts: [ofTeamB.entityId], total: 1 });
  });

  test("a host outside the allowlist is refused, although the caller sees it", async () => {
    const { teamA } = twoTeams();
    const onContact = await host(contact, teamA);
    expect(await noteOutcome(onContact, teamA)).toBe("404 contact_not_found");
    expect(await storedCount(onContact)).toBe(0);
  });

  test.each([
    ["an unregistered host type", "unregistered", "x"],
    ["a malformed host id", "project", "not-a-uuid"],
  ])("%s is refused and leaves the connection usable", async (_name, entityType, entityId) => {
    const { teamA } = twoTeams();
    const refused = await noteOutcome({ entityType, entityId }, teamA);
    expect(refused).toBe(`404 ${entityType}_not_found`);
    await addNote(await host(project, teamA, { team: "team-a" }), teamA);
  });

  // The handler refuses such hosts, so the rows go in below it.
  test.each(["not-a-registered-entity", "contact"])(
    "a stored note on a host of type %s is invisible to everyone",
    async (entityType) => {
      const { teamA, teamB } = twoTeams();
      const { entityId } = await host(contact, teamA);
      const smuggled = { entityType, entityId };
      const { tenantId } = teamA;
      await seedRowViaEventStore(stack.db, noteEntryTable, { ...smuggled, tenantId, body: "x" });

      for (const user of [teamA, teamB]) {
        expect(await visible(user, smuggled)).toEqual({ hosts: [], total: 0 });
      }
      expect(await storedCount(smuggled)).toBe(1);
    },
  );
});

describe("several host types may carry notes", () => {
  const { host, addNote, noteOutcome, visible, list, storedCount } = everyHost;

  test("the host row still decides for each caller", async () => {
    const { teamA, teamB } = twoTeams();
    const ofTeamA = await host(project, teamA, { team: "team-a" });
    const sameTeamElsewhere = { ...userOfNewTenant(["TenantMember"]), claims: teamA.claims };

    const unregistered = { entityType: "unregistered", entityId: "y" };
    expect(await noteOutcome(unregistered, teamA)).toBe("404 unregistered_not_found");
    expect(await noteOutcome(ofTeamA, teamB)).toBe("404 project_not_found");
    expect(await noteOutcome(ofTeamA, sameTeamElsewhere)).toBe("404 project_not_found");
    expect(await storedCount(ofTeamA)).toBe(0);

    await addNote(ofTeamA, teamA);
    // This stack has no user feature: there is no account to take a name from.
    expect(await list(teamA, ofTeamA)).toEqual([expect.objectContaining({ authorName: null })]);
  });

  test.each(["abc", "99999999999", "9223372036854775808", "2147483648"])(
    "%s is refused as the id of a serial host and leaves the connection usable",
    async (entityId) => {
      const { teamA } = twoTeams();
      expect(await noteOutcome({ entityType: "ticket", entityId }, teamA)).toBe(
        "404 ticket_not_found",
      );
      await addNote(await host(project, teamA, { team: "team-a" }), teamA);
    },
  );

  test("a role that may not query a host neither notes it nor sees its notes", async () => {
    const admin = userOfNewTenant(["TenantAdmin", "TenantMember"]);
    const member = colleagueOf(admin, ["TenantMember"]);
    const onBudget = await host(budget, admin);

    expect(await noteOutcome(onBudget, member)).toBe("404 budget_not_found");
    await addNote(onBudget, admin);
    expect(await visible(admin)).toEqual({ hosts: [onBudget.entityId], total: 1 });
    expect(await visible(member)).toEqual({ hosts: [], total: 0 });
  });
});

describe("a read rule on the notes that looks up the team in a subquery", () => {
  const teamRule = (hostIdOf: (tableName: string) => string): EntityDefinition["access"] => {
    const where: WhereRule["where"] = (user, ctx) => {
      const team = user.claims?.["team"];
      // The boot probe has no claims and ends here, so only a request reaches the SQL.
      if (typeof team !== "string") throw new Error("team claim required");
      const sameHost = `t.entity_id = ${hostIdOf(ctx.tableName)}`;
      return {
        sqlText: `EXISTS (
          SELECT 1 FROM note_test_host_teams t
          WHERE ${sameHost} AND t.team = $${ctx.paramStart}
        )`,
        params: [team],
      };
    };
    return { read: { TenantMember: { kind: "where", where } } };
  };
  const qualified = notesSuite({
    parents: ["contact"],
    ownership: teamRule((tableName) => `${tableName}.entity_id`),
  });
  // Postgres binds the bare name to the subquery's own table: `t.entity_id = t.entity_id` would
  // match every row, whatever the team.
  const unqualified = notesSuite({ parents: ["contact"], ownership: teamRule(() => "entity_id") });

  /** Two contacts noted by team A, one of which belongs to team B. */
  async function notesOfBothTeams({ host, addNote }: typeof qualified) {
    const { teamA, teamB } = twoTeams();
    const ofTeamA = await host(contact, teamA);
    const ofTeamB = await host(contact, teamA);
    await host(hostTeam, teamA, { entityId: ofTeamA.entityId, team: "team-a" });
    await host(hostTeam, teamA, { entityId: ofTeamB.entityId, team: "team-b" });
    await addNote(ofTeamA, teamA);
    await addNote(ofTeamB, teamA);
    return { teamA, teamB, ofTeamA, ofTeamB };
  }

  // Team A wrote both notes: neither the author nor an always-true subquery gives this result.
  // The filter and the tenant scope use up parameters, so the rule's own number has to shift.
  test("each team sees the note of its own host, filtered or not", async () => {
    const { list } = qualified;
    const { teamA, teamB, ofTeamA, ofTeamB } = await notesOfBothTeams(qualified);

    expect(await list(teamB, ofTeamA)).toEqual([]);
    expect(await list(teamA, ofTeamA)).toEqual([expect.objectContaining({ body: "note" })]);
    expect((await list(teamA)).map(({ entityId }) => entityId)).toEqual([ofTeamA.entityId]);
    expect((await list(teamB)).map(({ entityId }) => entityId)).toEqual([ofTeamB.entityId]);
  });

  test("without the rule both teams see both notes", async () => {
    const { teamA, teamB } = await notesOfBothTeams(everyHost);
    expect(await everyHost.list(teamA)).toHaveLength(2);
    expect(await everyHost.list(teamB)).toHaveLength(2);
  });

  test("an unqualified column in the subquery fails the list instead of leaking", async () => {
    const { teamA, ofTeamB } = await notesOfBothTeams(unqualified);
    expect(await unqualified.storedCount(ofTeamB)).toBe(1);
    expect(
      await unqualified.stack.http.queryErr(NotesHistoryQueries.noteList, {}, teamA),
    ).toMatchObject({ httpStatus: 500, code: "internal_error" });
  });
});

describe("a write rule on the notes", () => {
  const { host, addNote, noteOutcome, storedCount } = notesSuite({
    parents: ["contact"],
    ownership: { write: { TenantMember: from("user:id", "entityId") } },
  });

  test("lets a member note only the contact with the member's own id", async () => {
    const owner = userOfNewTenant(["TenantMember"]);
    const own = await host(contact, owner, { id: owner.id, name: "own" });

    const stranger = colleagueOf(owner, ["TenantMember"]);
    expect(await noteOutcome(own, stranger)).toBe("422 ownership_denied");
    expect(await storedCount(own)).toBe(0);
    await addNote(own, owner);
    expect(await storedCount(own)).toBe(1);
  });

  test("cannot be a where rule", () => {
    const where = () => ({ sqlText: "1=1", params: [] });
    const write = { TenantMember: { kind: "where", where } } as const;
    expect(() => createNotesHistoryFeature({ parents: ["project"], ownership: { write } })).toThrow(
      /ownership\.write must not contain a.*where/,
    );
  });
});
