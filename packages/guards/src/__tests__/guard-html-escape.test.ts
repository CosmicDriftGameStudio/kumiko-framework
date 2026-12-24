import { describe, expect, test } from "bun:test";
import { guard } from "../guard-html-escape";
import { messagesOf } from "./_rule-stage";

const DECLARE_ESCAPE = "declare function escapeHtml(s: string): string;\n";
const messages = (source: string) =>
  messagesOf(guard, { "/repo/src/test.ts": DECLARE_ESCAPE + source });

describe("HTML-Escape Guard", () => {
  test.each(
    Object.entries({
      "parameter interpolation": `function render(name: string) { return \`<p>\${name}</p>\`; }`,
      "property access on a parameter": `
        function render(user: { name: string }) { return \`<div>\${user.name}</div>\`; }`,
      "an imported value": `
        import { banner } from "./banner";
        export const page = \`<div>\${banner}</div>\`;`,
      "a local variable initialized from a parameter": `
        function render(q: string) { const t = q; return \`<p>\${t}</p>\`; }`,
      "an imported function call": `
        import { renderHeader } from "./shared";
        export function page(lang: string) { return \`<body>\${renderHeader(lang)}</body>\`; }`,
      "a tag-less intermediate template with unescaped data": `
        function row(u: { name: string; email: string }) {
          const label = \`\${u.name} — \${u.email}\`;
          return \`<td>\${label}</td>\`;
        }`,
      "an unknown tagged template": `
        declare function sql(s: TemplateStringsArray, ...v: unknown[]): string;
        function row(x: string) { const q = sql\`\${x}\`; return \`<td>\${q}</td>\`; }`,
      "a method call on a locally declared object": `
        const Templates = { render: (s: string) => s };
        function page(userInput: string) { return \`<div>\${Templates.render(userInput)}</div>\`; }`,
      "a local function that returns its input raw": `
        function passthrough(s: string) { return s; }
        function page(userInput: string) { return \`<div>\${passthrough(userInput)}</div>\`; }`,
      "a local helper concatenating an unsafe operand": `
        function attrs(id: string) { return ' class="x"' + id; }
        function page(id: string) { return \`<div\${attrs(id)}>x</div>\`; }`,
      ".join() of a raw string[] parameter": `
        function render(parts: string[]) { return \`<ul>\${parts.join("")}</ul>\`; }`,
      "a nullish fallback next to a raw value": `
        function render(x: string | undefined) { return \`<div>\${x ?? ""}</div>\`; }`,
    }),
  )("flags %s", (_name, source) => {
    expect(messages(source)).toHaveLength(1);
  });

  test.each(
    Object.entries({
      "a tag-less intermediate template with escaped data": `
        function row(u: { name: string }) {
          const label = \`\${escapeHtml(u.name)} (user)\`;
          return \`<td>\${label}</td>\`;
        }`,
      "a local arrow helper returning escaped markup": `
        const cell = (s: string) => \`<td>\${escapeHtml(s)}</td>\`;
        function page(v: string) { return \`<tr>\${cell(v)}</tr>\`; }`,
      "a local helper concatenating safe operands": `
        function attrs(id: string | undefined) {
          const cls = ' class="x"';
          const idAttr = id !== undefined ? \` id="\${escapeHtml(id)}"\` : "";
          return cls + idAttr;
        }
        function page(id?: string) { return \`<div\${attrs(id)}>x</div>\`; }`,
      "a ternary whose branches are both safe": `
        function render(x: string | undefined) {
          return \`<div>\${x !== undefined ? \`<p>\${escapeHtml(x)}</p>\` : ""}</div>\`;
        }`,
      "a local variable holding an escaped template": `
        function render(x: string) {
          const meta = \`<p>\${escapeHtml(x)}</p>\`;
          return \`<div>\${meta}</div>\`;
        }`,
      "a locally declared render helper": `
        function icon(): string { return \`<svg><path d="M0 0" /></svg>\`; }
        export const page = \`<div>\${icon()}</div>\`;`,
      ".join() of escaped fragments": `
        function render(items: string[]) {
          const lis = items.map((i) => \`<li>\${escapeHtml(i)}</li>\`).join("");
          return \`<ul>\${lis}</ul>\`;
        }`,
      "the *Html name of prerendered fragments": `
        function wrap(bodyHtml: string, s: { metaHtml: string }) {
          return \`<main>\${bodyHtml}\${s.metaHtml}</main>\`;
        }`,
      "UPPER_SNAKE constants": `
        import { SHARED_CSS } from "./css";
        export const page = \`<style>\${SHARED_CSS}</style>\`;`,
      "number and literal-union types": `
        function render(width: number, variant: "a" | "b") {
          return \`<img width="\${width}" class="btn-\${variant}" src="/x.png" />\`;
        }`,
      "arithmetic on numbers": `
        function render(w: number) { return \`<rect x="\${w / 2}" width="20" />\`; }`,
      "literal types from an as-const copy table": `
        const STRINGS = { de: { heading: "Hallo <code>x</code>" }, en: { heading: "Hello" } } as const;
        function render(lang: "de" | "en") {
          const s = STRINGS[lang];
          return \`<h1>\${s.heading}</h1>\`;
        }`,
      "an html tagged template": `
        import { html } from "@cosmicdrift/kumiko-renderer/headless";
        function render(name: string) { return html\`<p>\${name}</p>\`; }`,
      "an error message containing a tag": `
        function fail(rootId: string) {
          throw new Error(\`element <div id="\${rootId}"></div> not found\`);
        }`,
      "a template under an html-ok comment": `
        function render(snippet: string) {
          // html-ok: Error-Hilfetext, wird nie gerendert
          return \`missing tag <script src="\${snippet}"></script>\`;
        }`,
      "a template without HTML tags": `
        function greet(name: string) { return \`hello \${name}, x < 5 && y > 2\`; }`,
      "<repo>-style placeholders": `
        function usage(cmd: string) { return \`usage: \${cmd} <repo> <pr>\`; }`,
    }),
  )("accepts %s", (_name, source) => {
    expect(messages(source)).toEqual([]);
  });

  test("accepts imported escapeHtml and escapeHtmlAttr calls", () => {
    const source = `
      import { escapeHtml, escapeHtmlAttr } from "@cosmicdrift/kumiko-renderer/headless";
      function render(name: string, href: string) {
        return \`<a href="\${escapeHtmlAttr(href)}">\${escapeHtml(name)}</a>\`;
      }`;
    expect(messagesOf(guard, { "/repo/src/test.ts": source })).toEqual([]);
  });
});
