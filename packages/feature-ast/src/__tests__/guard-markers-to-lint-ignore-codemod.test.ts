import { describe, expect, it } from "bun:test";
import { transformGuardMarkersSource } from "../scripts/codemod/guard-markers-to-lint-ignore.ts";

const FILE = "/repo/apps/demo/e2e/sample.spec.ts";

// [title, input, expected]
const REWRITE_FIXTURES: [string, string, string][] = [
  [
    "@no-server-stack becomes the file-wide form",
    "// @no-server-stack: pure redis adapter test, no server needed\nimport x from 'x';\n",
    "// kumiko-lint-ignore-file test-stack-drift pure redis adapter test, no server needed\nimport x from 'x';\n",
  ],
  [
    "@timeout-exception becomes the line form",
    "// @timeout-exception: #3118 sidecar cold start takes 40s\ntest.setTimeout(60_000);\n",
    "// kumiko-lint-ignore test-timeouts #3118 sidecar cold start takes 40s\ntest.setTimeout(60_000);\n",
  ],
  [
    "@template-drift-exception becomes the line form",
    "  // @template-drift-exception: #3372 ad hoc local debug dump\n  await page.screenshot();\n",
    "  // kumiko-lint-ignore test-template-drift #3372 ad hoc local debug dump\n  await page.screenshot();\n",
  ],
  [
    "a trailing marker after code",
    "while (!ready()) { // @timeout-exception: #12 external queue has no callback\n",
    "while (!ready()) { // kumiko-lint-ignore test-timeouts #12 external queue has no callback\n",
  ],
  [
    "a marker inside a block comment",
    "/*\n * @no-server-stack: boot-time code without an HTTP route\n */\n",
    "/*\n * kumiko-lint-ignore-file test-stack-drift boot-time code without an HTTP route\n */\n",
  ],
];

const run = (input: string) => transformGuardMarkersSource(input, FILE);

function expectUntouched(input: string): void {
  const result = run(input);
  expect(result.output).toBe(input);
  expect(result.rewrites).toHaveLength(0);
}

describe("guard-markers-to-lint-ignore codemod", () => {
  it.each(REWRITE_FIXTURES)("rewrites: %s", (_title, input, expected) => {
    const result = run(input);
    expect(result.output).toBe(expected);
    expect(result.rewrites).toHaveLength(1);
    expect(result.manual).toHaveLength(0);
  });

  it.each(REWRITE_FIXTURES)("%s: a second run changes nothing", (_title, _input, expected) => {
    expectUntouched(expected);
  });

  it("rewrites all three markers of one file and reports each line", () => {
    const input = [
      "// @no-server-stack: boot-time code without an HTTP route",
      "// @timeout-exception: #1 sidecar cold start",
      "// @template-drift-exception: #2 debug dump",
      "",
    ].join("\n");

    const result = run(input);
    expect(result.output).toBe(
      [
        "// kumiko-lint-ignore-file test-stack-drift boot-time code without an HTTP route",
        "// kumiko-lint-ignore test-timeouts #1 sidecar cold start",
        "// kumiko-lint-ignore test-template-drift #2 debug dump",
        "",
      ].join("\n"),
    );
    expect(result.rewrites.map((site) => site.line)).toEqual([1, 2, 3]);
  });

  it("leaves a marker without a comment prefix alone", () => {
    expectUntouched('const note = "see @timeout-exception: #1 in the docs";\n');
  });

  it("leaves comment-like marker text inside string and template literals alone", () => {
    const input = [
      'const lineMarker = "// @timeout-exception: #1 fixture";',
      "const blockMarker = `",
      " * @no-server-stack: fixture inside a template",
      "`;",
      "// @template-drift-exception: #2 real marker",
      "",
    ].join("\n");

    const result = run(input);
    expect(result.output).toBe(
      input.replace("// @template-drift-exception: ", "// kumiko-lint-ignore test-template-drift "),
    );
    expect(result.rewrites.map((site) => site.line)).toEqual([5]);
  });

  it("leaves a file without markers alone", () => {
    expectUntouched("export const answer = 42;\n");
  });
});
