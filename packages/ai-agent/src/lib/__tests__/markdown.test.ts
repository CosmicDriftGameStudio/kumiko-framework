import { describe, expect, test } from "bun:test";
import {
  parseInlineMarkdown,
  parseLinkTarget,
  parseMarkdown,
  recordChipRow,
  restrictAnswerLinks,
  stripRawIds,
  userWrittenUrls,
} from "../markdown.ts";

describe("parseInlineMarkdown", () => {
  test("emphasis around a link yields the link, separate emphasis spans stay", () => {
    expect(parseInlineMarkdown("**[c](/c)** and *a* [d](/d) *b*")).toEqual([
      { type: "link", label: "c", target: { kind: "relative", href: "/c" } },
      { type: "text", value: " and " },
      { type: "italic", value: "a" },
      { type: "text", value: " " },
      { type: "link", label: "d", target: { kind: "relative", href: "/d" } },
      { type: "text", value: " " },
      { type: "italic", value: "b" },
    ]);
  });

  test("plain text with no markers is a single text node", () => {
    expect(parseInlineMarkdown("hello world")).toEqual([{ type: "text", value: "hello world" }]);
  });

  test("bold, italic and inline code are recognized, in surrounding text", () => {
    expect(parseInlineMarkdown("a **bold** b *italic* c `code` d")).toEqual([
      { type: "text", value: "a " },
      { type: "bold", value: "bold" },
      { type: "text", value: " b " },
      { type: "italic", value: "italic" },
      { type: "text", value: " c " },
      { type: "code", value: "code" },
      { type: "text", value: " d" },
    ]);
  });

  test("a lone '*' used as multiplication is not emphasis", () => {
    expect(parseInlineMarkdown("berechne 2 * 3 und 4 * 5")).toEqual([
      { type: "text", value: "berechne 2 * 3 und 4 * 5" },
    ]);
  });

  test("strips bidi overrides even when called directly on raw model text", () => {
    expect(parseInlineMarkdown("a\u202Eb")).toEqual([{ type: "text", value: "ab" }]);
  });

  test("bold takes precedence over italic at the same '*' run", () => {
    expect(parseInlineMarkdown("**bold**")).toEqual([{ type: "bold", value: "bold" }]);
  });

  test("a link with a disallowed target degrades to its label, never a link", () => {
    expect(parseInlineMarkdown("[Click me](javascript:alert(1))")).toEqual([
      { type: "text", value: "Click me" },
      { type: "text", value: ")" },
    ]);
  });

  test("links with allowed targets become link nodes", () => {
    expect(
      parseInlineMarkdown("siehe [VIN](record:vehicle/abc-1) und [Doku](https://example.com/a)"),
    ).toEqual([
      { type: "text", value: "siehe " },
      { type: "link", label: "VIN", target: { kind: "record", entity: "vehicle", id: "abc-1" } },
      { type: "text", value: " und " },
      {
        type: "link",
        label: "Doku",
        target: { kind: "external", href: "https://example.com/a", host: "example.com" },
      },
    ]);
  });
});

describe("parseLinkTarget", () => {
  test.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html;base64,AAAA",
    "http://example.com",
    "//evil.com/x",
    "/\\evil.com",
    "HTTPS://example.com",
    "mailto:a@b.de",
    "https://user@evil.com/",
    "https://trusted.com@evil.com",
    "https://exa mple.com",
    "https://example.com/a b",
    "https://example.com/a\u0001b",
    "/path with space",
    "/path\\back",
    "/a\nb",
    "record:vehicle",
    "record:Vehicle/abc",
    "record:vehicle/a/b",
    "",
  ])("rejects %j", (raw) => {
    expect(parseLinkTarget(raw)).toBeUndefined();
  });

  test("accepts a record target", () => {
    expect(parseLinkTarget("record:vehicle/abc_DEF-1")).toEqual({
      kind: "record",
      entity: "vehicle",
      id: "abc_DEF-1",
    });
  });

  test("accepts a relative target", () => {
    expect(parseLinkTarget("/vehicles/1?tab=a#x")).toEqual({
      kind: "relative",
      href: "/vehicles/1?tab=a#x",
    });
  });

  test.each([
    ["https://example.com", "example.com"],
    ["https://example.com:8443/p?q=1#h", "example.com"],
    ["https://sub.example-site.de?x=1", "sub.example-site.de"],
  ])("accepts external %s with host %s", (href, host) => {
    expect(parseLinkTarget(href)).toEqual({ kind: "external", href, host });
  });
});

describe("parseMarkdown", () => {
  test("blank-line-separated lines become separate paragraphs", () => {
    expect(parseMarkdown("first\n\nsecond")).toEqual([
      { type: "paragraph", inline: [{ type: "text", value: "first" }] },
      { type: "paragraph", inline: [{ type: "text", value: "second" }] },
    ]);
  });

  test("consecutive non-blank lines stay one paragraph with a line break between them", () => {
    expect(parseMarkdown("line one\nline two")).toEqual([
      {
        type: "paragraph",
        inline: [
          { type: "text", value: "line one" },
          { type: "lineBreak" },
          { type: "text", value: "line two" },
        ],
      },
    ]);
  });

  test("indented and bullet-character lists are flattened into one bulletList", () => {
    expect(parseMarkdown("- a\n  - b\n• c\n  * d")).toEqual([
      {
        type: "bulletList",
        items: [
          [{ type: "text", value: "a" }],
          [{ type: "text", value: "b" }],
          [{ type: "text", value: "c" }],
          [{ type: "text", value: "d" }],
        ],
      },
    ]);
  });

  test("'1)' numbering is a numberedList", () => {
    expect(parseMarkdown("1) first\n2) second")).toEqual([
      {
        type: "numberedList",
        items: [[{ type: "text", value: "first" }], [{ type: "text", value: "second" }]],
      },
    ]);
  });

  test("a heading line becomes a heading block", () => {
    expect(parseMarkdown("## Titel\ntext")).toEqual([
      { type: "heading", inline: [{ type: "text", value: "Titel" }] },
      { type: "paragraph", inline: [{ type: "text", value: "text" }] },
    ]);
  });

  test("bold at the start of a line stays a paragraph, not a bullet", () => {
    expect(parseMarkdown("**fett** am Anfang")).toEqual([
      {
        type: "paragraph",
        inline: [
          { type: "bold", value: "fett" },
          { type: "text", value: " am Anfang" },
        ],
      },
    ]);
  });

  test("bullet list lines become one bulletList block", () => {
    expect(parseMarkdown("- first\n- second")).toEqual([
      {
        type: "bulletList",
        items: [[{ type: "text", value: "first" }], [{ type: "text", value: "second" }]],
      },
    ]);
  });

  test("numbered list lines become one numberedList block", () => {
    expect(parseMarkdown("1. first\n2. second")).toEqual([
      {
        type: "numberedList",
        items: [[{ type: "text", value: "first" }], [{ type: "text", value: "second" }]],
      },
    ]);
  });

  test("a fenced code block is captured verbatim, not inline-parsed", () => {
    expect(parseMarkdown("```\nconst x = 1;\n**not bold**\n```")).toEqual([
      { type: "codeBlock", value: "const x = 1;\n**not bold**" },
    ]);
  });

  test("an unterminated code block still closes at end of input", () => {
    expect(parseMarkdown("```\nconst x = 1;")).toEqual([
      { type: "codeBlock", value: "const x = 1;" },
    ]);
  });

  test("a paragraph, a list and a code block in sequence stay distinct blocks", () => {
    const blocks = parseMarkdown("intro\n\n- a\n- b\n\n```\ncode\n```");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "bulletList", "codeBlock"]);
  });

  test("security: bidi override and zero-width characters are stripped, newlines are not", () => {
    const blocks = parseMarkdown("line one\u202e hidden\n\nline two");
    expect(blocks).toEqual([
      { type: "paragraph", inline: [{ type: "text", value: "line one hidden" }] },
      { type: "paragraph", inline: [{ type: "text", value: "line two" }] },
    ]);
  });

  test("security: raw HTML survives only as literal text and a javascript: link keeps only its label", () => {
    const blocks = parseMarkdown("<script>alert(1)</script> and [click](javascript:alert(1))");
    expect(blocks).toEqual([
      {
        type: "paragraph",
        inline: [
          { type: "text", value: "<script>alert(1)</script> and " },
          { type: "text", value: "click" },
          { type: "text", value: ")" },
        ],
      },
    ]);
  });
});

describe("parseMarkdown options and status glyphs", () => {
  test("allowLinks: false turns even an allowed link into its label", () => {
    expect(parseMarkdown("[VIN](record:vehicle/abc)", { allowLinks: false })).toEqual([
      { type: "paragraph", inline: [{ type: "text", value: "VIN" }] },
    ]);
  });

  test("allowHeadings: false makes a '#' line a plain paragraph without the '#'", () => {
    expect(parseMarkdown("## Titel", { allowHeadings: false })).toEqual([
      { type: "paragraph", inline: [{ type: "text", value: "Titel" }] },
    ]);
  });

  test.each(["✔", "✓", "✅", "☑", "✗", "✘", "❌", "⚠", "⚠️"])(
    "a leading %s is dropped in a paragraph, after a line break, in a list item and in a heading",
    (glyph) => {
      const blocks = parseMarkdown(
        `${glyph} done\n${glyph} again\n\n- ${glyph} item\n\n# ${glyph} head`,
      );
      expect(blocks).toEqual([
        {
          type: "paragraph",
          inline: [
            { type: "text", value: "done" },
            { type: "lineBreak" },
            { type: "text", value: "again" },
          ],
        },
        { type: "bulletList", items: [[{ type: "text", value: "item" }]] },
        { type: "heading", inline: [{ type: "text", value: "head" }] },
      ]);
    },
  );

  test("a glyph in the middle of a line is kept", () => {
    expect(parseMarkdown("fertig ✔")).toEqual([
      { type: "paragraph", inline: [{ type: "text", value: "fertig ✔" }] },
    ]);
  });
});

describe("restrictAnswerLinks", () => {
  const policy = {
    recordKeys: new Set(["contract/c-1"]),
    userUrls: userWrittenUrls(["Please check https://docs.example/a?x=1."]),
  };

  test("keeps written records, user URLs and relative links", () => {
    const text = "[c](record:contract/c-1) [d](https://docs.example/a?x=1) [s](/settings)";
    expect(restrictAnswerLinks(text, policy)).toBe(text);
  });

  test("a written record link wrapped in bold keeps its id and becomes a plain link", () => {
    const id = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
    const text = `**[Škoda Karoq](record:vehicle/${id})** created`;
    const restricted = restrictAnswerLinks(text, {
      recordKeys: new Set([`vehicle/${id}`]),
      userUrls: new Set(),
    });
    expect(restricted).toBe(`[Škoda Karoq](record:vehicle/${id}) created`);
    expect(parseInlineMarkdown(restricted)[0]).toEqual({
      type: "link",
      label: "Škoda Karoq",
      target: { kind: "record", entity: "vehicle", id },
    });
  });

  test("an unwritten record link in italics is reduced to its label", () => {
    expect(restrictAnswerLinks("*[y](record:contract/c-2)* done", policy)).toBe("y done");
  });

  test("reduces unwritten records, foreign URLs and invalid targets to the label", () => {
    expect(
      restrictAnswerLinks(
        "[x](https://evil.example) [y](record:contract/c-2) [z](javascript:alert) [w](//evil.example)",
        policy,
      ),
    ).toBe("x y z w");
  });

  test("a label containing ]( cannot smuggle a link past the filter", () => {
    const out = restrictAnswerLinks("[a ](/ok) b](https://evil.example)", policy);
    expect(out).toBe("[a ](/ok) b](https://evil.example)");
    expect(
      parseInlineMarkdown(out, { allowLinks: true }).filter((n) => n.type === "link"),
    ).toHaveLength(1);
    expect(restrictAnswerLinks("[a [b](https://evil.example)", policy)).toBe("a b");
  });

  test("a nested label cannot fuse into a new link once the inner link is stripped", () => {
    const out = restrictAnswerLinks("[[Hier](https://a.example)](https://evil.example)", policy);
    expect(parseInlineMarkdown(out, { allowLinks: true }).some((n) => n.type === "link")).toBe(
      false,
    );
  });

  test("a link that survives the last pass is taken apart", () => {
    const layered = `[open]${"[[]".repeat(11)}${"(a)".repeat(11)}(https://evil.example)`;
    const out = restrictAnswerLinks(layered, policy);
    expect(parseInlineMarkdown(out, { allowLinks: true }).some((n) => n.type === "link")).toBe(
      false,
    );
  });

  test("deeply nested links still end without any link", () => {
    const depth = 40;
    const nested = `${"[".repeat(depth)}x${"](https://evil.example)".repeat(depth)}`;
    const out = restrictAnswerLinks(nested, policy);
    expect(parseInlineMarkdown(out, { allowLinks: true }).some((n) => n.type === "link")).toBe(
      false,
    );
  });

  test("relative links with query or fragment are reduced to the label", () => {
    expect(restrictAnswerLinks("[ok](/settings) [a](/x?delete=1) [b](/x#confirm)", policy)).toBe(
      "[ok](/settings) a b",
    );
  });

  test("a user-typed URL in prose keeps its id while a lone id in the same line is removed", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    const url = `https://docs.example/tickets/${id}`;
    const typed = { ...policy, userUrls: userWrittenUrls([`See ${url}.`]) };
    expect(restrictAnswerLinks(`Open ${url}, note ${id}.`, typed)).toBe(`Open ${url}, note.`);
    expect(restrictAnswerLinks(`Open ${url}`, policy)).not.toContain(id);
  });

  test("accepts record links of camelCase entities", () => {
    const camel = { ...policy, recordKeys: new Set(["visitPlan/c-1"]) };
    const text = "[v](record:visitPlan/c-1)";
    expect(restrictAnswerLinks(text, camel)).toBe(text);
    expect(parseLinkTarget("record:visitPlan/c-1")).not.toBeUndefined();
  });

  test("removes raw UUIDs outside link targets and tidies the gap", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    const kept = `[c](record:contract/c-1)`;
    expect(restrictAnswerLinks(`Visit ${id} done, see (${id}) and ${id}.`, policy)).toBe(
      "Visit done, see and.",
    );
    expect(restrictAnswerLinks(`${kept} id ${id}`, policy)).toBe(`${kept} id`);
    const linkWithId = `[x](/records/${id})`;
    expect(restrictAnswerLinks(linkWithId, policy)).toBe(linkWithId);
  });

  test("leaves fenced code untouched", () => {
    const text = "```\n[x](https://evil.example)\n```";
    expect(restrictAnswerLinks(text, policy)).toBe(text);
  });
});

describe("stripRawIds", () => {
  test("drops a raw id and closes the gap it leaves", () => {
    expect(stripRawIds("Contract 3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b could not be saved.")).toBe(
      "Contract could not be saved.",
    );
  });

  test("leaves text without ids unchanged", () => {
    expect(stripRawIds("Skoda Karoq saved.")).toBe("Skoda Karoq saved.");
  });
});

describe("recordChipRow", () => {
  test("a paragraph of record links becomes one chip per record, a repeated record once", () => {
    const inline = parseInlineMarkdown(
      "[Erika](record:tenant/t-1) [Whg. 3](record:unit/u-3) [Erika](record:tenant/t-1)",
      { allowLinks: true },
    );
    expect(recordChipRow(inline)?.map((chip) => [chip.key, chip.label])).toEqual([
      ["tenant/t-1", "Erika"],
      ["unit/u-3", "Whg. 3"],
    ]);
  });

  test("a paragraph with prose or a non-record link is no chip row", () => {
    const withProse = parseInlineMarkdown("See [Erika](record:tenant/t-1) here", {
      allowLinks: true,
    });
    const withRelative = parseInlineMarkdown("[Erika](record:tenant/t-1) [Docs](/docs)", {
      allowLinks: true,
    });
    expect(recordChipRow(withProse)).toBeUndefined();
    expect(recordChipRow(withRelative)).toBeUndefined();
    expect(recordChipRow(parseInlineMarkdown("   ", { allowLinks: true }))).toBeUndefined();
  });
});

describe("unwrapping emphasis on a long line", () => {
  test("markers that never close leave the links behind them untouched", () => {
    const line = `**${"[a](/a) ".repeat(5_000)}${"[".repeat(20_000)}`;
    expect(parseInlineMarkdown(line)[0]).toEqual({ type: "text", value: "**" });
  });
});
