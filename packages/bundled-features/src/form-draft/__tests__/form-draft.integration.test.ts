// Saving, resuming, listing and discarding drafts over HTTP. Every test has a tenant of its own.

import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import {
  FORM_DRAFT_MAX_PER_OWNER,
  FORM_DRAFT_VALUES_MAX_BYTES,
  FormDraftHandlers,
} from "../web/constants.ts";
import { formDraftStage, newOwner } from "./form-draft-stage.ts";

const { stack, save, saveOutcome, discard, draft, listed, storedKeys } = formDraftStage();
const KEY = "wizard:vehicle-create";

const listedKeys = async (user: SessionUser, screenId: string) =>
  (await listed(user, screenId)).map(({ draftKey }) => draftKey);

describe("a user's own drafts", () => {
  test("come back as saved, stamped by the server and not by the client", async () => {
    const owner = newOwner();
    expect(await draft(owner, KEY)).toBeNull();

    const before = Date.now();
    const savedAt = "1999-01-01T00:00:00Z";
    const payload = { draftKey: KEY, values: { name: "Van" }, stepIndex: 1, savedAt };
    await stack.http.writeOk(FormDraftHandlers.save, payload, owner);

    const saved = await draft(owner, KEY);
    expect(saved).toMatchObject({ values: { name: "Van" }, stepIndex: 1 });
    const stampedAt = Date.parse(saved?.savedAt ?? "");
    expect(stampedAt).toBeGreaterThanOrEqual(before);
    expect(stampedAt).toBeLessThanOrEqual(Date.now());
  });

  test("saving the same key again replaces the draft instead of adding one", async () => {
    const owner = newOwner();
    await save(owner, KEY, { name: "Van" });
    await save(owner, KEY, { name: "Van", plate: "B-XY-123" }, 2);

    const values = { name: "Van", plate: "B-XY-123" };
    expect(await draft(owner, KEY)).toMatchObject({ values, stepIndex: 2 });
    expect((await draft(owner, KEY))?.values).toEqual(values);
    expect(await storedKeys(owner)).toEqual([KEY]);
  });

  test("discarding removes the draft; a key never saved is no error", async () => {
    const owner = newOwner();
    await save(owner, KEY);
    expect(await discard(owner, KEY)).toEqual({ discarded: true });
    expect(await draft(owner, KEY)).toBeNull();
    expect(await storedKeys(owner)).toEqual([]);

    expect(await discard(owner, KEY)).toEqual({ discarded: false });
    expect(await draft(owner, KEY)).toBeNull();
  });
});

describe.each([
  ["another user of the tenant", (owner: SessionUser) => colleagueOf(owner, ["TenantMember"])],
  [
    "the same user id in another tenant",
    (owner: SessionUser) => ({ ...owner, tenantId: userOfNewTenant().tenantId }),
  ],
])("%s", (_who, strangerTo) => {
  test("neither reads, lists nor discards the draft", async () => {
    const owner = newOwner();
    const stranger = strangerTo(owner);
    await save(owner, KEY, { secret: "only mine" });

    expect(await draft(stranger, KEY)).toBeNull();
    expect(await listed(stranger, "wizard")).toEqual([]);
    expect(await discard(stranger, KEY)).toEqual({ discarded: false });
    expect((await draft(owner, KEY))?.values).toEqual({ secret: "only mine" });
  });

  test("saves a draft of their own under the same key", async () => {
    const owner = newOwner();
    const stranger = strangerTo(owner);
    await save(owner, KEY, { secret: "only mine" });
    await save(stranger, KEY, { secret: "not mine" }, 5);
    await save(stranger, "wizard:theirs");

    expect((await draft(owner, KEY))?.values).toEqual({ secret: "only mine" });
    expect((await draft(stranger, KEY))?.values).toEqual({ secret: "not mine" });
    expect(await listedKeys(owner, "wizard")).toEqual([KEY]);
  });
});

describe("the open drafts of a screen", () => {
  test("are listed newest first and without their values", async () => {
    const owner = newOwner();
    await save(owner, "wizard:a", { name: "First" });
    await save(owner, "wizard:b", { name: "Second" }, 1);

    const drafts = await listed(owner, "wizard");
    const expected = (draftKey: string, stepIndex: number) => ({
      id: expect.any(String),
      draftKey,
      stepIndex,
      savedAt: expect.any(String),
    });
    const byKey = [...drafts].sort((a, b) => a.draftKey.localeCompare(b.draftKey));
    expect(byKey).toEqual([expected("wizard:a", 0), expected("wizard:b", 1)]);
    // Two saves within one millisecond tie; the id then decides.
    const order = drafts.map(({ savedAt, id }) => `${savedAt} ${id}`);
    expect(order).toEqual([...order].sort().reverse());
  });

  test.each([
    ["a longer screen id", "wizard", "wizardry:a"],
    ["the LIKE wildcard %", "scr%en", "screen:a"],
    ["the LIKE wildcard _", "wizar_", "wizardX:a"],
    ["the LIKE wildcard _ for one character", "wizar_", "wizard:a"],
    ["a backslash", "wiz\\ard", "wizard:a"],
  ])("match the screen id literally: %s", async (_case, screenId, otherKey) => {
    const owner = newOwner();
    await save(owner, `${screenId}:a`);
    await save(owner, otherKey);

    expect(await listedKeys(owner, screenId)).toEqual([`${screenId}:a`]);
    expect(await listed(owner, "no-such-screen")).toEqual([]);
  });
});

// Both limits exist because every save grows the append-only event store.
describe("limits", () => {
  test(`values may take ${FORM_DRAFT_VALUES_MAX_BYTES} bytes, not one more`, async () => {
    const owner = newOwner();
    const note = "x".repeat(FORM_DRAFT_VALUES_MAX_BYTES - JSON.stringify({ note: "" }).length);

    expect(await saveOutcome(owner, "wizard:at-limit", { note })).toBe("200");
    const tooLong = await saveOutcome(owner, "wizard:over", { note: `${note}x` });
    expect(tooLong).toBe("400 validation_error");
    expect(await storedKeys(owner)).toEqual(["wizard:at-limit"]);
  });

  async function ownerWithDrafts(count: number): Promise<SessionUser> {
    const owner = newOwner();
    for (let index = 0; index < count; index++) {
      expect(await saveOutcome(owner, `wizard:draft-${index}`)).toBe("200");
    }
    return owner;
  }

  test("a full owner can only update; a colleague is not affected", async () => {
    const owner = await ownerWithDrafts(FORM_DRAFT_MAX_PER_OWNER);

    const payload = { draftKey: "wizard:overflow", values: {}, stepIndex: 0 };
    const refused = await stack.http.write(FormDraftHandlers.save, payload, owner);
    expect(refused.status).toBe(422);
    const details = { reason: "draft_limit_reached", limit: FORM_DRAFT_MAX_PER_OWNER };
    expect(await refused.json()).toMatchObject({ error: { details } });
    expect(await storedKeys(owner)).toHaveLength(FORM_DRAFT_MAX_PER_OWNER);

    expect(await saveOutcome(owner, "wizard:draft-0", { note: "updated" })).toBe("200");
    expect(await saveOutcome(colleagueOf(owner), "wizard:first")).toBe("200");
  });

  test("of five parallel saves at the limit exactly one gets in", async () => {
    const owner = await ownerWithDrafts(FORM_DRAFT_MAX_PER_OWNER - 1);
    const outcomes = await Promise.all(
      ["a", "b", "c", "d", "e"].map((name) => saveOutcome(owner, `wizard:race-${name}`)),
    );

    const refused = Array.from({ length: 4 }, () => "422 draft_limit_reached");
    expect(outcomes.sort()).toEqual(["200", ...refused]);
    expect(await storedKeys(owner)).toHaveLength(FORM_DRAFT_MAX_PER_OWNER);
  });
});
