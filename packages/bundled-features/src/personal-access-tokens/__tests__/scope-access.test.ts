import { describe, expect, test } from "bun:test";
import { createRegistry, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { grantableScopes, listScopeDomains } from "../scope-access.ts";
import {
  PAT_SCOPE_READ_ONLY_DESCRIPTION_KEY,
  patScopeDescriptionKey,
  patScopeLabelKey,
  patScopeOptionKey,
  patScopeSummaryKey,
} from "../web/i18n.ts";
import type { PatScopeConfig } from "../web/scopes.ts";

const everyone = { roles: ["Admin", "Member"] };
const adminOnly = { roles: ["Admin"] };
const handler = async () => ({ isSuccess: true as const, data: {} });

const notesFeature = defineFeature("notes", (r) => {
  r.queryHandler({
    name: "note:detail",
    schema: z.object({ id: z.string() }),
    access: everyone,
    handler,
  });
  r.queryHandler({ name: "note:count", schema: z.object({}), access: everyone, handler });
  r.queryHandler({ name: "note:list", schema: z.object({}), access: everyone, handler });
  r.writeHandler({ name: "note:create", schema: z.object({}), access: adminOnly, handler });
  r.queryHandler({
    name: "audit:list",
    schema: z.object({}),
    access: everyone,
    escapeHatch: { reason: "fixture for a tenant-crossing read", grants: ["crossTenantReads"] },
    handler,
  });
  r.queryHandler({
    name: "internal:list",
    schema: z.object({}),
    access: everyone,
    dispatchOnly: true,
    handler,
  });
});

const registry = createRegistry([notesFeature]);

const SCOPES: PatScopeConfig = {
  notes: {
    label: "Notes",
    read: ["notes:query:note:*"],
    write: ["notes:write:note:*"],
    summary: { read: "View notes", write: "View and change notes" },
  },
  audit: { label: "Audit", read: ["notes:query:audit:*"] },
  internal: { label: "Internal", read: ["notes:query:internal:*"] },
  writes: { label: "Writes", read: [], write: ["notes:write:note:*"] },
};

const hasFeature = async () => true;
const scopesFor = (roles: readonly string[]) =>
  grantableScopes(SCOPES, { registry, user: { roles }, hasFeature });

describe("grantableScopes", () => {
  test("offers only the levels the role can call", async () => {
    const [notes, ...others] = await scopesFor(["Member"]);
    expect(notes?.levels.map(({ level }) => level)).toEqual(["read"]);
    expect(others).toEqual([]);
    expect((await scopesFor(["Admin"])).map(({ name, levels }) => [name, levels.length])).toEqual([
      ["notes", 2],
      ["writes", 1],
    ]);
  });

  test("drops a domain whose handlers a token session cannot call", async () => {
    const names = (await scopesFor(["Admin"])).map(({ name }) => name);
    expect(names).not.toContain("audit");
    expect(names).not.toContain("internal");
  });

  test("a role without any handler gets no domain", async () => {
    expect(await scopesFor(["Guest"])).toEqual([]);
  });

  test("the example query is a list that accepts an empty payload", async () => {
    expect((await scopesFor(["Member"]))[0]?.exampleQuery).toBe("notes:query:note:list");
  });

  test("names the domain and uses the app's summary sentences", async () => {
    const [notes, writes] = await scopesFor(["Admin"]);
    expect(notes?.labelKey).toBe(patScopeLabelKey("notes"));
    expect(notes?.levels.map(({ summaryKey }) => summaryKey)).toEqual([
      patScopeSummaryKey("notes", "read"),
      patScopeSummaryKey("notes", "write"),
    ]);
    expect(writes?.levels[0]?.summaryKey).toBe(patScopeOptionKey("writes", "write"));
    expect(writes).not.toHaveProperty("exampleQuery");
  });

  test("says read only when the person cannot change anything and the app gives no description", async () => {
    expect((await scopesFor(["Member"]))[0]?.descriptionKey).toBe(
      PAT_SCOPE_READ_ONLY_DESCRIPTION_KEY,
    );
    expect((await scopesFor(["Admin"]))[0]).not.toHaveProperty("descriptionKey");
    const described = await grantableScopes(
      { notes: { label: "Notes", description: "Your notes", read: ["notes:query:note:*"] } },
      { registry, user: { roles: ["Member"] }, hasFeature },
    );
    expect(described[0]?.descriptionKey).toBe(patScopeDescriptionKey("notes"));
  });
});

describe("listScopeDomains", () => {
  test("lists every declared domain whoever asks", () => {
    expect(listScopeDomains(SCOPES).map(({ name, canWrite }) => [name, canWrite])).toEqual([
      ["notes", true],
      ["audit", false],
      ["internal", false],
      ["writes", true],
    ]);
  });
});
