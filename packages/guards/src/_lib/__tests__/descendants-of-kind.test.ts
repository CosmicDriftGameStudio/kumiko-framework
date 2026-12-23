import { describe, expect, test } from "bun:test";
import { Project, SyntaxKind } from "ts-morph";
import { callExpressionsOf } from "../descendants-of-kind";

describe("callExpressionsOf", () => {
  test("returns the nodes of a fresh query in order and reuses the result", () => {
    const project = new Project({ useInMemoryFileSystem: true });
    const sf = project.createSourceFile("a.ts", "f(g(1));\nconst x = () => h();\n");

    const first = callExpressionsOf(sf);

    expect(first.map((call) => call.getText())).toEqual(["f(g(1))", "g(1)", "h()"]);
    expect([...first]).toEqual(sf.getDescendantsOfKind(SyntaxKind.CallExpression));
    expect(callExpressionsOf(sf)).toBe(first);
  });
});
