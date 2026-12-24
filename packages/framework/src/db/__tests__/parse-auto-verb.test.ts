import { expect, test } from "bun:test";
import { createEntity } from "../../engine/index.ts";
import type { StoredEvent } from "../../event-store/index.ts";
import { parseAutoVerb } from "../apply-entity-event.ts";
import { plainText } from "./unit-stage.ts";

function event(aggregateType: string, type: string): StoredEvent {
  return {
    id: "evt-1",
    aggregateId: "agg-1",
    aggregateType,
    tenantId: "tenant-1" as never,
    version: 1,
    type,
    eventVersion: 1,
    payload: {},
    metadata: { userId: "u-1" },
    createdAt: { toString: () => "2026-04-27T00:00:00Z" } as never,
    createdBy: "u-1",
  };
}

const fields = { name: plainText };
const withoutVerbs = createEntity({ name: "user", fields });
const withVerbs = createEntity({ name: "user", fields, verbs: { archived: {} } });

// Null means domain event. A verb returned by mistake would run the wrong projection handler.
test.each([
  ["user.created", "user", "created"],
  ["user.updated", "user", "updated"],
  ["user.deleted", "user", "deleted"],
  ["user.restored", "user", "restored"],
  ["incident-update.created", "incident-update", "created"],
  ["user.password-changed", "user", null],
  ["user.imported", "user", null],
  ["tenant.created", "user", null],
  ["userCreated", "user", null],
  ["user.profile.updated", "user", null],
] as const)("%s on aggregate %s", (type, aggregateType, verb) => {
  expect(parseAutoVerb(event(aggregateType, type), undefined)).toBe(verb);
});

test.each([
  ["a declared verb parses as updated", "user.archived", withVerbs, "updated"],
  ["an undeclared verb stays a domain event", "user.archived", withoutVerbs, null],
  ["an inherited object key is no declared verb", "user.toString", withVerbs, null],
  ["a lifecycle verb keeps its own meaning", "user.created", withVerbs, "created"],
] as const)("entity verbs: %s", (_name, type, entity, verb) => {
  expect(parseAutoVerb(event("user", type), entity)).toBe(verb);
});
