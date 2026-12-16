import { describe, expect, test } from "bun:test";
import {
  createEntity,
  createReferenceField,
  createRegistry,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { buildAgentManifest, buildToolCatalog } from "../../agent-tools/index.ts";
import { allRolesOf, buildFullMcpCatalog, buildMcpManifest, restrictToMcp } from "../catalog.ts";
import { collectPiiFieldNames, stripPii } from "../pii.ts";
import { buildMcpToolSnapshot, compareMcpToolSnapshot, type McpToolSnapshot } from "../snapshot.ts";

const memberEntity = createEntity({
  name: "member",
  fields: {
    name: createTextField({
      searchable: true,
      filterable: true,
      personal: false,
      reason: "technical_reference",
    }),
    email: createTextField({ filterable: true, personal: "self", find: "exact" }),
  },
});

const noteEntity = createEntity({
  name: "note",
  fields: {
    title: createTextField({
      searchable: true,
      filterable: true,
      personal: false,
      reason: "technical_reference",
    }),
    remark: createTextField({ filterable: true, personal: "tenant", find: "none" }),
  },
});

function appFeature(extra?: (r: Parameters<Parameters<typeof defineFeature>[1]>[0]) => void) {
  return defineFeature("mcp-test", (r) => {
    r.crud(memberEntity, {
      write: { access: { roles: ["Admin"] } },
      read: { access: { roles: ["Admin"] } },
      verbs: { create: false, update: false },
    });
    r.crud(noteEntity, {
      write: { access: { roles: ["Admin"] } },
      read: { access: { roles: ["Admin"] } },
      verbs: { create: false, update: false },
    });
    r.writeHandler({
      name: "note:suggest",
      schema: z.object({ text: z.string() }),
      handler: async () => ({ isSuccess: true as const, data: {} }),
      access: { roles: ["Admin"] },
      description: "Suggest a note a person still approves.",
      agent: { risk: "low", effect: "proposal" },
    });
    r.writeHandler({
      name: "note:publish",
      schema: z.object({ id: z.string() }),
      handler: async () => ({ isSuccess: true as const, data: {} }),
      access: { roles: ["Admin"] },
      description: "Publish a note.",
      agent: { risk: "high" },
    });
    extra?.(r);
  });
}

const SUGGEST_QN = "mcp-test:write:note:suggest";

describe("mcp catalog", () => {
  const registry = createRegistry([appFeature()]);
  const full = buildFullMcpCatalog(registry, buildMcpManifest(registry, ["Admin"], "en"));

  test("allRolesOf finds the roles the handlers name", () => {
    expect(allRolesOf(registry)).toContain("Admin");
  });

  test("changedSince is offered on list tools", () => {
    const list = full.tools.find((tool) => tool.name === "list_note");
    expect(list).toBeDefined();
    expect(JSON.stringify(list?.inputSchema)).toContain("changedSince");
  });

  test("pii fields get no find tool and no filter", () => {
    const names = full.tools.map((tool) => tool.name);
    expect(names).toContain("find_member_by_name");
    expect(names).not.toContain("find_member_by_email");
    const list = full.tools.find((tool) => tool.name === "list_member");
    expect(JSON.stringify(list?.inputSchema)).not.toContain("email");
  });

  test("a tenant-owned personal field gets no find tool and no filter either", () => {
    expect(full.tools.map((tool) => tool.name)).not.toContain("find_note_by_remark");
    const list = full.tools.find((tool) => tool.name === "list_note");
    expect(JSON.stringify(list?.inputSchema)).not.toContain("remark");
  });

  test("only low-risk queries and allowlisted proposals are exposed", () => {
    const withoutWrites = restrictToMcp(registry, full, new Set());
    expect(withoutWrites.tools.some((tool) => tool.name.includes("suggest"))).toBe(false);
    expect(withoutWrites.tools.some((tool) => tool.name.includes("publish"))).toBe(false);
    expect(withoutWrites.tools.some((tool) => tool.name === "navigate")).toBe(false);
    const withProposal = restrictToMcp(registry, full, new Set([SUGGEST_QN]));
    expect(withProposal.tools.some((tool) => tool.name.includes("suggest"))).toBe(true);
    expect(withProposal.tools.some((tool) => tool.name.includes("publish"))).toBe(false);
  });

  test("generatedTools off leaves only the allowlisted handlers, also when they are list or detail", () => {
    const noteList = full.dispatchTable.get("list_note");
    expect(noteList?.kind === "server" ? noteList.qn : undefined).toBeDefined();
    const noteListQn = noteList?.kind === "server" ? noteList.qn : "";
    const onlyListed = restrictToMcp(
      registry,
      full,
      new Set([SUGGEST_QN, noteListQn]),
      undefined,
      false,
    );
    expect(onlyListed.tools.map((tool) => tool.name).sort()).toEqual(
      [...onlyListed.dispatchTable.keys()].sort(),
    );
    expect(onlyListed.tools.some((tool) => tool.name === "list_note")).toBe(true);
    expect(onlyListed.tools.some((tool) => tool.name.includes("suggest"))).toBe(true);
    expect(onlyListed.tools.length).toBe(2);
    expect(onlyListed.dispatchTable.has("list_member")).toBe(false);
    expect(restrictToMcp(registry, full, new Set(), undefined, false).tools).toEqual([]);
    expect(restrictToMcp(registry, full, new Set()).tools.length).toBeGreaterThan(0);
  });

  test("a list handler marked high risk yields no list, search or find tool", () => {
    const secretEntity = createEntity({
      name: "secret",
      fields: {
        title: createTextField({
          searchable: true,
          filterable: true,
          personal: false,
          reason: "technical_reference",
        }),
      },
    });
    const withHigh = createRegistry([
      defineFeature("mcp-high", (r) => {
        r.crud(secretEntity, {
          write: { access: { roles: ["Admin"] } },
          read: { access: { roles: ["Admin"] }, agent: { risk: "high" } },
          verbs: { create: false, update: false },
        });
      }),
    ]);
    const fullHigh = buildFullMcpCatalog(withHigh, buildMcpManifest(withHigh, ["Admin"], "en"));
    const generated = fullHigh.tools.map((tool) => tool.name).filter((n) => n.includes("secret"));
    expect(generated).toContain("search_secret");
    const restricted = restrictToMcp(withHigh, fullHigh, new Set());
    expect(restricted.tools.map((tool) => tool.name).filter((n) => n.includes("secret"))).toEqual(
      [],
    );
  });

  test("a search over the label of a reference to personal data is dropped, one over a plain label stays", () => {
    const personEntity = createEntity({
      name: "person",
      fields: {
        fullName: createTextField({ searchable: true, personal: "self", find: "exact" }),
        code: createTextField({ personal: false, reason: "technical_reference" }),
      },
    });
    const invoiceWith = (labelField: string) =>
      createEntity({
        name: "invoice",
        fields: {
          number: createTextField({
            searchable: true,
            personal: false,
            reason: "technical_reference",
          }),
          person: {
            ...createReferenceField({
              entity: "person",
              labelField,
              personal: false,
              reason: "technical_reference",
            }),
            searchable: true,
          },
        },
      });
    const searchToolsOf = (labelField: string) => {
      const registry = createRegistry([
        defineFeature("mcp-ref", (r) => {
          r.crud(personEntity, {
            write: { access: { roles: ["Admin"] } },
            read: { access: { roles: ["Admin"] } },
            verbs: { create: false, update: false },
          });
          r.crud(invoiceWith(labelField), {
            write: { access: { roles: ["Admin"] } },
            read: { access: { roles: ["Admin"] } },
            verbs: { create: false, update: false },
          });
        }),
      ]);
      const catalog = restrictToMcp(
        registry,
        buildFullMcpCatalog(registry, buildMcpManifest(registry, ["Admin"], "en")),
        new Set(),
      );
      const list = catalog.tools.find((tool) => tool.name === "list_invoice");
      const properties = (list?.inputSchema["properties"] ?? {}) as Record<string, unknown>;
      return { hasSearch: "search" in properties, names: catalog.tools.map((tool) => tool.name) };
    };
    const personalLabel = searchToolsOf("fullName");
    expect(personalLabel.names).toContain("list_invoice");
    expect(personalLabel.hasSearch).toBe(false);
    expect(searchToolsOf("code").hasSearch).toBe(true);
  });

  test("a tool a tenant-bound token session would get 403 for is never offered", () => {
    const withBlocked = createRegistry([
      appFeature((r) => {
        r.queryHandler({
          name: "note:all-tenants",
          schema: z.object({}),
          handler: async () => ({}),
          access: { roles: ["Admin"] },
          escapeHatch: {
            reason: "fixture for a tenant-crossing read",
            grants: ["crossTenantReads"],
          },
          description: "Counts notes across tenants.",
          agent: { risk: "low" },
        });
      }),
    ]);
    const fullWithBlocked = buildFullMcpCatalog(
      withBlocked,
      buildMcpManifest(withBlocked, ["Admin"], "en"),
    );
    const blockedName = fullWithBlocked.tools.find((tool) =>
      tool.name.includes("all_tenants"),
    )?.name;
    expect(blockedName).toBeDefined();
    const restricted = restrictToMcp(withBlocked, fullWithBlocked, new Set());
    expect(restricted.tools.some((tool) => tool.name === blockedName)).toBe(false);
    expect(restricted.dispatchTable.has(blockedName ?? "")).toBe(false);
    expect(restricted.tools.some((tool) => tool.name === "list_note")).toBe(true);
  });

  test("a hidden tool is cut from tools and dispatch table together", () => {
    const restricted = restrictToMcp(registry, full, new Set());
    expect(restricted.dispatchTable.has("navigate")).toBe(false);
    for (const tool of restricted.tools) expect(restricted.dispatchTable.has(tool.name)).toBe(true);
    expect(restricted.dispatchTable.size).toBe(restricted.tools.length);
  });

  test("a name collision fails in strict mode", () => {
    const clashing = createRegistry([
      defineFeature("clash", (r) => {
        for (const name of ["widget:approve--x", "widget:approve-x"]) {
          r.writeHandler({
            name,
            schema: z.object({ id: z.string() }),
            handler: async () => ({ isSuccess: true as const, data: {} }),
            access: { roles: ["Admin"] },
            description: "Approve X.",
          });
        }
      }),
    ]);
    const manifest = buildAgentManifest(clashing, { locale: "en", roles: ["Admin"] });
    expect(() =>
      buildToolCatalog(clashing, manifest, { mode: "edit", strictNames: true }),
    ).toThrow();
    expect(() => buildToolCatalog(clashing, manifest, { mode: "edit" })).not.toThrow();
  });
});

describe("pii stripping", () => {
  const pii = collectPiiFieldNames(createRegistry([appFeature()]).getAllEntities());

  test("removes pii keys at any depth, keeps the rest", () => {
    const out = stripPii({ rows: [{ name: "a", email: "x@y.z" }] }, pii);
    expect(out).toEqual({ rows: [{ name: "a" }] });
  });

  test("a nested object of another entity loses its pii field too", () => {
    const out = stripPii({ title: "t", author: { name: "a", email: "x@y.z" } }, pii);
    expect(out).toEqual({ title: "t", author: { name: "a" } });
  });

  test("a field with a personal-data annotation but no pii flag is removed", () => {
    expect(pii.has("remark")).toBe(true);
    expect(stripPii({ remark: "secret", ok: 1 }, pii)).toEqual({ ok: 1 });
  });

  test("a foreign key into user stays, it carries no content", () => {
    expect(stripPii({ ownerId: "u1" }, pii)).toEqual({ ownerId: "u1" });
  });
});

describe("tool-name snapshot", () => {
  const registry = createRegistry([appFeature()]);
  const current = buildMcpToolSnapshot(registry, { writeAllowlist: new Set([SUGGEST_QN]) });

  test("lists exposed tools sorted with required fields", () => {
    expect(current.tools.map((tool) => tool.name)).toEqual(
      [...current.tools.map((tool) => tool.name)].sort(),
    );
    expect(current.tools.length).toBeGreaterThan(0);
  });

  test("generatedTools off leaves only the allowlisted handler in the snapshot", () => {
    const onlyListed = buildMcpToolSnapshot(registry, {
      writeAllowlist: new Set([SUGGEST_QN]),
      generatedTools: false,
    });
    expect(onlyListed.tools.map((tool) => tool.qn)).toEqual([SUGGEST_QN]);
  });

  test("identical snapshots are green, new tools are green", () => {
    expect(compareMcpToolSnapshot(current, current)).toEqual([]);
    const older: McpToolSnapshot = { version: 1, tools: current.tools.slice(1) };
    expect(compareMcpToolSnapshot(older, current)).toEqual([]);
  });

  test("a vanished or renamed tool is red", () => {
    const first = current.tools[0];
    if (!first) throw new Error("no tools");
    const renamed: McpToolSnapshot = {
      version: 1,
      tools: [{ ...first, name: "old_name" }, ...current.tools.slice(1)],
    };
    expect(compareMcpToolSnapshot(renamed, current).join("\n")).toContain("old_name");
  });

  test("a new required field is red", () => {
    const first = current.tools[0];
    if (!first) throw new Error("no tools");
    const stricter: McpToolSnapshot = {
      version: 1,
      tools: [
        { ...first, required: [...first.required, "brandNewField"] },
        ...current.tools.slice(1),
      ],
    };
    const before: McpToolSnapshot = { version: 1, tools: current.tools };
    expect(compareMcpToolSnapshot(before, stricter).join("\n")).toContain("brandNewField");
  });
});
