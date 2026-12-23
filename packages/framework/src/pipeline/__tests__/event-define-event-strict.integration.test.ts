// r.defineEvent + ctx.events.append strict-mode.
//
// Previously, ctx accepted any string as eventType and any value as payload;
// payload went into the events-table raw, typos surfaced only at consumer-
// time. Now:
//
//   1. The event name MUST come from r.defineEvent. Unknown names throw
//      InternalError with a clear hint at the append site.
//   2. The payload is validated against the registered Zod schema BEFORE
//      it hits the events-table. Mismatches throw ValidationError.
//   3. r.defineEvent returns `{ name: qualifiedName, schema }` — callers
//      pass `def.name` to ctx.events.append without building the qn manually.
import { afterEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite, sharedWidgetEntity } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { selectMany } from "../../db/query.ts";
import { defineFeature } from "../../engine/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";

// Capture of the qualified event name defineEvent returns so tests can
// assert against a moving target (kebab/qualifier transformations).
let welcomeEventName = "";
let foreignEventName = "";

// Second feature owning its own event. The emitter feature below tries to
// emit this from one of its handlers — Sprint-E cross-feature-ownership
// guard must reject it at the append site.
const neighborFeature = defineFeature("neighbor", (r) => {
  const foreign = r.defineEvent("neighbor.signal", z.object({ userId: z.uuid() }), {
    piiFields: "none",
  });
  foreignEventName = foreign.name;
});

const blindAppendReason = "test fixture appends an independent fact; ordering is not under test";
const userIdPayload = z.object({ userId: z.uuid() });

const emitterFeature = defineFeature("emitter", (r) => {
  r.entity(sharedWidgetEntity);

  const welcomePayload = z.object({ userId: z.uuid(), email: z.email() });
  const welcome = r.defineEvent("user.welcomed", welcomePayload, { piiFields: "none" });
  welcomeEventName = welcome.name;

  type Append = (userId: string, payload: unknown) => { type: string; payload: unknown };
  function emit(name: string, schema: z.ZodType<{ userId: string }>, append: Append) {
    r.writeHandler({
      name,
      schema,
      handler: async (cmd, ctx) => {
        const { userId } = cmd.payload;
        await ctx.events.unsafeAppend({
          aggregateId: userId,
          blindAppendReason,
          aggregateType: "user",
          ...append(userId, cmd.payload),
        });
        return { isSuccess: true, data: { kind: "save", id: userId } };
      },
      access: { roles: ["Admin"] },
    });
  }

  emit("emit:valid", welcomePayload, (_userId, payload) => ({ type: welcome.name, payload }));
  // Deliberately NOT welcome.name: this type was never registered and must be rejected at append.
  emit("emit:unknown-event-name", userIdPayload, (userId) => ({
    type: "emitter:event:not-registered",
    payload: { userId },
  }));
  // System events skip schema validation, so only the object-shape guard stands between an array and the log.
  emit("emit:array-payload", userIdPayload, (userId) => ({
    type: "kumiko:system:test-array-payload",
    payload: [userId],
  }));
  emit("emit:bad-payload", userIdPayload, (userId) => ({
    type: welcome.name,
    payload: { userId, email: "not-an-email" },
  }));
  // Owned by the neighbor feature: cross-feature emission silently breaks encapsulation,
  // so the ownership guard in appendDomainEventCore must reject it at emit-site.
  emit("emit:foreign-event", userIdPayload, (userId) => ({
    type: foreignEventName,
    payload: { userId },
  }));
});

type StoredEventRow = {
  readonly payload: Record<string, unknown>;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly version: number;
};

const admin = TestUsers.admin;

const stack = setupTestStackForSuite(() => ({
  features: [emitterFeature, neighborFeature],
  systemHooks: [],
}));

afterEach(async () => {
  await resetEventStore(stack, ["read_widgets"]);
});

const send = (name: string, payload: object) =>
  stack.http.write(`emitter:write:emit:${name}`, payload, admin);
const storedEvents = (where?: { type: string }) =>
  selectMany<StoredEventRow>(stack.db, eventsTable, where);

// --- Tests ---

describe("E.3 — r.defineEvent return + registry wiring", () => {
  test("defineEvent returns qualified name matching registry lookup", () => {
    expect(welcomeEventName).toBe("emitter:event:user-welcomed");
    expect(stack.registry.getEvent(welcomeEventName)).toBeDefined();
  });
});

describe("E.3 — ctx.events.append strict validation", () => {
  test("valid append lands in the events-table with the qualified type on the aggregate stream", async () => {
    const userId = generateId();
    const res = await send("valid", { userId, email: "welcome@test.de" });
    expect(res.status).toBe(200);

    const stored = await storedEvents({ type: welcomeEventName });
    expect(stored).toHaveLength(1);
    expect(stored[0]?.payload).toEqual({ userId, email: "welcome@test.de" });
    expect(stored[0]?.aggregateType).toBe("user");
    expect(stored[0]?.aggregateId).toBe(userId);
    // Fresh aggregate → version 1 (Block 0 getStreamVersion returns 0, append bumps to 1).
    expect(stored[0]?.version).toBe(1);
  });

  // A non-Kumiko throw inside a handler is wrapped as InternalError (500);
  // ValidationError is a first-class Kumiko error (400). Either way the TX rolls back.
  test.each<[string, string, number, { type: string } | undefined]>([
    ["unknown event name (InternalError)", "unknown-event-name", 500, undefined],
    ["payload mismatch (ValidationError)", "bad-payload", 400, { type: welcomeEventName }],
    ["array payload on a system event", "array-payload", 500, undefined],
    ["event owned by another feature", "foreign-event", 500, { type: foreignEventName }],
  ])("%s is rejected; nothing lands in the log", async (_case, handler, status, filter) => {
    const res = await send(handler, { userId: generateId() });
    expect(res.status).toBe(status);

    expect(await storedEvents(filter)).toHaveLength(0);
  });
});
