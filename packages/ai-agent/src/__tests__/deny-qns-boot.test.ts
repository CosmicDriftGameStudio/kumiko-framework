import { describe, expect, test } from "bun:test";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { validateDenyQns } from "../feature.ts";

const pingFeature = defineFeature("denyboot", (r) => {
  r.queryHandler({
    name: "ping",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["User"] },
    description: "Ping.",
  });
});

describe("validateDenyQns", () => {
  test("a QN a mounted feature registers passes", () => {
    expect(() => validateDenyQns([pingFeature], ["denyboot:query:ping"])).not.toThrow();
  });

  test("an empty list passes", () => {
    expect(() => validateDenyQns([pingFeature], [])).not.toThrow();
  });

  test("an entity CRUD QN of a mounted feature passes", () => {
    const tenant = createTenantFeature();
    const crudQn = Object.keys(tenant.queryHandlers)
      .filter((name) => name.endsWith(":list"))
      .map((name) => `${tenant.name}:query:${name}`)[0];
    expect(crudQn).toMatch(/^tenant:query:.+:list$/);
    expect(() => validateDenyQns([tenant], [crudQn ?? ""])).not.toThrow();
  });

  test("a camelCase-registered handler is accepted under its kebab registry QN", () => {
    const tenant = createTenantFeature();
    expect(() => validateDenyQns([tenant], ["tenant:write:update-member-roles"])).not.toThrow();
  });

  test("the camelCase form of a registered handler is rejected with the kebab suggestion", () => {
    const tenant = createTenantFeature();
    expect(() => validateDenyQns([tenant], ["tenant:write:updateMemberRoles"])).toThrow(
      "tenant:write:updateMemberRoles (did you mean tenant:write:update-member-roles?)",
    );
  });

  test("a typo, a wrong type or an unmounted feature fails and names every offender", () => {
    expect(() =>
      validateDenyQns(
        [pingFeature],
        ["denyboot:query:pnig", "denyboot:write:ping", "other:query:ping", "denyboot:query:ping"],
      ),
    ).toThrow(/denyboot:query:pnig, denyboot:write:ping, other:query:ping/);
  });
});
