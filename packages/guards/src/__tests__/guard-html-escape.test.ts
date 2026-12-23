// Unit tests for guard-html-escape: parse synthetic sources in-memory and
// run guard.run directly over the SourceFiles.

import { describe, expect, test } from "bun:test";
import { Project } from "ts-morph";
import { guard } from "../guard-html-escape";

function violations(source: string): string[] {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    useInMemoryFileSystem: true,
  });
  const sf = project.createSourceFile("/repo/src/test.ts", source);
  return guard.run([sf]).violations.map((v) => v.message);
}

describe("flags unescaped data in HTML templates", () => {
  test.each<[string, string]>([
    [
      "parameter interpolation",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal ${} is the parsed source text, not a template mistake
      "function render(name: string) { return `<p>${name}</p>`; }",
    ],
    [
      "property access on parameter",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal ${} is the parsed source text, not a template mistake
      "function render(user: { name: string }) { return `<div>${user.name}</div>`; }",
    ],
    [
      "imported value",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal ${} is the parsed source text, not a template mistake
      'import { banner } from "./banner";\nexport const page = `<div>${banner}</div>`;',
    ],
    [
      "local variable initialized from parameter",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal ${} is the parsed source text, not a template mistake
      "function render(q: string) { const t = q; return `<p>${t}</p>`; }",
    ],
    [
      "imported function call",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal ${} is the parsed source text, not a template mistake
      'import { renderHeader } from "./shared";\nexport function page(lang: string) { return `<body>${renderHeader(lang)}</body>`; }',
    ],
  ])("%s", (_case, source) => {
    expect(violations(source)).toHaveLength(1);
  });
});

describe("intermediate templates and local calls are not trusted blindly", () => {
  test.each<[string, string]>([
    [
      "tag-less intermediate template with unescaped data",
      `function row(u: { name: string; email: string }) {
						const label = \`\${u.name} — \${u.email}\`;
						return \`<td>\${label}</td>\`;
					}`,
    ],
    [
      "unknown tagged template is not safe",
      `declare function sql(s: TemplateStringsArray, ...v: unknown[]): string;
					function row(x: string) { const q = sql\`\${x}\`; return \`<td>\${q}</td>\`; }`,
    ],
    [
      "method call on a locally declared object root",
      `const Templates = { render: (s: string) => s };
					function page(userInput: string) { return \`<div>\${Templates.render(userInput)}</div>\`; }`,
    ],
    [
      "local function that returns its input raw",
      `function passthrough(s: string) { return s; }
					function page(userInput: string) { return \`<div>\${passthrough(userInput)}</div>\`; }`,
    ],
  ])("%s", (_case, source) => {
    expect(violations(source)).toHaveLength(1);
  });

  test.each<[string, string]>([
    [
      "tag-less intermediate template with escaped data is safe",
      `declare function escapeHtml(s: string): string;
					function row(u: { name: string }) {
						const label = \`\${escapeHtml(u.name)} (user)\`;
						return \`<td>\${label}</td>\`;
					}`,
    ],
    [
      "local arrow helper returning escaped markup is safe",
      `declare function escapeHtml(s: string): string;
					const cell = (s: string) => \`<td>\${escapeHtml(s)}</td>\`;
					function page(v: string) { return \`<tr>\${cell(v)}</tr>\`; }`,
    ],
  ])("%s", (_case, source) => {
    expect(violations(source)).toHaveLength(0);
  });

  test("string concatenation of safe operands returned by a local helper is safe, with unsafe operand is not", () => {
    expect(
      violations(`declare function escapeHtml(s: string): string;
					function attrs(id: string | undefined) {
						const cls = ' class="x"';
						const idAttr = id !== undefined ? \` id="\${escapeHtml(id)}"\` : "";
						return cls + idAttr;
					}
					function page(id?: string) { return \`<div\${attrs(id)}>x</div>\`; }`),
    ).toHaveLength(0);
    expect(
      violations(`function attrs(id: string) { return ' class="x"' + id; }
					function page(id: string) { return \`<div\${attrs(id)}>x</div>\`; }`),
    ).toHaveLength(1);
  });
});

describe("accepts the escaping conventions", () => {
  test.each<[string, string]>([
    [
      "escapeHtml / escapeHtmlAttr / escapeXml calls",
      `import { escapeHtml, escapeHtmlAttr } from "@cosmicdrift/kumiko-renderer/headless";
					function render(name: string, href: string) {
						return \`<a href="\${escapeHtmlAttr(href)}">\${escapeHtml(name)}</a>\`;
					}`,
    ],
    [
      "*Html naming convention (prerendered fragments)",
      `function wrap(bodyHtml: string, s: { metaHtml: string }) {
						return \`<main>\${bodyHtml}\${s.metaHtml}</main>\`;
					}`,
    ],
    [
      "UPPER_SNAKE constants",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal ${} is the parsed source text, not a template mistake
      'import { SHARED_CSS } from "./css";\nexport const page = `<style>${SHARED_CSS}</style>`;',
    ],
    [
      "local variable with template-literal initializer",
      `function render(x: string) {
						const meta = \`<p>\${escapeHtml(x)}</p>\`;
						return \`<div>\${meta}</div>\`;
					}
					declare function escapeHtml(s: string): string;`,
    ],
    [
      "locally declared render helper",
      `function icon(): string { return \`<svg><path d="M0 0" /></svg>\`; }
					export const page = \`<div>\${icon()}</div>\`;`,
    ],
    [
      "number-typed and literal-union-typed values",
      `function render(width: number, variant: "a" | "b") {
						return \`<img width="\${width}" class="btn-\${variant}" src="/x.png" />\`;
					}`,
    ],
    [
      "arithmetic on numbers",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal ${} is the parsed source text, not a template mistake
      'function render(w: number) { return `<rect x="${w / 2}" width="20" />`; }',
    ],
    [
      "string-literal types from as-const copy tables",
      `const STRINGS = { de: { heading: "Hallo <code>x</code>" }, en: { heading: "Hello" } } as const;
					function render(lang: "de" | "en") {
						const s = STRINGS[lang];
						return \`<h1>\${s.heading}</h1>\`;
					}`,
    ],
    [
      ".join() of fragment arrays",
      `function render(items: string[]) {
						const lis = items.map((i) => \`<li>\${escapeHtml(i)}</li>\`).join("");
						return \`<ul>\${lis}</ul>\`;
					}
					declare function escapeHtml(s: string): string;`,
    ],
  ])("%s", (_case, source) => {
    expect(violations(source)).toHaveLength(0);
  });

  test(".join() of a raw string[] parameter is NOT safe (regression: join was unconditionally trusted)", () => {
    expect(
      violations(`function render(parts: string[]) {
						return \`<ul>\${parts.join("")}</ul>\`;
					}`),
    ).toHaveLength(1);
  });

  test("ternary and nullish branches must all be safe", () => {
    expect(
      violations(`function render(x: string | undefined) {
						return \`<div>\${x !== undefined ? \`<p>\${escapeHtml(x)}</p>\` : ""}</div>\`;
					}
					declare function escapeHtml(s: string): string;`),
    ).toHaveLength(0);
    expect(
      violations(`function render(x: string | undefined) {
						return \`<div>\${x ?? ""}</div>\`;
					}`),
    ).toHaveLength(1);
  });
});

describe("exemptions", () => {
  test.each<[string, string]>([
    [
      "html`...` tagged template",
      `import { html } from "@cosmicdrift/kumiko-renderer/headless";
					function render(name: string) { return html\`<p>\${name}</p>\`; }`,
    ],
    [
      "error messages containing tag snippets",
      `function fail(rootId: string) {
						throw new Error(\`element <div id="\${rootId}"></div> not found\`);
					}`,
    ],
    [
      "html-ok suppression comment on the line before",
      `function render(snippet: string) {
						// html-ok: Error-Hilfetext, wird nie gerendert
						return \`missing tag <script src="\${snippet}"></script>\`;
					}`,
    ],
    [
      "templates without HTML tags are ignored",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal ${} is the parsed source text, not a template mistake
      "function greet(name: string) { return `hello ${name}, x < 5 && y > 2`; }",
    ],
    [
      "<repo>-style placeholders are not HTML",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal ${} is the parsed source text, not a template mistake
      "function usage(cmd: string) { return `usage: ${cmd} <repo> <pr>`; }",
    ],
  ])("%s", (_case, source) => {
    expect(violations(source)).toHaveLength(0);
  });
});
