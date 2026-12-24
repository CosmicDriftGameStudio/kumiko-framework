import { describe, expect, test } from "bun:test";
import { guard } from "../guard-fake-tests";
import { messagesOf } from "./_rule-stage";

const messages = (source: string) => messagesOf(guard, { "src/__tests__/fixture.test.ts": source });

describe("Fake-Tests Guard: what counts as an assertion", () => {
  test.each([
    `test("t", () => { stack.http.writeOk("/x", {}); });`,
    `test("t", () => { tenant.api.queryErr("/x"); });`,
    // Testing Library: getBy throws until it matches, findBy does so once awaited or returned.
    `test("t", async () => { await waitFor(() => screen.getByTestId("banner")); });`,
    `test("t", () => { render(); screen.getByText("Saved"); });`,
    `test("t", () => { const { getByRole } = render(); getByRole("button"); });`,
    `test("t", () => { within(row).getAllByTestId("cell"); });`,
    `test("t", async () => { await screen.findByText("Saved"); });`,
    `test("t", () => { return screen.findByRole("dialog"); });`,
    `test("t", async () => { await waitFor(() => screen.findAllByTestId("row")); });`,
    `test.each([1])("t", (n) => { expect(n).toBe(1); });`,
    `describe.each([1])("a group is no test case", () => { doSomething(); });`,
  ])("accepts %s", (source) => {
    expect(messages(source)).toEqual([]);
  });

  test.each([
    `test("t", () => { writeOkish(); });`,
    `test("t", () => { foo.writeOkay(); });`,
    `test("t", async () => { screen.findByText("Saved"); });`,
    `test("t", () => { screen.queryByTestId("banner"); });`,
    `test("t", async () => { await repo.findById("x"); });`,
    `test.each([1, 2])("t", (n) => { doSomething(n); });`,
    `it.concurrent("t", async () => { await doSomething(); });`,
    `import { test as bunTest } from "bun:test"; bunTest.each([1])("t", () => { doSomething(); });`,
  ])("reports no expect in %s", (source) => {
    expect(messages(source)).toEqual(['NO EXPECT: "t"']);
  });
});

describe("Fake-Tests Guard: helpers of the same file", () => {
  test.each(
    Object.entries({
      "a helper that asserts": `
        function assertThing() { expect(2 + 2).toBe(4); }
        test("t", () => { assertThing(); });`,
      "a helper calling an asserting helper": `
        function inner() { expect(2 + 2).toBe(4); }
        function outer() { inner(); }
        test("t", () => { outer(); });`,
      "a helper first seen at the depth limit, then called directly": `
        function inner() { expect(2 + 2).toBe(4); }
        function helper() { inner(); }
        function c2() { helper(); }
        function c1() { c2(); }
        test("t", () => { c1(); helper(); });`,
    }),
  )("%s clears the test", (_name, source) => {
    expect(messages(source)).toEqual([]);
  });

  test.each(
    Object.entries({
      "a chain deeper than the depth limit": `
        function h4() { expect(2 + 2).toBe(4); }
        function h3() { h4(); }
        function h2() { h3(); }
        function h1() { h2(); }
        test("t", () => { h1(); });`,
      "a silent file-level helper with an asserting namesake in another scope": `
        function other() {
          function check() { expect(2 + 2).toBe(4); }
          check();
        }
        function check() { doSomething(); }
        test("t", () => { check(); });`,
      "a recursive helper without an assertion, no infinite loop": `
        function loop() { loop(); }
        test("t", () => { loop(); });`,
      "a helper without an assertion": `
        function noop() { doSomething(); }
        test("t", () => { noop(); });`,
      "an imported helper, which is unproven": `
        import { assertThing } from "./helpers";
        test("t", () => { assertThing(); });`,
    }),
  )("%s does not", (_name, source) => {
    expect(messages(source)).toEqual(['NO EXPECT: "t"']);
  });
});

describe("Fake-Tests Guard: assertions that prove nothing", () => {
  const WRITE_ERR = `await stack.http.writeErr("x", {}, u)`;

  test.each([
    ["TAUTOLOGY", `const value = 3; expect(value).toBe(value);`],
    ["ERROR EXISTS ONLY", `const error = ${WRITE_ERR}; expect(error).toBeDefined();`],
    ["ERROR EXISTS ONLY", `const e = await api.queryErr("x"); expect(e.code).toBeTruthy();`],
    ["ERROR EXISTS ONLY", `const error = ${WRITE_ERR}; expect(error).not.toBeNull();`],
    ["ERROR EXISTS ONLY", `expect(${WRITE_ERR}).toBeDefined();`],
    ["QUERY EXISTS ONLY", `expect(screen.getByText("Saved")).toBeTruthy();`],
    ["QUERY EXISTS ONLY", `expect(await screen.findByTestId("row")).toBeDefined();`],
    ["QUERY EXISTS ONLY", `expect(screen.getAllByRole("row")).not.toBeNull();`],
  ])("reports %s for %s", (label, body) => {
    expect(messages(`test("t", async () => { ${body} });`)).toEqual([
      expect.stringContaining(label),
    ]);
  });

  test.each([
    // Calls on both sides are a determinism check.
    `expect(stableHash("a")).toBe(stableHash("a"));`,
    `const error = ${WRITE_ERR}; expect(error.code).toBe("validation_error");`,
    `const result = await guard.checkStockCap("x"); expect(result).toBeDefined();`,
    `expect(screen.getByTestId("field").querySelector("input")).toBeTruthy();`,
    `expect(screen.queryByText("Saved")).toBeTruthy();`,
  ])("allows %s", (body) => {
    expect(messages(`test("t", async () => { ${body} });`)).toEqual([]);
  });

  test("a same-named variable from another call is resolved by symbol, not by name", () => {
    const source = `
      test("one", async () => { const error = ${WRITE_ERR}; expect(error.code).toBe("x"); });
      test("two", async () => { const error = await http.queryOk("x"); expect(error).toBeDefined(); });
    `;
    expect(messages(source)).toEqual([]);
  });
});
