import { expect, test } from "bun:test";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { sessionsSuite } from "./test-helpers.ts";

// Sessions are written and revoked directly, without lifecycle events. As an r.entity the table
// would be the projection below, and its next rebuild (deploy, `schema apply`) would replay zero
// events and swap an empty table over every live session.
const IMPLICIT_PROJECTION = "sessions:projection:user-session-entity";

const { stack, signUp, logout, sessionRow } = sessionsSuite();

test("the session store is no projection that a rebuild could empty", async () => {
  const { sid, token } = await signUp();
  await logout(token);
  const { registry, db } = stack;

  // Only runs after a regression, and then empties the table.
  if (registry.getAllProjections().has(IMPLICIT_PROJECTION)) {
    await rebuildProjection(IMPLICIT_PROJECTION, { db, registry });
  }

  expect((await sessionRow(sid)).revokedAt).not.toBeNull();
  expect(registry.getAllProjections().has(IMPLICIT_PROJECTION)).toBe(false);
});
