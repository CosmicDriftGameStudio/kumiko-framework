import { describe, expect, test } from "bun:test";
import type { HandlerContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  MAX_PREVIEW_BODY_LENGTH,
  MAX_PREVIEW_ROWS,
  proposedCallNotes,
  resolveToolCallNotesOrUndefined,
  type ToolCallNotesResolver,
} from "../tool-call-notes.ts";

const warnings: string[] = [];
const ctx = {
  obs: { log: { warn: (message: string) => warnings.push(message) } },
  registry: {
    getAllScreens: () =>
      new Map([
        ["campaigns:screen:campaign-edit", { id: "campaigns:screen:campaign-edit" }],
        ["billing:screen:invoices", { id: "billing:screen:invoices" }],
      ]),
  },
} as unknown as HandlerContext;
const user = { id: "u1", tenantId: "t1", roles: ["User"] } as unknown as SessionUser;
const call = { handlerQn: "app:write:thing:create", input: {} };

// A plain-JS consumer is not held to the type, so the schema is the real gate.
const untypedResolver = (value: unknown) => (() => value) as ToolCallNotesResolver;

async function resolveWith(resolver: ToolCallNotesResolver | undefined) {
  return resolveToolCallNotesOrUndefined(resolver, ctx, user, call);
}

describe("resolveToolCallNotesOrUndefined", () => {
  test("a valid result passes, with control characters stripped and line breaks as spaces", async () => {
    expect(
      await resolveWith(() => ({
        consequence: {
          kinds: ["public", "costs"],
          text: "Goes\u202E live",
          confirmLabel: "Start\u200B\nnow",
        },
        cost: { amount: 0, unit: "E\u0000UR" },
      })),
    ).toEqual({
      consequence: { kinds: ["public", "costs"], text: "Goes live", confirmLabel: "Start now" },
      cost: { amount: 0, unit: "EUR" },
    });
  });

  test("no resolver, an undefined result and an empty object give no notes", async () => {
    expect(await resolveWith(undefined)).toBeUndefined();
    expect(await resolveWith(() => undefined)).toBeUndefined();
    expect(await resolveWith(() => ({}))).toBeUndefined();
  });

  test.each([
    ["negative amount", { cost: { amount: -1, unit: "EUR" } }],
    ["infinite amount", { cost: { amount: Number.POSITIVE_INFINITY, unit: "EUR" } }],
    ["empty unit", { cost: { amount: 1, unit: "" } }],
    ["unit over 32 chars", { cost: { amount: 1, unit: "x".repeat(33) } }],
  ])("%s: the cost is dropped with a warning, nothing else is affected", async (_name, value) => {
    warnings.length = 0;
    expect(await resolveWith(untypedResolver(value))).toBeUndefined();
    expect(warnings).toHaveLength(1);
  });

  test.each([
    ["text over 300 chars", { consequence: { kinds: ["public"], text: "x".repeat(301) } }],
    [
      "text of control characters only",
      { consequence: { kinds: ["public"], text: "\u202E\u200B" } },
    ],
    ["unknown kind", { consequence: { kinds: ["risky"], text: "Goes live" } }],
    [
      "confirm label over 60 chars",
      { consequence: { kinds: ["public"], text: "Goes live", confirmLabel: "x".repeat(61) } },
    ],
  ])("%s: an invalid consequence marks notesUnavailable", async (_name, value) => {
    warnings.length = 0;
    expect(await resolveWith(untypedResolver(value))).toEqual({ notesUnavailable: true });
    expect(warnings).toHaveLength(1);
  });

  test("a throwing resolver is logged and marks notesUnavailable", async () => {
    warnings.length = 0;
    expect(
      await resolveWith(() => {
        throw new Error("boom");
      }),
    ).toEqual({ notesUnavailable: true });
    expect(warnings[0]).toContain("boom");
  });

  test("a result that is no record marks notesUnavailable", async () => {
    warnings.length = 0;
    for (const value of ["text", 5, [], null]) {
      expect(await resolveWith(untypedResolver(value))).toEqual({ notesUnavailable: true });
    }
  });

  test("a resolver-supplied notesUnavailable is never trusted", async () => {
    expect(
      await resolveWith(untypedResolver({ consequence: CONSEQUENCE, notesUnavailable: true })),
    ).toEqual({ consequence: CONSEQUENCE });
  });
});

const CONSEQUENCE = { kinds: ["public"], text: "Goes live." } as const;

describe("resolveToolCallNotesOrUndefined title and empty kinds", () => {
  test("a title is kept with control characters stripped", async () => {
    expect(await resolveWith(untypedResolver({ title: "Start\u200B campaign" }))).toEqual({
      title: "Start campaign",
    });
  });

  test("an i18n key is kept as is", async () => {
    expect(await resolveWith(untypedResolver({ title: "app:title.start" }))).toEqual({
      title: "app:title.start",
    });
  });

  test.each([
    ["empty", { title: "" }],
    ["over 80 chars", { title: "x".repeat(81) }],
    ["control characters only", { title: "\u202E\u200B" }],
    ["not a string", { title: 5 }],
  ])("a title that is %s is dropped with a warning, other parts stay", async (_name, value) => {
    warnings.length = 0;
    const notes = await resolveWith(
      untypedResolver({ ...value, cost: { amount: 1, unit: "EUR" } }),
    );
    expect(notes).toEqual({ cost: { amount: 1, unit: "EUR" } });
    expect(warnings).toHaveLength(1);
  });

  test("a consequence without a kind is accepted", async () => {
    expect(
      await resolveWith(
        untypedResolver({ consequence: { kinds: [], text: "Counts toward your quota." } }),
      ),
    ).toEqual({ consequence: { kinds: [], text: "Counts toward your quota." } });
  });
});

describe("resolveToolCallNotesOrUndefined preview and edit", () => {
  test("a preview is kept; line breaks stay, control characters go, runs of blank lines shrink", async () => {
    const notes = await resolveWith(
      untypedResolver({
        consequence: CONSEQUENCE,
        preview: {
          rows: [
            {
              heading: "Post\u202e 1",
              date: "2026-10-12T09:00:00+02:00",
              body: "Line one\r\nLine​ two\n\n\n\n\nLine <b>three</b>",
            },
          ],
        },
      }),
    );
    expect(notes?.preview).toEqual({
      rows: [
        {
          heading: "Post 1",
          date: "2026-10-12T09:00:00+02:00",
          body: "Line one\nLine two\n\nLine <b>three</b>",
        },
      ],
    });
  });

  test.each([
    ["no rows", { rows: [] }],
    ["61 rows", { rows: Array.from({ length: 61 }, () => ({ heading: "h", body: "b" })) }],
    ["body over 2500 chars", { rows: [{ heading: "h", body: "x".repeat(2501) }] }],
    ["heading over 80 chars", { rows: [{ heading: "x".repeat(81), body: "b" }] }],
    ["empty body", { rows: [{ heading: "h", body: "" }] }],
    ["date without offset", { rows: [{ heading: "h", body: "b", date: "2026-10-12T09:00:00" }] }],
    ["not a date", { rows: [{ heading: "h", body: "b", date: "tomorrow" }] }],
  ])("%s: previewInvalid is set, consequence and cost stay", async (_name, preview) => {
    warnings.length = 0;
    const notes = await resolveWith(
      untypedResolver({ consequence: CONSEQUENCE, cost: { amount: 2, unit: "EUR" }, preview }),
    );
    expect(notes).toEqual({
      consequence: CONSEQUENCE,
      cost: { amount: 2, unit: "EUR" },
      previewInvalid: true,
    });
    expect(warnings).toHaveLength(1);
  });

  test("the limits are 60 rows and 2500 chars, both boundaries pass", async () => {
    expect([MAX_PREVIEW_ROWS, MAX_PREVIEW_BODY_LENGTH]).toEqual([60, 2500]);
    const rows = Array.from({ length: MAX_PREVIEW_ROWS }, () => ({
      heading: "h",
      body: "x".repeat(MAX_PREVIEW_BODY_LENGTH),
    }));
    const notes = await resolveWith(
      untypedResolver({ consequence: CONSEQUENCE, preview: { rows } }),
    );
    expect(notes?.preview?.rows).toHaveLength(60);
    expect(notes?.previewInvalid).toBeUndefined();
  });

  test("a resolver-supplied previewInvalid is never trusted", async () => {
    const notes = await resolveWith(
      untypedResolver({ consequence: CONSEQUENCE, previewInvalid: true }),
    );
    expect(notes?.previewInvalid).toBeUndefined();
  });

  test("an edit link to a registered screen is kept by its short id, with params", async () => {
    const notes = await resolveWith(
      untypedResolver({
        consequence: {
          ...CONSEQUENCE,
          edit: { label: "Edit​ posts", screenId: "campaign-edit", params: { campaignId: "c1" } },
        },
      }),
    );
    expect(notes?.consequence?.edit).toEqual({
      label: "Edit posts",
      screenId: "campaign-edit",
      params: { campaignId: "c1" },
    });
  });

  test.each(["campaigns:campaign-edit", "campaigns:screen:campaign-edit"])(
    "the qualified screen id %s is dropped with a warning, the consequence stays",
    async (screenId) => {
      warnings.length = 0;
      const notes = await resolveWith(
        untypedResolver({ consequence: { ...CONSEQUENCE, edit: { label: "Edit", screenId } } }),
      );
      expect(notes).toEqual({ consequence: CONSEQUENCE });
      expect(warnings).toHaveLength(1);
    },
  );

  test.each([
    ["unknown screen", { label: "Edit", screenId: "ghost" }],
    ["label over 60 chars", { label: "x".repeat(61), screenId: "campaign-edit" }],
    ["screenId over 200 chars", { label: "Edit", screenId: "x".repeat(201) }],
    [
      "11 params",
      {
        label: "Edit",
        screenId: "campaign-edit",
        params: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, "v"])),
      },
    ],
    [
      "param value over 200 chars",
      { label: "Edit", screenId: "campaign-edit", params: { k: "x".repeat(201) } },
    ],
  ])("%s: only the edit link is dropped, the consequence stays", async (_name, edit) => {
    warnings.length = 0;
    const notes = await resolveWith(untypedResolver({ consequence: { ...CONSEQUENCE, edit } }));
    expect(notes).toEqual({ consequence: CONSEQUENCE });
    expect(warnings).toHaveLength(1);
  });
});

describe("resolveToolCallNotesOrUndefined parts are independent", () => {
  test.each([
    ["negative amount", { amount: -1, unit: "EUR" }],
    ["33 char unit", { amount: 1, unit: "x".repeat(33) }],
  ])("a cost with %s is dropped, the consequence stays", async (_name, cost) => {
    warnings.length = 0;
    const notes = await resolveWith(untypedResolver({ consequence: CONSEQUENCE, cost }));
    expect(notes).toEqual({ consequence: CONSEQUENCE });
    expect(warnings).toHaveLength(1);
  });

  test("a valid preview without a consequence is kept", async () => {
    warnings.length = 0;
    const preview = { rows: [{ heading: "h", body: "b" }] };
    const notes = await resolveWith(untypedResolver({ cost: { amount: 2, unit: "EUR" }, preview }));
    expect(notes).toEqual({ cost: { amount: 2, unit: "EUR" }, preview });
    expect(warnings).toHaveLength(0);
  });

  test("an invalid preview without a consequence marks previewInvalid", async () => {
    warnings.length = 0;
    const notes = await resolveWith(untypedResolver({ preview: { rows: [] } }));
    expect(notes).toEqual({ previewInvalid: true });
    expect(warnings).toHaveLength(1);
  });

  test("an invalid consequence marks notesUnavailable, a valid preview and cost stay", async () => {
    warnings.length = 0;
    const preview = { rows: [{ heading: "h", body: "b" }] };
    const notes = await resolveWith(
      untypedResolver({
        consequence: { kinds: ["risky"], text: "Goes live." },
        cost: { amount: 2, unit: "EUR" },
        preview,
      }),
    );
    expect(notes).toEqual({
      cost: { amount: 2, unit: "EUR" },
      preview,
      notesUnavailable: true,
    });
    expect(warnings).toHaveLength(1);
  });

  test("a preview date may be a plain ISO date or a datetime with offset", async () => {
    const notes = await resolveWith(
      untypedResolver({
        consequence: CONSEQUENCE,
        preview: {
          rows: [
            { heading: "a", body: "b", date: "2026-10-12" },
            { heading: "c", body: "d", date: "2026-10-12T09:00:00Z" },
          ],
        },
      }),
    );
    expect(notes?.preview?.rows.map((row) => row.date)).toEqual([
      "2026-10-12",
      "2026-10-12T09:00:00Z",
    ]);
  });
});

describe("resolveToolCallNotesOrUndefined planTitle and stepDetail", () => {
  test("both are kept with control characters stripped and reach the stored call", async () => {
    const notes = await resolveWith(
      untypedResolver({ planTitle: "Hand​over", stepDetail: "Key to tenant" }),
    );
    expect(notes).toEqual({ planTitle: "Handover", stepDetail: "Key to tenant" });
    expect(proposedCallNotes(notes)).toEqual({
      planTitle: "Handover",
      stepDetail: "Key to tenant",
    });
  });

  test.each([
    ["planTitle over 120 chars", { planTitle: "x".repeat(121) }],
    ["stepDetail over 160 chars", { stepDetail: "x".repeat(161) }],
    ["planTitle not a string", { planTitle: 5 }],
    ["stepDetail not a string", { stepDetail: { text: "no" } }],
  ])("%s is dropped with a warning, other parts stay", async (_name, value) => {
    warnings.length = 0;
    const notes = await resolveWith(untypedResolver({ ...value, title: "Start" }));
    expect(notes).toEqual({ title: "Start" });
    expect(warnings).toHaveLength(1);
  });

  test("invalid values never reach the proposal call, valid ones do", async () => {
    const dropped = await resolveWith(
      untypedResolver({ planTitle: "x".repeat(121), stepDetail: 5 }),
    );
    expect(proposedCallNotes(dropped)).toEqual({});
    const kept = await resolveWith(untypedResolver({ planTitle: "Plan", stepDetail: "Step" }));
    expect(proposedCallNotes(kept)).toEqual({ planTitle: "Plan", stepDetail: "Step" });
  });

  test("the limits themselves are accepted", async () => {
    const notes = await resolveWith(
      untypedResolver({ planTitle: "p".repeat(120), stepDetail: "s".repeat(160) }),
    );
    expect(notes).toEqual({ planTitle: "p".repeat(120), stepDetail: "s".repeat(160) });
  });
});
