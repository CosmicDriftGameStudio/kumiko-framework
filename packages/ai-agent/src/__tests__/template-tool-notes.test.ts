// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import {
  TemplateResolverHandlers,
  TemplateResolverQueries,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import type { HandlerContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { templateToolCallNotes } from "../template-tool-notes.ts";
import {
  chainedToolCallNotes,
  resolveToolCallNotesOrUndefined,
  type ToolCallNotesResolver,
} from "../tool-call-notes.ts";

type FakeOptions = {
  readonly mounted?: readonly string[];
  readonly screens?: readonly string[];
  readonly answers?: Readonly<Record<string, unknown>>;
  readonly failing?: readonly string[];
};

const SLUG = "registration-welcome";

function fakeContext(options: FakeOptions = {}) {
  const queries: { readonly qn: string; readonly payload: unknown }[] = [];
  const mounted = new Set(
    options.mounted ?? [
      TemplateResolverHandlers.patchDraft,
      TemplateResolverHandlers.publish,
      TemplateResolverHandlers.publishSystem,
    ],
  );
  const ctx = {
    obs: { log: { warn: () => undefined } },
    registry: {
      getAllWriteHandlers: () => new Map([...mounted].map((qn) => [qn, {}])),
      getAllScreens: () =>
        new Map(
          (options.screens ?? []).map((id) => [
            `document-designer:screen:${id}`,
            { id: `document-designer:screen:${id}` },
          ]),
        ),
    },
    dispatch: {
      queryAs: async (_user: SessionUser, qn: string, payload: unknown) => {
        queries.push({ qn, payload });
        if (options.failing?.includes(qn)) throw new Error("backend down");
        return options.answers?.[qn] ?? null;
      },
    },
  } as unknown as HandlerContext;
  return { ctx, queries };
}

function userWith(locale: string | undefined): SessionUser {
  return { id: "u1", tenantId: "t1", roles: ["TenantAdmin"], locale } as unknown as SessionUser;
}

const ROW = {
  id: "row-1",
  slug: SLUG,
  kind: "mail",
  locale: "de",
  content: "<p>Hallo</p>",
  meta: JSON.stringify({ subject: "Willkommen {{name}}" }),
  variableSchema: JSON.stringify({ name: { type: "text", required: true } }),
};
const RENDERED = {
  subject: "Willkommen Anna",
  previewText: "Schön, dass du da bist",
  text: "Hallo Anna\n\nWillkommen bei uns",
};

const publishCall = (id: unknown, handlerQn: string = TemplateResolverHandlers.publish) => ({
  handlerQn,
  input: { id },
});

describe("templateToolCallNotes publish", () => {
  const answers = {
    [TemplateResolverQueries.findById]: ROW,
    [TemplateResolverQueries.preview]: RENDERED,
  };

  test("an irreversible consequence with the rendered subject, text and an edit link", async () => {
    const { ctx, queries } = fakeContext({ answers, screens: ["mail-editor"] });
    const notes = await resolveToolCallNotesOrUndefined(
      templateToolCallNotes,
      ctx,
      userWith("de"),
      publishCall("row-1"),
    );
    expect(notes).toEqual({
      consequence: {
        kinds: ["irreversible"],
        text: "ai-agent:template.publish.consequence",
        confirmLabel: "ai-agent:template.publish.confirm",
        edit: {
          label: "ai-agent:template.publish.edit",
          screenId: "mail-editor",
          params: { slug: SLUG, locale: "de" },
        },
      },
      preview: {
        rows: [
          { heading: "Betreff", body: "Willkommen Anna" },
          { heading: "Vorschautext", body: "Schön, dass du da bist" },
          { heading: "Ausschnitt", body: "Hallo Anna\n\nWillkommen bei uns" },
        ],
      },
    });
    expect(queries.map((query) => query.qn)).toEqual([
      TemplateResolverQueries.findById,
      TemplateResolverQueries.preview,
    ]);
    expect(queries[1]?.payload).toMatchObject({
      content: ROW.content,
      meta: { subject: "Willkommen {{name}}" },
      variableSchema: { name: { type: "text", required: true } },
    });
  });

  test("publish-system is covered the same way", async () => {
    const { ctx } = fakeContext({ answers, screens: ["mail-editor"] });
    const notes = await templateToolCallNotes(
      ctx,
      userWith("en"),
      publishCall("row-1", TemplateResolverHandlers.publishSystem),
    );
    expect(notes?.consequence?.kinds).toEqual(["irreversible"]);
    expect(notes?.preview?.rows[0]).toEqual({ heading: "Subject", body: "Willkommen Anna" });
  });

  test("a long text is cut at 600 characters", async () => {
    const { ctx } = fakeContext({
      answers: {
        ...answers,
        [TemplateResolverQueries.preview]: { ...RENDERED, text: "x".repeat(900) },
      },
    });
    const notes = await templateToolCallNotes(ctx, userWith("de"), publishCall("row-1"));
    expect(notes?.preview?.rows.at(-1)?.body).toBe(`${"x".repeat(600)}…`);
  });

  test("without document-designer the consequence stays valid and the edit link is dropped", async () => {
    const { ctx } = fakeContext({ answers, screens: [] });
    const notes = await resolveToolCallNotesOrUndefined(
      templateToolCallNotes,
      ctx,
      userWith("de"),
      publishCall("row-1"),
    );
    expect(notes?.consequence?.kinds).toEqual(["irreversible"]);
    expect(notes?.consequence?.edit).toBeUndefined();
    expect(notes?.notesUnavailable).toBeUndefined();
    expect(notes?.preview?.rows).toHaveLength(3);
  });

  test("a step reference gives the consequence alone, without lookups", async () => {
    const { ctx, queries } = fakeContext({ answers });
    const notes = await templateToolCallNotes(ctx, userWith("de"), publishCall("$result:call-1"));
    expect(notes).toEqual({
      consequence: {
        kinds: ["irreversible"],
        text: "ai-agent:template.publish.consequence",
        confirmLabel: "ai-agent:template.publish.confirm",
      },
    });
    expect(queries).toEqual([]);
  });

  const lookupFailures: ReadonlyArray<readonly [string, FakeOptions]> = [
    ["find-by-id fails", { failing: [TemplateResolverQueries.findById] }],
    ["the row is not found", { answers: { [TemplateResolverQueries.findById]: null } }],
  ];
  test.each(lookupFailures)("%s: consequence only", async (_name, options) => {
    const { ctx } = fakeContext(options);
    const notes = await templateToolCallNotes(ctx, userWith("de"), publishCall("row-1"));
    expect(notes?.consequence?.kinds).toEqual(["irreversible"]);
    expect(notes?.consequence?.edit).toBeUndefined();
    expect(notes?.preview).toBeUndefined();
  });

  const previewFailures: ReadonlyArray<readonly [string, FakeOptions]> = [
    ["the render fails", { answers, failing: [TemplateResolverQueries.preview] }],
    [
      "the subject is missing",
      {
        answers: { ...answers, [TemplateResolverQueries.preview]: { ...RENDERED, subject: null } },
      },
    ],
    [
      "the text is missing",
      { answers: { ...answers, [TemplateResolverQueries.preview]: { ...RENDERED, text: null } } },
    ],
    [
      "the template is a PDF",
      {
        answers: {
          ...answers,
          [TemplateResolverQueries.findById]: { ...ROW, kind: "document-pdf" },
        },
      },
    ],
  ];
  test.each(previewFailures)(
    "%s: no preview, consequence and edit link stay",
    async (_n, options) => {
      const { ctx } = fakeContext({ screens: ["mail-editor", "pdf-template-editor"], ...options });
      const notes = await templateToolCallNotes(ctx, userWith("de"), publishCall("row-1"));
      expect(notes?.preview).toBeUndefined();
      expect(notes?.consequence?.edit?.screenId).toEqual(expect.any(String));
    },
  );

  test("a PDF template links to the PDF editor", async () => {
    const { ctx } = fakeContext({
      answers: { ...answers, [TemplateResolverQueries.findById]: { ...ROW, kind: "document-pdf" } },
      screens: ["pdf-template-editor"],
    });
    const notes = await templateToolCallNotes(ctx, userWith("de"), publishCall("row-1"));
    expect(notes?.consequence?.edit).toEqual({
      label: "ai-agent:template.publish.edit",
      screenId: "pdf-template-editor",
      params: { slug: SLUG, locale: "de" },
    });
  });
});

describe("templateToolCallNotes scope", () => {
  test.each([
    TemplateResolverHandlers.patchDraft,
    TemplateResolverHandlers.sendTest,
    "app:write:thing:create",
  ])("%s gets no notes", async (handlerQn) => {
    const { ctx } = fakeContext({ mounted: [handlerQn] });
    expect(
      await templateToolCallNotes(ctx, userWith("de"), { handlerQn, input: {} }),
    ).toBeUndefined();
  });

  test("without a mounted template-resolver nothing is asked", async () => {
    const { ctx, queries } = fakeContext({ mounted: [] });
    expect(await templateToolCallNotes(ctx, userWith("de"), publishCall("row-1"))).toBeUndefined();
    expect(queries).toEqual([]);
  });
});

describe("chainedToolCallNotes", () => {
  const { ctx } = fakeContext();
  const call = { handlerQn: "app:write:thing:create", input: {} };
  const builtIn: ToolCallNotesResolver = () => ({ cost: { amount: 1, unit: "EUR" } });

  test("the app preview wins and the built-in cost fills the part the app left out", async () => {
    const chained = chainedToolCallNotes(
      () => ({ preview: { rows: [{ heading: "App", body: "wins" }] } }),
      builtIn,
    );
    const notes = await chained(ctx, userWith("de"), call);
    expect(notes?.preview?.rows[0]?.heading).toBe("App");
    expect(notes?.cost).toEqual({ amount: 1, unit: "EUR" });
  });

  test("the built-in resolver answers when the app returns undefined or there is none", async () => {
    const expected = { cost: { amount: 1, unit: "EUR" } };
    expect(await chainedToolCallNotes(() => undefined, builtIn)(ctx, userWith("de"), call)).toEqual(
      expected,
    );
    expect(await chainedToolCallNotes(undefined, builtIn)(ctx, userWith("de"), call)).toEqual(
      expected,
    );
  });

  test("an app resolver that returns only a cost keeps the built-in irreversible consequence", async () => {
    const { ctx: publishCtx } = fakeContext({
      answers: {
        [TemplateResolverQueries.findById]: ROW,
        [TemplateResolverQueries.preview]: RENDERED,
      },
    });
    const publish = publishCall("row-1");
    const chained = chainedToolCallNotes(
      () => ({ cost: { amount: 2, unit: "EUR" } }),
      templateToolCallNotes,
    );
    const notes = await resolveToolCallNotesOrUndefined(
      chained,
      publishCtx,
      userWith("de"),
      publish,
    );
    expect(notes?.consequence?.kinds).toEqual(["irreversible"]);
    expect(notes?.cost).toEqual({ amount: 2, unit: "EUR" });
    expect(notes?.preview?.rows.length).toBeGreaterThan(0);
  });

  test("an app consequence for publish adds its kinds and keeps irreversible and the edit link", async () => {
    const { ctx: publishCtx } = fakeContext({
      answers: {
        [TemplateResolverQueries.findById]: ROW,
        [TemplateResolverQueries.preview]: RENDERED,
      },
    });
    const chained = chainedToolCallNotes(
      () => ({ consequence: { kinds: ["costs"], text: "Sending costs 2 EUR." } }),
      templateToolCallNotes,
    );
    const notes = await resolveToolCallNotesOrUndefined(
      chained,
      publishCtx,
      userWith("de"),
      publishCall("row-1"),
    );
    expect(notes?.consequence?.kinds.toSorted()).toEqual(["costs", "irreversible"]);
    expect(notes?.consequence?.text).toBe("Sending costs 2 EUR.");
  });

  test("an app part wins over the built-in part of the same kind", async () => {
    const chained = chainedToolCallNotes(
      () => ({ cost: { amount: 5, unit: "EUR" } }),
      () => ({
        cost: { amount: 1, unit: "EUR" },
        preview: { rows: [{ heading: "B", body: "b" }] },
      }),
    );
    expect(await chained(ctx, userWith("de"), call)).toEqual({
      cost: { amount: 5, unit: "EUR" },
      preview: { rows: [{ heading: "B", body: "b" }] },
    });
  });

  test("an app resolver that throws is not masked by the built-in one", async () => {
    const chained = chainedToolCallNotes(() => {
      throw new Error("app down");
    }, builtIn);
    expect(await resolveToolCallNotesOrUndefined(chained, ctx, userWith("de"), call)).toEqual({
      notesUnavailable: true,
    });
  });
});
